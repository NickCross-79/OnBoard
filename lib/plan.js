/* Planning: milestones, "blocked by", repeating cards, saved views and
   boards that start with something on them. */

import { HttpError } from './http.js';
import { getDb } from './db.js';
import { NOW, toId, text, dateOnly, access, edit, boardOf, log, notify, syncDone } from './core.js';
import { liveCard } from './boards.js';

export const REPEATS = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly'];

/* ─── Milestones ────────────────────────────────────────── */

const MAX_MILESTONES = 50;

function milestoneInput(body) {
  const name = text(body.name, 80, 'name', 'Give the milestone a name.');
  const date = dateOnly(body.date, 'date');
  if (!date) throw new HttpError(422, 'Choose a date.', { date: 'Choose a date.' });
  return [name, date];
}

export async function createMilestone(user, body) {
  const [name, date] = milestoneInput(body);
  return edit(user, toId(body.boardId), 'editor', async (q, board) => {
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_milestones WHERE board_id = $1', [board.id]);
    if (count >= MAX_MILESTONES) throw new HttpError(422, `A board can have up to ${MAX_MILESTONES} milestones.`);
    const [row] = await q('INSERT INTO onboard_milestones (board_id, name, date) VALUES ($1, $2, $3::date) RETURNING id', [board.id, name, date]);
    await log(q, board, user, 'milestone.created', { milestone: name, date });
    return row;
  });
}

export async function updateMilestone(user, id, body) {
  const [name, date] = milestoneInput(body);
  await edit(user, await boardOf('milestone', id), 'editor', async (q, board) => {
    const [old] = await q('SELECT name, to_char(date, \'YYYY-MM-DD\') AS date FROM onboard_milestones WHERE id = $1', [id]);
    if (!old || (old.name === name && old.date === date)) return;
    await q('UPDATE onboard_milestones SET name = $2, date = $3::date WHERE id = $1', [id, name, date]);
    await log(q, board, user, 'milestone.updated', { milestone: name, from: old.date, date });
  });
}

export async function deleteMilestone(user, id) {
  await edit(user, await boardOf('milestone', id), 'editor', async (q, board) => {
    const [old] = await q('DELETE FROM onboard_milestones WHERE id = $1 RETURNING name', [id]);
    if (old) await log(q, board, user, 'milestone.deleted', { milestone: old.name });
  });
}

/* ─── Blocked by ────────────────────────────────────────── */

export async function setBlock(user, body) {
  const cardId = toId(body.cardId);
  const blockerId = toId(body.blockerId);
  await edit(user, await boardOf('card', cardId), 'editor', async (q, board) => {
    const card = await liveCard(q, cardId);
    if (body.on === false) {
      await q('DELETE FROM onboard_blocks WHERE card_id = $1 AND blocker_id = $2', [cardId, blockerId]);
    } else {
      const [blocker] = await q(
        'SELECT k.title FROM cards k JOIN columns c ON c.id = k.column_id WHERE k.id = $1 AND c.board_id = $2', [blockerId, board.id]);
      if (!blocker || blockerId === cardId) throw new HttpError(422, 'Choose another card on this board.');
      // Two cards waiting for each other could never start.
      const loop = await q(
        `WITH RECURSIVE up(id) AS (
           SELECT blocker_id FROM onboard_blocks WHERE card_id = $1
           UNION SELECT b.blocker_id FROM onboard_blocks b JOIN up ON b.card_id = up.id)
         SELECT 1 FROM up WHERE id = $2`, [blockerId, cardId]);
      if (loop.length) throw new HttpError(422, `“${blocker.title}” is already waiting for this card.`);
      await q('INSERT INTO onboard_blocks (card_id, blocker_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [cardId, blockerId]);
      await log(q, board, user, 'card.blocked', { card: card.title, by: blocker.title }, cardId);
    }
    await q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [cardId]);
  });
}

/** A card was just finished: tell whoever was waiting for it. */
export async function unblock(q, board, user, blockerId) {
  const freed = await q(
    `SELECT k.id, k.assignee_id FROM onboard_blocks b JOIN cards k ON k.id = b.card_id
     WHERE b.blocker_id = $1 AND k.done_at IS NULL AND k.archived_at IS NULL AND NOT EXISTS (
       SELECT 1 FROM onboard_blocks o JOIN cards w ON w.id = o.blocker_id
       WHERE o.card_id = k.id AND o.blocker_id <> $1 AND w.done_at IS NULL AND w.archived_at IS NULL)`, [blockerId]);
  for (const card of freed) await notify(q, board, user, [card.assignee_id], 'unblocked', { cardId: card.id });
}

/* ─── Repeating cards ───────────────────────────────────── */

const DAY = 86400000;
const ymd = time => new Date(time).toISOString().slice(0, 10);

