import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../api/app/[resource].js';
import { getDb } from '../lib/db.js';
import { remindClients } from '../lib/welcome.js';
import { browser, people, start } from './helpers.js';

const sent = [];
const realFetch = globalThis.fetch;
before(async () => {
  process.env.NODE_ENV = 'test';
  await start();
  Object.assign(process.env, { RESEND_API_KEY: 'test', EMAIL_FROM: 'OnBoard <x@example.com>', SITE_URL: 'https://onboard.test' });
  globalThis.fetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}'); };
});
after(() => { globalThis.fetch = realFetch; });

const o = (...args) => people.owner.call(...args);
const client = browser('10.9.9.9');
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const STEPS = [
  { kind: 'question', title: 'About you', message: 'What do you do?' }, { kind: 'files', title: 'Logo' },
  { kind: 'approval', title: 'Quote' }, { kind: 'date', title: 'Start' },
];
async function setup(more = {}) {
  const res = await o('POST', 'onboarding', {
    boardName: 'Site for Priya', clientName: 'Priya', clientEmail: 'priya@client.example', remindDays: 3, intro: 'Hello',
    steps: STEPS, work: [{ title: 'Design', days: 5 }, { title: 'Some day', days: '' }], ...more,
  });
  assert.equal(res.status, 201, res.error);
  const { id, boardId } = res.onboarding;
  const get = async (who = 'owner') => (await people[who].call('GET', `onboarding?board=${boardId}`)).onboarding;
  const token = (await get()).link.split('#')[1];
  const answer = (i, body) => get().then(w => client.call('POST', 'welcome-answer', { token, step: w.steps[i].id, ...body }));
  const cards = async () => (await o('GET', `board?id=${boardId}`)).columns.flatMap(c => c.cards.map(k => ({ ...k, column: c.name })));
  return { id, boardId, get, token, answer, cards };
}
async function upload(token, step, name) {
  const res = await api.POST(new Request('https://onboard.test/api/app/welcome-upload', {
    method: 'POST', headers: { origin: 'https://onboard.test', 'content-type': 'image/png', 'x-file-name': name, 'x-request-token': token, 'x-step': String(step) }, body: 'png',
  }));
  return { status: res.status, ...(await res.json()) };
}

