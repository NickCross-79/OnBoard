/* Waiting on a client. A card can ask someone without an account for an
   answer, an approval or a file. They get a private link, and the card counts
   the days until they reply. */

import { getDb, hit } from './db.js';
import { HttpError, clientIp } from './http.js';
import { NOW, iso, toId, text, edit, editUnattended, boardOf, log, notify } from './core.js';
import { cleanEmail, linkToken, readLink } from './auth.js';
import { sendEmail, emailConfigured, siteUrl } from './email.js';
import { runRules } from './rules.js';
import { fileResponse, storeFile } from './files.js';

const KINDS = ['question', 'approval', 'files'];
const MAX_OPEN = 10;
const MAX_FILES = 10;
const utc = col => iso(`${col} AT TIME ZONE 'utc'`);
const linkFor = async id => `${siteUrl()}/request#${await linkToken('request', id)}`;
const touch = (q, cardId) => q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [cardId]);

export async function listRequests(query, cardId, withLinks) {
  const rows = await query(
    `SELECT r.id, r.kind, r.message, r.client_name AS "clientName", r.client_email AS "clientEmail", ${utc('r.created_at')} AS at,
       ${utc('r.answered_at')} AS "answeredAt", r.decision, r.answer, r.cancelled_at IS NOT NULL AS cancelled,
       r.welcome_id IS NOT NULL AS onboarding, EXISTS (SELECT 1 FROM onboard_welcomes w WHERE w.id = r.welcome_id AND w.sent_at IS NULL) AS unsent
     FROM onboard_requests r WHERE r.card_id = $1 ORDER BY r.id DESC`, [cardId],
  );
  return Promise.all(rows.map(async r => (withLinks && !r.onboarding && !r.answeredAt && !r.cancelled ? { ...r, link: await linkFor(r.id) } : r)));
}

/** These go to people who haven't signed up, so keep a tight limit. */
export const mayEmailClient = async (user, email) => Boolean(emailConfigured() && email && !user.sample)
  && await hit(`client-email:${user.id}`, 86400) <= 20 && await hit(`client-email:${email}`, 86400) <= 5;

async function emailClient(user, request) {
  if (!await mayEmailClient(user, request.client_email)) return false;
  return sendEmail(request.client_email, `${user.name} is waiting for your reply`,
    `Hi ${request.client_name},\n\n${user.name} asked:\n\n${request.message}\n\nReply here. You don't need an account:\n${await linkFor(request.id)}\n\nIf you weren't expecting this, you can ignore this email.\n`);
}

export async function askClient(user, body, liveCard) {
  const cardId = toId(body.cardId);
  if (!KINDS.includes(body.kind)) throw new HttpError(422, 'Choose what you need from them.', { kind: 'Choose what you need from them.' });
  const clientName = text(body.clientName, 100, 'clientName', 'Enter your client\'s name.');
  const message = text(body.message, 2000, 'message', 'Write what you need from them.');
  const email = body.clientEmail ? cleanEmail(body.clientEmail) : null;
  if (body.clientEmail && !email) throw new HttpError(422, 'Enter a valid email address.', { clientEmail: 'Enter a valid email address.' });
  const request = await edit(user, await boardOf('card', cardId), 'editor', async (q, board) => {
    const card = await liveCard(q, cardId);
    const [{ count }] = await q(
      'SELECT count(*)::int AS count FROM onboard_requests WHERE card_id = $1 AND answered_at IS NULL AND cancelled_at IS NULL', [cardId]);
    if (count >= MAX_OPEN) throw new HttpError(422, 'This card already has a lot of open requests. Close some first.');
    const [row] = await q(
      `INSERT INTO onboard_requests (card_id, user_id, kind, message, client_name, client_email, share_files)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, message, client_name, client_email`,
      [cardId, user.id, body.kind, message, clientName, email, Boolean(body.shareFiles)],
    );
    await touch(q, cardId);
    await log(q, board, user, 'client.asked', { card: card.title, to: clientName }, cardId);
    return row;
  });
  return { id: request.id, link: await linkFor(request.id), emailed: await emailClient(user, request) };
}

/** Send the same link again, for clients who've gone quiet. */
export async function remindClient(user, id) {
  const db = await getDb();
  await edit(user, await boardOf('request', id), 'editor', async () => {});
  const [row] = await db.query(
    'SELECT id, message, client_name, client_email FROM onboard_requests WHERE id = $1 AND answered_at IS NULL AND cancelled_at IS NULL', [id]);
  if (!row) throw new HttpError(409, 'They\'ve already replied, or the request was closed.');
  if (!await emailClient(user, row)) throw new HttpError(422, 'The email couldn\'t be sent. Copy the link and send it yourself.');
}

export async function cancelRequest(user, id) {
  await edit(user, await boardOf('request', id), 'editor', async (q, board) => {
    const [row] = await q(
      `UPDATE onboard_requests SET cancelled_at = now() WHERE id = $1 AND answered_at IS NULL AND cancelled_at IS NULL
       RETURNING card_id, client_name, (SELECT title FROM cards WHERE id = card_id) AS title`, [id]);
    if (!row) throw new HttpError(409, 'They\'ve already replied, or the request was closed.');
    await touch(q, row.card_id);
    await log(q, board, user, 'client.cancelled', { card: row.title, to: row.client_name }, row.card_id);
  });
}

