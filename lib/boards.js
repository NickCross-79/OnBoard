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
import { NOW, WAITING, iso, MINE, toId, text, dateOnly, access, edit, boardOf, log, notify, syncDone } from './core.js';
import { REPEATS, TEMPLATES, boardAsTemplate, fillBoard, repeatCard, unblock } from './plan.js';
import { runRules } from './rules.js';
import { presentingOn } from './insight.js';
import { newHere } from './catchup.js';
import { runningTimer } from './connect.js';
import { boardPlan, lockedBoards, roomForBoard } from './billing.js';

export { toId };

const ONLINE_SECONDS = 25;
export const MAX_COLUMNS = 30;
export const MAX_CARDS = 1000; // archived ones included
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

/* ─── Activity ──────────────────────────────────────────── */

export const ACTIVITY_FIELDS = `a.id, a.action, a.meta, ${iso('a.created_at')} AS at, a.user_id AS "userId", coalesce(u.name, a.meta->>'client', 'OnBoard') AS "userName"`;

/** Why a due date moved. */
export const REASONS = {
  client: 'waiting on client', estimate: 'took longer than expected', priority: 'priorities changed',
  people: 'someone was away', blocked: 'held up by other work', other: 'another reason',
};

const list = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const day = ymd => new Date(ymd).toLocaleDateString('en', {
  timeZone: 'UTC', month: 'short', day: 'numeric', ...(!ymd.startsWith(new Date().getUTCFullYear()) && { year: 'numeric' }),
});

/** One change gets a full sentence, several get a list. */
function describeEdit(card, changes = {}) {
  const names = { title: 'title', description: 'description', dueDate: 'due date', assignee: 'assignee', priority: 'priority', labels: 'labels', startDate: 'start date', milestone: 'milestone', repeats: 'repeat', helpers: 'helpers' };
  const keys = Object.keys(changes);
  if (keys.length > 1) return `changed the ${list(keys.map(k => names[k]))} of ${card}`;
  const [from, to] = changes[keys[0]] || [];
  switch (keys[0]) {
    case 'title': return `renamed “${from}” to “${to}”`;
    case 'dueDate':
      if (!to) return `removed the due date from ${card}`;
      return from ? `moved the due date of ${card} from ${day(from)} to ${day(to)}` : `set the due date of ${card} to ${day(to)}`;
    case 'assignee': return to ? `assigned ${card} to ${to}` : `unassigned ${from} from ${card}`;
    case 'priority': return to ? `set the priority of ${card} to ${to}` : `cleared the priority of ${card}`;
    case 'startDate': return to ? `set the start of ${card} to ${day(to)}` : `removed the start date from ${card}`;
    case 'milestone': return to ? `added ${card} to the milestone ${to}` : `took ${card} out of ${from}`;
    case 'repeats': return to ? `set ${card} to repeat` : `stopped ${card} repeating`;
    case 'helpers':
    case 'description':
    case 'labels': return `changed the ${keys[0]} of ${card}`;
    default: return `updated ${card}`;
  }
}

