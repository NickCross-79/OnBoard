import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, setDb } from '../lib/db.js';
import { applyChange } from '../lib/core.js';
import { mentionsIn } from '../lib/cards.js';
import { BASE } from '../lib/schema.js';
import { localDb } from '../scripts/local-db.js';
import { people, start } from './helpers.js';

before(start);

async function setup() {
  const { board } = await people.owner.call('POST', 'boards', { name: 'Board', starterColumns: true });
  for (const role of ['editor', 'viewer']) await people.owner.call('POST', 'members', { boardId: board.id, email: people[role].email, role });
  const columns = (await people.owner.call('GET', `board?id=${board.id}`)).columns.map(c => c.id);
  const { card } = await people.owner.call('POST', 'cards', { columnId: columns[0], title: 'Card' });
  return { id: board.id, columns, card: card.id };
}
const look = async b => people.owner.call('GET', `board?id=${b.id}`);
const inbox = async who => (await people[who].call('GET', 'inbox')).items;
const clear = who => people[who].call('POST', 'inbox', { all: true });

test('only editors can change what is on a card, and outsiders can\'t see it', async () => {
  const b = await setup();
  const { label } = await people.owner.call('POST', 'labels', { boardId: b.id, name: 'Bug', color: 'red' });
  const { item } = await people.owner.call('POST', 'checklist', { cardId: b.card, text: 'Step' });
  const { comment } = await people.owner.call('POST', 'comments', { cardId: b.card, body: 'Hi' });
  const attempts = {
    seeCard: ['GET', `card?id=${b.card}`], seeArchive: ['GET', `archive?board=${b.id}`],
    addItem: ['POST', 'checklist', { cardId: b.card, text: 'x' }], tick: ['PATCH', `checklist?id=${item.id}`, { done: true }],
    addComment: ['POST', 'comments', { cardId: b.card, body: 'x' }], addLabel: ['POST', 'labels', { boardId: b.id, name: 'x' }],
    editLabel: ['PATCH', `labels?id=${label.id}`, { name: 'y' }], removeItem: ['DELETE', `checklist?id=${item.id}`],
    removeLabel: ['DELETE', `labels?id=${label.id}`], archive: ['POST', 'archive', { cardId: b.card, archived: true }],
    archiveColumn: ['POST', 'archive', { columnId: b.columns[2], archived: true }],
  };
  for (const [name, args] of Object.entries(attempts)) {
    assert.equal((await people.stranger.call(...args)).status, 404, `stranger ${name}`);
    assert.equal((await people.viewer.call(...args)).status, name.startsWith('see') ? 200 : 403, `viewer ${name}`);
  }
  assert.equal((await people.editor.call('PATCH', `comments?id=${comment.id}`, { body: 'x' })).status, 403);
  assert.equal((await people.editor.call('DELETE', `comments?id=${comment.id}`)).status, 403);
  for (const [name, args] of Object.entries(attempts)) assert.ok((await people.editor.call(...args)).status < 300, `editor ${name}`);
});

test('an edit changes only the fields it sends, and says what changed', async () => {
  const b = await setup();
  const patch = body => people.editor.call('PATCH', `cards?id=${b.card}`, body);
  const { label } = await people.owner.call('POST', 'labels', { boardId: b.id, name: 'Bug', color: 'red' });
  await patch({ dueDate: '2030-01-05', priority: 'high', labelIds: [label.id, 999999] });
  await patch({ description: 'Words' });
  await patch({ dueDate: '2030-01-09' });
  await patch({ dueDate: '2030-01-09' }); // nothing new
  const { columns, activity } = await look(b);
  const [card] = columns[0].cards;
  assert.deepEqual([card.title, card.description, card.dueDate, card.priority, card.labelIds], ['Card', 'Words', '2030-01-09', 'high', [label.id]]);
  assert.deepEqual(activity.slice(0, 3).map(a => a.text), [
    'moved the due date of “Card” from Jan 5, 2030 to Jan 9, 2030',
    'changed the description of “Card”',
    'changed the due date, priority and labels of “Card”',
  ]);
  assert.equal((await patch({ priority: 'extreme' })).status, 422);
  assert.equal((await patch({ title: '' })).status, 422);
});

