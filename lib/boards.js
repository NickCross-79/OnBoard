/* ═══════════════════════════════════════════════════════════
   Boards, columns, cards and members

   Roles: owner (everything), editor (columns, cards and board details),
   viewer (read only). A board looks like it doesn't exist to anyone
   who isn't on it.
   ═══════════════════════════════════════════════════════════ */

import { createHash } from 'node:crypto';
import { getDb } from './db.js';
import { HttpError } from './http.js';
import { cleanEmail } from './auth.js';

const NOW = '(now() AT TIME ZONE \'utc\')';
const iso = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const ONLINE_SECONDS = 25;
const MAX_COLUMNS = 30;
const MAX_CARDS = 1000;

/* ─── Input ─────────────────────────────────────────────── */

export function toId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, 'Not found.');
  return id;
}

function text(value, max, field, message) {
  const out = typeof value === 'string' ? value.trim() : '';
  if (message && !out) throw new HttpError(422, message, { [field]: message });
  if (out.length > max) {
    const long = `Please keep this to ${max} characters.`;
    throw new HttpError(422, long, { [field]: long });
  }
  return out || null;
}

function dateOnly(value) {
  if (!value) return null;
  const ok = typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  if (!ok) throw new HttpError(422, 'Enter a valid date.', { dueDate: 'Enter a valid date.' });
  return value;
}

/* ─── Access ────────────────────────────────────────────── */

const RANK = { viewer: 1, editor: 2, owner: 3 };

/** The user's role on a board. Throws unless it's at least `needed`. */
async function access(q, user, boardId, needed = 'viewer', lock = false) {
  const [board] = await q(
    `SELECT b.id, b.user_id, b.name, b.description,
       CASE WHEN b.user_id = $2 THEN 'owner'
            ELSE (SELECT m.role FROM board_members m WHERE m.board_id = b.id AND m.user_id = $2) END AS role
     FROM boards b WHERE b.id = $1${lock ? ' FOR UPDATE OF b' : ''}`,
    [boardId, user.id],
  );
  if (!board?.role) throw new HttpError(404, 'That board doesn\'t exist, or you\'re not on it.');
  if ((RANK[board.role] || 0) < RANK[needed]) {
    throw new HttpError(403, needed === 'owner' ? 'Only the board owner can do that.' : 'You have view-only access to this board.');
  }
  return board;
}

/** Run `fn` in a transaction that holds the board, so two edits can't interleave. */
async function edit(user, boardId, needed, fn) {
  return (await getDb()).tx(async (q) => {
    const board = await access(q, user, boardId, needed, true);
    return fn(q, board);
  });
}

async function boardOf(table, id) {
  const sql = table === 'cards'
    ? 'SELECT c.board_id FROM cards k JOIN columns c ON c.id = k.column_id WHERE k.id = $1'
    : 'SELECT board_id FROM columns WHERE id = $1';
  const [row] = await (await getDb()).query(sql, [id]);
  if (!row) throw new HttpError(404, table === 'cards' ? 'That card has been deleted.' : 'That column has been deleted.');
  return row.board_id;
}

async function log(q, board, user, action, meta = {}, cardId = null) {
  await q(
    `INSERT INTO card_activity (board_id, card_id, user_id, action, meta, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::json, ${NOW}, ${NOW})`,
    [board.id, cardId, user.id, action, JSON.stringify(meta)],
  );
}

/* ─── Activity ──────────────────────────────────────────── */

const ACTIVITY_FIELDS = `a.id, a.action, a.meta, ${iso('a.created_at')} AS at, a.user_id AS "userId", u.name AS "userName"`;

