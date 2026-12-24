/* Files on cards. Kept in the database, so there's no storage service to set
   up. That's why they're capped: 4 MB each (Vercel's own limit is 4.5 MB per
   request), and a total for all of one person's boards that depends on their plan
   (see billing.js). */

import { HttpError } from './http.js';
import { getDb } from './db.js';
import { isSample } from './auth.js';
import { storageLimit } from './billing.js';
import { iso, access, edit, boardOf, log } from './core.js';

const MAX_FILE = 4 * 1024 * 1024;
const MAX_PER_CARD = 50;
const SHOWN = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']; // everything else is a download

export async function readFile(request) {
  if (Number(request.headers.get('content-length')) > MAX_FILE) throw new HttpError(413, 'Files can be up to 4 MB.');
  const data = Buffer.from(await request.arrayBuffer());
  if (!data.length) throw new HttpError(422, 'That file is empty.');
  if (data.length > MAX_FILE) throw new HttpError(413, 'Files can be up to 4 MB.');
  let name = 'file';
  try { name = decodeURIComponent(request.headers.get('x-file-name') || 'file'); } catch { /* keep the default */ }
  // No folders or control characters in names.
  name = name.replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 200) || 'file';
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return { name, type: /^[\w.+-]+\/[\w.+-]+$/.test(type) && type.length <= 100 ? type : 'application/octet-stream', data };
}

/** Save a file inside an edit. */
export async function storeFile(q, board, cardId, file, { userId = null, requestId = null } = {}) {
  const [owner] = await q('SELECT email FROM users WHERE id = $1', [board.user_id]);
  if (isSample(owner.email)) throw new HttpError(403, 'Files are turned off in the sample project.');
  const [{ total, count }] = await q(
    `SELECT coalesce(sum(f.size), 0)::bigint AS total, (count(*) FILTER (WHERE f.card_id = $2))::int AS count
     FROM onboard_files f JOIN cards k ON k.id = f.card_id JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id
     WHERE b.user_id = $1`, [board.user_id, cardId],
  );
  if (count >= MAX_PER_CARD) throw new HttpError(422, `A card can have up to ${MAX_PER_CARD} files.`);
  if (Number(total) + file.data.length > await storageLimit(q, board.user_id)) {
    throw new HttpError(422, requestId ? 'There\'s no room left for files here. Please send this one another way.' : 'There\'s no room left for files. Delete some first.');
  }
  const [saved] = await q(
    'INSERT INTO onboard_files (card_id, user_id, request_id, name, type, size, data) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, type, size',
    [cardId, userId, requestId, file.name, file.type, file.data.length, file.data],
  );
  return saved;
}

export const listFiles = (query, cardId) => query(
  `SELECT f.id, f.name, f.type, f.size, ${iso('f.at AT TIME ZONE \'utc\'')} AS at, f.user_id AS "userId",
     coalesce(u.name, r.client_name) AS "userName"
   FROM onboard_files f LEFT JOIN users u ON u.id = f.user_id LEFT JOIN onboard_requests r ON r.id = f.request_id
   WHERE f.card_id = $1 ORDER BY f.id`, [cardId],
);

export function fileResponse(file) {
  const shown = SHOWN.includes(file.type);
  return new Response(file.data, {
    headers: {
      'content-type': shown ? file.type : 'application/octet-stream',
      'content-disposition': `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'default-src \'none\'; sandbox',
      'cache-control': 'private, max-age=3600',
    },
  });
}

export async function addFile(user, cardId, file, { liveCard, touch }) {
  return edit(user, await boardOf('card', cardId), 'editor', async (q, board) => {
    const card = await liveCard(q, cardId);
    const saved = await storeFile(q, board, cardId, file, { userId: user.id });
    await touch(q, cardId);
    await log(q, board, user, 'file.added', { card: card.title, file: file.name }, cardId);
    return saved;
  });
}

export async function getFile(user, id) {
  const db = await getDb();
  await access(db.query, user, await boardOf('file', id));
  const [file] = await db.query('SELECT name, type, data FROM onboard_files WHERE id = $1', [id]);
  return fileResponse(file);
}

export async function deleteFile(user, id, { liveCard, touch }) {
  await edit(user, await boardOf('file', id), 'editor', async (q, board) => {
    const [file] = await q('SELECT card_id, name FROM onboard_files WHERE id = $1', [id]);
    if (!file) throw new HttpError(404, 'That file has been deleted.');
    const card = await liveCard(q, file.card_id);
    await q('DELETE FROM onboard_files WHERE id = $1', [id]);
    await touch(q, card.id);
    await log(q, board, user, 'file.deleted', { card: card.title, file: file.name }, card.id);
  });
}