test('a client works through everything, and the project starts', async () => {
  const w = await setup();
  const { boardId, token } = w;
  await o('POST', 'members', { boardId, email: people.viewer.email, role: 'viewer' });
  assert.equal((await w.get('viewer')).link, undefined);
  assert.equal((await w.get('viewer')).clientEmail, undefined);
  assert.equal((await people.stranger.call('GET', `onboarding?board=${boardId}`)).status, 404);
  assert.equal((await people.viewer.call('POST', 'onboarding-send', { id: w.id })).status, 403);

  // Nobody is waiting until the client has the link.
  assert.ok((await w.cards()).every(k => !k.waitingSince));
  assert.equal((await o('GET', `insight?board=${boardId}`)).client.waiting, 0);
  sent.length = 0;
  assert.equal((await o('POST', 'onboarding-send', { id: w.id, email: true })).emailed, true);
  assert.deepEqual([sent[0].to, sent[0].reply_to], [['priya@client.example'], people.owner.email]);
  assert.ok(sent[0].text.includes(`https://onboard.test/welcome#${token}`));
  assert.equal((await w.cards()).filter(k => k.waitingSince).length, 4);

  const view = await client.call('POST', 'welcome-view', { token });
  assert.deepEqual([view.from, view.to, view.project, view.intro, view.steps.length], ['owner', 'Priya', 'Site for Priya', 'Hello', 4]);
  assert.ok(!JSON.stringify(view).includes('Design')); // the rest of the board stays private

  assert.equal((await w.answer(0, { answer: '' })).status, 422);
  assert.deepEqual((await w.answer(0, { answer: 'We bake bread' })).finished, false);
  assert.equal((await w.cards()).find(k => k.title === 'About you').column, 'Done');
  await w.answer(0, { answer: 'We bake bread and cakes' }); // they can fix it
  assert.equal((await w.get()).steps[0].answer, 'We bake bread and cakes');

  assert.equal((await w.answer(1, { answer: '' })).status, 422);
  const { steps } = await w.get();
  assert.equal((await upload(token, steps[1].id, 'logo.png')).status, 201);
  assert.equal((await upload(token, 999999, 'logo.png')).status, 410);
  assert.equal((await w.answer(1, {})).status, 200);
  assert.equal((await w.cards()).find(k => k.title === 'Logo').fileCount, 1);

  // Asking for changes keeps it open until it's approved.
  assert.equal((await w.answer(2, { decision: 'changes', answer: 'Too much' })).status, 200);
  assert.equal((await w.answer(2, { decision: 'approved' })).status, 409);
  assert.equal((await w.answer(3, { answer: '2020-01-01' })).status, 422);
  assert.equal((await w.answer(3, { answer: day(10) })).finished, false);
  assert.deepEqual((await o('GET', `board?id=${boardId}`)).onboarding, { id: w.id, client: 'Priya', sent: true, total: 4, done: 3 });
  assert.equal((await o('PATCH', 'onboarding-step', { id: w.id, requestId: (await w.get()).steps[0].id })).status, 409);
  assert.equal((await o('PATCH', 'onboarding-step', { id: w.id, requestId: (await w.get()).steps[2].id })).status, 200);
  assert.equal((await w.cards()).find(k => k.title === 'Design').dueDate, null);
  assert.equal((await w.answer(2, { decision: 'approved' })).finished, true);

  const cards = await w.cards();
  assert.deepEqual(['Design', 'Some day'].map(t => cards.find(k => k.title === t).dueDate), [day(15), null]);
  assert.equal(cards.find(k => k.title === 'Design').dueAfter, null);
  assert.equal((await o('GET', `board?id=${boardId}`)).onboarding, null);
  assert.equal((await w.get()).startsOn, day(10));
  const news = (await o('GET', 'inbox')).items[0];
  assert.deepEqual([news.kind, news.userName, news.meta.start], ['onboarded', 'Priya', day(10)]);
  assert.equal((await client.call('POST', 'welcome-view', { token })).finished, true);
  const again = (await client.call('POST', 'welcome-view', { token })).steps[0].id;
  assert.equal((await client.call('POST', 'welcome-answer', { token, step: again, answer: 'x' })).status, 409);
  const rewind = await o('GET', `rewind?board=${boardId}`);
  assert.equal(rewind.steps.length, 5);
});

test('a client only gets their own files', async () => {
  const [a, b] = [await setup(), await setup({ boardName: 'Other', clientName: 'Sam' })];
  const steps = (await a.get()).steps;
  const add = (cardId, name) => api.POST(new Request(`https://onboard.test/api/app/files?card=${cardId}`, {
    method: 'POST', headers: { origin: 'https://onboard.test', cookie: people.owner.cookie, 'content-type': 'text/plain', 'x-file-name': name }, body: 'secret',
  })).then(r => r.json());
  const { file: quote } = await add(steps[2].cardId, 'quote.pdf');
  const { file: internal } = await add(steps[1].cardId, 'notes.txt');
  const view = await client.call('POST', 'welcome-view', { token: a.token });
  assert.deepEqual(view.steps.map(s => s.files.map(f => f.name)), [[], [], ['quote.pdf'], []]);
  const get = (token, id) => api.POST(new Request('https://onboard.test/api/app/welcome-file', {
    method: 'POST', headers: { origin: 'https://onboard.test', 'content-type': 'application/json' }, body: JSON.stringify({ token, id }) }));
  assert.equal(await (await get(a.token, quote.id)).text(), 'secret');
  assert.equal((await get(a.token, internal.id)).status, 404);
  assert.equal((await get(b.token, quote.id)).status, 404);
  assert.equal((await client.call('POST', 'welcome-answer', { token: b.token, step: steps[0].id, answer: 'x' })).status, 410);
  assert.equal((await client.call('POST', 'welcome-view', { token: a.token.replace(/^\d+/, String(b.id)) })).status, 404);
  assert.equal((await client.call('POST', 'request-view', { token: a.token })).status, 404);
});