export function describe(a) {
  const m = (typeof a.meta === 'string' ? JSON.parse(a.meta) : a.meta) || {};
  const card = `“${m.card || 'a card'}”`;
  const what = {
    'card.created': () => `added ${card} to ${m.column || 'a column'}`,
    'card.updated': () => describeEdit(card, m.changes) + (REASONS[m.reason] ? ` (${REASONS[m.reason]})` : ''),
    'card.moved': () => (m.from === m.to ? `reordered ${card} in ${m.to}` : `moved ${card} from ${m.from} to ${m.to}`),
    'promise.accepted': () => `agreed to do ${card}${m.due ? ` by ${day(m.due)}` : ''}`,
    'promise.suggested': () => `suggested ${day(m.due)} for ${card}`,
    'promise.declined': () => `declined ${card}`,
    'promise.kept': () => `kept the original date for ${card}`,
    'client.asked': () => `asked ${m.to} about ${card}`,
    'client.onboarding': () => `set up onboarding for ${m.to}`,
    'client.sent': () => `sent ${m.to} their onboarding link`,
    'client.onboarded': () => (m.early ? `ended ${m.to}'s onboarding early` : 'finished onboarding'),
    'client.closed': () => `closed ${m.to}'s onboarding`,
    'client.cancelled': () => `stopped waiting for ${m.to} on ${card}`,
    'client.answered': () => ({ approved: `approved ${card}`, changes: `asked for changes to ${card}` }[m.decision] || `answered about ${card}`),
    'card.blocked': () => `marked ${card} as blocked by “${m.by}”`,
    'card.repeated': () => `added the next ${card}, due ${day(m.due)}`,
    'milestone.created': () => `added the milestone ${m.milestone} on ${day(m.date)}`,
    'milestone.updated': () => (m.from === m.date ? `renamed a milestone to ${m.milestone}` : `moved the milestone ${m.milestone} from ${day(m.from)} to ${day(m.date)}`),
    'milestone.deleted': () => `deleted the milestone ${m.milestone}`,
    'file.added': () => `attached ${m.file} to ${card}`,
    'file.deleted': () => `deleted ${m.file} from ${card}`,
    'card.archived': () => `archived ${card}`,
    'card.restored': () => `restored ${card} to ${m.column}`,
    'comment.added': () => `commented on ${card}`,
    'check.done': () => `ticked off “${m.item}” on ${card}`,
    'column.archived': () => `archived the column ${m.column}`,
    'column.restored': () => `restored the column ${m.column}`,
    'card.deleted': () => `deleted ${card}`,
    'column.created': () => `added the column ${m.column}`,
    'column.updated': () => `renamed a column to ${m.column}`,
    'column.deleted': () => `deleted the column ${m.column}`,
    'member.added': () => `added ${m.member} as ${m.role === 'editor' ? 'an editor' : 'a viewer'}`,
    'member.updated': () => `made ${m.member} ${m.role === 'editor' ? 'an editor' : 'a viewer'}`,
    'member.removed': () => `removed ${m.member} from the board`,
    'member.left': () => 'left the board',
    'starter.updated': () => 'updated the guide for new people',
  }[a.action];
  const { meta, ...rest } = a;
  return { ...rest, text: what ? what() : a.action };
}