function describe(a) {
  const m = (typeof a.meta === 'string' ? JSON.parse(a.meta) : a.meta) || {};
  const card = `“${m.card || 'a card'}”`;
  const what = {
    'card.created': () => `added ${card} to ${m.column || 'a column'}`,
    'card.updated': () => `updated ${card}`,
    'card.moved': () => (m.from === m.to ? `reordered ${card} in ${m.to}` : `moved ${card} from ${m.from} to ${m.to}`),
    'card.deleted': () => `deleted ${card}`,
    'column.created': () => `added the column ${m.column}`,
    'column.updated': () => `renamed a column to ${m.column}`,
    'column.deleted': () => `deleted the column ${m.column}`,
    'member.added': () => `added ${m.member} as ${m.role === 'editor' ? 'an editor' : 'a viewer'}`,
    'member.updated': () => `made ${m.member} ${m.role === 'editor' ? 'an editor' : 'a viewer'}`,
    'member.removed': () => `removed ${m.member} from the board`,
    'member.left': () => 'left the board',
  }[a.action];
  const { meta, ...rest } = a;
  return { ...rest, text: what ? what() : a.action };
}

/** Recent activity on every board the user is on. */
export async function recentActivity(user) {
  const rows = await (await getDb()).query(
    `SELECT ${ACTIVITY_FIELDS}, b.id AS "boardId", b.name AS "boardName"
     FROM card_activity a JOIN users u ON u.id = a.user_id JOIN boards b ON b.id = a.board_id
     WHERE b.user_id = $1 OR EXISTS (SELECT 1 FROM board_members m WHERE m.board_id = b.id AND m.user_id = $1)
     ORDER BY a.id DESC LIMIT 100`,
    [user.id],
  );
  return rows.map(describe);
}

/* ─── Boards ────────────────────────────────────────────── */

const MEMBERS = `
  SELECT u.id, u.name, u.email, CASE WHEN u.id = b.user_id THEN 'owner' ELSE m.role END AS role, b.id AS "boardId"
  FROM boards b
  JOIN users u ON u.id = b.user_id OR u.id IN (SELECT user_id FROM board_members WHERE board_id = b.id)
  LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = u.id`;

const MINE = '(b.user_id = $1 OR EXISTS (SELECT 1 FROM board_members x WHERE x.board_id = b.id AND x.user_id = $1))';

export async function listBoards(user) {
  const db = await getDb();
  const [boards, members] = await Promise.all([
    db.query(
      `SELECT b.id, b.name, b.description,
         (SELECT count(*) FROM columns c WHERE c.board_id = b.id)::int AS "columnCount",
         (SELECT count(*) FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = b.id)::int AS "cardCount",
         ${iso('greatest(b.updated_at, (SELECT max(created_at) FROM card_activity a WHERE a.board_id = b.id))')} AS "updatedAt"
       FROM boards b WHERE ${MINE} ORDER BY lower(b.name), b.id`,
      [user.id],
    ),
    db.query(`${MEMBERS} WHERE ${MINE} ORDER BY u.id = b.user_id DESC, lower(u.name)`, [user.id]),
  ]);
  return boards.map((b) => {
    const on = members.filter(m => m.boardId === b.id).map(({ boardId, ...m }) => m);
    return { ...b, members: on, role: on.find(m => m.id === user.id)?.role };
  });
}

export async function createBoard(user, body) {
  const name = text(body.name, 120, 'name', 'Give the board a name.');
  const description = text(body.description, 500, 'description');
  return (await getDb()).tx(async (q) => {
    const [board] = await q(
      `INSERT INTO boards (user_id, name, description, created_at, updated_at)
       VALUES ($1, $2, $3, ${NOW}, ${NOW}) RETURNING id, name`,
      [user.id, name, description],
    );
    await q(
      `INSERT INTO board_members (board_id, user_id, role, created_at, updated_at) VALUES ($1, $2, 'owner', ${NOW}, ${NOW})`,
      [board.id, user.id],
    );
    if (body.starterColumns) {
      for (const [i, column] of ['To do', 'Doing', 'Done'].entries()) await insertColumn(q, board.id, column, i);
    }
    return board;
  });
}

export async function updateBoard(user, id, body) {
  const name = text(body.name, 120, 'name', 'Give the board a name.');
  const description = text(body.description, 500, 'description');
  await edit(user, id, 'editor', q => q(
    `UPDATE boards SET name = $2, description = $3, updated_at = ${NOW} WHERE id = $1`, [id, name, description],
  ));
}

