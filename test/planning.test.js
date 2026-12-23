import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../api/app/[resource].js';
import { getDb } from '../lib/db.js';
import { nextDate } from '../lib/plan.js';
import { forecast } from '../lib/insight.js';
import { people, start } from './helpers.js';

before(start);

const o = (...a) => people.owner.call(...a);
async function setup(extra = {}) {
  const { board } = await o('POST', 'boards', { name: 'Board', starterColumns: true, ...extra });
  for (const role of ['editor', 'viewer']) await o('POST', 'members', { boardId: board.id, email: people[role].email, role });
  const columns = (await o('GET', `board?id=${board.id}`)).columns.map(c => c.id);
  const add = async (title, more = {}) => (await o('POST', 'cards', { columnId: columns[0], title, ...more })).card.id;
  const get = (who = 'owner') => people[who].call('GET', `board?id=${board.id}`);
  const card = async id => (await get()).columns.flatMap(c => c.cards.map(k => ({ ...k, column: c.id }))).find(k => k.id === id);
  const move = (cardId, i) => o('POST', 'move', { cardId, columnId: columns[i], position: 0 });
  return { id: board.id, columns, add, get, card, move };
}
const kinds = async who => (await people[who].call('GET', 'inbox')).items.map(i => i.kind);

test('repeat dates', () => {
  assert.equal(nextDate('2030-01-31', 'monthly', '2030-01-31'), '2030-02-28');
  assert.equal(nextDate('2030-01-31', 'monthly', '2030-03-05'), '2030-03-31');
  assert.equal(nextDate('2030-01-04', 'weekdays', '2030-01-04'), '2030-01-07');
  assert.equal(nextDate('2030-01-01', 'weekly', '2030-01-20'), '2030-01-22');
  assert.equal(nextDate('2030-01-10', 'daily', '2030-01-01'), '2030-01-11');
});

test('dates, helpers and milestones on a card', async () => {
  const b = await setup();
  const { milestone } = await o('POST', 'milestones', { boardId: b.id, name: 'Launch', date: '2030-06-01' });
  assert.equal((await people.viewer.call('POST', 'milestones', { boardId: b.id, name: 'x', date: '2030-06-01' })).status, 403);
  assert.equal((await o('POST', 'cards', { columnId: b.columns[0], title: 'x', startDate: '2030-05-03', dueDate: '2030-05-02' })).status, 422);
  const id = await b.add('Plan', { startDate: '2030-05-01', dueDate: '2030-05-04', milestoneId: milestone.id, helperIds: [people.editor.id, people.stranger.id, people.owner.id], assigneeId: people.owner.id });
  let card = await b.card(id);
  assert.deepEqual([card.startDate, card.milestoneId, card.helperIds], ['2030-05-01', milestone.id, [people.editor.id]]);
  assert.ok((await kinds('editor')).includes('helper'));
  assert.ok((await people.editor.call('GET', 'tasks')).tasks.find(t => t.id === id).helping);
  await o('PATCH', `cards?id=${id}`, { dueDate: '2030-04-20' });
  card = await b.card(id);
  assert.deepEqual([card.startDate, card.dueDate], ['2030-04-20', '2030-04-20']);
  await o('PATCH', `milestones?id=${milestone.id}`, { name: 'Launch', date: '2030-06-08' });
  assert.equal((await b.get()).activity[0].text, 'moved the milestone Launch from Jun 1, 2030 to Jun 8, 2030');
  await o('DELETE', `milestones?id=${milestone.id}`);
  assert.equal((await b.card(id)).milestoneId, null);
  await o('DELETE', `members?board=${b.id}&user=${people.editor.id}`);
  assert.deepEqual((await b.card(id)).helperIds, []);
});