/** Recent activity on every board the user is on. */
export async function recentActivity(user) {
  const rows = await (await getDb()).query(
    `SELECT ${ACTIVITY_FIELDS}, b.id AS "boardId", b.name AS "boardName"
     FROM card_activity a LEFT JOIN users u ON u.id = a.user_id JOIN boards b ON b.id = a.board_id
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

export async function listBoards(user) {
  const db = await getDb();
  const [boards, members] = await Promise.all([
    db.query(
      `SELECT b.id, b.name, b.description, b.user_id AS "ownerId",
         (SELECT count(*) FROM columns c WHERE c.board_id = b.id AND c.archived_at IS NULL)::int AS "columnCount",
         (SELECT count(*) FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = b.id
            AND c.archived_at IS NULL AND k.archived_at IS NULL)::int AS "cardCount",
         ${iso('greatest(b.updated_at, (SELECT max(created_at) FROM card_activity a WHERE a.board_id = b.id))')} AS "updatedAt"
       FROM boards b WHERE ${MINE} ORDER BY lower(b.name), b.id`,
      [user.id],
    ),
    db.query(`${MEMBERS} WHERE ${MINE} ORDER BY u.id = b.user_id DESC, lower(u.name)`, [user.id]),
  ]);
  const locked = await lockedBoards(db.query, boards.map(b => b.ownerId));
  return boards.map(({ ownerId, ...b }) => {
    const on = members.filter(m => m.boardId === b.id).map(({ boardId, ...m }) => m);
    return { ...b, members: on, role: on.find(m => m.id === user.id)?.role, locked: locked.has(b.id) };
  });
}

export async function createBoard(user, body) {
  const name = text(body.name, 120, 'name', 'Give the board a name.');
  const description = text(body.description, 500, 'description');
  return (await getDb()).tx(async (q) => {
    await roomForBoard(q, user);
    const [board] = await q(
      `INSERT INTO boards (user_id, name, description, created_at, updated_at)
       VALUES ($1, $2, $3, ${NOW}, ${NOW}) RETURNING id, name`,
      [user.id, name, description],
    );
    await q(
      `INSERT INTO board_members (board_id, user_id, role, created_at, updated_at) VALUES ($1, $2, 'owner', ${NOW}, ${NOW})`,
      [board.id, user.id],
    );
    const start = body.starterColumns ? TEMPLATES.blank
      : Object.hasOwn(TEMPLATES, body.template) ? TEMPLATES[body.template]
        : body.copyFrom ? await boardAsTemplate(q, user, toId(body.copyFrom)) : null;
    if (start) await fillBoard(q, board.id, start);
    if (start && !body.starterColumns && body.copyFrom && !Object.hasOwn(TEMPLATES, body.template)) {
      await q('INSERT INTO onboard_starters (board_id, note, items) SELECT $1, note, items FROM onboard_starters WHERE board_id = $2', [board.id, toId(body.copyFrom)]);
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
  await edit(user, id, 'owner', q => q('DELETE FROM boards WHERE id = $1', [id]), { evenLocked: true });
}

/** The board's client onboarding, if there's one under way. */
const ONBOARDING = `SELECT w.id, w.client_name AS client, w.sent_at IS NOT NULL AS sent,
    (SELECT count(*) FROM onboard_requests r JOIN cards k ON k.id = r.card_id WHERE r.welcome_id = w.id AND r.cancelled_at IS NULL AND k.archived_at IS NULL)::int AS total,
    (SELECT count(*) FROM onboard_requests r JOIN cards k ON k.id = r.card_id WHERE r.welcome_id = w.id AND r.cancelled_at IS NULL AND k.archived_at IS NULL
      AND r.answered_at IS NOT NULL AND r.decision IS DISTINCT FROM 'changes')::int AS done
  FROM onboard_welcomes w WHERE w.board_id = $1 AND w.closed_at IS NULL AND w.finished_at IS NULL ORDER BY w.id DESC LIMIT 1`;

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
     ON CONFLICT (board_id, user_id) DO UPDATE SET seen_at = now(),
       last_visit = CASE WHEN onboard_presence.seen_at < now() - interval '30 minutes' THEN onboard_presence.seen_at ELSE onboard_presence.last_visit END
     WHERE onboard_presence.seen_at < now() - interval '5 seconds'`,
    [id, user.id],
  );
  const [columns, cards, labels, [archived], members, activity, online, milestones, views, presenting, timer, [onboarding], newcomer] = await Promise.all([
    db.query('SELECT id, name FROM columns WHERE board_id = $1 AND archived_at IS NULL ORDER BY position, id', [id]),
    db.query(
      `SELECT k.id, k.column_id AS "columnId", k.title, k.description,
         to_char(k.due_date, 'YYYY-MM-DD') AS "dueDate", k.assignee_id AS "assigneeId",
         k.priority, ${iso('k.updated_at')} AS "updatedAt",
         coalesce((SELECT json_agg(l.label_id ORDER BY l.label_id) FROM onboard_card_labels l WHERE l.card_id = k.id), '[]'::json) AS "labelIds",
         to_char(k.start_date, 'YYYY-MM-DD') AS "startDate", k.milestone_id AS "milestoneId", k.repeats, k.due_after AS "dueAfter",
         coalesce((SELECT json_agg(x.user_id ORDER BY x.user_id) FROM onboard_helpers x WHERE x.card_id = k.id), '[]'::json) AS "helperIds",
         coalesce((SELECT json_agg(x.blocker_id ORDER BY x.blocker_id) FROM onboard_blocks x JOIN cards w ON w.id = x.blocker_id
           WHERE x.card_id = k.id AND w.archived_at IS NULL), '[]'::json) AS "blockedBy",
         coalesce((SELECT sum(t.minutes) FROM onboard_time t WHERE t.card_id = k.id), 0)::int AS minutes,
         k.assignment, k.asked_by AS "askedBy", k.proposal,
         (SELECT count(*) FROM onboard_date_changes d WHERE d.card_id = k.id)::int AS moves,
         (SELECT ${iso('min(r.created_at) AT TIME ZONE \'utc\'')} FROM onboard_requests r
          WHERE r.card_id = k.id AND ${WAITING}) AS "waitingSince",
         (SELECT count(*) FROM onboard_files f WHERE f.card_id = k.id)::int AS "fileCount",
         (SELECT count(*) FROM onboard_comments m WHERE m.card_id = k.id)::int AS "commentCount",
         (SELECT count(*) FROM onboard_checklist i WHERE i.card_id = k.id)::int AS "checkTotal",
         (SELECT count(*) FROM onboard_checklist i WHERE i.card_id = k.id AND i.done)::int AS "checkDone"
       FROM cards k JOIN columns c ON c.id = k.column_id
       WHERE c.board_id = $1 AND k.archived_at IS NULL ORDER BY k.position, k.id`, [id]),
    db.query('SELECT id, name, color FROM onboard_labels WHERE board_id = $1 ORDER BY lower(name), id', [id]),
    db.query(
      `SELECT ((SELECT count(*) FROM columns c WHERE c.board_id = $1 AND c.archived_at IS NOT NULL)
         + (SELECT count(*) FROM cards k JOIN columns c ON c.id = k.column_id
            WHERE c.board_id = $1 AND k.archived_at IS NOT NULL))::int AS count`, [id]),
    db.query(`${MEMBERS} WHERE b.id = $1 ORDER BY u.id = b.user_id DESC, lower(u.name)`, [id]),
    db.query(
      `SELECT ${ACTIVITY_FIELDS} FROM card_activity a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.board_id = $1 ORDER BY a.id DESC LIMIT 30`, [id]),
    db.query(
      `SELECT user_id AS id FROM onboard_presence
       WHERE board_id = $1 AND seen_at > now() - make_interval(secs => $2::int) ORDER BY user_id`, [id, ONLINE_SECONDS]),
    db.query('SELECT id, name, to_char(date, \'YYYY-MM-DD\') AS date FROM onboard_milestones WHERE board_id = $1 ORDER BY date, id', [id]),
    db.query('SELECT id, name, filters FROM onboard_views WHERE board_id = $1 AND user_id = $2 ORDER BY lower(name), id', [id, user.id]),
    presentingOn(db.query, id),
    runningTimer(db.query, user),
    db.query(ONBOARDING, [id]),
    newHere(db.query, user, id),
  ]);
  const { user_id: ownerId, ...details } = board;
  Object.assign(details, await boardPlan(db.query, board));
  const content = {
    board: details,
    columns: columns.map(c => ({ ...c, cards: cards.filter(k => k.columnId === c.id) })),
    labels,
    milestones,
    views,
    onboarding: onboarding || null,
    newHere: newcomer,
    archivedCount: archived.count,
    members: members.map(({ boardId, ...m }) => m),
    activity: activity.map(describe),
  };
  const version = createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 16);
  const viewers = online.map(o => o.id);
  const live = { version, viewers, presenting, timer };
  if (version === knownVersion) return { ...live, unchanged: true };
  return { ...live, ...content, ...(knownVersion ? {} : { missed: await missedSince(db.query, id, user) }) };
}

