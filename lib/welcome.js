/* Client onboarding. A new client gets one link to everything you need from
   them: questions, files, approvals and a start date. Each step is a card with
   a client request on it (see requests.js), so waiting, history and reports
   work as they do anywhere else. When the last step is done the project
   starts, and its other cards get their due dates counted from that day. */

import { getDb, hit } from './db.js';
import { HttpError, clientIp } from './http.js';
import { NOW, iso, toId, text, dateOnly, access, edit, editUnattended, boardOf, log, notify } from './core.js';
import { cleanEmail, linkToken, readLink } from './auth.js';
import { sendEmail, siteUrl } from './email.js';
import { createBoard, liveCard, placeCard, MAX_CARDS } from './boards.js';
import { checkAnswer, saveAnswer, saveUpload, mayEmailClient } from './requests.js';
import { fileResponse } from './files.js';
import { roomForOnboarding } from './billing.js';
import { runRules } from './rules.js';

const KINDS = ['question', 'files', 'approval', 'date'];
const MAX_STEPS = 20;
const MAX_WORK = 30;
const MAX_TEMPLATES = 30;
const MAX_REMINDERS = 5;
const utc = col => iso(`${col} AT TIME ZONE 'utc'`);
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd) + n * 86400000).toISOString().slice(0, 10);
const niceDay = ymd => new Date(ymd).toLocaleDateString('en', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
const linkFor = async id => `${siteUrl()}/welcome#${await linkToken('welcome', id)}`;

const step = (kind, title, message = '') => ({ kind, title, message });
export const BUILT_IN = [
  {
    id: 'website', name: 'New website client', intro: 'Thanks for choosing us. Here\'s what we need from you before we start on your website.',
    steps: [
      step('question', 'Tell us about your business', 'What do you do, who are your customers, and what should the website help them do?'),
      step('files', 'Send your logo', 'The best quality you have. An SVG or a large PNG is ideal.'),
      step('files', 'Send your photos', 'Your work, your team, your place. If they\'re too big to upload, paste a link to a shared folder instead.'),
      step('question', 'Which pages do you want?', 'For example: Home, Services, About, Contact.'),
      step('question', 'Which websites do you like?', 'Send two or three links, and what you like about each one.'),
      step('question', 'Where is your domain registered?', 'Just the company\'s name, such as GoDaddy or Cloudflare. We\'ll explain how to give us access without sharing your password.'),
      step('approval', 'Approve the quote'),
      step('date', 'When should we start?'),
    ],
    work: [['Agree on the page list', 3], ['Design the homepage', 10], ['Build the site', 24], ['Client review', 28], ['Launch', 35]].map(([title, days]) => ({ title, days })),
  },
  {
    id: 'client', name: 'New client', intro: 'Welcome. Here\'s what we need from you to get started.',
    steps: [
      step('question', 'What does a good result look like?', 'Tell us what you want to be different once this is done.'),
      step('question', 'Who should we talk to?', 'Names and roles of the people who make decisions and answer questions.'),
      step('files', 'Send anything useful', 'Documents, pictures, or earlier work we should know about.'),
      step('approval', 'Approve the quote'),
      step('date', 'When should we start?'),
    ],
    work: [['Kickoff call', 2], ['First draft', 10], ['Client review', 14], ['Finish', 21]].map(([title, days]) => ({ title, days })),
  },
];

/* ─── Input ─────────────────────────────────────────────── */

const list = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);

function stepInput(s) {
  if (!KINDS.includes(s.kind)) throw new HttpError(422, 'Choose what each step asks for.');
  return { kind: s.kind, title: text(s.title, 160, 'title', 'Give every step a title.'), message: text(s.message, 1000, 'message') || '' };
}