test('blocked cards can\'t go in circles, and people hear when they\'re free', async () => {
  const b = await setup();
  const [one, two, three] = [await b.add('One'), await b.add('Two'), await b.add('Three', { assigneeId: people.editor.id })];
  const block = (cardId, blockerId, on) => o('POST', 'blocks', { cardId, blockerId, on });
  await block(two, one);
  await block(three, two);
  assert.equal((await block(one, three)).status, 422);
  assert.equal((await block(one, one)).status, 422);
  const other = await setup();
  assert.equal((await block(one, await other.add('Elsewhere'))).status, 422);
  await block(three, one);
  await b.move(one, 2);
  assert.ok(!(await kinds('editor')).includes('unblocked'));
  await b.move(two, 2);
  assert.ok((await kinds('editor')).includes('unblocked'));
  assert.equal((await b.card(two)).done, undefined); // the board says so with its columns
  await block(three, one, false);
  assert.deepEqual((await b.card(three)).blockedBy, [two]);
});

test('finishing a repeating card starts the next one', async () => {
  const b = await setup();
  const id = await b.add('Backup', { repeats: 'weekly', dueDate: '2030-01-08', startDate: '2030-01-07', assigneeId: people.owner.id });
  const { item } = await o('POST', 'checklist', { cardId: id, text: 'Copy' });
  await o('PATCH', `checklist?id=${item.id}`, { done: true });
  await b.move(id, 2);
  const { columns } = await b.get();
  const [next] = columns[0].cards;
  assert.deepEqual([next.title, next.dueDate, next.startDate, next.repeats, next.checkTotal, next.checkDone], ['Backup', '2030-01-15', '2030-01-14', 'weekly', 1, 0]);
  await b.move(id, 0);
  await b.move(id, 2);
  assert.equal((await b.get()).columns[0].cards.length, 1); // only once
});

test('templates, copies and saved views', async () => {
  const site = await o('POST', 'boards', { name: 'Site', template: 'website' });
  const board = await o('GET', `board?id=${site.board.id}`);
  assert.equal(board.columns[0].cards.length, 7);
  assert.equal(board.columns[0].cards[0].checkTotal, 4);
  const copy = (await o('POST', 'boards', { name: 'Copy', copyFrom: site.board.id })).board.id;
  assert.deepEqual((await o('GET', `board?id=${copy}`)).columns.map(c => [c.name, c.cards.map(k => k.title)]), board.columns.map(c => [c.name, c.cards.map(k => k.title)]));
  assert.equal((await people.stranger.call('POST', 'boards', { name: 'Mine now', copyFrom: site.board.id })).status, 404);

  const b = await setup();
  const { view } = await people.viewer.call('POST', 'views', { boardId: b.id, name: 'Late', filters: { due: 'overdue' } });
  assert.equal((await b.get('viewer')).views[0].filters.due, 'overdue');
  assert.equal((await b.get()).views.length, 0);
  await o('DELETE', `views?id=${view.id}`);
  assert.equal((await b.get('viewer')).views.length, 1);
});

test('rewind shows the board at any step', async () => {
  const b = await setup();
  const id = await b.add('First', { assigneeId: people.editor.id });
  await o('PATCH', `cards?id=${id}`, { title: 'Second' });
  await b.move(id, 2);
  const db = await getDb();
  for (let i = 0; i < 205; i++) await o('PATCH', `cards?id=${id}`, { description: `v${i}` }); // past a snapshot
  assert.equal((await db.query('SELECT count(*)::int AS n FROM onboard_history WHERE board_id = $1 AND change ? \'base\'', [b.id]))[0].n, 2);
  const { steps } = await people.viewer.call('GET', `rewind?board=${b.id}`);
  const seen = async i => o('GET', `rewind?board=${b.id}&step=${steps.at(i).id}`);
  const at = steps.length - 205;
  const [renamed, moved, last] = [await seen(at - 2), await seen(at - 1), await seen(-1)];
  assert.equal(renamed.state.cards[id].title, 'Second');
  assert.deepEqual(renamed.touched, [id]);
  assert.deepEqual(renamed.people, [{ id: people.editor.id, name: 'editor' }]);
  assert.deepEqual([renamed.state.cards[id].done, moved.state.cards[id].done], [false, true]);
  assert.equal(last.state.cards[id].description, 'v204');
  assert.equal((await people.stranger.call('GET', `rewind?board=${b.id}`)).status, 404);
  const other = await setup();
  assert.equal((await o('GET', `rewind?board=${other.id}&step=${steps[0].id}`)).status, 404);
});

