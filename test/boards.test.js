import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db.js';
import { people, start } from './helpers.js';

async function newBoard(cards = []) {
  const { board } = await people.owner.call('POST', 'boards', { name: 'Board', starterColumns: true });
  for (const [who, role] of [['editor', 'editor'], ['viewer', 'viewer']]) {
    assert.equal((await people.owner.call('POST', 'members', { boardId: board.id, email: people[who].email, role })).status, 200);
  }
  const state = await people.owner.call('GET', `board?id=${board.id}`);
  const ids = {};
  for (const title of cards) ids[title] = (await people.owner.call('POST', 'cards', { columnId: state.columns[0].id, title })).card.id;
  return { id: board.id, columns: state.columns.map(c => c.id), cards: ids };
}

const titles = async (b) => (await people.owner.call('GET', `board?id=${b.id}`)).columns.map(c => c.cards.map(k => k.title).join(''));

before(start);

test('each role can do only what it should', async () => {
  const b = await newBoard(['A']);
  const attempts = {
    view: p => p.call('GET', `board?id=${b.id}`),
    addCard: p => p.call('POST', 'cards', { columnId: b.columns[0], title: 'N' }),
    editCard: p => p.call('PATCH', `cards?id=${b.cards.A}`, { title: 'A' }),
    move: p => p.call('POST', 'move', { cardId: b.cards.A, columnId: b.columns[1], position: 0 }),
    addColumn: p => p.call('POST', 'columns', { boardId: b.id, name: 'C' }),
    renameColumn: p => p.call('PATCH', `columns?id=${b.columns[2]}`, { name: 'C' }),
    editBoard: p => p.call('PATCH', `boards?id=${b.id}`, { name: 'Board' }),
    invite: p => p.call('POST', 'members', { boardId: b.id, email: 'nobody@example.com', role: 'viewer' }),
    promote: p => p.call('PATCH', 'members', { boardId: b.id, userId: people.viewer.id, role: 'viewer' }),
    remove: p => p.call('DELETE', `members?board=${b.id}&user=${people.viewer.id === p.id ? people.editor.id : people.viewer.id}`),
    deleteCard: p => p.call('DELETE', `cards?id=${b.cards.A}`),
    deleteColumn: p => p.call('DELETE', `columns?id=${b.columns[2]}`),
    deleteBoard: p => p.call('DELETE', `boards?id=${b.id}`),
  };
  const ownerOnly = ['invite', 'promote', 'remove', 'deleteBoard'];
  for (const [name, attempt] of Object.entries(attempts)) {
    assert.equal((await attempt(people.stranger)).status, 404, `stranger ${name}`);
    assert.equal((await attempt(people.viewer)).status, name === 'view' ? 200 : 403, `viewer ${name}`);
    if (ownerOnly.includes(name)) assert.equal((await attempt(people.editor)).status, 403, `editor ${name}`);
  }
  for (const [name, attempt] of Object.entries(attempts)) {
    if (!ownerOnly.includes(name)) assert.ok((await attempt(people.editor)).status < 300, `editor ${name}`);
  }
  assert.equal((await attempts.invite(people.owner)).status, 422); // allowed, but no such account
  for (const name of ['promote', 'remove', 'deleteBoard']) assert.equal((await attempts[name](people.owner)).status, 200, `owner ${name}`);
  assert.equal((await attempts.view(people.owner)).status, 404);
});

test('moving cards keeps every column in order', async () => {
  const b = await newBoard(['A', 'B', 'C', 'D']);
  const move = (card, column, position) => people.editor.call('POST', 'move', { cardId: b.cards[card], columnId: b.columns[column], position });
  await move('D', 0, 0); assert.deepEqual(await titles(b), ['DABC', '', '']);
  await move('A', 0, 3); assert.deepEqual(await titles(b), ['DBCA', '', '']);
  await move('B', 1, 0); await move('A', 1, 0); await move('C', 1, 99);
  assert.deepEqual(await titles(b), ['D', 'ABC', '']);
  const rows = await (await getDb()).query('SELECT position FROM cards WHERE column_id = $1 ORDER BY position', [b.columns[1]]);
  assert.deepEqual(rows.map(r => r.position), [0, 1, 2]);
  const other = await newBoard();
  assert.equal((await people.owner.call('POST', 'move', { cardId: b.cards.A, columnId: other.columns[0], position: 0 })).status, 422);
});

test('simultaneous moves never lose or duplicate a card', async () => {
  const b = await newBoard(['A', 'B', 'C', 'D', 'E']);
  await Promise.all(Object.values(b.cards).map((cardId, i) => people.editor.call('POST', 'move', { cardId, columnId: b.columns[i % 3], position: 0 })));
  assert.equal((await titles(b)).join('').split('').sort().join(''), 'ABCDE');
});

test('an open board hears about changes and who is there', async () => {
  const b = await newBoard(['A']);
  const first = await people.owner.call('GET', `board?id=${b.id}`);
  const same = await people.owner.call('GET', `board?id=${b.id}&v=${first.version}`);
  assert.equal(same.unchanged, true);
  assert.equal(same.columns, undefined);
  await people.editor.call('GET', `board?id=${b.id}`);
  await people.editor.call('POST', 'move', { cardId: b.cards.A, columnId: b.columns[2], position: 0 });
  const next = await people.owner.call('GET', `board?id=${b.id}&v=${first.version}`);
  assert.equal(next.columns[2].cards[0].title, 'A');
  assert.equal(next.activity[0].text, 'moved “A” from To do to Done');
  assert.deepEqual(next.viewers, [people.owner.id, people.editor.id]);
});

test('cards check their details', async () => {
  const b = await newBoard();
  const add = card => people.owner.call('POST', 'cards', { columnId: b.columns[0], title: 'T', ...card });
  assert.ok((await add({ title: '  ' })).details.title);
  assert.ok((await add({ dueDate: '2026-02-31' })).details.dueDate);
  assert.ok((await add({ assigneeId: people.stranger.id })).details.assigneeId);
  assert.equal((await add({ dueDate: '2026-02-28', assigneeId: people.viewer.id, description: '<b>hi</b>' })).status, 201);
  const { columns } = await people.owner.call('GET', `board?id=${b.id}`);
  assert.equal(columns[0].cards[0].dueDate, '2026-02-28');
  const { tasks } = await people.viewer.call('GET', 'tasks');
  assert.ok(tasks.some(t => t.boardId === b.id && t.title === 'T' && !t.done));
});

test('leaving a board hides it and clears assignments', async () => {
  const b = await newBoard();
  await people.owner.call('POST', 'cards', { columnId: b.columns[0], title: 'T', assigneeId: people.viewer.id });
  assert.equal((await people.owner.call('DELETE', `members?board=${b.id}&user=${people.owner.id}`)).status, 422);
  assert.equal((await people.viewer.call('DELETE', `members?board=${b.id}&user=${people.viewer.id}`)).status, 200);
  assert.ok(!(await people.viewer.call('GET', 'boards')).boards.some(x => x.id === b.id));
  assert.ok(!(await people.viewer.call('GET', 'activity')).activity.some(a => a.boardId === b.id));
  assert.equal((await people.owner.call('GET', `board?id=${b.id}`)).columns[0].cards[0].assigneeId, null);
});