/** What other people did since the user was last here, for "catch up". */
async function missedSince(query, id, user) {
  const [row] = await query(
    `SELECT count(*)::int AS count, min(h.id) AS first, ${iso('min(p.last_visit) AT TIME ZONE \'utc\'')} AS since
     FROM onboard_history h JOIN onboard_presence p ON p.board_id = h.board_id AND p.user_id = $2
     WHERE h.board_id = $1 AND h.at > p.last_visit AND h.user_id IS DISTINCT FROM $2 AND NOT (h.change ? 'base')`, [id, user.id]);
  return row.count ? row : null;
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
  await edit(user, await boardOf('column', id), 'editor', async (q, board) => {
    await q(`UPDATE columns SET name = $2, updated_at = ${NOW} WHERE id = $1`, [id, name]);
    await log(q, board, user, 'column.updated', { column: name });
  });
}

export async function deleteColumn(user, id) {
  await edit(user, await boardOf('column', id), 'editor', async (q, board) => {
    const [column] = await q('DELETE FROM columns WHERE id = $1 RETURNING name', [id]);
    if (column) await log(q, board, user, 'column.deleted', { column: column.name });
  });
}

/* ─── Cards ─────────────────────────────────────────────── */

/** Check a card's details. On an edit, anything left out keeps its current value. */
async function cardInput(q, board, body, current) {
  const given = key => !current || body[key] !== undefined;
  const card = {
    title: given('title') ? text(body.title, 160, 'title', 'Give the card a title.') : current.title,
    description: given('description') ? text(body.description, 2000, 'description') : current.description,
    dueDate: given('dueDate') ? dateOnly(body.dueDate) : current.dueDate,
    assigneeId: given('assigneeId') ? (body.assigneeId ? toId(body.assigneeId) : null) : current.assigneeId,
    priority: given('priority') ? body.priority || null : current.priority,
    labelIds: given('labelIds') ? [...new Set((Array.isArray(body.labelIds) ? body.labelIds : []).map(toId))].sort((a, z) => a - z) : current.labelIds,
  };
  Object.assign(card, {
    startDate: given('startDate') ? dateOnly(body.startDate, 'startDate') : current.startDate,
    milestoneId: given('milestoneId') ? (body.milestoneId ? toId(body.milestoneId) : null) : current.milestoneId,
    repeats: given('repeats') ? body.repeats || null : current.repeats,
    helperIds: given('helperIds') ? [...new Set((Array.isArray(body.helperIds) ? body.helperIds : []).map(toId))].sort((a, z) => a - z) : current.helperIds,
  });
  card.helperIds = card.helperIds.filter(id => id !== card.assigneeId);
  if (card.startDate && card.dueDate && card.startDate > card.dueDate && (!current || body.startDate !== undefined)) {
    throw new HttpError(422, 'The start date has to be before the due date.', { startDate: 'The start date has to be before the due date.' });
  }
  if (card.startDate && card.dueDate && card.startDate > card.dueDate) card.startDate = card.dueDate; // the due date moved ahead of it
  if (card.repeats && !REPEATS.includes(card.repeats)) throw new HttpError(422, 'Choose how often it repeats.', { repeats: 'Choose how often it repeats.' });
  if (card.milestoneId && card.milestoneId !== current?.milestoneId) {
    const on = await q('SELECT 1 FROM onboard_milestones WHERE id = $1 AND board_id = $2', [card.milestoneId, board.id]);
    if (!on.length) throw new HttpError(422, 'That milestone has been deleted.', { milestoneId: 'That milestone has been deleted.' });
  }
  if (card.helperIds.length) {
    const on = (await q('SELECT user_id AS id FROM board_members WHERE board_id = $1', [board.id])).map(m => m.id);
    card.helperIds = card.helperIds.filter(id => id === board.user_id || on.includes(id));
  }
  if (card.priority && !PRIORITIES.includes(card.priority)) throw new HttpError(422, 'Choose a priority from the list.', { priority: 'Choose a priority from the list.' });
  if (card.assigneeId && card.assigneeId !== board.user_id && card.assigneeId !== current?.assigneeId) {
    const on = await q('SELECT 1 FROM board_members WHERE board_id = $1 AND user_id = $2', [board.id, card.assigneeId]);
    if (!on.length) throw new HttpError(422, 'Choose someone who is on this board.', { assigneeId: 'Choose someone who is on this board.' });
  }
  if (card.labelIds.length) {
    // A label someone just deleted is dropped rather than blocking the save.
    const real = (await q('SELECT id FROM onboard_labels WHERE board_id = $1', [board.id])).map(l => l.id);
    card.labelIds = card.labelIds.filter(id => real.includes(id));
  }
  return card;
}