function contentInput(body) {
  const steps = list(body.steps).map(stepInput);
  if (!steps.length) throw new HttpError(422, 'Add at least one step for your client.');
  if (steps.length > MAX_STEPS) throw new HttpError(422, `An onboarding can have up to ${MAX_STEPS} steps.`);
  if (steps.filter(s => s.kind === 'date').length > 1) throw new HttpError(422, 'Ask for the start date only once.');
  const work = list(body.work).map((w) => {
    const days = w.days === '' || w.days === null || w.days === undefined ? null : Number(w.days);
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 730)) throw new HttpError(422, 'Days after the start must be a number from 0 to 730.');
    return { title: text(w.title, 160, 'title', 'Give every project card a title.'), days };
  });
  if (work.length > MAX_WORK) throw new HttpError(422, `Add up to ${MAX_WORK} project cards here. You can add more on the board.`);
  return { intro: text(body.intro, 1000, 'intro') || '', steps, work };
}

function clientInput(body) {
  const email = body.clientEmail ? cleanEmail(body.clientEmail) : null;
  if (body.clientEmail && !email) throw new HttpError(422, 'Enter a valid email address.', { clientEmail: 'Enter a valid email address.' });
  return { email, remindDays: [2, 3, 7].includes(Number(body.remindDays)) ? Number(body.remindDays) : 0 };
}

/* ─── Templates ─────────────────────────────────────────── */

export async function listTemplates(user) {
  const own = await (await getDb()).query('SELECT id, name, content FROM onboard_welcome_templates WHERE user_id = $1 ORDER BY lower(name), id', [user.id]);
  return [...own.map(t => ({ id: t.id, name: t.name, own: true, ...t.content })), ...BUILT_IN];
}

async function saveTemplate(user, name, content) {
  const db = await getDb();
  await db.tx(async (q) => {
    await q('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const [old] = await q('SELECT id FROM onboard_welcome_templates WHERE user_id = $1 AND lower(name) = lower($2)', [user.id, name]);
    if (old) {
      await q('UPDATE onboard_welcome_templates SET name = $2, content = $3::jsonb WHERE id = $1', [old.id, name, JSON.stringify(content)]);
      return;
    }
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_welcome_templates WHERE user_id = $1', [user.id]);
    if (count >= MAX_TEMPLATES) throw new HttpError(422, 'You have a lot of saved onboardings. Delete one first.', { saveAs: 'Delete a saved onboarding first.' });
    await q('INSERT INTO onboard_welcome_templates (user_id, name, content) VALUES ($1, $2, $3::jsonb)', [user.id, name, JSON.stringify(content)]);
  });
}

export async function deleteTemplate(user, id) {
  await (await getDb()).query('DELETE FROM onboard_welcome_templates WHERE id = $1 AND user_id = $2', [id, user.id]);
}

/* ─── Setting one up ────────────────────────────────────── */

async function addCard(q, columnId, title, dueAfter = null) {
  const [card] = await q(
    `INSERT INTO cards (column_id, title, due_after, position, created_at, updated_at)
     VALUES ($1, $2, $3, (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = $1), ${NOW}, ${NOW}) RETURNING id`, [columnId, title, dueAfter]);
  return card.id;
}

const addRequest = (q, user, welcome, cardId, s, position) => q(
  `INSERT INTO onboard_requests (card_id, user_id, kind, message, client_name, client_email, share_files, welcome_id, position)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
  [cardId, user.id, s.kind, s.message, welcome.client_name, welcome.client_email, s.kind === 'approval', welcome.id, position]);

async function firstColumn(q, board) {
  const [column] = await q('SELECT id, name FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY position, id LIMIT 1', [board.id]);
  if (!column) throw new HttpError(422, 'Add a column to the board first.');
  return column;
}

async function roomFor(q, board, more) {
  const [{ count }] = await q('SELECT count(*)::int AS count FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1', [board.id]);
  if (count + more > MAX_CARDS) throw new HttpError(422, `A board can have up to ${MAX_CARDS} cards.`);
}

/** On a board that exists, or on a new one if there's no `boardId`. */
export async function createWelcome(user, body) {
  const clientName = text(body.clientName, 100, 'clientName', 'Enter your client\'s name.');
  const { email, remindDays } = clientInput(body);
  const content = contentInput(body);
  const saveAs = text(body.saveAs, 80, 'saveAs');
  const boardName = body.boardId ? null : text(body.boardName, 120, 'boardName', 'Give the project a name.');

  await roomForOnboarding((await getDb()).query, user, body.boardId ? (await access((await getDb()).query, user, toId(body.boardId), 'editor')).user_id : user.id);

  // Checked before anything is saved, so a mistake doesn't leave an empty board behind.
  if (saveAs) await saveTemplate(user, saveAs, content);
  const boardId = body.boardId ? toId(body.boardId) : (await createBoard(user, { name: boardName, template: 'blank' })).id;
  const id = await edit(user, boardId, 'editor', async (q, board) => {
    const open = await q('SELECT 1 FROM onboard_welcomes WHERE board_id = $1 AND finished_at IS NULL AND closed_at IS NULL', [board.id]);
    if (open.length) throw new HttpError(409, 'This board already has an onboarding under way.');
    await roomForOnboarding(q, user, board.user_id);
    await roomFor(q, board, content.steps.length + content.work.length);
    const column = await firstColumn(q, board);
    const [welcome] = await q(
      `INSERT INTO onboard_welcomes (board_id, user_id, client_name, client_email, intro, remind_days) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [board.id, user.id, clientName, email, content.intro, remindDays]);
    for (const [i, s] of content.steps.entries()) await addRequest(q, user, welcome, await addCard(q, column.id, s.title), s, i);
    for (const w of content.work) await addCard(q, column.id, w.title, w.days);
    await log(q, board, user, 'client.onboarding', { to: clientName });
    return welcome.id;
  });
  return { id, boardId };
}

