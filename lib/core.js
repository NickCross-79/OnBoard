/* ═══════════════════════════════════════════════════════════
   What every board change goes through: input checks, permissions,
   activity, notifications and the full history.
   ═══════════════════════════════════════════════════════════ */

import { getDb } from './db.js';
import { sendAlerts } from './alerts.js';
import { HttpError } from './http.js';
import { needUnlocked } from './billing.js';

export const NOW = '(now() AT TIME ZONE \'utc\')';
export const iso = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** SQL: is user $1 on board b? */
export const MINE = '(b.user_id = $1 OR EXISTS (SELECT 1 FROM board_members x WHERE x.board_id = b.id AND x.user_id = $1))';

/** SQL: is a client request r still waiting for its answer? Onboarding steps only count once the client has the link. */
export const WAITING = `r.answered_at IS NULL AND r.cancelled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM onboard_welcomes w WHERE w.id = r.welcome_id AND w.sent_at IS NULL)`;

/* ─── Input ─────────────────────────────────────────────── */

export function toId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, 'Not found.');
  return id;
}

export function text(value, max, field, message) {
  const out = typeof value === 'string' ? value.trim() : '';
  if (message && !out) throw new HttpError(422, message, { [field]: message });
  if (out.length > max) {
    const long = `Please keep this to ${max} characters.`;
    throw new HttpError(422, long, { [field]: long });
  }
  return out || null;
}

export function dateOnly(value, field = 'dueDate') {
  if (!value) return null;
  const ok = typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  if (!ok) throw new HttpError(422, 'Enter a valid date.', { [field]: 'Enter a valid date.' });
  return value;
}

/* ─── Access ────────────────────────────────────────────── */

const RANK = { viewer: 1, editor: 2, owner: 3 };