test('labels from another board can\'t be used', async () => {
  const [a, b] = [await setup(), await setup()];
  const { label } = await people.owner.call('POST', 'labels', { boardId: a.id, name: 'Theirs', color: 'blue' });
  await people.owner.call('PATCH', `cards?id=${b.card}`, { labelIds: [label.id] });
  assert.deepEqual((await look(b)).columns[0].cards[0].labelIds, []);
  assert.equal((await people.owner.call('POST', 'labels', { boardId: a.id, name: 'theirs' })).status, 422);
});

test('the inbox tells the right people, once', async () => {
  const b = await setup();
  await Promise.all(['owner', 'editor', 'viewer'].map(clear));
  await people.owner.call('PATCH', `cards?id=${b.card}`, { assigneeId: people.editor.id });
  await people.owner.call('PATCH', `cards?id=${b.card}`, { dueDate: '2030-02-01' });
  await people.owner.call('POST', 'comments', { cardId: b.card, body: 'Ping @viewer, @viewer and mail a@editor.' });
  assert.deepEqual((await inbox('editor')).filter(i => i.unread).map(i => i.kind), ['comment', 'due', 'assigned']);
  assert.deepEqual((await inbox('viewer')).filter(i => i.unread).map(i => i.kind), ['mention']);
  assert.equal((await inbox('owner')).filter(i => i.unread).length, 0);
  await people.editor.call('POST', 'comments', { cardId: b.card, body: 'Reply to @owner' });
  assert.deepEqual((await inbox('owner')).filter(i => i.unread).map(i => i.kind), ['mention']);

  // Reading is per person; losing access hides the board's items.
  const id = (await inbox('owner'))[0].id;
  await people.editor.call('POST', 'inbox', { id });
  assert.equal((await inbox('owner'))[0].unread, true);
  assert.equal((await people.owner.call('POST', 'inbox', { cardId: b.card })).unread, 0);
  await people.owner.call('DELETE', `members?board=${b.id}&user=${people.viewer.id}`);
  assert.ok(!(await inbox('viewer')).some(i => i.boardId === b.id));
});

test('mentions need a whole name', () => {
  const team = [{ id: 1, name: 'Ann Lee' }, { id: 2, name: 'Ann Leeson' }, { id: 3, name: 'Bo' }, { id: 4, name: 'José Paz' }];
  const ids = body => mentionsIn(body, team).map(m => m.id).sort();
  assert.deepEqual(ids('@Ann Leeson'), [2]);
  assert.deepEqual(ids('@ann lee: hi'), [1]);
  assert.deepEqual(ids('@Ann'), []); // could be either
  assert.deepEqual(ids('@Bobby, x@Bo'), []);
  assert.deepEqual(ids('(@bo) @JOSÉ'), [3, 4]);
});

test('archiving hides, restoring brings back', async () => {
  const b = await setup();
  const { card: other } = await people.owner.call('POST', 'cards', { columnId: b.columns[0], title: 'Other', assigneeId: people.owner.id });
  await people.owner.call('POST', 'archive', { cardId: b.card, archived: true });
  assert.deepEqual((await look(b)).columns[0].cards.map(c => c.title), ['Other']);
  assert.equal((await people.owner.call('PATCH', `cards?id=${b.card}`, { title: 'x' })).status, 409);
  assert.equal((await people.owner.call('POST', 'move', { cardId: b.card, columnId: b.columns[1], position: 0 })).status, 409);

  await people.owner.call('POST', 'archive', { columnId: b.columns[0], archived: true });
  assert.equal((await look(b)).columns.length, 2);
  assert.ok(!(await people.owner.call('GET', 'tasks')).tasks.some(t => t.id === other.id));
  assert.equal((await people.owner.call('POST', 'cards', { columnId: b.columns[0], title: 'x' })).status, 404);
  const archive = await people.owner.call('GET', `archive?board=${b.id}`);
  assert.deepEqual([archive.columns[0].cardCount, archive.cards[0].title], [2, 'Card']);

  await people.owner.call('POST', 'archive', { cardId: b.card, archived: false }); // its column is gone, so the first one
  await people.owner.call('POST', 'archive', { columnId: b.columns[0], archived: false });
  const { columns, archivedCount } = await look(b);
  assert.deepEqual(columns.map(c => c.cards.map(k => k.title).join()), ['Card', '', 'Other']);
  assert.equal(archivedCount, 0);
});

