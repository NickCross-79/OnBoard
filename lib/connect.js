/* Time tracking, and getting work in and out: imports, spreadsheets, forms
   and calendars. */

import { randomBytes } from 'node:crypto';
import { getDb, hit } from './db.js';
import { HttpError, clientIp } from './http.js';
import { NOW, MINE, iso, toId, text, access, edit, editUnattended, boardOf, log, notify } from './core.js';
import { cleanEmail, linkToken, readLink } from './auth.js';
import { liveCard, MAX_CARDS, MAX_COLUMNS } from './boards.js';
import { fillBoard } from './plan.js';
import { runRules } from './rules.js';
import { siteUrl } from './email.js';
import { needPro, planOf, roomForBoard } from './billing.js';

/* ─── Time ──────────────────────────────────────────────── */

const MAX_MINUTES = 24 * 60;
const touch = (q, id) => q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [id]);

export const listTime = (query, cardId) => query(
  `SELECT t.id, t.minutes, t.note, ${iso('t.started_at AT TIME ZONE \'utc\'')} AS at, t.user_id AS "userId", u.name AS "userName"
   FROM onboard_time t JOIN users u ON u.id = t.user_id WHERE t.card_id = $1 ORDER BY t.id DESC`, [cardId]);

export async function addTime(user, body) {
  const cardId = toId(body.cardId);
  const minutes = Math.round(Number(body.hours || 0) * 60 + Number(body.minutes || 0));
  if (!(minutes >= 1 && minutes <= MAX_MINUTES)) throw new HttpError(422, 'Enter between 1 minute and 24 hours.', { minutes: 'Enter between 1 minute and 24 hours.' });
  const note = text(body.note, 200, 'note');
  await edit(user, await boardOf('card', cardId), 'editor', async (q) => {
    await liveCard(q, cardId);
    await q('INSERT INTO onboard_time (card_id, user_id, minutes, note) VALUES ($1, $2, $3, $4)', [cardId, user.id, minutes, note]);
    await touch(q, cardId);
  });
}

/** Stop whatever timer the user has running. A forgotten one counts as a day at most. */
const stopTimer = q => user => q(
  `UPDATE onboard_time SET minutes = least(${MAX_MINUTES}, greatest(1, round(extract(epoch FROM now() - started_at) / 60)))::int
   WHERE user_id = $1 AND minutes IS NULL RETURNING card_id`, [user.id]);

export async function setTimer(user, body) {
  if (!body.cardId) {
    const db = await getDb();
    const [stopped] = await stopTimer(db.query)(user);
    if (stopped) await touch(db.query, stopped.card_id);
    return;
  }
  const cardId = toId(body.cardId);
  await edit(user, await boardOf('card', cardId), 'editor', async (q) => {
    await liveCard(q, cardId);
    const [stopped] = await stopTimer(q)(user);
    if (stopped) await touch(q, stopped.card_id);
    await q('INSERT INTO onboard_time (card_id, user_id) VALUES ($1, $2)', [cardId, user.id]);
    await touch(q, cardId);
  });
}

export async function deleteTime(user, id) {
  await edit(user, await boardOf('time', id), 'editor', async (q, board) => {
    const [row] = await q('SELECT card_id, user_id FROM onboard_time WHERE id = $1', [id]);
    if (row.user_id !== user.id && board.role !== 'owner') throw new HttpError(403, 'You can only delete your own time.');
    await q('DELETE FROM onboard_time WHERE id = $1', [id]);
    await touch(q, row.card_id);
  });
}

export async function runningTimer(query, user) {
  const [row] = await query(
    `SELECT t.card_id AS "cardId", c.board_id AS "boardId", k.title, ${iso('t.started_at AT TIME ZONE \'utc\'')} AS at
     FROM onboard_time t JOIN cards k ON k.id = t.card_id JOIN columns c ON c.id = k.column_id WHERE t.user_id = $1 AND t.minutes IS NULL`, [user.id]);
  return row || null;
}

