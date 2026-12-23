import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db.js';
import { people, start } from './helpers.js';

before(start);
const o = (...args) => people.owner.call(...args);
const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function setup() {
  const { board } = await o('POST', 'boards', { name: 'Launch', starterColumns: true });
  const { columns } = await o('GET', `board?id=${board.id}`);
  return { id: board.id, columns, get: (who = 'editor') => people[who].call('GET', `catchup?board=${board.id}`), join: (who, role) => o('POST', 'members', { boardId: board.id, email: people[who].email, role }) };
}

test('someone new gets the starter list, and the owner hears when it is done', async () => {
  const b = await setup();
  const save = (who, body) => people[who].call('POST', 'starter', { boardId: b.id, ...body });
  assert.equal((await save('owner', { note: 'Hello', items: 'Read the brief\n\n  Say hi \nSay hi' })).status, 200);
  await b.join('editor', 'editor');
  await b.join('viewer', 'viewer');
  assert.equal((await b.get('stranger')).status, 404);
  assert.equal((await save('viewer', { items: 'x' })).status, 403);
  assert.equal((await save('owner', { items: Array.from({ length: 21 }, (_, i) => i).join('\n') })).status, 422);

  const page = await b.get();
  assert.deepEqual([page.note, page.items, page.done, page.isNew, page.began.by], ['Hello', ['Read the brief', 'Say hi'], [], true, 'owner']);
  const strip = async who => (await people[who].call('GET', `board?id=${b.id}`)).newHere;
  assert.deepEqual(await strip('editor'), { total: 2, done: 0 });
  assert.equal(await strip('owner'), null);

  const tick = (item, done = true, who = 'editor') => people[who].call('PATCH', 'catchup', { boardId: b.id, item, done });
  assert.equal((await tick('Nope')).status, 409);
  assert.equal((await tick('Say hi', true, 'owner')).status, 422);
  assert.equal((await tick('Say hi', true, 'stranger')).status, 404);
  await tick('Say hi');
  assert.deepEqual(await strip('editor'), { total: 2, done: 1 });
  assert.deepEqual((await b.get('owner')).progress, [{ userId: people.editor.id, done: 1 }, { userId: people.viewer.id, done: 0 }]);
  assert.equal((await b.get('viewer')).progress, undefined);
  assert.deepEqual((await b.get('viewer')).done, []); // ticks are personal
  const news = async () => (await o('GET', 'inbox')).items.filter(n => n.kind === 'starter').length;
  assert.equal(await news(), 0);
  await tick('Read the brief');
  assert.equal(await strip('editor'), null);
  assert.equal(await news(), 1);
  await tick('Read the brief', false);
  await tick('Read the brief');
  assert.equal(await news(), 1); // once is enough

  await people.viewer.call('PATCH', 'catchup', { boardId: b.id, ready: true });
  assert.equal(await strip('viewer'), null);
  assert.deepEqual((await b.get('owner')).progress, []);

  const { board: copy } = await o('POST', 'boards', { name: 'Next', copyFrom: b.id });
  assert.deepEqual((await o('GET', `catchup?board=${copy.id}`)).items, ['Read the brief', 'Say hi']);
  // Someone who leaves and comes back is new again.
  await o('DELETE', `members?board=${b.id}&user=${people.editor.id}`);
  await b.join('editor', 'editor');
  assert.deepEqual(await strip('editor'), { total: 2, done: 0 });
});

test('the biggest moments, with a step to rewind to', async () => {
  const b = await setup();
  const add = async (title, dueDate) => (await o('POST', 'cards', { columnId: b.columns[0].id, title, dueDate })).card?.id;
  await add('Slides', day(1));
  await add('Typo', day(1));
  await o('POST', 'milestones', { boardId: b.id, name: 'Opening night', date: day(9) });
  const cards = async () => (await o('GET', `board?id=${b.id}`)).columns.flatMap(c => c.cards);
  const nextSecond = () => new Promise(done => setTimeout(done, 1600)); // activity is kept to the second
  await nextSecond();
  const id = async title => (await cards()).find(k => k.title === title).id;
  await o('PATCH', `cards?id=${await id('Slides')}`, { dueDate: day(8), dateReason: 'client' });
  await nextSecond();
  await o('PATCH', `cards?id=${await id('Slides')}`, { dueDate: day(12) });
  await o('PATCH', `cards?id=${await id('Typo')}`, { dueDate: day(2) });
  const db = await getDb();
  await db.query(
    `INSERT INTO cards (column_id, title, position, created_at, updated_at, done_at)
     SELECT $1, 'Old ' || n, n, now() - interval '30 days', now(), now() - interval '14 days' + n * interval '1 minute' FROM generate_series(1, 4) n`, [b.columns.at(-1).id]);
  const { moments } = await b.get('owner');
  const texts = moments.map(m => `${m.userName} ${m.text}`);
  assert.equal(moments.length, 3, texts.join('\n'));
  assert.match(texts[0], /^The team finished 4 cards in a week, including “Old 4” and “Old 3”$/);
  assert.equal(moments[0].step, null); // from before anything was recorded
  assert.match(texts[1], /^owner added the milestone Opening night/);
  assert.match(texts[2], /^owner moved the due date of “Slides”.*waiting on client/); // the longest slip only
  const { state } = await o('GET', `rewind?board=${b.id}&step=${moments[2].step}`);
  assert.equal(Object.values(state.cards).find(k => k.title === 'Slides').dueDate, day(8));
  assert.equal(Object.values((await o('GET', `rewind?board=${b.id}&step=${moments[1].step}`)).state.milestones)[0].name, 'Opening night');
});
