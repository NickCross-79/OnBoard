/* Teammate onboarding. Someone who joins a board partway through gets a page
   with what it's about, who's on it, the biggest moments so far and a list of
   things to do first. The list belongs to the board; ticks belong to the
   person. */

import { getDb } from './db.js';
import { HttpError } from './http.js';
import { NOW, iso, text, access, edit, log, notify } from './core.js';
import { ACTIVITY_FIELDS, describe } from './boards.js';

const MAX_ITEMS = 20;
const MAX_MOMENTS = 7;
const LOOK_AT = 3000;
const DAY = 86400000;

/* ─── The biggest moments ───────────────────────────────── */

/** The recorded change that goes with a moment, so Rewind can show it. */
const STEP = (at, who) => `(SELECT h.id FROM onboard_history h WHERE h.board_id = $1 AND NOT (h.change ? 'base')
  AND h.at BETWEEN ${at} - interval '1 second' AND ${at} + interval '1 second' ${who} ORDER BY abs(extract(epoch FROM h.at - ${at})), h.id LIMIT 1)`;

const TOUCHED = `AND h.user_id IS NOT DISTINCT FROM a.user_id AND CASE
  WHEN a.card_id IS NOT NULL THEN h.change -> 'cards' ? a.card_id::text
  WHEN a.action LIKE 'milestone.%' THEN h.change ? 'milestones'
  WHEN a.action = 'client.onboarded' THEN h.change ? 'cards' ELSE false END`;

function weigh(a) {
  const meta = (typeof a.meta === 'string' ? JSON.parse(a.meta) : a.meta) || {};
  switch (a.action) {
    case 'client.onboarded': return { score: 100 };
    case 'client.answered': return meta.decision ? { score: meta.decision === 'approved' ? 80 : 65, same: `answer ${a.cardId}` } : null;
    case 'milestone.updated': return meta.from === meta.date ? null : { score: 75, same: `milestone ${meta.milestone}` };
    case 'milestone.created': return { score: 60, same: `milestone ${meta.milestone}` };
    case 'card.updated': {
      const [from, to] = meta.changes?.dueDate || [];
      const days = from && to ? Math.round((Date.parse(to) - Date.parse(from)) / DAY) : 0;
      return days >= 3 ? { score: 30 + Math.min(days, 25), same: `due ${a.cardId}` } : null;
    }
    case 'member.added': return { score: 20 };
    default: return null;
  }
}

/** A handful of things worth knowing about, oldest first. */
export async function moments(query, boardId) {
  const [activity, weeks] = await Promise.all([
    query(
      `SELECT ${ACTIVITY_FIELDS}, a.card_id AS "cardId", ${STEP('(a.created_at AT TIME ZONE \'utc\')', TOUCHED)} AS step
       FROM (SELECT * FROM card_activity WHERE board_id = $1 AND (action IN ('client.onboarded', 'client.answered', 'milestone.updated', 'milestone.created')
           OR (action = 'member.added' AND created_at > (SELECT created_at FROM boards WHERE id = $1) + interval '1 day')
           OR (action = 'card.updated' AND meta::jsonb -> 'changes' ? 'dueDate')) ORDER BY id DESC LIMIT ${LOOK_AT}) a
         LEFT JOIN users u ON u.id = a.user_id`, [boardId]),
    // Cards that arrived already done, like imported ones, weren't finished here.
    query(
      `SELECT w.count, w.titles, ${iso('w.last AT TIME ZONE \'utc\'')} AS at, ${STEP('w.last', 'AND h.change ? \'cards\'')} AS step
       FROM (SELECT count(*)::int AS count, max(k.done_at) AS last, (array_agg(k.title ORDER BY k.done_at DESC, k.id))[1:2] AS titles
         FROM cards k JOIN columns c ON c.id = k.column_id
         WHERE c.board_id = $1 AND k.done_at AT TIME ZONE 'utc' > k.created_at + interval '5 seconds'
         GROUP BY date_trunc('week', k.done_at AT TIME ZONE 'utc') HAVING count(*) >= 3 ORDER BY 1 DESC, 2 DESC LIMIT 2) w`, [boardId]),
  ]);
  const found = activity.map(a => ({ ...weigh(a), a })).filter(m => m.score);
  const best = new Map();
  for (const m of found) {
    const key = m.same || `activity ${m.a.id}`;
    if (!best.has(key) || m.score > best.get(key).score) best.set(key, m);
  }
  return [
    ...[...best.values()].map(({ score, a }) => ({ score, order: a.id, at: a.at, userId: a.userId, userName: a.userName, text: describe(a).text, step: a.step })),
    ...weeks.map(w => ({
      score: 40 + Math.min(w.count, 30), order: 0, at: w.at, userId: null, userName: 'The team', step: w.step,
      text: `finished ${w.count} cards in a week, including ${w.titles.map(t => `“${t}”`).join(' and ')}`,
    })),
  ].sort((x, y) => y.score - x.score || y.at.localeCompare(x.at)).slice(0, MAX_MOMENTS)
    .sort((x, y) => x.at.localeCompare(y.at) || x.order - y.order).map(({ score, order, ...m }) => m);
}