const STEP_LIST = `SELECT r.id, r.kind, r.message, r.position, k.id AS "cardId", k.title, ${utc('r.answered_at')} AS "answeredAt", r.decision, r.answer
  FROM onboard_requests r JOIN cards k ON k.id = r.card_id JOIN columns c ON c.id = k.column_id
  WHERE r.welcome_id = $1 AND r.cancelled_at IS NULL AND k.archived_at IS NULL AND c.archived_at IS NULL ORDER BY r.position, r.id`;
const isDone = s => Boolean(s.answeredAt) && s.decision !== 'changes';

/** The board's latest onboarding, for the people on the board. */
export async function getWelcome(user, boardId) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  const [w] = await db.query(
    `SELECT id, client_name AS "clientName", client_email AS "clientEmail", intro, remind_days AS "remindDays", reminders,
       ${utc('created_at')} AS at, ${utc('sent_at')} AS "sentAt", ${utc('emailed_at')} AS "emailedAt", ${utc('finished_at')} AS "finishedAt",
       to_char(starts_on, 'YYYY-MM-DD') AS "startsOn"
     FROM onboard_welcomes WHERE board_id = $1 AND closed_at IS NULL ORDER BY id DESC LIMIT 1`, [boardId]);
  if (!w) return null;
  const files = await db.query('SELECT card_id, count(*)::int AS count FROM onboard_files WHERE card_id IN (SELECT card_id FROM onboard_requests WHERE welcome_id = $1) GROUP BY card_id', [w.id]);
  const steps = (await db.query(STEP_LIST, [w.id])).map(s => ({ ...s, done: isDone(s), files: files.find(f => f.card_id === s.cardId)?.count || 0 }));
  if (board.role === 'viewer') delete w.clientEmail;
  return { ...w, steps, ...(board.role !== 'viewer' && !w.finishedAt ? { link: await linkFor(w.id) } : {}) };
}

async function editOpen(user, id, fn, options) {
  return edit(user, await boardOf('welcome', id), 'editor', async (q, board) => {
    const [welcome] = await q('SELECT * FROM onboard_welcomes WHERE id = $1 AND finished_at IS NULL AND closed_at IS NULL', [id]);
    if (!welcome) throw new HttpError(409, 'This onboarding is already finished or closed.');
    return fn(q, board, welcome);
  }, options);
}