export const myTimer = async user => runningTimer((await getDb()).query, user);

/* ─── Import ────────────────────────────────────────────── */

const COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];
const array = v => (Array.isArray(v) ? v : []);
const short = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Make a board from what the browser read out of a Trello export. Long text is cut rather than refused. */
export async function importBoard(user, body) {
  const columns = array(body.columns).slice(0, MAX_COLUMNS);
  let room = MAX_CARDS;
  const labels = [...new Map(array(body.labels).map(l => [short(l?.name, 40), COLORS.includes(l?.color) ? l.color : 'gray']))]
    .filter(([name]) => name).slice(0, 30).map(([name, color]) => ({ name, color }));
  const spec = {
    labels,
    columns: columns.map((c) => {
      const cards = array(c?.cards).slice(0, room);
      room -= cards.length;
      return {
        name: short(c?.name, 60) || 'Untitled',
        cards: cards.map(k => ({
          title: short(k?.title, 160) || 'Untitled',
          description: short(k?.description, 2000) || null,
          due: /^[1-9]\d{3}-\d\d-\d\d$/.test(k?.due) && new Date(k.due).toString() !== 'Invalid Date' && new Date(k.due).toISOString().startsWith(k.due) ? k.due : null,
          labels: array(k?.labels).map(l => short(l, 40)),
          checklist: array(k?.checklist).slice(0, 100).map(i => ({ text: short(i?.text, 200), done: i?.done === true })).filter(i => i.text),
          comments: array(k?.comments).slice(0, 100).map(m => short(m, 4000)).filter(Boolean),
        })),
      };
    }),
  };
  if (!spec.columns.length) throw new HttpError(422, 'There are no lists in that file.');
  const name = short(body.name, 120) || 'Imported board';
  return (await getDb()).tx(async (q) => {
    await roomForBoard(q, user);
    const [board] = await q(`INSERT INTO boards (user_id, name, created_at, updated_at) VALUES ($1, $2, ${NOW}, ${NOW}) RETURNING id, name`, [user.id, name]);
    await q(`INSERT INTO board_members (board_id, user_id, role, created_at, updated_at) VALUES ($1, $2, 'owner', ${NOW}, ${NOW})`, [board.id, user.id]);
    await fillBoard(q, board.id, spec);
    return { ...board, cards: MAX_CARDS - room };
  });
}

/* ─── Spreadsheet ───────────────────────────────────────── */

function cell(value) {
  let s = value == null ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // or a spreadsheet would run it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportCsv(user, boardId) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  const rows = await db.query(
    `SELECT k.title, c.name AS "column", u.name AS assignee,
       (SELECT string_agg(h.name, ', ' ORDER BY h.name) FROM onboard_helpers x JOIN users h ON h.id = x.user_id WHERE x.card_id = k.id) AS helpers,
       to_char(k.start_date, 'YYYY-MM-DD') AS start, to_char(k.due_date, 'YYYY-MM-DD') AS due, k.priority,
       (SELECT string_agg(l.name, ', ' ORDER BY l.name) FROM onboard_card_labels x JOIN onboard_labels l ON l.id = x.label_id WHERE x.card_id = k.id) AS labels,
       (SELECT name FROM onboard_milestones m WHERE m.id = k.milestone_id) AS milestone,
       (SELECT count(*) FILTER (WHERE i.done) || ' of ' || count(*) FROM onboard_checklist i WHERE i.card_id = k.id HAVING count(*) > 0) AS checklist,
       (SELECT count(*) FROM onboard_date_changes d WHERE d.card_id = k.id)::int AS moves,
       (SELECT sum(t.minutes) FROM onboard_time t WHERE t.card_id = k.id)::int AS minutes,
       to_char(k.done_at, 'YYYY-MM-DD') AS done, CASE WHEN k.archived_at IS NOT NULL OR c.archived_at IS NOT NULL THEN 'Yes' END AS archived, k.description
     FROM cards k JOIN columns c ON c.id = k.column_id LEFT JOIN users u ON u.id = k.assignee_id
     WHERE c.board_id = $1 ORDER BY c.archived_at IS NOT NULL, c.position, k.archived_at IS NOT NULL, k.position, k.id`, [boardId]);
  const head = ['Card', 'Column', 'Assigned to', 'Helping', 'Start', 'Due', 'Priority', 'Labels', 'Milestone', 'Checklist', 'Times due date moved', 'Minutes logged', 'Finished', 'Archived', 'Description'];
  const csv = [head, ...rows.map(r => Object.values(r))].map(r => r.map(cell).join(',')).join('\r\n');
  const name = board.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'board';
  return new Response(`\uFEFF${csv}\r\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv`,
    },
  });
}