/** The next date after `today` in a repeating series. */
export function nextDate(from, repeats, today = ymd(Date.now())) {
  const start = new Date(from);
  let time = start.getTime();
  for (let i = 1; ; i++) {
    if (repeats === 'monthly') {
      // The 31st becomes the last day of a shorter month.
      const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i + 1, 0)).getUTCDate();
      time = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, Math.min(start.getUTCDate(), last));
    } else {
      time += { daily: 1, weekdays: 1, weekly: 7, biweekly: 14 }[repeats] * DAY;
      if (repeats === 'weekdays' && [0, 6].includes(new Date(time).getUTCDay())) continue;
    }
    if (ymd(time) > today) return ymd(time);
  }
}

/** A repeating card was just finished: add the next one to the first column. */
export async function repeatCard(q, board, id) {
  const [card] = await q(
    'SELECT title, repeats, to_char(due_date, \'YYYY-MM-DD\') AS due, to_char(start_date, \'YYYY-MM-DD\') AS start FROM cards WHERE id = $1', [id]);
  if (!card.repeats) return;
  const due = nextDate(card.due || ymd(Date.now()), card.repeats);
  const start = card.start && card.due ? ymd(Date.parse(due) - (Date.parse(card.due) - Date.parse(card.start))) : null;
  const [next] = await q(
    `INSERT INTO cards (column_id, title, description, due_date, start_date, assignee_id, assignment, asked_by, priority, milestone_id, repeats, position, created_at, updated_at)
     SELECT c.id, k.title, k.description, $3::date, $4::date, k.assignee_id, k.assignment, k.asked_by, k.priority, k.milestone_id, k.repeats,
       (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = c.id), ${NOW}, ${NOW}
     FROM cards k, (SELECT id FROM columns WHERE board_id = $2 AND archived_at IS NULL ORDER BY position, id LIMIT 1) c
     WHERE k.id = $1 RETURNING id`, [id, board.id, due, start]);
  await q('UPDATE cards SET repeats = NULL WHERE id = $1', [id]); // the new card carries on the series
  await q('INSERT INTO onboard_card_labels (card_id, label_id) SELECT $2, label_id FROM onboard_card_labels WHERE card_id = $1', [id, next.id]);
  await q('INSERT INTO onboard_helpers (card_id, user_id) SELECT $2, user_id FROM onboard_helpers WHERE card_id = $1', [id, next.id]);
  await q('INSERT INTO onboard_checklist (card_id, text) SELECT $2, text FROM onboard_checklist WHERE card_id = $1 ORDER BY id', [id, next.id]);
  await log(q, board, { id: null }, 'card.repeated', { card: card.title, due }, next.id);
}

/* ─── Saved views ───────────────────────────────────────── */

export async function saveView(user, body) {
  const boardId = toId(body.boardId);
  const name = text(body.name, 60, 'name', 'Give the view a name.');
  const filters = JSON.stringify(body.filters && typeof body.filters === 'object' ? body.filters : {});
  if (filters.length > 1000) throw new HttpError(422, 'That view is too long to save.');
  const db = await getDb();
  await access(db.query, user, boardId);
  const [{ count }] = await db.query('SELECT count(*)::int AS count FROM onboard_views WHERE board_id = $1 AND user_id = $2', [boardId, user.id]);
  if (count >= 20) throw new HttpError(422, 'You can save up to 20 views on a board.');
  const [view] = await db.query('INSERT INTO onboard_views (board_id, user_id, name, filters) VALUES ($1, $2, $3, $4::jsonb) RETURNING id', [boardId, user.id, name, filters]);
  return view;
}

export const deleteView = async (user, id) => (await getDb()).query('DELETE FROM onboard_views WHERE id = $1 AND user_id = $2', [id, user.id]);

/* ─── Starting a board with something on it ─────────────── */

const label = (name, color) => ({ name, color });
const card = (title, labels = [], checklist = []) => ({ title, labels, checklist: checklist.map(words => ({ text: words })) });

