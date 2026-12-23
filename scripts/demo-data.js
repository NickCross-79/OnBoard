/* Demo people and boards for local development. */

import { register } from '../lib/auth.js';
import { createBoard, createColumn, createCard, addMember } from '../lib/boards.js';
import { addComment, addItem, createLabel, updateItem } from '../lib/cards.js';

export const DEMO_PASSWORD = 'password';

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export async function addDemoData() {
  const request = new Request('http://localhost');
  const people = {};
  for (const name of ['Alice Nguyen', 'Ben Ortiz', 'Carol Smith', 'Devon Park']) {
    const first = name.split(' ')[0].toLowerCase();
    people[first] = await register(request, { name, email: `${first}@example.com`, password: DEMO_PASSWORD });
  }

  async function board(owner, name, description, members, columns, labelColors) {
    const { id: boardId } = await createBoard(people[owner], { name, description });
    for (const [who, role] of members) await addMember(people[owner], { boardId, email: people[who].email, role });
    const labels = {};
    for (const [label, color] of Object.entries(labelColors)) labels[label] = (await createLabel(people[owner], { boardId, name: label, color })).id;
    const ids = {};
    for (const [column, cards] of columns) {
      const { id: columnId } = await createColumn(people[owner], { boardId, name: column });
      for (const [title, who, due, text, priority, tags = []] of cards) {
        ids[title] = (await createCard(people[owner], {
          columnId, title, description: text, assigneeId: who && people[who].id, dueDate: due == null ? null : day(due),
          priority, labelIds: tags.map(l => labels[l]),
        })).id;
      }
    }
    return ids;
  }

  const launch = await board('alice', 'Product Launch', 'Everything needed to ship v1.0 to the public.',
    [['ben', 'editor'], ['carol', 'editor'], ['devon', 'viewer']], [
      ['To do', [['Write launch blog post', 'carol', 4, null, 'medium', ['Content']], ['Prepare press kit', null, 6], ['Draft onboarding emails', 'ben', null]]],
      ['Doing', [['Fix signup flow bug', 'ben', 1, 'Users with a + in their email cannot register.', 'urgent', ['Bug']], ['Finalize pricing page copy', 'alice', 2, null, 'high', ['Content', 'Website']]]],
      ['Review', [['Landing page redesign', 'carol', -1, 'Waiting on design sign-off.', null, ['Design', 'Website']], ['Check analytics events', 'alice', 0]]],
      ['Done', [['Set up production hosting', 'alice', null], ['Buy domain', 'alice', null]]],
    ], { Bug: 'red', Content: 'purple', Design: 'pink', Website: 'blue' });
  await board('ben', 'Website Redesign', 'Refresh of the marketing site.', [['alice', 'editor'], ['devon', 'editor']], [
    ['Backlog', [['Audit page performance', 'devon', null], ['Collect testimonial quotes', null, 9], ['Accessibility pass on nav', 'alice', null]]],
    ['In progress', [['New hero illustration', 'devon', 3], ['Move blog to new layout', 'ben', 5, 'Old posts need cleanup.']]],
    ['Shipped', [['Dark mode toggle', 'devon', null]]],
  ], {});

  const pricing = launch['Finalize pricing page copy'];
  for (const [text, done] of [['Agree on the plan names', true], ['Write the comparison table', true], ['Check the tax wording', false]]) {
    const { id } = await addItem(people.alice, { cardId: pricing, text });
    if (done) await updateItem(people.alice, id, { done });
  }
  await addComment(people.carol, { cardId: pricing, body: '@Alice Nguyen the comparison table reads well. Can we shorten the first line?' });
  await addComment(people.alice, { cardId: pricing, body: 'Good call, I\'ll trim it today.' });
  await addComment(people.ben, { cardId: launch['Fix signup flow bug'], body: 'Found it. The email check rejects the + sign. @Alice Nguyen can you review?' });
}
