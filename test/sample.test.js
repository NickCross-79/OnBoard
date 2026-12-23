import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, setDb } from '../lib/db.js';
import { localDb } from '../scripts/local-db.js';
import { addDemoData } from '../scripts/demo-data.js';
import { runDaily } from '../lib/alerts.js';
import { deleteOldSamples } from '../lib/sample.js';
import { clearExpired } from '../lib/auth.js';
import sample from '../lib/sample-data.js';
import { browser, people, start } from './helpers.js';

before(start);

const open = async (ip) => {
  const b = browser(ip);
  const res = await b.call('POST', 'sample');
  assert.equal(res.status, 201);
  return Object.assign(b, { boardId: res.boardId, user: res.user });
};

test('each visitor gets their own copy, in the middle of things', async () => {
  const [a, b] = [await open('10.1.0.1'), await open('10.1.0.2')];
  assert.notEqual(a.boardId, b.boardId);
  assert.equal((await a.call('GET', `board?id=${b.boardId}`)).status, 404);
  const board = await a.call('GET', `board?id=${a.boardId}`);
  assert.deepEqual([board.board.name, board.board.role], ['Product Launch', 'editor']);
  assert.equal(board.newHere.total, 3);
  const cards = board.columns.flatMap(c => c.cards);
  assert.ok(cards.some(k => k.assigneeId === a.user.id));
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(cards.find(k => k.title === 'Check analytics events').dueDate, today);
  assert.ok((await a.call('GET', 'boards')).boards.length === 2);
  assert.ok((await a.call('GET', 'inbox')).items.length);

  // Every step of the history was renumbered to this copy.
  const { steps } = await a.call('GET', `rewind?board=${a.boardId}`);
  const ids = new Set((await (await getDb()).query('SELECT k.id FROM cards k JOIN columns c ON c.id = k.column_id WHERE c.board_id = $1', [a.boardId])).map(k => k.id));
  for (const step of [steps[0], steps[Math.floor(steps.length / 2)], steps.at(-1)]) {
    const { state } = await a.call('GET', `rewind?board=${a.boardId}&step=${step.id}`);
    assert.ok(Object.keys(state.cards).every(id => ids.has(Number(id))));
  }
  const catchup = await a.call('GET', `catchup?board=${a.boardId}`);
  assert.ok(catchup.moments.length >= 4);
  assert.ok(catchup.moments.some(m => m.step));
  assert.match(catchup.moments.at(-1).text, /^added Devon Park/); // just now, not weeks ago

  // They can change things, including after rewinding material was copied in.
  const { id } = cards.find(k => k.title === 'Prepare press kit');
  assert.equal((await a.call('POST', 'promise', { cardId: id, answer: 'accept' })).status, 200);
  assert.equal((await a.call('POST', 'comments', { cardId: id, body: 'On it' })).status, 201);
  assert.equal((await a.call('GET', `insight?board=${a.boardId}`)).status, 200);
});