export async function deleteBoard(user, id) {
  await edit(user, id, 'owner', q => q('DELETE FROM boards WHERE id = $1', [id]));
}

/**
 * Everything on one board. `version` changes whenever the content does, so an
 * open board can ask often and get a short answer when nothing is new.
 * Asking also marks the user as being on the board.
 */
export async function getBoard(user, id, knownVersion) {
  const db = await getDb();
  const board = await access(db.query, user, id);
  await db.query(
    `INSERT INTO onboard_presence (board_id, user_id, seen_at) VALUES ($1, $2, now())
     ON CONFLICT (board_id, user_id) DO UPDATE SET seen_at = now()
     WHERE onboard_presence.seen_at < now() - interval '5 seconds'`,
    [id, user.id],
  );
  const [columns, cards, members, activity, online] = await Promise.all([
    db.query('SELECT id, name FROM columns WHERE board_id = $1 ORDER BY position, id', [id]),
    db.query(
      `SELECT k.id, k.column_id AS "columnId", k.title, k.description,
         to_char(k.due_date, 'YYYY-MM-DD') AS "dueDate", k.assignee_id AS "assigneeId"
       FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1 ORDER BY k.position, k.id`, [id]),
    db.query(`${MEMBERS} WHERE b.id = $1 ORDER BY u.id = b.user_id DESC, lower(u.name)`, [id]),
    db.query(
      `SELECT ${ACTIVITY_FIELDS} FROM card_activity a JOIN users u ON u.id = a.user_id
       WHERE a.board_id = $1 ORDER BY a.id DESC LIMIT 30`, [id]),
    db.query(
      `SELECT user_id AS id FROM onboard_presence
       WHERE board_id = $1 AND seen_at > now() - make_interval(secs => $2::int) ORDER BY user_id`, [id, ONLINE_SECONDS]),
  ]);
  const { user_id: ownerId, ...details } = board;
  const content = {
    board: details,
    columns: columns.map(c => ({ ...c, cards: cards.filter(k => k.columnId === c.id) })),
    members: members.map(({ boardId, ...m }) => m),
    activity: activity.map(describe),
  };
  const version = createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 16);
  const viewers = online.map(o => o.id);
  return version === knownVersion ? { version, viewers, unchanged: true } : { version, viewers, ...content };
}

/* ─── Columns ───────────────────────────────────────────── */

async function insertColumn(q, boardId, name, position) {
  const [column] = await q(
    `INSERT INTO columns (board_id, name, position, created_at, updated_at)
     VALUES ($1, $2, $3, ${NOW}, ${NOW}) RETURNING id, name`,
    [boardId, name, position],
  );
  return column;
}

export async function createColumn(user, body) {
  const name = text(body.name, 60, 'name', 'Give the column a name.');
  return edit(user, toId(body.boardId), 'editor', async (q, board) => {
    const [{ count, next }] = await q(
      'SELECT count(*)::int AS count, coalesce(max(position) + 1, 0)::int AS next FROM columns WHERE board_id = $1', [board.id],
    );
    if (count >= MAX_COLUMNS) throw new HttpError(422, `A board can have up to ${MAX_COLUMNS} columns.`);
    const column = await insertColumn(q, board.id, name, next);
    await log(q, board, user, 'column.created', { column: name });
    return column;
  });
}

export async function renameColumn(user, id, body) {
  const name = text(body.name, 60, 'name', 'Give the column a name.');
  await edit(user, await boardOf('columns', id), 'editor', async (q, board) => {
    await q(`UPDATE columns SET name = $2, updated_at = ${NOW} WHERE id = $1`, [id, name]);
    await log(q, board, user, 'column.updated', { column: name });
  });
}

export async function deleteColumn(user, id) {
  await edit(user, await boardOf('columns', id), 'editor', async (q, board) => {
    const [column] = await q('DELETE FROM columns WHERE id = $1 RETURNING name', [id]);
    if (column) await log(q, board, user, 'column.deleted', { column: column.name });
  });
}

/* ─── Cards ─────────────────────────────────────────────── */