test('catch-up counts what others did since the last visit', async () => {
  const b = await setup();
  await b.get('editor');
  const db = await getDb();
  await db.query('UPDATE onboard_presence SET seen_at = now() - interval \'2 hours\' WHERE board_id = $1 AND user_id = $2', [b.id, people.editor.id]);
  await b.add('New');
  assert.equal((await b.get('editor')).missed.count, 1);
});

test('forecast', () => {
  const steady = forecast([1, 1, 1, 1, 1, 1, 1], [10, 0]);
  assert.deepEqual(steady, [{ likely: 10, safe: 10 }, { likely: 0, safe: 0 }]);
  const uneven = forecast([0, 0, 3, 0, 1, 0, 0], [12])[0];
  assert.ok(uneven.likely > 14 && uneven.likely < 28 && uneven.safe > uneven.likely, JSON.stringify(uneven));
  assert.deepEqual(forecast([0, 0, 3, 0, 1, 0, 0], [12])[0], uneven);
});

test('insight adds things up', async () => {
  const b = await setup();
  const { milestone } = await o('POST', 'milestones', { boardId: b.id, name: 'M', date: '2030-01-01' });
  assert.equal((await o('GET', `insight?board=${b.id}`)).forecast.enough, false);
  const done = [];
  for (let i = 0; i < 6; i++) { done.push(await b.add(`d${i}`)); await b.move(done[i], 2); }
  await b.add('Late', { dueDate: '2020-01-01', assigneeId: people.editor.id, milestoneId: milestone.id });
  const slow = await b.add('Slow', { dueDate: '2030-01-01' });
  await o('PATCH', `cards?id=${slow}`, { dueDate: '2030-01-05', dateReason: 'client' });
  await o('PATCH', `cards?id=${slow}`, { dueDate: '2030-01-09', dateReason: 'client' });
  await o('PATCH', `cards?id=${slow}`, { dueDate: '2030-01-08' });
  const db = await getDb();
  await db.query('UPDATE cards SET created_at = (now() AT TIME ZONE \'utc\') - interval \'20 days\' WHERE column_id = ANY($1::bigint[])', [b.columns]);
  for (const [i, id] of done.entries()) await db.query('UPDATE cards SET done_at = now() - make_interval(days => $2::int) WHERE id = $1', [id, i * 3 + 1]);
  const r = await people.viewer.call('GET', `insight?board=${b.id}`);
  assert.equal(r.open, 2);
  assert.deepEqual([r.forecast.enough, r.forecast.finished, r.forecast.days], [true, 6, 20]);
  assert.ok(r.forecast.likely <= r.forecast.safe && r.milestones[0].likely <= r.forecast.likely);
  assert.equal(r.weeks.reduce((n, w) => n + w.count, 0), 6);
  assert.deepEqual(r.workload.find(w => w.userId === people.editor.id), { userId: people.editor.id, open: 1, overdue: 1, week: 0, asked: 1 });
  assert.deepEqual(r.promises.reasons, [{ reason: 'client', count: 2, days: 8 }]);
  assert.deepEqual(r.promises.moved, [{ id: slow, title: 'Slow', moves: 3, days: 7 }]);
});