/** The user's role on a board. Throws unless it's at least `needed`. */
export async function access(q, user, boardId, needed = 'viewer', lock = false) {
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

/**
 * Run `fn` in a transaction that holds the board, so two edits can't
 * interleave. Whatever it changes is added to the board's full history.
 * `evenLocked` is for what still works on a board that's view-only because of
 * its owner's plan, such as leaving it.
 */
export async function edit(user, boardId, needed, fn, { evenLocked = false } = {}) {
  return change(user.id, async (q) => {
    const board = await access(q, user, boardId, needed, true);
    if (!evenLocked) await needUnlocked(q, user, board);
    return board;
  }, fn);
}

/** The same for something that happens without a signed-in person, like a client's answer. */
export async function editUnattended(boardId, fn) {
  return change(null, async (q) => {
    const [board] = await q('SELECT id, user_id, name, description FROM boards WHERE id = $1 FOR UPDATE', [boardId]);
    if (!board) throw new HttpError(404, 'That board has been deleted.');
    return board;
  }, fn);
}

async function change(userId, open, fn) {
  let told;
  const result = await (await getDb()).tx(async (q) => {
    const board = await open(q);
    board.told = [];
    told = board.told;
    const before = await boardState(q, board.id);
    const out = await fn(q, board);
    await syncDone(q, board.id);
    const after = await boardState(q, board.id);
    if (after) await record(q, board.id, userId, before, after);
    return out;
  });
  if (told.length) await sendAlerts(told); // only once the change is saved
  return result;
}

/** Cards in the last column are done. Remember when each one got there. */
export async function syncDone(q, boardId) {
  await q(
    `UPDATE cards k SET done_at = CASE WHEN d.done THEN now() END
     FROM (SELECT x.id, c.position > 0 AND c.position = (SELECT max(position) FROM columns z WHERE z.board_id = $1 AND z.archived_at IS NULL) AS done
           FROM cards x JOIN columns c ON c.id = x.column_id WHERE c.board_id = $1 AND c.archived_at IS NULL AND x.archived_at IS NULL) d
     WHERE d.id = k.id AND d.done <> (k.done_at IS NOT NULL)`, [boardId]);
}

const PARENT = {
  card: ['SELECT c.board_id FROM cards k JOIN columns c ON c.id = k.column_id WHERE k.id = $1', 'card'],
  column: ['SELECT board_id FROM columns WHERE id = $1', 'column'],
  label: ['SELECT board_id FROM onboard_labels WHERE id = $1', 'label'],
  item: ['SELECT c.board_id FROM onboard_checklist i JOIN cards k ON k.id = i.card_id JOIN columns c ON c.id = k.column_id WHERE i.id = $1', 'checklist item'],
  file: ['SELECT c.board_id FROM onboard_files f JOIN cards k ON k.id = f.card_id JOIN columns c ON c.id = k.column_id WHERE f.id = $1', 'file'],
  request: ['SELECT c.board_id FROM onboard_requests r JOIN cards k ON k.id = r.card_id JOIN columns c ON c.id = k.column_id WHERE r.id = $1', 'request'],
  welcome: ['SELECT board_id FROM onboard_welcomes WHERE id = $1', 'onboarding'],
  milestone: ['SELECT board_id FROM onboard_milestones WHERE id = $1', 'milestone'],
  rule: ['SELECT board_id FROM onboard_rules WHERE id = $1', 'rule'],
  time: ['SELECT c.board_id FROM onboard_time t JOIN cards k ON k.id = t.card_id JOIN columns c ON c.id = k.column_id WHERE t.id = $1', 'time entry'],
  comment: ['SELECT c.board_id FROM onboard_comments m JOIN cards k ON k.id = m.card_id JOIN columns c ON c.id = k.column_id WHERE m.id = $1', 'comment'],
};

/** The board something belongs to. */
export async function boardOf(kind, id) {
  const [sql, name] = PARENT[kind];
  const [row] = await (await getDb()).query(sql, [id]);
  if (!row) throw new HttpError(404, `That ${name} has been deleted.`);
  return row.board_id;
}

/* ─── Full history ──────────────────────────────────────────
   Activity is for reading. History is for rebuilding: each row in
   onboard_history holds every value that one edit changed, so a board can be
   put back together as it was at any moment since its first row, which
   holds the whole board ("base").
   ─────────────────────────────────────────────────────────── */

async function boardState(q, id) {
  const [row] = await q(
    `SELECT json_build_object(
       'board', json_build_object('name', b.name, 'description', b.description),
       'columns', coalesce((SELECT json_object_agg(c.id, json_build_object(
           'name', c.name, 'position', c.position, 'archived', c.archived_at IS NOT NULL,
           'cards', coalesce((SELECT json_agg(k.id ORDER BY k.position, k.id) FROM cards k WHERE k.column_id = c.id), '[]'::json)))
         FROM columns c WHERE c.board_id = b.id), '{}'::json),
       'cards', coalesce((SELECT json_object_agg(k.id, json_build_object(
           'title', k.title, 'description', k.description, 'dueDate', to_char(k.due_date, 'YYYY-MM-DD'),
           'startDate', to_char(k.start_date, 'YYYY-MM-DD'), 'assigneeId', k.assignee_id, 'assignment', k.assignment,
           'milestoneId', k.milestone_id, 'done', k.done_at IS NOT NULL, 'priority', k.priority, 'archived', k.archived_at IS NOT NULL,
           'labels', coalesce((SELECT json_agg(l.label_id ORDER BY l.label_id) FROM onboard_card_labels l WHERE l.card_id = k.id), '[]'::json),
           'blockedBy', coalesce((SELECT json_agg(x.blocker_id ORDER BY x.blocker_id) FROM onboard_blocks x WHERE x.card_id = k.id), '[]'::json),
           'helpers', coalesce((SELECT json_agg(x.user_id ORDER BY x.user_id) FROM onboard_helpers x WHERE x.card_id = k.id), '[]'::json),
           'checklist', coalesce((SELECT json_agg(json_build_object('id', i.id, 'text', i.text, 'done', i.done) ORDER BY i.id)
             FROM onboard_checklist i WHERE i.card_id = k.id), '[]'::json)))
         FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = b.id), '{}'::json),
       'labels', coalesce((SELECT json_object_agg(l.id, json_build_object('name', l.name, 'color', l.color))
         FROM onboard_labels l WHERE l.board_id = b.id), '{}'::json),
       'milestones', coalesce((SELECT json_object_agg(m.id, json_build_object('name', m.name, 'date', to_char(m.date, 'YYYY-MM-DD')))
         FROM onboard_milestones m WHERE m.board_id = b.id), '{}'::json)
     ) AS state FROM boards b WHERE b.id = $1`,
    [id],
  );
  return row?.state;
}

const SNAPSHOT_EVERY = 200;
const KINDS = ['columns', 'cards', 'labels', 'milestones'];

/** What changed, as { columns: { id: newValue, deletedId: null }, ... }. */
function difference(before, after) {
  const out = {};
  if (JSON.stringify(before.board) !== JSON.stringify(after.board)) out.board = after.board;
  for (const kind of KINDS) {
    const changed = {};
    for (const id of new Set([...Object.keys(before[kind]), ...Object.keys(after[kind])])) {
      if (JSON.stringify(before[kind][id]) !== JSON.stringify(after[kind][id])) changed[id] = after[kind][id] ?? null;
    }
    if (Object.keys(changed).length) out[kind] = changed;
  }
  return out;
}

/** The state after applying one row's changes. */
export function applyChange(state, change) {
  if (change.base) return structuredClone(change.base);
  const next = structuredClone(state);
  if (change.board) next.board = change.board;
  for (const kind of KINDS) {
    next[kind] ??= {}; // history from before this kind existed
    for (const [id, value] of Object.entries(change[kind] || {})) {
      if (value === null) delete next[kind][id]; else next[kind][id] = value;
    }
  }
  return next;
}

async function record(q, boardId, userId, before, after) {
  const change = difference(before, after);
  if (!Object.keys(change).length) return;
  await q(
    `INSERT INTO onboard_history (board_id, user_id, change)
     SELECT $1, NULL, $2::jsonb WHERE NOT EXISTS (SELECT 1 FROM onboard_history WHERE board_id = $1)`,
    [boardId, JSON.stringify({ base: before })],
  );
  const [{ id }] = await q('INSERT INTO onboard_history (board_id, user_id, change) VALUES ($1, $2, $3::jsonb) RETURNING id', [boardId, userId, JSON.stringify(change)]);
  // Now and then keep the whole board, so rebuilding never has to start from the very beginning.
  const [{ since }] = await q(
    `SELECT count(*)::int AS since FROM onboard_history WHERE board_id = $1 AND id > (SELECT max(id) FROM onboard_history WHERE board_id = $1 AND change ? 'base')`, [boardId]);
  if (since >= SNAPSHOT_EVERY) await q('INSERT INTO onboard_history (board_id, user_id, change, at) SELECT $1, NULL, $2::jsonb, at FROM onboard_history WHERE id = $3', [boardId, JSON.stringify({ base: after }), id]);
}

/* ─── Activity and notifications ────────────────────────── */

export async function log(q, board, user, action, meta = {}, cardId = null) {
  await q(
    `INSERT INTO card_activity (board_id, card_id, user_id, action, meta, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::json, ${NOW}, ${NOW})`,
    [board.id, cardId, user.id, action, JSON.stringify(meta)],
  );
}

/** Put something in people's inboxes. Skips the person doing it, and anyone who isn't on the board. */
export async function notify(q, board, user, people, kind, { cardId = null, commentId = null, meta = {} } = {}) {
  const ids = [...new Set(people)].filter(id => id && id !== user.id);
  if (!ids.length) return;
  board.told.push(...ids);
  await q(
    `INSERT INTO onboard_notifications (user_id, board_id, card_id, comment_id, actor_id, kind, meta)
     SELECT u.id, $1, $2, $3, $4, $5, $6::jsonb FROM users u
     WHERE u.id IN (SELECT value::bigint FROM jsonb_array_elements_text($7::jsonb))
       AND (u.id = $8 OR EXISTS (SELECT 1 FROM board_members m WHERE m.board_id = $1 AND m.user_id = u.id))`,
    [board.id, cardId, commentId, user.id, kind, JSON.stringify(meta), JSON.stringify(ids), board.user_id],
  );
}