/** The client has the link from now on: by email, or because someone copied it. */
export async function sendWelcome(user, body) {
  const id = toId(body.id);
  const [welcome, boardName] = await editOpen(user, id, async (q, board, w) => {
    if (body.email && !w.client_email) throw new HttpError(422, 'Add your client\'s email address first.');
    if (!w.sent_at) {
      await q('UPDATE onboard_welcomes SET sent_at = now() WHERE id = $1', [id]);
      await q('UPDATE onboard_requests SET created_at = now() WHERE welcome_id = $1 AND answered_at IS NULL', [id]); // the wait starts here
      await log(q, board, user, 'client.sent', { to: w.client_name });
    }
    return [w, board.name];
  });
  if (!body.email) return { emailed: false };
  const emailed = await mayEmailClient(user, welcome.client_email) && await emailWelcome(welcome, user, boardName, null);
  if (!emailed) throw new HttpError(422, 'The email couldn\'t be sent. Copy the link and send it yourself.');
  await (await getDb()).query('UPDATE onboard_welcomes SET emailed_at = now() WHERE id = $1', [id]);
  return { emailed };
}

async function emailWelcome(w, from, project, left) {
  const link = await linkFor(w.id);
  const body = left
    ? `${from.name} still needs a few things from you for ${project}:\n\n${left.map(s => `- ${s.title}`).join('\n')}\n\nPick up where you left off:\n${link}\n\nTo stop these reminders, open the link and choose "Stop email reminders".`
    : `${w.intro ? `${w.intro}\n\n` : ''}${from.name} has put everything on one page. You can do it in any order, stop and come back later. You don't need an account:\n${link}\n\nIf you weren't expecting this, you can ignore this email.`;
  return sendEmail(w.client_email, left ? `Still needed for ${project}` : `${from.name}: getting started on ${project}`, `Hi ${w.client_name},\n\n${body}\n`, from.email);
}

/** Change the reminders, or start the project without waiting for the rest. */
export async function updateWelcome(user, id, body) {
  if (body.finish) {
    await editOpen(user, id, async (q, board, w) => {
      await q('UPDATE onboard_requests SET cancelled_at = now() WHERE welcome_id = $1 AND answered_at IS NULL', [id]);
      await finish(q, board, w, user);
    });
    return;
  }
  const { email, remindDays } = clientInput(body);
  await editOpen(user, id, async (q) => {
    await q('UPDATE onboard_welcomes SET client_email = $2, remind_days = $3 WHERE id = $1', [id, email, remindDays]);
  });
}

export async function closeWelcome(user, id) {
  await editOpen(user, id, async (q, board, w) => {
    await q('UPDATE onboard_requests SET cancelled_at = now() WHERE welcome_id = $1 AND answered_at IS NULL', [id]);
    await q('UPDATE onboard_welcomes SET closed_at = now() WHERE id = $1', [id]);
    await log(q, board, user, 'client.closed', { to: w.client_name });
  }, { evenLocked: true }); // it takes the free plan's one place
}

/** One more thing to ask for, after it's been set up. */
export async function addStep(user, body) {
  const s = stepInput(body);
  await editOpen(user, toId(body.id), async (q, board, w) => {
    const steps = await q(STEP_LIST, [w.id]);
    if (steps.length >= MAX_STEPS) throw new HttpError(422, `An onboarding can have up to ${MAX_STEPS} steps.`);
    if (s.kind === 'date' && steps.some(x => x.kind === 'date')) throw new HttpError(422, 'Ask for the start date only once.');
    await roomFor(q, board, 1);
    const cardId = await addCard(q, (await firstColumn(q, board)).id, s.title);
    await addRequest(q, user, w, cardId, s, (steps.at(-1)?.position ?? -1) + 1);
    await log(q, board, user, 'client.asked', { card: s.title, to: w.client_name }, cardId);
  });
}

/** After "ask for changes": the old answer stays on the card, and the client gets the step again. */
export async function askAgain(user, body) {
  const requestId = toId(body.requestId);
  await editOpen(user, toId(body.id), async (q, board, w) => {
    const [old] = await q(
      `UPDATE onboard_requests SET welcome_id = NULL WHERE id = $1 AND welcome_id = $2 AND decision = 'changes' RETURNING card_id, kind, message, position`, [requestId, w.id]);
    if (!old) throw new HttpError(409, 'That step isn\'t waiting for changes any more.');
    const card = await liveCard(q, old.card_id);
    await addRequest(q, user, w, card.id, old, old.position);
    await q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [card.id]);
    await log(q, board, user, 'client.asked', { card: card.title, to: w.client_name }, card.id);
  });
}