test('following someone', async () => {
  const b = await setup();
  const show = (who, screen) => people[who].call('POST', 'present', { boardId: b.id, screen });
  assert.equal((await show('stranger', {})).status, 404);
  await show('owner', { view: 'list' });
  assert.equal((await show('editor', {})).status, 409);
  const first = await b.get('editor');
  assert.deepEqual(first.presenting, { userId: people.owner.id, screen: { view: 'list' } });
  await show('owner', { view: 'board', card: 5 });
  const next = await people.editor.call('GET', `board?id=${b.id}&v=${first.version}`);
  assert.deepEqual([next.unchanged, next.presenting.screen.card], [true, 5]);
  await o('DELETE', `present?board=${b.id}`);
  assert.equal((await b.get('editor')).presenting, null);
});

test('automations run once and don\'t chain', async () => {
  const b = await setup();
  const rule = body => o('POST', 'rules', { boardId: b.id, ...body });
  assert.equal((await rule({ event: 'moved', action: 'notify', target: 'assignee' })).status, 422);
  assert.equal((await rule({ event: 'moved', columnId: b.columns[1], action: 'assign', target: String(people.stranger.id) })).status, 422);
  assert.equal((await rule({ event: 'moved', columnId: b.columns[1], action: 'move', target: String(b.columns[1]) })).status, 422);
  assert.equal((await people.viewer.call('POST', 'rules', { boardId: b.id, event: 'checked', action: 'archive' })).status, 403);
  await rule({ event: 'moved', columnId: b.columns[1], action: 'assign', target: String(people.editor.id) });
  await rule({ event: 'moved', columnId: b.columns[1], action: 'priority', target: 'high' });
  await rule({ event: 'checked', action: 'move', target: String(b.columns[2]) });
  await rule({ event: 'moved', columnId: b.columns[2], action: 'archive' });
  await rule({ event: 'moved', columnId: b.columns[1], action: 'notify', target: String(people.viewer.id) });
  const id = await b.add('Auto');
  await b.move(id, 1);
  let card = await b.card(id);
  assert.deepEqual([card.assigneeId, card.assignment, card.priority], [people.editor.id, 'asked', 'high']);
  assert.equal((await people.viewer.call('GET', 'inbox')).items[0].meta.why, 'was moved to Doing');
  const { item } = await o('POST', 'checklist', { cardId: id, text: 'x' });
  await o('PATCH', `checklist?id=${item.id}`, { done: true });
  card = await b.card(id);
  assert.equal(card.column, b.columns[2]); // moved by a rule, so the archive rule left it alone
  const { rules } = await o('GET', `rules?board=${b.id}`);
  assert.equal(rules.length, 5);
  assert.equal((await o('DELETE', `rules?id=${rules[0].id}`)).status, 200);
});

test('time tracking', async () => {
  const b = await setup();
  const [one, two] = [await b.add('One'), await b.add('Two')];
  assert.equal((await o('POST', 'time', { cardId: one, hours: 0 })).status, 422);
  await o('POST', 'time', { cardId: one, hours: 1, minutes: 30, note: 'Calls' });
  await o('POST', 'timer', { cardId: one });
  assert.equal((await b.get()).timer.cardId, one);
  await (await getDb()).query('UPDATE onboard_time SET started_at = now() - interval \'20 minutes\' WHERE minutes IS NULL');
  await o('POST', 'timer', { cardId: two });
  assert.equal((await b.card(one)).minutes, 110);
  await o('POST', 'timer', {});
  assert.equal((await b.get()).timer, null);
  const { time } = await o('GET', `card?id=${one}`);
  assert.deepEqual(time.map(t => [t.minutes, t.note]), [[20, null], [90, 'Calls']]);
  assert.equal((await people.editor.call('DELETE', `time?id=${time[0].id}`)).status, 403);
  assert.equal((await people.viewer.call('POST', 'timer', { cardId: one })).status, 403);
  assert.equal((await o('DELETE', `time?id=${time[0].id}`)).status, 200);
});

const raw = (method, path, cookie = '') => api[method](new Request(`https://onboard.test/api/app/${path}`, { headers: { cookie } }));

