/* The sample project. Anyone can try it without an account: each visitor gets
   their own copy, playing Devon, who has just joined partway through. A copy
   and everyone in it is deleted after a day. The same boards fill the
   temporary database used for local development.

   People in a copy have addresses ending in @sample.invalid. No real account
   can have one, and nothing is ever emailed to or by them. */

import { randomBytes } from 'node:crypto';
import { getDb, hit } from './db.js';
import { HttpError, clientIp } from './http.js';
import { SAMPLE_DOMAIN, SAMPLE_HOURS, deletePeople } from './auth.js';
import sample from './sample-data.js';

const MAX_COPIES = 200;

/** A new copy. Returns who the visitor is, and the board to open. */
export async function startSample(request) {
  if (await hit(`sample:${clientIp(request)}`, 3600) > 10) {
    throw new HttpError(429, 'You\'ve opened the sample project a lot. Please try again in an hour, or create a free account.');
  }
  const db = await getDb();
  await deleteOldSamples();
  const [{ count }] = await db.query('SELECT count(*)::int AS count FROM users WHERE email LIKE $1', [`devon.%@${SAMPLE_DOMAIN}`]);
  if (count >= MAX_COPIES) throw new HttpError(503, 'The sample project is busy right now. Please try again later, or create a free account.');

  return db.tx(async (q) => {
    const copy = randomBytes(9).toString('hex');
    const ids = await newIds(q);
    const users = sample.tables.users.map(({ id, name }) => ({
      id: ids.users[id], name, email: `${name.split(' ')[0].toLowerCase()}.${copy}@${SAMPLE_DOMAIN}`,
      // Not a password hash, so nobody can log in with it. It still makes the session's signature unique.
      password: `none:${randomBytes(32).toString('base64url')}`, created_at: new Date().toISOString().slice(0, 19),
    }));
    await insert(q, 'users', users);
    await insert(q, 'onboard_prefs', users.map(u => ({ user_id: u.id, email_alerts: false, start_hidden: true })));
    for (const [table, rows] of Object.entries(bringUpToDate(sample.tables))) {
      if (table !== 'users') await insert(q, table, rows.map(row => renumber(table, row, ids)));
    }
    return { user: { ...users.find(u => u.name === sample.visitor), sample: true }, boardId: ids.boards[sample.boardId] };
  });
}

export async function deleteOldSamples() {
  await (await getDb()).tx(q => deletePeople(q, `email LIKE $1 AND created_at < (now() AT TIME ZONE 'utc') - make_interval(hours => ${SAMPLE_HOURS})`, [`%@${SAMPLE_DOMAIN}`]));
}

/* ─── Copying ───────────────────────────────────────────── */

const insert = (q, table, rows) => {
  const columns = Object.keys(rows[0]).join(', ');
  return q(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM json_populate_recordset(NULL::${table}, $1::json)`, [JSON.stringify(rows)]);
};

/** A new id for every row, as { table: { oldId: newId } }. */
async function newIds(q) {
  const tables = Object.entries(sample.tables).filter(([, rows]) => rows[0].id);
  const rows = await q(tables.map(([table, list]) => `SELECT '${table}' AS name, nextval(pg_get_serial_sequence('${table}', 'id')) AS id FROM generate_series(1, ${list.length})`).join(' UNION ALL '));
  return Object.fromEntries(tables.map(([table, list]) => {
    const fresh = rows.filter(r => r.name === table).map(r => r.id).sort((a, b) => a - b);
    return [table, Object.fromEntries(list.map((row, i) => [row.id, fresh[i]]))];
  }));
}

const REFERS_TO = {
  user_id: 'users', assignee_id: 'users', asked_by: 'users', actor_id: 'users', board_id: 'boards', column_id: 'columns', card_id: 'cards', blocker_id: 'cards',
  milestone_id: 'onboard_milestones', label_id: 'onboard_labels', comment_id: 'onboard_comments', request_id: 'onboard_requests', welcome_id: 'onboard_welcomes',
};

function renumber(table, row, ids) {
  const out = { ...row };
  if (row.id) out.id = ids[table][row.id];
  for (const [column, target] of Object.entries(REFERS_TO)) if (row[column]) out[column] = ids[target][row[column]];
  if (table === 'onboard_history') out.change = row.change.base ? { base: renumberChange(row.change.base, ids) } : renumberChange(row.change, ids);
  return out;
}

/** The ids inside one row of history (see boardState in core.js). */
function renumberChange(change, ids) {
  const keys = (group, map, fn) => group && Object.fromEntries(Object.entries(group).map(([id, value]) => [map[id], value && fn(value)]));
  const all = (list, map) => list.map(id => map[id]);
  const out = {
    ...change,
    columns: keys(change.columns, ids.columns, c => ({ ...c, cards: all(c.cards, ids.cards) })),
    cards: keys(change.cards, ids.cards, k => ({
      ...k, assigneeId: ids.users[k.assigneeId] ?? null, milestoneId: ids.onboard_milestones[k.milestoneId] ?? null,
      labels: all(k.labels, ids.onboard_labels), blockedBy: all(k.blockedBy, ids.cards), helpers: all(k.helpers, ids.users),
      checklist: k.checklist.map(i => ({ ...i, id: ids.onboard_checklist[i.id] })),
    })),
    labels: keys(change.labels, ids.onboard_labels, l => l),
    milestones: keys(change.milestones, ids.onboard_milestones, m => m),
  };
  return JSON.parse(JSON.stringify(out)); // leaves out what didn't change
}

/** Move every date along, so the project is always in the middle of things. */
function bringUpToDate(tables) {
  const made = Date.parse(sample.madeAt);
  const seconds = Math.floor((Date.now() - made) / 1000) * 1000;
  const days = Math.floor(Date.now() / 86400000) * 86400000 - Math.floor(made / 86400000) * 86400000;
  return JSON.parse(JSON.stringify(tables).replace(/\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d+)?(\+00:00)?)?/g, (all, time, fraction, zone) => (time
    ? new Date(Date.parse(zone ? all : `${all}Z`) + seconds).toISOString().replace('Z', zone || '')
    : new Date(Date.parse(all) + days).toISOString().slice(0, 10))));
}