async function setLabels(q, cardId, labelIds) {
  await q('DELETE FROM onboard_card_labels WHERE card_id = $1', [cardId]);
  await q(
    'INSERT INTO onboard_card_labels (card_id, label_id) SELECT $1, value::bigint FROM jsonb_array_elements_text($2::jsonb)',
    [cardId, JSON.stringify(labelIds)],
  );
}

async function setHelpers(q, cardId, helperIds) {
  await q('DELETE FROM onboard_helpers WHERE card_id = $1', [cardId]);
  await q('INSERT INTO onboard_helpers (card_id, user_id) SELECT $1, value::bigint FROM jsonb_array_elements_text($2::jsonb)', [cardId, JSON.stringify(helperIds)]);
}

export async function createCard(user, body) {
  const columnId = toId(body.columnId);
  return edit(user, await boardOf('column', columnId), 'editor', async (q, board) => {
    const card = await cardInput(q, board, body);
    const [column] = await q('SELECT name FROM columns WHERE id = $1 AND archived_at IS NULL', [columnId]);
    if (!column) throw new HttpError(404, 'That column has been archived or deleted.');
    const [{ count }] = await q(
      'SELECT count(*)::int AS count FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1', [board.id],
    );
    if (count >= MAX_CARDS) throw new HttpError(422, `A board can have up to ${MAX_CARDS} cards, archived ones included.`);
    const [saved] = await q(
      `INSERT INTO cards (column_id, title, description, due_date, assignee_id, priority, assignment, asked_by, start_date, milestone_id, repeats, position, created_at, updated_at)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9::date, $10, $11,
         (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE column_id = $1), ${NOW}, ${NOW}) RETURNING id`,
      [columnId, card.title, card.description, card.dueDate, card.assigneeId, card.priority, ...asked(card.assigneeId, user),
        card.startDate, card.milestoneId, card.repeats],
    );
    await setLabels(q, saved.id, card.labelIds);
    await setHelpers(q, saved.id, card.helperIds);
    await log(q, board, user, 'card.created', { card: card.title, column: column.name }, saved.id);
    await notify(q, board, user, [card.assigneeId], 'assigned', { cardId: saved.id });
    await notify(q, board, user, card.helperIds, 'helper', { cardId: saved.id });
    await runRules(q, board, user, 'created', saved.id, columnId);
    return saved;
  });
}