export const TEMPLATES = {
  blank: { name: 'To do, Doing, Done', columns: ['To do', 'Doing', 'Done'].map(name => ({ name })) },
  website: {
    name: 'Website project',
    labels: [label('Design', 'pink'), label('Content', 'purple'), label('Build', 'blue'), label('Needs client', 'orange')],
    columns: [
      { name: 'To do', cards: [
        card('Collect logo, photos and text', ['Content', 'Needs client'], ['Logo files', 'Photos', 'Text for each page', 'Domain access']),
        card('Agree on the page list', ['Needs client']),
        card('Design the homepage', ['Design']),
        card('Design the other pages', ['Design']),
        card('Build the site', ['Build'], ['Homepage', 'Other pages', 'Contact form', 'Phone layout']),
        card('Client review', ['Needs client']),
        card('Launch', ['Build'], ['Connect the domain', 'Test the contact form', 'Set up analytics', 'Submit to search engines']),
      ] },
      { name: 'Doing' }, { name: 'Client review' }, { name: 'Done' },
    ],
  },
  event: {
    name: 'Event',
    labels: [label('Venue', 'green'), label('Promotion', 'purple'), label('People', 'blue')],
    columns: [
      { name: 'To do', cards: [
        card('Set the date and budget'), card('Book the venue', ['Venue'], ['Capacity', 'Parking', 'Accessibility', 'Insurance']),
        card('Confirm speakers or performers', ['People']), card('Open registration', ['Promotion']),
        card('Send invitations', ['Promotion']), card('Plan the day hour by hour', ['Venue']), card('Thank everyone and collect feedback', ['People']),
      ] },
      { name: 'Doing' }, { name: 'Waiting' }, { name: 'Done' },
    ],
  },
  content: {
    name: 'Content calendar',
    labels: [label('Blog', 'blue'), label('Social', 'pink'), label('Email', 'green')],
    columns: [{ name: 'Ideas' }, { name: 'Writing' }, { name: 'Review' }, { name: 'Scheduled' }, { name: 'Published' }],
  },
  bugs: {
    name: 'Bug tracker',
    labels: [label('Crash', 'red'), label('Looks wrong', 'orange'), label('Slow', 'yellow')],
    columns: [{ name: 'Reported' }, { name: 'Confirmed' }, { name: 'Fixing' }, { name: 'Testing' }, { name: 'Fixed' }],
  },
};

/** What to copy from an existing board: its cards, but not who they belong to or when they're due. */
export async function boardAsTemplate(q, user, boardId) {
  await access(q, user, boardId);
  const [labels, columns, cards] = [
    await q('SELECT name, color FROM onboard_labels WHERE board_id = $1 ORDER BY id', [boardId]),
    await q('SELECT id, name FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY position, id', [boardId]),
    await q(
      `SELECT k.column_id, k.title, k.description, k.priority,
         coalesce((SELECT json_agg(l.name) FROM onboard_card_labels x JOIN onboard_labels l ON l.id = x.label_id WHERE x.card_id = k.id), '[]'::json) AS labels,
         coalesce((SELECT json_agg(json_build_object('text', i.text) ORDER BY i.id) FROM onboard_checklist i WHERE i.card_id = k.id), '[]'::json) AS checklist
       FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1 AND k.archived_at IS NULL ORDER BY k.position, k.id`, [boardId]),
  ];
  return { labels, columns: columns.map(c => ({ name: c.name, cards: cards.filter(k => k.column_id === c.id) })) };
}

/** Put labels, columns and cards on a new, empty board. The input has already been checked. */
export async function fillBoard(q, boardId, { labels = [], columns = [] }) {
  const rows = (sql, data, ...more) => (data.length ? q(sql, [JSON.stringify(data), ...more]) : []);
  const labelIds = new Map((await rows(
    `INSERT INTO onboard_labels (board_id, name, color) SELECT $2, name, color FROM jsonb_to_recordset($1::jsonb) AS x(name text, color text)
     RETURNING id, name`, labels, boardId)).map(l => [l.name, l.id]));
  const columnIds = new Map((await rows(
    `INSERT INTO columns (board_id, name, position, created_at, updated_at)
     SELECT $2, name, position, ${NOW}, ${NOW} FROM jsonb_to_recordset($1::jsonb) AS x(name text, position int) RETURNING id, position`,
    columns.map((c, position) => ({ name: c.name, position })), boardId)).map(c => [c.position, c.id]));

  const cards = columns.flatMap((c, i) => (c.cards || []).map((k, position) => ({ ...k, column: columnIds.get(i), position })));
  const cardIds = new Map((await rows(
    `INSERT INTO cards (column_id, title, description, priority, due_date, position, created_at, updated_at)
     SELECT "column", title, description, priority, due, position, ${NOW}, ${NOW}
     FROM jsonb_to_recordset($1::jsonb) AS x("column" bigint, title text, description text, priority text, due date, position int)
     RETURNING id, column_id, position`, cards)).map(k => [`${k.column_id}:${k.position}`, k.id]));
  const each = pick => cards.flatMap(k => pick(k).map(x => ({ ...x, card: cardIds.get(`${k.column}:${k.position}`) })));

  await rows('INSERT INTO onboard_card_labels (card_id, label_id) SELECT card, label FROM jsonb_to_recordset($1::jsonb) AS x(card bigint, label bigint) ON CONFLICT DO NOTHING',
    each(k => (k.labels || []).filter(l => labelIds.has(l)).map(l => ({ label: labelIds.get(l) }))));
  await rows('INSERT INTO onboard_checklist (card_id, text, done) SELECT card, text, coalesce(done, false) FROM jsonb_to_recordset($1::jsonb) AS x(card bigint, text text, done boolean)',
    each(k => k.checklist || []));
  await rows('INSERT INTO onboard_comments (card_id, body) SELECT card, body FROM jsonb_to_recordset($1::jsonb) AS x(card bigint, body text)',
    each(k => (k.comments || []).map(body => ({ body }))));
  await syncDone(q, boardId);
}