async function cardInput(q, board, body) {
  const card = {
    title: text(body.title, 160, 'title', 'Give the card a title.'),
    description: text(body.description, 2000, 'description'),
    dueDate: dateOnly(body.dueDate),
    assigneeId: body.assigneeId ? toId(body.assigneeId) : null,
  };
  if (card.assigneeId && card.assigneeId !== board.user_id) {
    const on = await q('SELECT 1 FROM board_members WHERE board_id = $1 AND user_id = $2', [board.id, card.assigneeId]);
    if (!on.length) throw new HttpError(422, 'Choose someone who is on this board.', { assigneeId: 'Choose someone who is on this board.' });
  }
  return card;
}

export async function createCard(user, body) {
  const columnId = toId(body.columnId);
  return edit(user, await boardOf('columns', columnId), 'editor', async (q, board) => {
    const card = await cardInput(q, board, body);
    const [column] = await q('SELECT name FROM columns WHERE id = $1', [columnId]);
    if (!column) throw new HttpError(404, 'That column has been deleted.');
    const [{ count }] = await q(
      'SELECT count(*)::int AS count FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1', [board.id],
    );
    if (count >= MAX_CARDS) throw new HttpError(422, `A board can have up to ${MAX_CARDS} cards.`);
    const [saved] = await q(
      `INSERT INTO cards (column_id, title, description, due_date, assignee_id, position, created_at, updated_at)
       VALUES ($1, $2, $3, $4::date, $5,
         (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = $1), ${NOW}, ${NOW}) RETURNING id`,
      [columnId, card.title, card.description, card.dueDate, card.assigneeId],
    );
    await log(q, board, user, 'card.created', { card: card.title, column: column.name }, saved.id);
    return saved;
  });
}

export async function updateCard(user, id, body) {
  await edit(user, await boardOf('cards', id), 'editor', async (q, board) => {
    const card = await cardInput(q, board, body);
    const saved = await q(
      `UPDATE cards SET title = $2, description = $3, due_date = $4::date, assignee_id = $5, updated_at = ${NOW}
       WHERE id = $1 RETURNING id`,
      [id, card.title, card.description, card.dueDate, card.assigneeId],
    );
    if (!saved.length) throw new HttpError(404, 'That card has been deleted.');
    await log(q, board, user, 'card.updated', { card: card.title }, id);
  });
}

export async function deleteCard(user, id) {
  await edit(user, await boardOf('cards', id), 'editor', async (q, board) => {
    const [card] = await q('DELETE FROM cards WHERE id = $1 RETURNING title', [id]);
    if (card) await log(q, board, user, 'card.deleted', { card: card.title });
  });
}

/** Move a card, then number every card in the affected columns 0..n. */
export async function moveCard(user, body) {
  const id = toId(body.cardId);
  const targetId = toId(body.columnId);
  const position = Number(body.position);
  if (!Number.isInteger(position) || position < 0) throw new HttpError(422, 'Unknown position.');

  await edit(user, await boardOf('cards', id), 'editor', async (q, board) => {
    const [card] = await q(
      'SELECT k.title, k.column_id, c.name FROM cards k JOIN columns c ON c.id = k.column_id WHERE k.id = $1', [id],
    );
    if (!card) throw new HttpError(404, 'That card has been deleted.');
    const [target] = await q('SELECT id, name FROM columns WHERE id = $1 AND board_id = $2', [targetId, board.id]);
    if (!target) throw new HttpError(422, 'That column isn\'t on this board.');

    const others = async columnId => (await q(
      'SELECT id FROM cards WHERE column_id = $1 AND id <> $2 ORDER BY position, id', [columnId, id],
    )).map(r => r.id);
    const renumber = ids => q(
      `UPDATE cards SET position = o.n - 1
       FROM jsonb_array_elements_text($1::jsonb) WITH ORDINALITY AS o(id, n) WHERE cards.id = o.id::bigint`,
      [JSON.stringify(ids)],
    );

    const ids = await others(targetId);
    ids.splice(Math.min(position, ids.length), 0, id);
    await q(`UPDATE cards SET column_id = $2, updated_at = ${NOW} WHERE id = $1`, [id, targetId]);
    await renumber(ids);
    if (card.column_id !== targetId) await renumber(await others(card.column_id));
    await log(q, board, user, 'card.moved', { card: card.title, from: card.name, to: target.name }, id);
  });
}