test('a visitor can\'t reach real people, store files or keep the account', async (t) => {
  const v = await open('10.1.0.3');
  const { board } = await v.call('POST', 'boards', { name: 'Mine', starterColumns: true });
  for (const [method, path, body] of [
    ['POST', 'members', { boardId: board.id, email: 'owner@example.com', role: 'viewer' }],
    ['PATCH', 'profile', { name: 'X', email: 'x@example.com' }], ['DELETE', 'profile', { password: '' }],
    ['POST', 'password', {}], ['POST', 'files?card=1'], ['POST', 'import', {}], ['PATCH', 'requests?id=1'],
  ]) assert.equal((await v.call(method, path, body)).status, 403, path);

  Object.assign(process.env, { RESEND_API_KEY: 'x', EMAIL_FROM: 'x@example.com' });
  t.after(() => { delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM; });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}'); });
  const { columns } = await v.call('GET', `board?id=${board.id}`);
  const { card } = await v.call('POST', 'cards', { columnId: columns[0].id, title: 'Ask' });
  const asked = await v.call('POST', 'requests', { cardId: card.id, kind: 'files', message: 'Hi', clientName: 'Real person', clientEmail: 'real@example.com' });
  assert.deepEqual([asked.status, asked.emailed], [201, false]);

  // Nor can whoever has the link upload anything.
  const { 'POST': POST } = await import('../api/app/[resource].js');
  const upload = await POST(new Request('https://onboard.test/api/app/request-upload', {
    method: 'POST', body: 'data', headers: { origin: 'https://onboard.test', 'content-type': 'text/plain', 'x-file-name': 'a.txt', 'x-request-token': asked.link.split('#')[1] },
  }));
  assert.equal(upload.status, 403);

  const { onboarding } = await v.call('POST', 'onboarding', { boardName: 'P', clientName: 'Real', clientEmail: 'real@example.com', remindDays: 1, steps: [{ kind: 'question', title: 'Q', message: 'Q' }], work: [] });
  assert.ok(onboarding.id);
  assert.equal((await v.call('POST', 'onboarding-send', { id: onboarding.id, email: true })).status, 422);
  await (await getDb()).query('UPDATE onboard_welcomes SET sent_at = now() - interval \'5 days\'');
  const { remindClients } = await import('../lib/welcome.js');
  await runDaily(new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`), remindClients);
  assert.deepEqual(sent, []);
});

test('sample accounts are closed after a day, and nothing of theirs is left', async () => {
  const v = await open('10.1.0.4');
  const db = await getDb();
  await db.query('UPDATE users SET created_at = created_at - interval \'25 hours\' WHERE email LIKE \'%@sample.invalid\'');
  assert.equal((await v.call('GET', 'session')).user, null);
  await deleteOldSamples();
  assert.equal((await db.query('SELECT 1 FROM users WHERE email LIKE \'%.invalid\'')).length, 0);
  assert.equal((await db.query('SELECT 1 FROM boards WHERE id = $1', [v.boardId])).length, 0);
  assert.equal((await people.owner.call('GET', 'session')).user.name, 'owner');
});

test('who can\'t open the sample, and how often', async () => {
  assert.equal((await people.owner.call('POST', 'sample')).status, 409);
  const b = browser('10.1.0.5');
  for (let i = 0; i < 10; i++) assert.equal((await b.call('POST', 'sample')).status, 201);
  assert.equal((await b.call('POST', 'sample')).status, 429);
  assert.equal((await browser('10.1.0.6').call('POST', 'signup', { name: 'X', email: 'x@sample.invalid', password: 'longenough' })).status, 422);
});

test('expired records are cleared, and a deleted account leaves no reset record', async () => {
  const db = await getDb();
  await db.query('INSERT INTO onboard_rate_limits (key, hits, resets_at) VALUES (\'old\', 1, now() - interval \'1 minute\')');
  await db.query('INSERT INTO password_reset_tokens (email, token, created_at) VALUES (\'old@example.com\', \'x\', now() - interval \'2 days\')');
  await clearExpired();
  assert.equal((await db.query('SELECT 1 FROM onboard_rate_limits WHERE key = \'old\'')).length, 0);
  assert.equal((await db.query('SELECT 1 FROM password_reset_tokens')).length, 0);
  await db.query('INSERT INTO password_reset_tokens (email, token, created_at) VALUES ($1, \'y\', now() AT TIME ZONE \'utc\')', [people.stranger.email]);
  assert.equal((await people.stranger.call('DELETE', 'profile', { password: 'correct horse' })).status, 200);
  assert.equal((await db.query('SELECT 1 FROM password_reset_tokens')).length, 0);
});

test('the saved sample matches what the app makes today', async () => {
  // If this fails: npm run build-sample
  const db = await setDb(localDb());
  await addDemoData(true);
  for (const [table, rows] of Object.entries(sample.tables)) {
    const now = (await db.query(`SELECT to_json(t) AS row FROM ${table} t`)).map(r => r.row);
    assert.equal(rows.length, now.length, table);
    if (table !== 'users') assert.deepEqual(Object.keys(rows[0]).sort(), Object.keys(now[0]).sort(), table);
  }
});