/* ─── Intake forms ──────────────────────────────────────── */

export async function getForm(user, boardId) {
  const db = await getDb();
  await access(db.query, user, boardId, 'editor');
  const [form] = await db.query('SELECT title, intro, open, column_id AS "columnId" FROM onboard_forms WHERE board_id = $1', [boardId]);
  return { form: form || null, link: `${siteUrl()}/form#${await linkToken('form', boardId)}` };
}

export async function saveForm(user, body) {
  const boardId = toId(body.boardId);
  const title = text(body.title, 120, 'title', 'Give the form a title.');
  const intro = text(body.intro, 500, 'intro');
  await edit(user, boardId, 'editor', async (q, board) => {
    await needPro(q, user, board.user_id, 'Intake forms are');
    const columnId = toId(body.columnId);
    const [column] = await q('SELECT 1 FROM columns WHERE id = $1 AND board_id = $2 AND archived_at IS NULL', [columnId, boardId]);
    if (!column) throw new HttpError(422, 'Choose a column.', { columnId: 'Choose a column.' });
    await q(
      `INSERT INTO onboard_forms (board_id, column_id, title, intro, open) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (board_id) DO UPDATE SET column_id = excluded.column_id, title = excluded.title, intro = excluded.intro, open = excluded.open`,
      [boardId, columnId, title, intro, Boolean(body.open)]);
  });
  return getForm(user, boardId);
}

async function openForm(token) {
  const id = await readLink('form', token);
  const { query } = await getDb();
  const [form] = id ? await query('SELECT f.board_id, f.column_id, f.title, f.intro, f.open, b.user_id FROM onboard_forms f JOIN boards b ON b.id = f.board_id WHERE f.board_id = $1', [id]) : [];
  if (!form) throw new HttpError(404, 'This form doesn\'t exist any more.');
  if (!form.open || !(await planOf(query, form.user_id)).pro) throw new HttpError(410, 'This form is closed.');
  return form;
}

export async function viewForm(body) {
  const { title, intro } = await openForm(body.token);
  return { title, intro };
}

export async function sendForm(request, body) {
  const form = await openForm(body.token);
  if (body.website) return; // a field people can't see, so only bots fill it in
  const name = text(body.name, 100, 'name', 'Enter your name.');
  const email = cleanEmail(body.email);
  if (!email) throw new HttpError(422, 'Enter a valid email address.', { email: 'Enter a valid email address.' });
  const title = text(body.title, 160, 'title', 'Write what you need in a few words.');
  const details = text(body.details, 1700, 'details');
  if (await hit(`form:${clientIp(request)}`, 3600) > 10 || await hit(`form-board:${form.board_id}`, 86400) > 200) {
    throw new HttpError(429, 'Too many messages. Please try again later.');
  }
  const nobody = { id: null };
  await editUnattended(form.board_id, async (q, board) => {
    const [column] = await q(
      'SELECT id, name FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY id = $2 DESC, position LIMIT 1', [board.id, form.column_id]);
    const [{ count }] = await q('SELECT count(*)::int AS count FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1', [board.id]);
    if (!column || count >= MAX_CARDS) throw new HttpError(503, 'This form can\'t take messages right now. Please get in touch another way.');
    const [card] = await q(
      `INSERT INTO cards (column_id, title, description, position, created_at, updated_at)
       VALUES ($1, $2, $3, (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = $1), ${NOW}, ${NOW}) RETURNING id`,
      [column.id, title, `${details ? `${details}\n\n` : ''}From ${name} (${email})`]);
    await log(q, board, nobody, 'card.created', { card: title, column: column.name, client: name }, card.id);
    await notify(q, board, nobody, [board.user_id], 'form', { cardId: card.id, meta: { client: name } });
    await runRules(q, board, nobody, 'created', card.id, column.id);
  });
}