/* ─── Members ───────────────────────────────────────────── */

function memberRole(value) {
  if (value !== 'editor' && value !== 'viewer') throw new HttpError(422, 'Choose editor or viewer.', { role: 'Choose editor or viewer.' });
  return value;
}

export async function addMember(user, body) {
  const role = memberRole(body.role);
  const email = cleanEmail(body.email);
  const fail = message => new HttpError(422, message, { email: message });
  if (!email) throw fail('Enter a valid email address.');
  await edit(user, toId(body.boardId), 'owner', async (q, board) => {
    const [person] = await q('SELECT id, name FROM users WHERE lower(email) = $1', [email]);
    if (!person) throw fail('No OnBoard account uses that email. Ask them to sign up first.');
    const already = person.id === board.user_id
      || (await q('SELECT 1 FROM board_members WHERE board_id = $1 AND user_id = $2', [board.id, person.id])).length;
    if (already) throw fail(`${person.name} is already on this board.`);
    await q(
      `INSERT INTO board_members (board_id, user_id, role, created_at, updated_at) VALUES ($1, $2, $3, ${NOW}, ${NOW})`,
      [board.id, person.id, role],
    );
    await log(q, board, user, 'member.added', { member: person.name, role });
  });
}

async function findMember(q, board, userId) {
  if (userId === board.user_id) throw new HttpError(422, 'The board owner can\'t be changed or removed.');
  const [person] = await q(
    'SELECT u.id, u.name FROM board_members m JOIN users u ON u.id = m.user_id WHERE m.board_id = $1 AND m.user_id = $2',
    [board.id, userId],
  );
  if (!person) throw new HttpError(404, 'That person isn\'t on this board.');
  return person;
}

export async function updateMember(user, body) {
  const role = memberRole(body.role);
  await edit(user, toId(body.boardId), 'owner', async (q, board) => {
    const person = await findMember(q, board, toId(body.userId));
    await q(`UPDATE board_members SET role = $3, updated_at = ${NOW} WHERE board_id = $1 AND user_id = $2`, [board.id, person.id, role]);
    await log(q, board, user, 'member.updated', { member: person.name, role });
  });
}

/** Owners can remove anyone else; anyone but the owner can leave. */
export async function removeMember(user, boardId, userId) {
  const leaving = userId === user.id;
  await edit(user, boardId, leaving ? 'viewer' : 'owner', async (q, board) => {
    const person = await findMember(q, board, userId);
    await q('DELETE FROM board_members WHERE board_id = $1 AND user_id = $2', [board.id, person.id]);
    await q('DELETE FROM onboard_presence WHERE board_id = $1 AND user_id = $2', [board.id, person.id]);
    await q(
      'UPDATE cards SET assignee_id = NULL WHERE assignee_id = $2 AND column_id IN (SELECT id FROM columns WHERE board_id = $1)',
      [board.id, person.id],
    );
    if (leaving) await log(q, board, user, 'member.left');
    else await log(q, board, user, 'member.removed', { member: person.name });
  });
}

/* ─── Across boards ─────────────────────────────────────── */

/** Cards assigned to the user, soonest due first. */
export async function myTasks(user) {
  return (await getDb()).query(
    `SELECT k.id, k.title, k.description, to_char(k.due_date, 'YYYY-MM-DD') AS "dueDate",
       c.name AS "columnName", b.id AS "boardId", b.name AS "boardName",
       (c.position > 0 AND c.position = (SELECT max(position) FROM columns z WHERE z.board_id = b.id)) AS done
     FROM cards k JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id
     WHERE k.assignee_id = $1 AND ${MINE}
     ORDER BY k.due_date NULLS LAST, lower(b.name), k.position`,
    [user.id],
  );
}