async function finish(q, board, w, user = null) {
  const steps = await q(STEP_LIST, [w.id]);
  const chosen = steps.find(s => s.kind === 'date' && s.answer)?.answer;
  const start = chosen && chosen > today() ? chosen : today();
  await q('UPDATE onboard_welcomes SET finished_at = now(), starts_on = $2::date WHERE id = $1', [w.id, start]);
  await q(
    `UPDATE cards k SET due_date = coalesce(k.due_date, $2::date + k.due_after), due_after = NULL, updated_at = ${NOW}
     FROM columns c WHERE c.id = k.column_id AND c.board_id = $1 AND k.due_after IS NOT NULL`, [board.id, start]);
  const who = user || { id: null };
  await log(q, board, who, 'client.onboarded', user ? { to: w.client_name, early: true } : { client: w.client_name });
  if (!user) await notify(q, board, who, [w.user_id, board.user_id], 'onboarded', { meta: { client: w.client_name, start } });
}

/* ─── What the client sees and does ─────────────────────── */

async function open(httpRequest, token) {
  if (await hit(`request:${clientIp(httpRequest)}`, 600) > 240) throw new HttpError(429, 'Too many requests. Please try again in a few minutes.');
  const id = await readLink('welcome', token);
  const [row] = id ? await (await getDb()).query(
    `SELECT w.*, to_char(w.starts_on, 'YYYY-MM-DD') AS start, b.name AS board_name, u.name AS from_name
     FROM onboard_welcomes w JOIN boards b ON b.id = w.board_id LEFT JOIN users u ON u.id = w.user_id WHERE w.id = $1`, [id]) : [];
  if (!row) throw new HttpError(404, 'This link isn\'t valid any more. Please ask for a new one.');
  if (row.closed_at) throw new HttpError(410, 'This page has been closed. There\'s nothing you need to do.');
  return row;
}

async function openStep(httpRequest, token, stepId) {
  const w = await open(httpRequest, token);
  if (w.finished_at) throw new HttpError(409, 'Everything\'s done, so this page can\'t be changed any more. Please get in touch directly.');
  const [row] = await (await getDb()).query(
    `SELECT r.*, k.title FROM onboard_requests r JOIN cards k ON k.id = r.card_id JOIN columns c ON c.id = k.column_id
     WHERE r.id = $1 AND r.welcome_id = $2 AND r.cancelled_at IS NULL AND k.archived_at IS NULL AND c.archived_at IS NULL`, [toId(stepId), w.id]);
  if (!row) throw new HttpError(410, 'That step isn\'t needed any more. Reload the page to see what\'s left.');
  if (row.kind === 'approval' && row.answered_at) throw new HttpError(409, 'You\'ve already replied to this one.');
  return { w, row };
}

export async function viewWelcome(httpRequest, body) {
  const w = await open(httpRequest, body.token);
  const db = await getDb();
  const steps = await db.query(STEP_LIST, [w.id]);
  const files = await db.query(
    `SELECT f.id, f.name, f.size, r.id AS step, f.request_id = r.id AS mine FROM onboard_files f JOIN onboard_requests r ON r.card_id = f.card_id
     WHERE r.welcome_id = $1 AND (f.request_id = r.id OR (r.share_files AND f.request_id IS NULL)) ORDER BY f.id`, [w.id]);
  return {
    from: w.from_name || 'Someone', to: w.client_name, project: w.board_name, intro: w.intro,
    finished: Boolean(w.finished_at), startsOn: w.start, reminders: Boolean(w.client_email && w.remind_days),
    steps: steps.map(({ cardId, position, ...s }) => ({
      ...s, done: isDone(s), files: files.filter(f => f.step === s.id).map(({ step: _, mine, ...f }) => ({ ...f, mine: Boolean(mine) })),
    })),
  };
}

