/* Looking back and ahead: Rewind, the finish-date forecast, reports, and
   following someone's screen. */

import { getDb } from './db.js';
import { HttpError } from './http.js';
import { FREE, needPro, planOf } from './billing.js';
import { moments } from './catchup.js';
import { WAITING, iso, access, applyChange } from './core.js';

/* ─── Rewind ────────────────────────────────────────────── */

const MAX_STEPS = 2000;
const RECENT = `h.at > now() - interval '${FREE.historyDays} days'`;

/** Every recorded change, newest last, without what changed. */
export async function rewindSteps(user, boardId) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  const { pro } = await planOf(db.query, board.user_id);
  const steps = await db.query(
    `SELECT h.id, ${iso('h.at AT TIME ZONE \'utc\'')} AS at, h.user_id AS "userId", coalesce(u.name, 'OnBoard') AS "userName"
     FROM onboard_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.board_id = $1 AND NOT (h.change ? 'base')${pro ? '' : ` AND ${RECENT}`}
     ORDER BY h.id DESC LIMIT ${MAX_STEPS}`, [boardId]);
  const older = pro ? [] : await db.query(`SELECT 1 FROM onboard_history h WHERE h.board_id = $1 AND NOT (h.change ? 'base') AND NOT ${RECENT} LIMIT 1`, [boardId]);
  return { steps: steps.reverse(), limitedTo: older.length ? FREE.historyDays : null };
}

/** The free plan goes back a month, apart from the few big moments that new teammates are shown. */
async function needRecent(query, user, board, stepId) {
  const [step] = await query(`SELECT ${RECENT} AS recent FROM onboard_history h WHERE h.id = $1 AND h.board_id = $2`, [stepId, board.id]);
  if (!step || step.recent || (await planOf(query, board.user_id)).pro) return;
  if ((await moments(query, board.id)).some(m => m.step === stepId)) return;
  await needPro(query, user, board.user_id, `Changes from more than ${FREE.historyDays} days ago are`);
}

/** The board as it was just after one change, and which cards that change touched. */
export async function rewindTo(user, boardId, stepId) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  await needRecent(db.query, user, board, stepId);
  const rows = await db.query(
    `SELECT id, change FROM onboard_history WHERE board_id = $1 AND id <= $2
       AND id >= (SELECT max(id) FROM onboard_history WHERE board_id = $1 AND id <= $2 AND change ? 'base') ORDER BY id`, [boardId, stepId]);
  if (rows.at(-1)?.id !== stepId) throw new HttpError(404, 'That moment isn\'t in this board\'s history.');
  const state = rows.reduce((s, r) => applyChange(s, r.change), null);
  const people = await db.query(
    'SELECT id, name FROM users WHERE id IN (SELECT value::bigint FROM jsonb_array_elements_text($1::jsonb))',
    [JSON.stringify([...new Set(Object.values(state.cards).flatMap(k => [k.assigneeId, ...(k.helpers || [])]).filter(Boolean))])]);
  return { state, people, touched: Object.keys(rows.at(-1).change.cards || {}).map(Number) };
}

/* ─── Forecast ──────────────────────────────────────────────
   Plays out the rest of the board a few thousand times. Each simulated day
   finishes as many cards as some real day in the last eight weeks did, quiet
   days included. The date half of the runs beat is "likely"; the date 85% of
   them beat is "safe".
   ─────────────────────────────────────────────────────────── */

const DAY = 86400000;
const WINDOW = 56;
const RUNS = 2000;
const HORIZON = 730;
const NEEDED = 5;

