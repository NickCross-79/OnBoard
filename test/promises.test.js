import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../api/app/[resource].js';
import { getDb } from '../lib/db.js';
import { runDaily } from '../lib/alerts.js';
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

async function setup(card = {}) {
  const { board } = await people.owner.call('POST', 'boards', { name: 'Board', starterColumns: true });
  for (const role of ['editor', 'viewer']) await people.owner.call('POST', 'members', { boardId: board.id, email: people[role].email, role });
  const columns = (await people.owner.call('GET', `board?id=${board.id}`)).columns.map(c => c.id);
  const { card: saved } = await people.owner.call('POST', 'cards', { columnId: columns[0], title: 'Card', ...card });
  return { id: board.id, columns, card: saved.id };
}
const cardOn = async (b, who = 'owner') => (await people[who].call('GET', `board?id=${b.id}`)).columns.flatMap(c => c.cards).find(c => c.id === b.card);
const latest = async who => (await people[who].call('GET', 'inbox')).items[0];

test('a card is a request until the person agrees', async () => {
  const b = await setup({ assigneeId: people.editor.id, dueDate: '2030-05-10' });
  const answer = (who, body) => people[who].call('POST', 'promise', { cardId: b.card, ...body });
  assert.equal((await cardOn(b)).assignment, 'asked');
  assert.equal((await answer('owner', { answer: 'accept' })).status, 403);
  assert.equal((await answer('stranger', { answer: 'accept' })).status, 404);

  assert.equal((await answer('editor', { answer: 'suggest', date: '2030-05-10' })).status, 422);
  await answer('editor', { answer: 'suggest', date: '2030-05-14', note: 'Away Friday' });
  assert.deepEqual((await cardOn(b)).proposal, { date: '2030-05-14', note: 'Away Friday' });
  assert.equal((await latest('owner')).kind, 'suggested');
  assert.equal((await people.viewer.call('POST', 'suggestion', { cardId: b.card, accept: true })).status, 403);
  await people.owner.call('POST', 'suggestion', { cardId: b.card, accept: true });
  let card = await cardOn(b);
  assert.deepEqual([card.dueDate, card.assignment, card.proposal, card.moves], ['2030-05-14', 'accepted', null, 1]);
  assert.equal((await people.owner.call('POST', 'suggestion', { cardId: b.card, accept: true })).status, 409);

  // A later date is a favour; an earlier one needs a new yes.
  await people.owner.call('PATCH', `cards?id=${b.card}`, { dueDate: '2030-05-20', dateReason: 'client', dateNote: 'No logo yet' });
  assert.equal((await cardOn(b)).assignment, 'accepted');
  await people.owner.call('PATCH', `cards?id=${b.card}`, { dueDate: '2030-05-02', dateReason: 'nonsense' });
  assert.equal((await cardOn(b)).assignment, 'asked');
  const { dates, activity } = await people.owner.call('GET', `card?id=${b.card}`);
  assert.deepEqual(dates.map(d => [d.from, d.to, d.reason, d.note]), [
    ['2030-05-20', '2030-05-02', null, null], ['2030-05-14', '2030-05-20', 'client', 'No logo yet'], ['2030-05-10', '2030-05-14', 'people', 'Away Friday']]);
  assert.ok(activity.some(a => a.text.endsWith('(waiting on client)')));

  await answer('editor', { answer: 'decline', note: 'Too much on' });
  card = await cardOn(b);
  assert.deepEqual([card.assigneeId, card.assignment], [null, null]);
  assert.equal((await latest('owner')).meta.note, 'Too much on');
});

test('taking a card yourself needs no answer, and viewers can answer for theirs', async () => {
  const b = await setup({ assigneeId: people.owner.id });
  assert.equal((await cardOn(b)).assignment, 'accepted');
  await people.owner.call('PATCH', `cards?id=${b.card}`, { assigneeId: people.viewer.id });
  assert.equal((await people.viewer.call('POST', 'promise', { cardId: b.card, answer: 'accept' })).status, 200);
  assert.equal((await cardOn(b)).assignment, 'accepted');
});

