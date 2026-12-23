/* Demo people and boards for local development. */

import { register } from '../lib/auth.js';
import { createBoard, createColumn, createCard, addMember } from '../lib/boards.js';

export const DEMO_PASSWORD = 'password';

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export async function addDemoData() {
  const request = new Request('http://localhost');
  const people = {};
  for (const name of ['Alice Nguyen', 'Ben Ortiz', 'Carol Smith', 'Devon Park']) {
    const first = name.split(' ')[0].toLowerCase();
    people[first] = await register(request, { name, email: `${first}@example.com`, password: DEMO_PASSWORD });
  }

  async function board(owner, name, description, members, columns) {
    const { id: boardId } = await createBoard(people[owner], { name, description });
    for (const [who, role] of members) await addMember(people[owner], { boardId, email: people[who].email, role });
    for (const [column, cards] of columns) {
      const { id: columnId } = await createColumn(people[owner], { boardId, name: column });
      for (const [title, who, due, text] of cards) {
        await createCard(people[owner], {
          columnId, title, description: text, assigneeId: who && people[who].id, dueDate: due == null ? null : day(due),
        });
      }
    }
  }

  await board('alice', 'Product Launch', 'Everything needed to ship v1.0 to the public.',
    [['ben', 'editor'], ['carol', 'editor'], ['devon', 'viewer']], [
      ['To do', [['Write launch blog post', 'carol', 4], ['Prepare press kit', null, 6], ['Draft onboarding emails', 'ben', null]]],
      ['Doing', [['Fix signup flow bug', 'ben', 1, 'Users with a + in their email cannot register.'], ['Finalize pricing page copy', 'alice', 2]]],
      ['Review', [['Landing page redesign', 'carol', -1, 'Waiting on design sign-off.'], ['Check analytics events', 'alice', 0]]],
      ['Done', [['Set up production hosting', 'alice', null], ['Buy domain', 'alice', null]]],
    ]);
  await board('ben', 'Website Redesign', 'Refresh of the marketing site.', [['alice', 'editor'], ['devon', 'editor']], [
    ['Backlog', [['Audit page performance', 'devon', null], ['Collect testimonial quotes', null, 9], ['Accessibility pass on nav', 'alice', null]]],
    ['In progress', [['New hero illustration', 'devon', 3], ['Move blog to new layout', 'ben', 5, 'Old posts need cleanup.']]],
    ['Shipped', [['Dark mode toggle', 'devon', null]]],
  ]);
}