function random(seed) { // the same board gives the same answer every time
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `perDay`: cards finished on each past day. Returns how many days until each amount is done. */
export function forecast(perDay, amounts) {
  const next = random(perDay.length * 7919 + amounts.reduce((a, b) => a * 31 + b, 7));
  const top = Math.max(...amounts);
  const runs = amounts.map(() => []);
  for (let r = 0; r < RUNS; r++) {
    let done = 0;
    let days = 0;
    const hit = amounts.map(n => (n ? null : 0));
    while (done < top && days < HORIZON) {
      days += 1;
      done += perDay[Math.floor(next() * perDay.length)];
      amounts.forEach((n, i) => { if (hit[i] === null && done >= n) hit[i] = days; });
    }
    hit.forEach((d, i) => runs[i].push(d ?? HORIZON));
  }
  return runs.map((list) => {
    list.sort((a, b) => a - b);
    return { likely: list[Math.floor(RUNS * 0.5)], safe: list[Math.floor(RUNS * 0.85)] };
  });
}

/* ─── Reports ───────────────────────────────────────────── */

export async function getInsight(user, boardId, now = Date.now()) {
  const db = await getDb();
  const board = await access(db.query, user, boardId);
  const { pro } = await planOf(db.query, board.user_id);
  const today = new Date(now).toISOString().slice(0, 10);
  const CARDS = 'FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1';
  // Cards that arrived already done, like imported ones, say nothing about the team's pace.
  const FINISHED = 'k.done_at AT TIME ZONE \'utc\' > k.created_at + interval \'5 seconds\'';
  const OPEN = 'k.done_at IS NULL AND k.archived_at IS NULL AND c.archived_at IS NULL';
  const [finished, open, milestones, reasons, moved, [client], [pace], time] = await Promise.all([
    db.query(`SELECT to_char(k.done_at AT TIME ZONE 'utc', 'YYYY-MM-DD') AS day, count(*)::int AS count ${CARDS} AND ${FINISHED} GROUP BY 1`, [boardId]),
    db.query(
      `SELECT k.id, k.assignee_id AS "assigneeId", k.assignment, k.milestone_id AS "milestoneId", to_char(k.due_date, 'YYYY-MM-DD') AS due ${CARDS} AND ${OPEN}`, [boardId]),
    db.query('SELECT id, name, to_char(date, \'YYYY-MM-DD\') AS date FROM onboard_milestones WHERE board_id = $1 ORDER BY date, id', [boardId]),
    db.query(
      `SELECT coalesce(d.reason, 'none') AS reason, count(*)::int AS count, coalesce(sum(d.to_date - d.from_date), 0)::int AS days
       FROM onboard_date_changes d JOIN cards k ON k.id = d.card_id JOIN columns c ON c.id = k.column_id
       WHERE c.board_id = $1 AND d.to_date > d.from_date GROUP BY 1 ORDER BY 2 DESC, 1`, [boardId]),
    db.query(
      `SELECT k.id, k.title, count(*)::int AS moves, coalesce(sum(d.to_date - d.from_date), 0)::int AS days
       FROM onboard_date_changes d JOIN cards k ON k.id = d.card_id JOIN columns c ON c.id = k.column_id
       WHERE c.board_id = $1 AND k.archived_at IS NULL GROUP BY k.id HAVING count(*) > 1 ORDER BY 3 DESC, 4 DESC LIMIT 5`, [boardId]),
    db.query(
      `SELECT (count(*) FILTER (WHERE ${WAITING}))::int AS waiting,
         (count(*) FILTER (WHERE r.answered_at IS NOT NULL))::int AS answered,
         (avg(extract(epoch FROM r.answered_at - r.created_at)) / 86400)::float AS days
       FROM onboard_requests r JOIN cards k ON k.id = r.card_id JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1`, [boardId]),
    db.query(
      `SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (k.done_at AT TIME ZONE 'utc') - k.created_at)) FILTER (WHERE ${FINISHED}) / 86400)::float AS days,
         to_char(min(k.created_at), 'YYYY-MM-DD') AS first ${CARDS}`, [boardId]),
    db.query(
      `SELECT t.user_id AS "userId", sum(t.minutes)::int AS total, coalesce(sum(t.minutes) FILTER (WHERE t.started_at > now() - interval '7 days'), 0)::int AS week
       FROM onboard_time t JOIN cards k ON k.id = t.card_id JOIN columns c ON c.id = k.column_id
       WHERE c.board_id = $1 AND t.minutes IS NOT NULL GROUP BY 1`, [boardId]),
  ]);

  const perDate = new Map(finished.map(f => [f.day, f.count]));
  const at = back => new Date(Date.parse(today) - back * DAY).toISOString().slice(0, 10);

  // Weeks start on Monday. The current one is last.
  const monday = (new Date(today).getUTCDay() + 6) % 7;
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = monday + (7 - i) * 7;
    let count = 0;
    for (let d = start; d > start - 7 && d >= 0; d--) count += perDate.get(at(d)) || 0;
    return { start: at(start), count };
  });

  // Whole days only, starting when the board did.
  const age = pace.first ? Math.round((Date.parse(today) - Date.parse(pace.first)) / DAY) : 0;
  const perDay = Array.from({ length: Math.min(WINDOW, age) }, (_, i) => perDate.get(at(i + 1)) || 0);
  const sample = perDay.reduce((a, b) => a + b, 0);
  const enough = pro && sample >= NEEDED && perDay.length >= 7;
  const inOrder = milestones.map((m, i) => ({
    ...m,
    open: open.filter(k => k.milestoneId === m.id).length,
    // Earlier milestones come first, so their cards have to be done too.
    ahead: open.filter(k => milestones.slice(0, i + 1).some(x => x.id === k.milestoneId)).length,
  }));
  const dates = enough ? forecast(perDay, [open.length, ...inOrder.map(m => m.ahead)]) : [];
  const asDates = f => f && { likely: at(-f.likely), safe: at(-f.safe), beyond: f.safe >= HORIZON };

  const people = new Map();
  for (const k of open) {
    const p = people.get(k.assigneeId) || { userId: k.assigneeId, open: 0, overdue: 0, week: 0, asked: 0 };
    p.open += 1;
    if (k.due && k.due < today) p.overdue += 1;
    else if (k.due && k.due <= at(-7)) p.week += 1;
    if (k.assignment === 'asked') p.asked += 1;
    people.set(k.assigneeId, p);
  }
  return {
    open: open.length,
    weeks,
    forecast: { ...(pro ? {} : { needsPro: true }), enough, needed: NEEDED, finished: sample, days: perDay.length, ...(enough && open.length ? asDates(dates[0]) : {}) },
    milestones: inOrder.map(({ ahead, ...m }, i) => ({ ...m, ...(enough && m.open ? asDates(dates[i + 1]) : {}) })),
    workload: [...people.values()],
    promises: { reasons, moved },
    client,
    medianDays: pace.days,
    time,
  };
}