test('importing and exporting', async () => {
  const { board } = await o('POST', 'import', {
    name: 'From Trello', labels: [{ name: 'Bug', color: 'red' }, { name: 'Bug', color: 'blue' }, { name: 'Odd', color: 'puce' }],
    columns: [{ name: 'A', cards: [
      { title: '=SUM(A1)', description: 'x'.repeat(5000), due: '2030-02-31', labels: ['Bug', 'Nope'], checklist: [{ text: 'i', done: true }], comments: ['Ann: hi'] },
      { title: '', due: '2030-02-20' }, null] }, { name: '', cards: 'x' }, { name: 'Done', cards: [{ title: 'Old' }] }],
  });
  assert.equal(board.cards, 4);
  const got = await o('GET', `board?id=${board.id}`);
  assert.deepEqual(got.columns.map(c => c.name), ['A', 'Untitled', 'Done']);
  const [first, second] = got.columns[0].cards;
  assert.deepEqual([first.dueDate, first.description.length, first.checkDone, first.commentCount, first.labelIds.length], [null, 2000, 1, 1, 1]);
  assert.deepEqual([second.title, second.dueDate], ['Untitled', '2030-02-20']);
  assert.equal((await o('GET', `insight?board=${board.id}`)).weeks.reduce((n, w) => n + w.count, 0), 0);
  assert.equal((await o('POST', 'import', { columns: [] })).status, 422);

  assert.equal((await raw('GET', `export?board=${board.id}`, people.stranger.cookie)).status, 404);
  const csv = await (await raw('GET', `export?board=${board.id}`, people.owner.cookie)).text();
  assert.match(csv.split('\r\n')[1], /^'=SUM\(A1\),A,/);
});

test('intake forms', async () => {
  const b = await setup();
  assert.equal((await people.viewer.call('GET', `form?board=${b.id}`)).status, 403);
  const { link } = await o('POST', 'form', { boardId: b.id, title: 'Ask us', intro: 'Hello', columnId: b.columns[1], open: true });
  const token = link.split('#')[1];
  const send = body => people.stranger.call('POST', 'form-send', { token, name: 'Pat', email: 'pat@x.example', title: 'Need a site', details: 'Soon', ...body }, { cookie: '' });
  assert.deepEqual((await people.stranger.call('POST', 'form-view', { token })).title, 'Ask us');
  assert.equal((await send({ email: 'nope' })).status, 422);
  assert.equal((await send({ website: 'spam' })).status, 200);
  assert.equal((await send({})).status, 200);
  const { columns } = await b.get();
  assert.deepEqual(columns[1].cards.map(k => [k.title, k.description]), [['Need a site', 'Soon\n\nFrom Pat (pat@x.example)']]);
  assert.deepEqual((await o('GET', 'inbox')).items.slice(0, 1).map(i => [i.kind, i.userName]), [['form', 'Pat']]);
  await o('POST', 'form', { boardId: b.id, title: 'Ask us', columnId: b.columns[1], open: false });
  assert.equal((await send({})).status, 410);
  assert.equal((await send({ token: token.replace(/^\d+/, '1') })).status, 404);
});

test('calendar feed', async () => {
  const b = await setup();
  await b.add('Pay; rent, now', { dueDate: '2030-03-04', assigneeId: people.owner.id });
  await b.add('Not mine', { dueDate: '2030-03-04' });
  const { url } = await o('POST', 'calendar');
  assert.equal((await o('GET', 'prefs')).calendar, url);
  const path = new URL(url).pathname.split('/').pop() + new URL(url).search;
  const ics = await (await raw('GET', path)).text();
  assert.match(ics, /DTSTART;VALUE=DATE:20300304\r\nSUMMARY:Pay\\; rent\\, now\r\n/);
  assert.ok(!ics.includes('Not mine'));
  await o('POST', 'calendar');
  assert.equal((await raw('GET', path)).status, 404);
});