/** Giving a card to someone else asks them first. Taking it yourself needs no answer. */
const asked = (assigneeId, user) => (assigneeId ? [assigneeId === user.id ? 'accepted' : 'asked', user.id] : [null, null]);

/** A card that can be changed: one that exists and isn't archived. */
export async function liveCard(q, id) {
  const [card] = await q(
    `SELECT k.id, k.title, k.description, to_char(k.due_date, 'YYYY-MM-DD') AS "dueDate", k.assignee_id AS "assigneeId",
       u.name AS "assigneeName", k.assignment, k.asked_by AS "askedBy", k.proposal, k.priority, k.column_id AS "columnId", c.name AS "columnName",
       to_char(k.start_date, 'YYYY-MM-DD') AS "startDate", k.milestone_id AS "milestoneId", k.repeats,
       (SELECT name FROM onboard_milestones m WHERE m.id = k.milestone_id) AS "milestoneName",
       coalesce((SELECT json_agg(x.user_id ORDER BY x.user_id) FROM onboard_helpers x WHERE x.card_id = k.id), '[]'::json) AS "helperIds",
       (k.archived_at IS NOT NULL OR c.archived_at IS NOT NULL) AS archived,
       coalesce((SELECT json_agg(l.label_id ORDER BY l.label_id) FROM onboard_card_labels l WHERE l.card_id = k.id), '[]'::json) AS "labelIds"
     FROM cards k JOIN columns c ON c.id = k.column_id LEFT JOIN users u ON u.id = k.assignee_id WHERE k.id = $1`, [id],
  );
  if (!card) throw new HttpError(404, 'That card has been deleted.');
  if (card.archived) throw new HttpError(409, 'That card is archived. Restore it to make changes.');
  return card;
}