/* ─── Follow me ─────────────────────────────────────────── */

const PRESENTING_SECONDS = 15;

/** Share where you are on the board, or stop. Sent every few seconds while presenting. */
export async function present(user, body, boardId) {
  const db = await getDb();
  await access(db.query, user, boardId);
  if (!body) {
    await db.query('DELETE FROM onboard_presenting WHERE board_id = $1 AND user_id = $2', [boardId, user.id]);
    return;
  }
  const screen = JSON.stringify(body.screen && typeof body.screen === 'object' ? body.screen : {});
  if (screen.length > 2000) throw new HttpError(422, 'That can\'t be shared.');
  const saved = await db.query(
    `INSERT INTO onboard_presenting (board_id, user_id, screen, seen_at) VALUES ($1, $2, $3::jsonb, now())
     ON CONFLICT (board_id) DO UPDATE SET user_id = excluded.user_id, screen = excluded.screen, seen_at = now()
     WHERE onboard_presenting.user_id = excluded.user_id OR onboard_presenting.seen_at < now() - interval '${PRESENTING_SECONDS} seconds'
     RETURNING user_id`, [boardId, user.id, screen]);
  if (!saved.length) throw new HttpError(409, 'Someone else is presenting right now.');
}

export async function presentingOn(query, boardId) {
  const [row] = await query(
    `SELECT user_id AS "userId", screen FROM onboard_presenting WHERE board_id = $1 AND seen_at > now() - interval '${PRESENTING_SECONDS} seconds'`, [boardId]);
  return row || null;
}