test('reminders say what is left, and stop', async () => {
  const w = await setup();
  const db = await getDb();
  const later = () => db.query('UPDATE onboard_welcomes SET sent_at = sent_at - interval \'3 days\', emailed_at = emailed_at - interval \'3 days\' WHERE id = $1', [w.id]);
  await db.query('UPDATE onboard_requests SET answered_at = answered_at - interval \'30 days\'');
  sent.length = 0;
  await remindClients();
  assert.equal(sent.length, 0); // never sent, so nothing to remind about
  await o('POST', 'onboarding-send', { id: w.id });
  await remindClients();
  assert.equal(sent.length, 0);
  await w.answer(0, { answer: 'Hi' });
  await db.query('UPDATE onboard_requests SET answered_at = now() - interval \'9 days\' WHERE welcome_id = $1 AND answered_at IS NOT NULL', [w.id]);
  sent.length = 0;
  await later();
  await remindClients();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /- Logo\n- Quote\n- Start/);
  await remindClients();
  assert.equal(sent.length, 1);
  for (let i = 0; i < 8; i++) { await later(); await remindClients(); }
  assert.equal(sent.length, 5);
  await db.query('UPDATE onboard_welcomes SET reminders = 0 WHERE id = $1', [w.id]);
  await client.call('POST', 'welcome-quiet', { token: w.token });
  await later();
  await remindClients();
  assert.equal(sent.length, 5);
});

test('templates, extra steps, starting early and closing', async () => {
  const bad = body => o('POST', 'onboarding', { boardName: 'X', clientName: 'C', steps: STEPS, ...body });
  const count = (await o('GET', 'boards')).boards.length;
  for (const body of [{ steps: [] }, { clientEmail: 'nope' }, { clientName: '' }, { steps: [STEPS[3], STEPS[3]] }, { work: [{ title: 'x', days: -1 }] }, { boardName: '' }]) assert.equal((await bad(body)).status, 422);
  assert.equal((await o('GET', 'boards')).boards.length, count); // no empty boards left behind

  const w = await setup({ saveAs: 'Mine' });
  await setup({ saveAs: 'mine', intro: 'Newer' });
  const own = (await o('GET', 'onboarding-templates')).templates.filter(t => t.own);
  assert.deepEqual(own.map(t => [t.name, t.intro, t.steps.length, t.work[0]]), [['mine', 'Newer', 4, { title: 'Design', days: 5 }]]);
  assert.ok((await people.editor.call('GET', 'onboarding-templates')).templates.every(t => !t.own));
  await o('DELETE', `onboarding-templates?id=${own[0].id}`);

  assert.equal((await o('POST', 'onboarding', { boardId: w.boardId, clientName: 'C', steps: STEPS })).status, 409);
  assert.equal((await o('POST', 'onboarding-step', { id: w.id, kind: 'date', title: 'Again' })).status, 422);
  assert.equal((await o('POST', 'onboarding-step', { id: w.id, kind: 'question', title: 'One more' })).status, 200);
  assert.equal((await w.get()).steps.at(-1).title, 'One more');
  await o('PATCH', `onboarding?id=${w.id}`, { finish: true });
  assert.equal((await w.get()).startsOn, day(0));
  assert.equal((await w.cards()).find(k => k.title === 'Design').dueDate, day(5));
  assert.equal((await o('PATCH', `onboarding?id=${w.id}`, { finish: true })).status, 409);

  const { onboarding: next } = await o('POST', 'onboarding', { boardId: w.boardId, clientName: 'C', steps: STEPS });
  const token = (await w.get()).link.split('#')[1];
  await o('DELETE', `onboarding?id=${next.id}`);
  assert.equal((await client.call('POST', 'welcome-view', { token })).status, 410);
});

test('the getting-started list', async () => {
  const p = browser('10.7.7.7');
  await p.call('POST', 'signup', { name: 'New', email: 'new@example.com', password: 'correct horse' });
  const list = async () => (await p.call('GET', 'boards')).start;
  assert.deepEqual(await list(), { board: false, card: false, invite: false, client: false });
  const { board } = await p.call('POST', 'boards', { name: 'B', starterColumns: true });
  const { columns } = await p.call('GET', `board?id=${board.id}`);
  await p.call('POST', 'cards', { columnId: columns[0].id, title: 'C' });
  assert.deepEqual(await list(), { board: true, card: true, invite: false, client: false });
  await p.call('DELETE', 'start');
  assert.equal(await list(), null);
});