/* ─── The page ──────────────────────────────────────────── */

async function starterOf(query, boardId) {
  const [row] = await query('SELECT note, items FROM onboard_starters WHERE board_id = $1', [boardId]);
  return row || { note: null, items: [] };
}
const doneOf = (items, done) => items.filter(i => done.includes(i));

export async function getCatchup(user, boardId) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  const [starter, members, [began], story] = await Promise.all([
    starterOf(db.query, boardId),
    db.query('SELECT user_id AS id, starter_done AS done, caught_up_at IS NOT NULL AS ready FROM board_members WHERE board_id = $1 AND user_id <> $2', [boardId, board.user_id]),
    db.query(`SELECT ${iso('b.created_at')} AS at, u.name AS by FROM boards b JOIN users u ON u.id = b.user_id WHERE b.id = $1`, [boardId]),
    moments(db.query, boardId),
  ]);
  const me = members.find(m => m.id === user.id);
  return {
    ...starter,
    done: me ? doneOf(starter.items, me.done) : [],
    isNew: Boolean(me && !me.ready),
    began,
    moments: story,
    // How new people are getting on is for the people who set the list up.
    ...(board.role === 'viewer' ? {} : { progress: members.filter(m => !m.ready).map(m => ({ userId: m.id, done: doneOf(starter.items, m.done).length })) }),
  };
}

/** For the strip on the board, while someone is new. */
export async function newHere(query, user, boardId) {
  const [row] = await query(
    `SELECT m.starter_done AS done, s.items FROM board_members m JOIN boards b ON b.id = m.board_id LEFT JOIN onboard_starters s ON s.board_id = b.id
     WHERE m.board_id = $1 AND m.user_id = $2 AND b.user_id <> $2 AND m.caught_up_at IS NULL`, [boardId, user.id]);
  return row ? { total: (row.items || []).length, done: doneOf(row.items || [], row.done).length } : null;
}

/** What new people see first: a note, and things to do, one per line. */
export async function saveStarter(user, body, boardId) {
  const note = text(body.note, 1000, 'note');
  const items = [...new Set((typeof body.items === 'string' ? body.items : '').split('\n').map(line => text(line, 200, 'items')).filter(Boolean))];
  if (items.length > MAX_ITEMS) throw new HttpError(422, `Keep the list to ${MAX_ITEMS} things.`, { items: `Keep the list to ${MAX_ITEMS} things.` });
  await edit(user, boardId, 'editor', async (q, board) => {
    const old = await starterOf(q, boardId);
    if (old.note === note && JSON.stringify(old.items) === JSON.stringify(items)) return;
    await q(
      `INSERT INTO onboard_starters (board_id, note, items) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (board_id) DO UPDATE SET note = excluded.note, items = excluded.items`, [boardId, note, JSON.stringify(items)]);
    await log(q, board, user, 'starter.updated');
  });
}

/** Tick something off, or say you're up to speed. */
export async function updateCatchup(user, body, boardId) {
  await edit(user, boardId, 'viewer', async (q, board) => {
    const [me] = await q('SELECT starter_done AS done, caught_up_at IS NOT NULL AS ready FROM board_members WHERE board_id = $1 AND user_id = $2', [boardId, user.id]);
    if (!me || board.user_id === user.id) throw new HttpError(422, 'This list is for people who join your board.');
    let ready = me.ready || Boolean(body.ready);
    let { done } = me;
    if (body.item !== undefined) {
      const { items } = await starterOf(q, boardId);
      if (!items.includes(body.item)) throw new HttpError(409, 'The list has changed. Close this and open it again.');
      done = items.filter(i => (i === body.item ? Boolean(body.done) : me.done.includes(i)));
      if (done.length === items.length && !me.ready) {
        ready = true;
        await notify(q, board, user, [board.user_id], 'starter');
      }
    }
    await q(
      `UPDATE board_members SET starter_done = $3::jsonb, caught_up_at = CASE WHEN $4 THEN coalesce(caught_up_at, now()) END, updated_at = ${NOW}
       WHERE board_id = $1 AND user_id = $2`, [boardId, user.id, JSON.stringify(done), ready]);
  });
}