export async function dateMoved(q, cardId, user, from, to, reason, note) {
  await q(
    'INSERT INTO onboard_date_changes (card_id, user_id, from_date, to_date, reason, note) VALUES ($1, $2, $3::date, $4::date, $5, $6)',
    [cardId, user.id, from, to, reason, note],
  );
}

export async function updateCard(user, id, body) {
  await edit(user, await boardOf('card', id), 'editor', async (q, board) => {
    const old = await liveCard(q, id);
    const card = await cardInput(q, board, body, old);
    const changes = {};
    for (const key of ['title', 'dueDate', 'startDate', 'priority', 'repeats']) if (card[key] !== old[key]) changes[key] = [old[key], card[key]];
    if (card.assigneeId !== old.assigneeId) {
      const [to] = card.assigneeId ? await q('SELECT name FROM users WHERE id = $1', [card.assigneeId]) : [];
      changes.assignee = [old.assigneeName, to?.name ?? null];
    }
    if (card.description !== old.description) changes.description = [];
    if (card.labelIds.join() !== old.labelIds.join()) changes.labels = [];
    if (card.helperIds.join() !== old.helperIds.join()) changes.helpers = [];
    if (card.milestoneId !== old.milestoneId) {
      const [to] = card.milestoneId ? await q('SELECT name FROM onboard_milestones WHERE id = $1', [card.milestoneId]) : [];
      changes.milestone = [old.milestoneName, to?.name ?? null];
    }
    if (!Object.keys(changes).length) return;

    // Someone who agreed to a date hasn't agreed to an earlier one.
    const sooner = changes.dueDate && card.dueDate && (!old.dueDate || card.dueDate < old.dueDate);
    const ask = changes.assignee || (sooner && old.assignment === 'accepted' && card.assigneeId !== user.id);
    const reason = changes.dueDate && Object.hasOwn(REASONS, body.dateReason) ? body.dateReason : null;
    if (changes.dueDate && old.dueDate) await dateMoved(q, id, user, old.dueDate, card.dueDate, reason, text(body.dateNote, 300, 'dateNote'));
    if (ask) {
      await q('UPDATE cards SET assignment = $2, asked_by = $3, proposal = NULL WHERE id = $1', [id, ...asked(card.assigneeId, user)]);
    } else if (changes.dueDate) {
      await q('UPDATE cards SET proposal = NULL WHERE id = $1', [id]);
    }

    await q(
      `UPDATE cards SET title = $2, description = $3, due_date = $4::date, assignee_id = $5, priority = $6,
         start_date = $7::date, milestone_id = $8, repeats = $9, updated_at = ${NOW}
       WHERE id = $1`,
      [id, card.title, card.description, card.dueDate, card.assigneeId, card.priority, card.startDate, card.milestoneId, card.repeats],
    );
    if (changes.labels) await setLabels(q, id, card.labelIds);
    if (changes.helpers) await setHelpers(q, id, card.helperIds);
    await log(q, board, user, 'card.updated', { card: card.title, changes, reason }, id);
    await notify(q, board, user, card.helperIds.filter(h => !old.helperIds.includes(h)), 'helper', { cardId: id });
    if (changes.assignee) await notify(q, board, user, [card.assigneeId], 'assigned', { cardId: id });
    else if (changes.dueDate) await notify(q, board, user, [card.assigneeId], 'due', { cardId: id, meta: { from: old.dueDate, to: card.dueDate } });
  });
}