/* ─── What the client sees and does ─────────────────────── */

async function open(httpRequest, token) {
  if (await hit(`request:${clientIp(httpRequest)}`, 600) > 120) throw new HttpError(429, 'Too many requests. Please try again in a few minutes.');
  const id = await readLink('request', token);
  const [row] = id ? await (await getDb()).query(
    `SELECT r.*, k.title, u.name AS from_name, (k.archived_at IS NOT NULL OR c.archived_at IS NOT NULL) AS archived
     FROM onboard_requests r JOIN cards k ON k.id = r.card_id JOIN columns c ON c.id = k.column_id
       LEFT JOIN users u ON u.id = r.user_id WHERE r.id = $1 AND r.welcome_id IS NULL`, [id]) : [];
  if (!row) throw new HttpError(404, 'This link isn\'t valid any more. Please ask for a new one.');
  return row;
}

const stillOpen = (row) => {
  if (row.answered_at) throw new HttpError(409, 'You\'ve already replied. Thank you!');
  if (row.cancelled_at || row.archived) throw new HttpError(410, 'This request has been closed. There\'s nothing you need to do.');
};

export async function viewRequest(httpRequest, body) {
  const row = await open(httpRequest, body.token);
  const db = await getDb();
  const files = await db.query(
    'SELECT id, name, size, request_id = $2 AS mine FROM onboard_files WHERE card_id = $1 AND (request_id = $2 OR $3) ORDER BY id',
    [row.card_id, row.id, row.share_files]);
  return {
    kind: row.kind, message: row.message, title: row.title, from: row.from_name || 'Someone', to: row.client_name,
    closed: Boolean(row.cancelled_at || row.archived), answered: Boolean(row.answered_at), decision: row.decision, answer: row.answer,
    files: files.map(({ mine, ...f }) => ({ ...f, mine: Boolean(mine) })),
  };
}

export async function clientFile(httpRequest, body) {
  const row = await open(httpRequest, body.token);
  const [file] = await (await getDb()).query(
    'SELECT name, type, data FROM onboard_files WHERE id = $1 AND card_id = $2 AND (request_id = $3 OR $4)',
    [toId(body.id), row.card_id, row.id, row.share_files && !row.cancelled_at]);
  if (!file) throw new HttpError(404, 'That file isn\'t available.');
  return fileResponse(file);
}

export async function clientUpload(httpRequest, file) {
  const row = await open(httpRequest, httpRequest.headers.get('x-request-token'));
  stillOpen(row);
  return saveUpload(row, file);
}

export async function saveUpload(row, file) {
  return editUnattended(await boardOf('request', row.id), async (q, board) => {
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_files WHERE request_id = $1', [row.id]);
    if (count >= MAX_FILES) throw new HttpError(422, `You can send up to ${MAX_FILES} files.`);
    const saved = await storeFile(q, board, row.card_id, file, { requestId: row.id });
    await touch(q, row.card_id);
    return saved;
  });
}

export async function answerRequest(httpRequest, body) {
  const row = await open(httpRequest, body.token);
  stillOpen(row);
  const reply = checkAnswer(row, body);
  await editUnattended(await boardOf('request', row.id), async (q, board) => {
    await saveAnswer(q, board, row, reply);
    await runRules(q, board, { id: null }, 'answered', row.card_id);
  });
}

export function checkAnswer(row, body) {
  const approval = row.kind === 'approval';
  const decision = approval && ['approved', 'changes'].includes(body.decision) ? body.decision : null;
  if (approval && !decision) throw new HttpError(422, 'Choose whether you approve.');
  const needed = row.kind === 'question' ? 'Write your answer first.' : decision === 'changes' ? 'Write what you\'d like changed.' : null;
  const answer = text(body.answer, 4000, 'answer', needed);
  return { decision, answer };
}

/** `again` lets someone replace an answer they've already sent. */
export async function saveAnswer(q, board, row, { decision, answer }, again = false) {
  if (row.kind === 'files' && !answer) {
    const sent = await q('SELECT 1 FROM onboard_files WHERE request_id = $1 LIMIT 1', [row.id]);
    if (!sent.length) throw new HttpError(422, 'Add a file first.');
  }
  const saved = await q(
    `UPDATE onboard_requests SET answered_at = coalesce(answered_at, now()), decision = $2, answer = $3
     WHERE id = $1 AND (answered_at IS NULL OR $4) AND cancelled_at IS NULL RETURNING id`, [row.id, decision, answer, again]);
  if (!saved.length) throw new HttpError(409, 'This has already been answered or closed.');
  await touch(q, row.card_id);
  const nobody = { id: null };
  await log(q, board, nobody, 'client.answered', { card: row.title, client: row.client_name, decision }, row.card_id);
  const [card] = await q('SELECT assignee_id FROM cards WHERE id = $1', [row.card_id]);
  await notify(q, board, nobody, [row.user_id, card.assignee_id], 'answered', { cardId: row.card_id, meta: { client: row.client_name, decision, answer: answer?.slice(0, 200) } });
}