/* ─── Calendar feed ─────────────────────────────────────── */

const feedUrl = key => `${siteUrl()}/api/app/calendar?key=${key}`;

/** A private address calendar apps can subscribe to. Making a new one turns off the old. */
export async function newCalendar(user) {
  const key = randomBytes(24).toString('base64url');
  await (await getDb()).query(
    `INSERT INTO onboard_prefs (user_id, calendar_key) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET calendar_key = excluded.calendar_key`, [user.id, key]);
  return feedUrl(key);
}

export async function calendarUrl(user) {
  const [row] = await (await getDb()).query('SELECT calendar_key FROM onboard_prefs WHERE user_id = $1', [user.id]);
  return row?.calendar_key ? feedUrl(row.calendar_key) : null;
}

export const stopCalendar = async user => (await getDb()).query('UPDATE onboard_prefs SET calendar_key = NULL WHERE user_id = $1', [user.id]);

const plain = s => String(s).replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
/** Lines can be 75 bytes at most; longer ones continue after a space. */
function fold(line) {
  const out = [''];
  for (const ch of line) {
    if (Buffer.byteLength(out.at(-1) + ch) > 73) out.push(' ');
    out[out.length - 1] += ch;
  }
  return out.join('\r\n');
}

export async function calendarFeed(key) {
  const db = await getDb();
  const [user] = /^[\w-]{20,64}$/.test(key || '') ? await db.query('SELECT user_id AS id FROM onboard_prefs WHERE calendar_key = $1', [key]) : [];
  if (!user) throw new HttpError(404, 'This calendar link isn\'t valid any more.');
  const [cards, milestones] = await Promise.all([
    db.query(
      `SELECT k.id, k.title, to_char(k.due_date, 'YYYY-MM-DD') AS date, b.id AS board_id, b.name AS board FROM cards k JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id
       WHERE k.due_date IS NOT NULL AND k.done_at IS NULL AND k.archived_at IS NULL AND c.archived_at IS NULL AND ${MINE}
         AND (k.assignee_id = $1 OR EXISTS (SELECT 1 FROM onboard_helpers h WHERE h.card_id = k.id AND h.user_id = $1)) ORDER BY k.due_date LIMIT 1000`, [user.id]),
    db.query(
      `SELECT m.id, m.name AS title, to_char(m.date, 'YYYY-MM-DD') AS date, b.id AS board_id, b.name AS board
       FROM onboard_milestones m JOIN boards b ON b.id = m.board_id WHERE ${MINE} ORDER BY m.date LIMIT 500`, [user.id]),
  ]);
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const event = (kind, x, link) => [
    'BEGIN:VEVENT', `UID:${kind}-${x.id}@onboard`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${x.date.replace(/-/g, '')}`,
    `SUMMARY:${plain(kind === 'milestone' ? `Milestone: ${x.title}` : x.title)}`, `DESCRIPTION:${plain(`${x.board}\n${link}`)}`, `URL:${link}`, 'TRANSP:TRANSPARENT', 'END:VEVENT',
  ];
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OnBoard//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:OnBoard',
    ...cards.flatMap(k => event('card', k, `${siteUrl()}/dashboard#board/${k.board_id}/card/${k.id}`)),
    ...milestones.flatMap(m => event('milestone', m, `${siteUrl()}/dashboard#board/${m.board_id}`)),
    'END:VCALENDAR',
  ];
  return new Response(`${lines.map(fold).join('\r\n')}\r\n`, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=900' } });
}
