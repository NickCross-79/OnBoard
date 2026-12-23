/* Things that span boards: the inbox and search. */

import { getDb } from './db.js';
import { iso, MINE, toId } from './core.js';

const FROM = 'FROM onboard_notifications n JOIN boards b ON b.id = n.board_id';

export async function unreadCount(user) {
  const [row] = await (await getDb()).query(`SELECT count(*)::int AS count ${FROM} WHERE n.user_id = $1 AND n.read_at IS NULL AND ${MINE}`, [user.id]);
  return row.count;
}

export async function listInbox(user) {
  const [items, unread] = await Promise.all([
    (await getDb()).query(
      `SELECT n.id, n.kind, n.meta, ${iso('n.created_at AT TIME ZONE \'utc\'')} AS at, n.read_at IS NULL AS unread,
         b.id AS "boardId", b.name AS "boardName", k.id AS "cardId", k.title AS "cardTitle",
         coalesce(u.id, 0) AS "userId", coalesce(u.name, n.meta->>'client', 'OnBoard') AS "userName", left(m.body, 200) AS excerpt
       ${FROM} LEFT JOIN users u ON u.id = n.actor_id LEFT JOIN cards k ON k.id = n.card_id LEFT JOIN onboard_comments m ON m.id = n.comment_id
       WHERE n.user_id = $1 AND ${MINE} ORDER BY n.id DESC LIMIT 100`, [user.id]),
    unreadCount(user),
  ]);
  return { items, unread };
}

/** Mark one, everything about a card, or everything. Returns how many are still unread. */
export async function markRead(user, body) {
  const [filter, params] = body.id ? ['AND id = $2', [toId(body.id)]] : body.cardId ? ['AND card_id = $2', [toId(body.cardId)]] : ['', []];
  if (filter || body.all === true) {
    await (await getDb()).query(`UPDATE onboard_notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL ${filter}`, [user.id, ...params]);
  }
  return unreadCount(user);
}

/** Cards by title, description, label or comment, and boards by name. Every word has to appear. */
export async function search(user, query) {
  const words = String(query || '').trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return { cards: [], boards: [] };
  const params = [user.id, ...words.map(w => `%${w.replace(/[\\%_]/g, '\\$&')}%`)];
  const every = fn => words.map((_, i) => `(${fn(`$${i + 2}`)})`).join(' AND ');
  const db = await getDb();
  const [cards, boards] = await Promise.all([
    db.query(
      `SELECT k.id, k.title, c.name AS "columnName", b.id AS "boardId", b.name AS "boardName"
       FROM cards k JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id
       WHERE ${MINE} AND k.archived_at IS NULL AND c.archived_at IS NULL AND ${every(p => `k.title ILIKE ${p} OR k.description ILIKE ${p}
         OR EXISTS (SELECT 1 FROM onboard_comments m WHERE m.card_id = k.id AND m.body ILIKE ${p})
         OR EXISTS (SELECT 1 FROM onboard_card_labels x JOIN onboard_labels l ON l.id = x.label_id WHERE x.card_id = k.id AND l.name ILIKE ${p})`)}
       ORDER BY (${every(p => `k.title ILIKE ${p}`)}) DESC, k.updated_at DESC NULLS LAST, k.id DESC LIMIT 20`, params),
    db.query(`SELECT b.id, b.name FROM boards b WHERE ${MINE} AND ${every(p => `b.name ILIKE ${p}`)} ORDER BY lower(b.name) LIMIT 5`, params),
  ]);
  return { cards, boards };
}