test('history can rebuild the board at every step', async () => {
  const b = await setup();
  const db = await getDb();
  await db.query('DELETE FROM onboard_history WHERE board_id = $1', [b.id]); // like a board from before history existed
  const shape = async () => {
    const s = await look(b);
    return s.columns.map(c => [c.name, c.cards.map(k => [k.title, k.dueDate, k.priority, k.labelIds.length, k.checkDone, k.checkTotal])]);
  };
  const { label } = await people.owner.call('POST', 'labels', { boardId: b.id, name: 'L', color: 'red' });
  const seen = [await shape()];
  const steps = [
    ['POST', 'cards', { columnId: b.columns[0], title: 'Two', dueDate: '2030-01-01' }],
    ['PATCH', `cards?id=${b.card}`, { title: 'One', priority: 'low', labelIds: [label.id] }],
    ['POST', 'checklist', { cardId: b.card, text: 'Step' }],
    ['POST', 'move', { cardId: b.card, columnId: b.columns[1], position: 0 }],
    ['POST', 'archive', { cardId: b.card, archived: true }],
    ['PATCH', `columns?id=${b.columns[1]}`, { name: 'Now' }],
    ['POST', 'archive', { cardId: b.card, archived: false }],
    ['DELETE', `columns?id=${b.columns[1]}`],
  ];
  for (const s of steps) { assert.ok((await people.editor.call(...s)).status < 300); seen.push(await shape()); }

  const rows = await db.query('SELECT change, user_id FROM onboard_history WHERE board_id = $1 ORDER BY id', [b.id]);
  let state;
  const rebuilt = [];
  for (const row of rows) {
    state = applyChange(state, row.change);
    rebuilt.push(Object.values(state.columns).filter(c => !c.archived).sort((x, y) => x.position - y.position).map(c => [
      c.name, c.cards.map(id => state.cards[id]).filter(k => !k.archived)
        .map(k => [k.title, k.dueDate, k.priority, k.labels.length, k.checklist.filter(i => i.done).length, k.checklist.length])]));
  }
  assert.deepEqual(rebuilt.slice(1), seen); // [0] is the board before the label was added
  assert.equal(rows[2].user_id, people.editor.id);
});

test('search finds words anywhere on your cards only', async () => {
  const b = await setup();
  await people.owner.call('PATCH', `cards?id=${b.card}`, { title: 'Zebra 100% crossing', description: 'paint_stripes' });
  await people.owner.call('POST', 'comments', { cardId: b.card, body: 'needs a permit' });
  const find = async (who, q) => (await people[who].call('GET', `search?q=${encodeURIComponent(q)}`)).cards.map(c => c.id);
  for (const q of ['zebra', 'crossing permit', '100%', 'paint_s']) assert.deepEqual(await find('viewer', q), [b.card], q);
  for (const q of ['100_', 'zebra giraffe', '']) assert.deepEqual(await find('viewer', q), [], q);
  assert.deepEqual(await find('stranger', 'zebra'), []);
  await people.owner.call('POST', 'archive', { cardId: b.card, archived: true });
  assert.deepEqual(await find('owner', 'zebra'), []);
});

// Last: it switches to another database.
test('a database from the previous version is upgraded with its data intact', async () => {
  const db = localDb();
  for (const statement of BASE) await db.query(statement);
  await db.query('INSERT INTO users (id, name, email, password) VALUES (1, \'Old\', \'old@example.com\', \'x\')');
  await db.query('INSERT INTO boards (id, user_id, name) VALUES (1, 1, \'Kept\')');
  await db.query('INSERT INTO columns (id, board_id, name) VALUES (1, 1, \'To do\')');
  await db.query('INSERT INTO cards (id, column_id, title) VALUES (1, 1, \'Old card\')');
  await setDb(db);
  const { getBoard, updateCard } = await import('../lib/boards.js');
  await updateCard({ id: 1 }, 1, { priority: 'urgent' });
  const board = await getBoard({ id: 1 }, 1);
  assert.deepEqual([board.board.name, board.columns[0].cards[0].title, board.columns[0].cards[0].priority], ['Kept', 'Old card', 'urgent']);
  await setDb(db); // starting again is harmless
});