export async function deleteCard(user, id) {
  await edit(user, await boardOf('card', id), 'editor', async (q, board) => {
    const [card] = await q('DELETE FROM cards WHERE id = $1 RETURNING title', [id]);
    if (card) await log(q, board, user, 'card.deleted', { card: card.title });
  });
}

/**
 * Put a card somewhere, then number every card in the affected columns 0..n.
 * Reaching the last column also starts the next repeat and frees blocked cards.
 */
export async function placeCard(q, board, user, card, targetId, position) {
  const { id } = card;
  const [target] = await q('SELECT id, name FROM columns WHERE id = $1 AND board_id = $2 AND archived_at IS NULL', [targetId, board.id]);
  if (!target) throw new HttpError(422, 'That column isn\'t on this board.');

  const others = async columnId => (await q(
    'SELECT id FROM cards WHERE column_id = $1 AND id <> $2 AND archived_at IS NULL ORDER BY position, id', [columnId, id],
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
  await log(q, board, user, 'card.moved', { card: card.title, from: card.columnName, to: target.name }, id);
  if (card.columnId === targetId) return;
  await renumber(await others(card.columnId));
  await syncDone(q, board.id);
  const [{ done }] = await q('SELECT done_at IS NOT NULL AS done FROM cards WHERE id = $1', [id]);
  if (done) {
    await repeatCard(q, board, id);
    await unblock(q, board, user, id);
  }
}

export async function moveCard(user, body) {
  const id = toId(body.cardId);
  const targetId = toId(body.columnId);
  const position = Number(body.position);
  if (!Number.isInteger(position) || position < 0) throw new HttpError(422, 'Unknown position.');

  await edit(user, await boardOf('card', id), 'editor', async (q, board) => {
    const card = await liveCard(q, id);
    await placeCard(q, board, user, card, targetId, position);
    if (card.columnId !== targetId) await runRules(q, board, user, 'moved', id, targetId);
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
    await notify(q, board, user, [person.id], 'board');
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
      'UPDATE cards SET assignee_id = NULL, assignment = NULL, asked_by = NULL, proposal = NULL WHERE assignee_id = $2 AND column_id IN (SELECT id FROM columns WHERE board_id = $1)',
      [board.id, person.id],
    );
    await q('DELETE FROM onboard_helpers WHERE user_id = $2 AND card_id IN (SELECT k.id FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1)', [board.id, person.id]);
    if (leaving) await log(q, board, user, 'member.left');
    else await log(q, board, user, 'member.removed', { member: person.name });
  }, { evenLocked: true });
}

/* ─── Across boards ─────────────────────────────────────── */

/** Cards assigned to the user, or that they're helping with, soonest due first. */
export async function myTasks(user) {
  return (await getDb()).query(
    `SELECT k.id, k.title, k.description, k.priority, to_char(k.due_date, 'YYYY-MM-DD') AS "dueDate",
       k.assignee_id IS DISTINCT FROM $1 AS helping, k.assignment, k.proposal, a.name AS "askedByName",
       c.name AS "columnName", b.id AS "boardId", b.name AS "boardName",
       (c.position > 0 AND c.position = (SELECT max(position) FROM columns z WHERE z.board_id = b.id AND z.archived_at IS NULL)) AS done
     FROM cards k JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id LEFT JOIN users a ON a.id = k.asked_by
     WHERE (k.assignee_id = $1 OR EXISTS (SELECT 1 FROM onboard_helpers h WHERE h.card_id = k.id AND h.user_id = $1)) AND k.archived_at IS NULL AND c.archived_at IS NULL AND ${MINE}
     ORDER BY k.due_date NULLS LAST, lower(b.name), k.position`,
    [user.id],
  );
}