export async function welcomeFile(httpRequest, body) {
  const w = await open(httpRequest, body.token);
  const [file] = await (await getDb()).query(
    `SELECT f.name, f.type, f.data FROM onboard_files f JOIN onboard_requests r ON r.card_id = f.card_id
     WHERE f.id = $1 AND r.welcome_id = $2 AND r.cancelled_at IS NULL AND (f.request_id = r.id OR (r.share_files AND f.request_id IS NULL))`, [toId(body.id), w.id]);
  if (!file) throw new HttpError(404, 'That file isn\'t available.');
  return fileResponse(file);
}

export async function welcomeUpload(httpRequest, file) {
  const { row } = await openStep(httpRequest, httpRequest.headers.get('x-request-token'), httpRequest.headers.get('x-step'));
  return saveUpload(row, file);
}

/** Returns whether that was the last step. */
export async function answerWelcome(httpRequest, body) {
  const { w, row } = await openStep(httpRequest, body.token, body.step);
  let reply;
  if (row.kind === 'date') {
    const day = dateOnly(body.answer, 'answer');
    if (!day) throw new HttpError(422, 'Choose a date.');
    if (day < addDays(today(), -1)) throw new HttpError(422, 'Choose a day that hasn\'t passed yet.');
    reply = { decision: null, answer: day };
  } else reply = checkAnswer(row, body);

  return editUnattended(w.board_id, async (q, board) => {
    const [still] = await q('SELECT * FROM onboard_welcomes WHERE id = $1 AND finished_at IS NULL AND closed_at IS NULL', [w.id]);
    if (!still) throw new HttpError(409, 'This page is already finished or closed.');
    await saveAnswer(q, board, row, reply, row.kind !== 'approval');
    const nobody = { id: null };
    if (!row.answered_at) {
      if (reply.decision !== 'changes') {
        const columns = await q('SELECT id FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY position, id', [board.id]);
        const card = await liveCard(q, row.card_id);
        const last = columns.at(-1).id;
        if (columns.length > 1 && card.columnId !== last) {
          await placeCard(q, board, nobody, card, last, 0);
          await runRules(q, board, nobody, 'moved', row.card_id, last);
        }
      }
      await runRules(q, board, nobody, 'answered', row.card_id);
    }
    const finished = (await q(STEP_LIST, [w.id])).every(isDone);
    if (finished) await finish(q, board, still);
    return { finished };
  });
}

export async function quietWelcome(httpRequest, body) {
  const w = await open(httpRequest, body.token);
  await (await getDb()).query('UPDATE onboard_welcomes SET remind_days = 0 WHERE id = $1', [w.id]);
}

/** Part of the daily job: nudge clients who've gone quiet, a few times at most. */
export async function remindClients(pause = () => null) {
  const db = await getDb();
  const due = await db.query(
    `SELECT w.*, b.name AS board_name, u.name AS from_name, u.email AS from_email
     FROM onboard_welcomes w JOIN boards b ON b.id = w.board_id JOIN users u ON u.id = w.user_id
     WHERE w.sent_at IS NOT NULL AND w.finished_at IS NULL AND w.closed_at IS NULL AND w.client_email IS NOT NULL
       AND w.remind_days > 0 AND w.reminders < ${MAX_REMINDERS} AND u.email NOT LIKE '%.invalid'
       AND greatest(w.sent_at, w.emailed_at, (SELECT max(r.answered_at) FROM onboard_requests r WHERE r.welcome_id = w.id)) < now() - make_interval(days => w.remind_days) + interval '1 hour'
     ORDER BY w.id LIMIT 60`);
  for (const w of due) {
    const left = (await db.query(STEP_LIST, [w.id])).filter(s => !s.answeredAt);
    if (!left.length) continue; // it's our turn, not theirs
    if (await emailWelcome(w, { name: w.from_name, email: w.from_email }, w.board_name, left)) {
      await db.query('UPDATE onboard_welcomes SET emailed_at = now(), reminders = reminders + 1 WHERE id = $1', [w.id]);
    }
    await pause();
  }
}
