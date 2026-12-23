/* What's on and around a card: checklist, comments, labels and the archive. */

import { getDb } from './db.js';
import { HttpError } from './http.js';
import { NOW, iso, toId, text, access, edit, boardOf, log, notify } from './core.js';
import { listFiles } from './files.js';
import { listRequests } from './requests.js';
import { listTime } from './connect.js';
import { runRules } from './rules.js';
import { ACTIVITY_FIELDS, describe, liveCard } from './boards.js';

const MAX_ITEMS = 100;
const MAX_COMMENTS = 1000;
const MAX_LABELS = 30;
const COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];
const utc = col => iso(`${col} AT TIME ZONE 'utc'`);

/** Lets open boards know there's something new on the card. */
export const touch = (q, cardId) => q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [cardId]);

const membersOf = (q, board) => q(
  'SELECT id, name FROM users WHERE id = $2 OR id IN (SELECT user_id FROM board_members WHERE board_id = $1)', [board.id, board.user_id],
);

/**
 * Who a comment mentions: "@Full Name", or "@First" when only one person on
 * the board has that first name. Returns [{ id, name: the words after the @ }].
 */
export function mentionsIn(body, members) {
  const first = m => m.name.split(' ')[0];
  const names = members.flatMap(m => [
    { id: m.id, name: m.name },
    ...(members.filter(o => first(o).toLowerCase() === first(m).toLowerCase()).length === 1 ? [{ id: m.id, name: first(m) }] : []),
  ]).sort((a, z) => z.name.length - a.name.length);
  const found = new Map();
  const lower = body.toLowerCase();
  for (let at = lower.indexOf('@'); at !== -1; at = lower.indexOf('@', at + 1)) {
    if (at && /[\p{L}\p{N}]/u.test(body[at - 1])) continue; // an email address
    const rest = lower.slice(at + 1);
    const fits = names.filter(n => rest.startsWith(n.name.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(rest.slice(n.name.length)));
    // Two people can share a full name; both hear about it.
    for (const n of fits.filter(f => f.name.length === fits[0].name.length)) found.set(n.id, n);
  }
  return [...found.values()];
}

export async function getCard(user, id) {
  const db = await getDb();
  const board = await access(db.query, user, await boardOf('card', id));
  const [checklist, comments, activity, members, dates, files, requests, time] = await Promise.all([
    db.query('SELECT id, text, done FROM onboard_checklist WHERE card_id = $1 ORDER BY id', [id]),
    db.query(
      `SELECT m.id, m.body, m.user_id AS "userId", u.name AS "userName", ${utc('m.created_at')} AS at, m.edited_at IS NOT NULL AS edited
       FROM onboard_comments m LEFT JOIN users u ON u.id = m.user_id WHERE m.card_id = $1 ORDER BY m.id`, [id]),
    db.query(
      `SELECT ${ACTIVITY_FIELDS} FROM card_activity a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.card_id = $1 AND a.action <> 'comment.added' ORDER BY a.id DESC LIMIT 100`, [id]),
    membersOf(db.query, board),
    db.query(
      `SELECT d.id, to_char(d.from_date, 'YYYY-MM-DD') AS "from", to_char(d.to_date, 'YYYY-MM-DD') AS "to", d.reason, d.note,
         ${utc('d.at')} AS at, d.user_id AS "userId", u.name AS "userName"
       FROM onboard_date_changes d LEFT JOIN users u ON u.id = d.user_id WHERE d.card_id = $1 ORDER BY d.id DESC`, [id]),
    listFiles(db.query, id),
    listRequests(db.query, id, board.role !== 'viewer'),
    listTime(db.query, id),
  ]);
  return {
    checklist,
    comments: comments.map(c => ({ ...c, mentions: mentionsIn(c.body, members).map(m => m.name) })),
    activity: activity.map(describe),
    dates,
    files,
    requests,
    time,
  };
}

/* ─── Checklist ─────────────────────────────────────────── */

export async function addItem(user, body) {
  const cardId = toId(body.cardId);
  const words = text(body.text, 200, 'text', 'Write what needs doing.');
  return edit(user, await boardOf('card', cardId), 'editor', async (q) => {
    await liveCard(q, cardId);
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_checklist WHERE card_id = $1', [cardId]);
    if (count >= MAX_ITEMS) throw new HttpError(422, `A checklist can have up to ${MAX_ITEMS} items.`);
    const [item] = await q('INSERT INTO onboard_checklist (card_id, text) VALUES ($1, $2) RETURNING id, text, done', [cardId, words]);
    await touch(q, cardId);
    return item;
  });
}

async function changeItem(user, id, fn) {
  await edit(user, await boardOf('item', id), 'editor', async (q, board) => {
    const [item] = await q('SELECT id, card_id, text, done FROM onboard_checklist WHERE id = $1', [id]);
    if (!item) throw new HttpError(404, 'That checklist item has been deleted.');
    const card = await liveCard(q, item.card_id);
    await fn(q, item, card, board);
    await touch(q, card.id);
  });
}

export async function updateItem(user, id, body) {
  await changeItem(user, id, async (q, item, card, board) => {
    const words = body.text === undefined ? item.text : text(body.text, 200, 'text', 'Write what needs doing.');
    const done = typeof body.done === 'boolean' ? body.done : item.done;
    await q('UPDATE onboard_checklist SET text = $2, done = $3 WHERE id = $1', [id, words, done]);
    if (!done || item.done) return;
    await log(q, board, user, 'check.done', { card: card.title, item: words }, card.id);
    const left = await q('SELECT 1 FROM onboard_checklist WHERE card_id = $1 AND NOT done LIMIT 1', [card.id]);
    if (!left.length) await runRules(q, board, user, 'checked', card.id);
  });
}

export async function deleteItem(user, id) {
  await changeItem(user, id, q => q('DELETE FROM onboard_checklist WHERE id = $1', [id]));
}

/* ─── Comments ──────────────────────────────────────────── */

const commentText = body => text(body.body, 4000, 'body', 'Write a comment first.');

export async function addComment(user, body) {
  const cardId = toId(body.cardId);
  const words = commentText(body);
  return edit(user, await boardOf('card', cardId), 'editor', async (q, board) => {
    const card = await liveCard(q, cardId);
    const earlier = await q('SELECT user_id FROM onboard_comments WHERE card_id = $1', [cardId]);
    if (earlier.length >= MAX_COMMENTS) throw new HttpError(422, `A card can have up to ${MAX_COMMENTS} comments.`);
    const [comment] = await q('INSERT INTO onboard_comments (card_id, user_id, body) VALUES ($1, $2, $3) RETURNING id', [cardId, user.id, words]);
    await touch(q, cardId);
    await log(q, board, user, 'comment.added', { card: card.title }, cardId);

    const mentioned = mentionsIn(words, await membersOf(q, board)).map(m => m.id);
    const following = [card.assigneeId, ...card.helperIds, ...earlier.map(c => c.user_id)].filter(id => !mentioned.includes(id));
    await notify(q, board, user, mentioned, 'mention', { cardId, commentId: comment.id });
    await notify(q, board, user, following, 'comment', { cardId, commentId: comment.id });
    return comment;
  });
}

async function findComment(q, id) {
  const [comment] = await q('SELECT id, card_id, user_id, body FROM onboard_comments WHERE id = $1', [id]);
  if (!comment) throw new HttpError(404, 'That comment has been deleted.');
  return comment;
}

export async function updateComment(user, id, body) {
  const words = commentText(body);
  await edit(user, await boardOf('comment', id), 'editor', async (q, board) => {
    const comment = await findComment(q, id);
    if (comment.user_id !== user.id) throw new HttpError(403, 'You can only edit your own comments.');
    await liveCard(q, comment.card_id);
    if (words === comment.body) return;
    await q('UPDATE onboard_comments SET body = $2, edited_at = now() WHERE id = $1', [id, words]);
    await touch(q, comment.card_id);
    const members = await membersOf(q, board);
    const before = mentionsIn(comment.body, members).map(m => m.id);
    const added = mentionsIn(words, members).map(m => m.id).filter(m => !before.includes(m));
    await notify(q, board, user, added, 'mention', { cardId: comment.card_id, commentId: id });
  });
}

/** Your own comments, or anyone's on a board you own. */
export async function deleteComment(user, id) {
  await edit(user, await boardOf('comment', id), 'editor', async (q, board) => {
    const comment = await findComment(q, id);
    if (comment.user_id !== user.id && board.role !== 'owner') throw new HttpError(403, 'You can only delete your own comments.');
    await q('DELETE FROM onboard_comments WHERE id = $1', [id]);
    await touch(q, comment.card_id);
  });
}

/* ─── Labels ────────────────────────────────────────────── */

async function labelInput(q, board, body, id = 0) {
  const name = text(body.name, 40, 'name', 'Give the label a name.');
  const color = COLORS.includes(body.color) ? body.color : 'gray';
  const taken = await q('SELECT 1 FROM onboard_labels WHERE board_id = $1 AND lower(name) = lower($2) AND id <> $3', [board.id, name, id]);
  if (taken.length) throw new HttpError(422, 'There\'s already a label with that name.', { name: 'There\'s already a label with that name.' });
  return [name, color];
}

export async function createLabel(user, body) {
  return edit(user, toId(body.boardId), 'editor', async (q, board) => {
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_labels WHERE board_id = $1', [board.id]);
    if (count >= MAX_LABELS) throw new HttpError(422, `A board can have up to ${MAX_LABELS} labels.`);
    const [label] = await q(
      'INSERT INTO onboard_labels (board_id, name, color) VALUES ($1, $2, $3) RETURNING id, name, color',
      [board.id, ...await labelInput(q, board, body)],
    );
    return label;
  });
}

export async function updateLabel(user, id, body) {
  await edit(user, await boardOf('label', id), 'editor', async (q, board) => {
    await q('UPDATE onboard_labels SET name = $2, color = $3 WHERE id = $1', [id, ...await labelInput(q, board, body, id)]);
  });
}

export async function deleteLabel(user, id) {
  await edit(user, await boardOf('label', id), 'editor', q => q('DELETE FROM onboard_labels WHERE id = $1', [id]));
}

/* ─── Archive ───────────────────────────────────────────── */

export async function listArchive(user, boardId) {
  const db = await getDb();
  await access(db.query, user, boardId);
  const [columns, cards] = await Promise.all([
    db.query(
      `SELECT c.id, c.name, ${utc('c.archived_at')} AS at,
         (SELECT count(*) FROM cards k WHERE k.column_id = c.id)::int AS "cardCount"
       FROM columns c WHERE c.board_id = $1 AND c.archived_at IS NOT NULL ORDER BY c.archived_at DESC`, [boardId]),
    db.query(
      `SELECT k.id, k.title, c.name AS "columnName", ${utc('k.archived_at')} AS at
       FROM cards k JOIN columns c ON c.id = k.column_id
       WHERE c.board_id = $1 AND k.archived_at IS NOT NULL ORDER BY k.archived_at DESC`, [boardId]),
  ]);
  return { columns, cards };
}

export async function setArchived(user, body) {
  const kind = body.cardId ? 'card' : 'column';
  const id = toId(body.cardId || body.columnId);
  const archive = Boolean(body.archived);
  await edit(user, await boardOf(kind, id), 'editor', (q, board) => (
    kind === 'card' ? archiveCard(q, board, user, id, archive) : archiveColumn(q, board, user, id, archive)));
}

async function archiveColumn(q, board, user, id, archive) {
  const [column] = await q('SELECT name, archived_at IS NOT NULL AS archived FROM columns WHERE id = $1', [id]);
  if (!column) throw new HttpError(404, 'That column has been deleted.');
  if (column.archived === archive) return;
  await q(
    `UPDATE columns SET archived_at = ${archive ? 'now()' : 'NULL'}, updated_at = ${NOW}
       ${archive ? '' : ', position = (SELECT max(position) + 1 FROM columns WHERE board_id = $2)'}
     WHERE id = $1 AND board_id = $2`, [id, board.id],
  );
  await log(q, board, user, archive ? 'column.archived' : 'column.restored', { column: column.name });
}

async function archiveCard(q, board, user, id, archive) {
  const [card] = await q('SELECT title, column_id, archived_at IS NOT NULL AS archived FROM cards WHERE id = $1', [id]);
  if (!card) throw new HttpError(404, 'That card has been deleted.');
  if (card.archived === archive) return;
  if (archive) {
    await q(`UPDATE cards SET archived_at = now(), updated_at = ${NOW} WHERE id = $1`, [id]);
    await log(q, board, user, 'card.archived', { card: card.title }, id);
    return;
  }
  // Back to the end of its column, or the first one if that's been archived.
  const [column] = await q(
    'SELECT id, name FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY id = $2 DESC, position LIMIT 1', [board.id, card.column_id],
  );
  if (!column) throw new HttpError(422, 'Add a column first, so the card has somewhere to go.');
  await q(
    `UPDATE cards SET archived_at = NULL, column_id = $2, updated_at = ${NOW},
       position = (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = $2) WHERE id = $1`, [id, column.id],
  );
  await log(q, board, user, 'card.restored', { card: card.title, column: column.name }, id);
}