const post = (path, body, headers = {}) => api.POST(new Request(`https://onboard.test/api/app/${path}`, {
  method: 'POST', headers: { origin: 'https://onboard.test', 'content-type': 'application/json', 'x-forwarded-for': '9.9.9.9', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
}));

test('a client can answer with only their link, once', async () => {
  const b = await setup();
  assert.equal((await people.viewer.call('POST', 'requests', { cardId: b.card, kind: 'question', clientName: 'Cleo', message: 'Which blue?' })).status, 403);
  const ask = await people.editor.call('POST', 'requests', { cardId: b.card, kind: 'question', clientName: 'Cleo', clientEmail: 'cleo@client.example', message: 'Which blue?' });
  assert.equal(ask.emailed, true);
  const mail = sent.at(-1);
  assert.deepEqual(mail.to, ['cleo@client.example']);
  assert.ok(mail.text.includes(ask.link));
  assert.ok((await cardOn(b)).waitingSince);
  assert.equal((await people.viewer.call('GET', `card?id=${b.card}`)).requests[0].link, undefined);

  const token = ask.link.split('#')[1];
  const seen = await (await post('request-view', { token })).json();
  assert.deepEqual([seen.message, seen.from, seen.title, seen.answered], ['Which blue?', 'editor', 'Card', false]);
  for (const bad of [`${token}x`, token.replace(/^\d+/, n => Number(n) + 1), '', 'x.y']) assert.equal((await post('request-view', { token: bad })).status, 404, bad);
  assert.equal((await post('request-answer', { token, answer: ' ' })).status, 422);
  assert.equal((await post('request-answer', { token, answer: 'Navy' })).status, 200);
  assert.equal((await post('request-answer', { token, answer: 'Red' })).status, 409);
  const { requests, activity } = await people.owner.call('GET', `card?id=${b.card}`);
  assert.deepEqual([requests[0].answer, activity[0].userName, activity[0].text], ['Navy', 'Cleo', 'answered about “Card”']);
  assert.equal((await cardOn(b)).waitingSince, null);
  const item = await latest('editor');
  assert.deepEqual([item.kind, item.userName, item.meta.answer], ['answered', 'Cleo', 'Navy']);
});

test('approvals need a decision, and closed requests can\'t be answered', async () => {
  const b = await setup();
  const ask = async () => (await people.owner.call('POST', 'requests', { cardId: b.card, kind: 'approval', clientName: 'Cleo', message: 'OK?' }));
  const one = await ask();
  const token = one.link.split('#')[1];
  assert.equal((await post('request-answer', { token })).status, 422);
  assert.equal((await post('request-answer', { token, decision: 'changes' })).status, 422);
  assert.equal((await post('request-answer', { token, decision: 'approved' })).status, 200);
  const two = await ask();
  await people.owner.call('DELETE', `requests?id=${two.id}`);
  assert.equal((await post('request-answer', { token: two.link.split('#')[1], decision: 'approved' })).status, 410);
});

test('files stay with the people who should see them', async () => {
  const b = await setup();
  const upload = (who, name, type, body) => api.POST(new Request(`https://onboard.test/api/app/files?card=${b.card}`, {
    method: 'POST', headers: { cookie: people[who].cookie, 'content-type': type, 'x-file-name': encodeURIComponent(name) }, body }));
  const get = (who, id) => api.GET(new Request(`https://onboard.test/api/app/files?id=${id}`, { headers: { cookie: people[who].cookie } }));
  assert.equal((await upload('viewer', 'a.txt', 'text/plain', 'x')).status, 403);
  const { file } = await (await upload('editor', '../é "x".html', 'text/html', '<script>1</script>')).json();
  assert.equal(file.name, '.. é "x".html');
  assert.equal((await get('stranger', file.id)).status, 404);
  const res = await get('viewer', file.id);
  assert.equal(await res.text(), '<script>1</script>');
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  assert.equal((await upload('editor', 'big', 'image/png', Buffer.alloc(4 * 1024 * 1024 + 1))).status, 413);

  // A client sees shared files only if asked to, and can send their own.
  for (const shareFiles of [false, true]) {
    const { link } = await people.owner.call('POST', 'requests', { cardId: b.card, kind: 'files', clientName: 'Cleo', message: 'Logo?', shareFiles });
    const token = link.split('#')[1];
    assert.equal((await (await post('request-view', { token })).json()).files.length, shareFiles ? 2 : 0);
    assert.equal((await post('request-file', { token, id: file.id })).status, shareFiles ? 200 : 404);
    if (shareFiles) continue;
    assert.equal((await post('request-answer', { token })).status, 422);
    assert.equal((await post('request-upload', 'PNG', { 'content-type': 'image/png', 'x-file-name': 'logo.png', 'x-request-token': token })).status, 201);
    assert.equal((await post('request-answer', { token })).status, 200);
  }
  const { files } = await people.owner.call('GET', `card?id=${b.card}`);
  assert.deepEqual(files.map(f => f.userName), ['editor', 'Cleo']);
});

test('alert emails are bundled and respect settings', async () => {
  const db = await getDb();
  await db.query('DELETE FROM onboard_notifications');
  await db.query('UPDATE onboard_prefs SET alerted_at = NULL');
  await db.query('DELETE FROM onboard_presence');
  const b = await setup();
  const to = who => sent.filter(m => m.to[0] === people[who].email);
  await db.query('UPDATE onboard_prefs SET alerted_at = NULL');
  const [before, off] = [to('editor').length, to('viewer').length];
  await people.viewer.call('PATCH', 'prefs', { emailAlerts: false, emailDaily: true });
  await people.owner.call('POST', 'comments', { cardId: b.card, body: '@editor @viewer look' });
  await people.owner.call('POST', 'comments', { cardId: b.card, body: '@editor again' });
  assert.equal(to('editor').length, before + 1);
  assert.equal(to('viewer').length, off);

  // The morning run sends what's left, plus the summary, once.
  await db.query('UPDATE onboard_prefs SET alerted_at = now() - interval \'1 hour\'');
  await people.owner.call('PATCH', `cards?id=${b.card}`, { assigneeId: people.viewer.id });
  assert.equal((await runDaily(new Date('2030-01-01T03:00:00Z'))).ran, false);
  assert.equal((await runDaily(new Date('2030-01-01T11:10:00Z'))).ran, true);
  assert.equal((await runDaily(new Date('2030-01-01T12:10:00Z'))).ran, false);
  assert.ok(to('editor').at(-1).text.includes('again'));
  assert.equal(to('viewer').at(-1).subject, 'Your day on OnBoard');
  assert.ok(to('viewer').at(-1).text.includes('Waiting for your answer'));
  const anon = browser();
  assert.equal((await anon.call('GET', 'daily')).status, 200);
});
