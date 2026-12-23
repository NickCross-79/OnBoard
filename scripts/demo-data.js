/* Demo people and boards for local development. With `live`, the slightly
   smaller version that visitors get as the sample project: there, Devon can
   change things, and the work is spread over the past few weeks. */

import { register } from '../lib/auth.js';
import { getDb } from '../lib/db.js';
import { createBoard, createColumn, createCard, addMember, updateCard, liveCard } from '../lib/boards.js';
import { addComment, addItem, createLabel, updateItem } from '../lib/cards.js';
import { answerAssignment } from '../lib/promises.js';
import { askClient } from '../lib/requests.js';
import { saveStarter, updateCatchup } from '../lib/catchup.js';
import { BUILT_IN, createWelcome, sendWelcome } from '../lib/welcome.js';
import { createMilestone, updateMilestone, setBlock } from '../lib/plan.js';
import { addTime } from '../lib/connect.js';

export const DEMO_PASSWORD = 'password';

const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const EARLIER = ['Set up error reports', 'Record the demo video', 'Write the help pages', 'Test on older phones', 'Agree on pricing', 'Add password reset',
  'Interview five customers', 'Choose a payment provider', 'Speed up search', 'Design the welcome email', 'Fix the broken invite link', 'Translate the menus',
  'Name the plans', 'Draft the privacy policy', 'Sketch the homepage', 'Pick a typeface'];

export async function addDemoData(live = false) {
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
    return Object.assign(ids, { boardId });
  }

  // Let time go by: everything so far happened `days` earlier.
  const pass = async (days) => {
    if (!live) return;
    const q = (await getDb()).query;
    for (const [table, column] of [['boards', 'created_at'], ['cards', 'created_at'], ['card_activity', 'created_at'], ['onboard_history', 'at'], ['onboard_comments', 'created_at'],
      ['onboard_date_changes', 'at'], ['onboard_notifications', 'created_at'], ['onboard_time', 'started_at'], ['onboard_requests', 'created_at'], ['onboard_welcomes', 'created_at'], ['onboard_welcomes', 'sent_at']]) {
      await q(`UPDATE ${table} SET ${column} = ${column} - make_interval(days => $1)`, [days]);
    }
  };

  const launch = await board('alice', 'Product Launch', 'Everything needed to ship v1.0 to the public.',
    [['ben', 'editor'], ['carol', 'editor'], ...(live ? [] : [['devon', 'viewer']])], [
      ['To do', [['Write launch blog post', 'carol', 4, null, 'medium', ['Content']], ['Prepare press kit', null, 2], ['Draft onboarding emails', 'ben', null]]],
      ['Doing', [['Fix signup flow bug', 'ben', 1, 'Users with a + in their email cannot register.', 'urgent', ['Bug']], ['Finalize pricing page copy', 'alice', 2, null, 'high', ['Content', 'Website']]]],
      ['Review', [['Landing page redesign', 'carol', -1, 'Waiting on design sign-off.', null, ['Design', 'Website']], ['Check analytics events', 'alice', 0]]],
      ['Done', [['Set up production hosting', 'alice', null], ['Buy domain', 'alice', null]]],
    ], { Bug: 'red', Content: 'purple', Design: 'pink', Website: 'blue' });
  const redesign = live ? null : await board('ben', 'Website Redesign', 'Refresh of the marketing site.', [['alice', 'editor'], ['devon', 'editor']], [
    ['Backlog', [['Audit page performance', 'devon', null], ['Collect testimonial quotes', null, 9], ['Accessibility pass on nav', 'alice', null]]],
    ['In progress', [['New hero illustration', 'devon', 3], ['Move blog to new layout', 'ben', 5, 'Old posts need cleanup.']]],
    ['Shipped', [['Dark mode toggle', 'devon', null]]],
  ], {});

  await pass(6);
  const pricing = launch['Finalize pricing page copy'];
  for (const [text, done] of [['Agree on the plan names', true], ['Write the comparison table', true], ['Check the tax wording', false]]) {
    const { id } = await addItem(people.alice, { cardId: pricing, text });
    if (done) await updateItem(people.alice, id, { done });
  }
  await addComment(people.carol, { cardId: pricing, body: '@Alice Nguyen the comparison table reads well. Can we shorten the first line?' });
  await addComment(people.alice, { cardId: pricing, body: 'Good call, I\'ll trim it today.' });
  await addComment(people.ben, { cardId: launch['Fix signup flow bug'], body: 'Found it. The email check rejects the + sign. @Alice Nguyen can you review?' });

  await pass(2);

  // Plans, promises and a client who hasn't replied.
  const { alice, ben, carol } = people;
  const [blog, bug, landing] = ['Write launch blog post', 'Fix signup flow bug', 'Landing page redesign'].map(title => launch[title]);
  const { id: milestoneId } = await createMilestone(alice, { boardId: launch.boardId, name: 'Launch day', date: day(5) });
  await pass(3);
  await updateMilestone(alice, milestoneId, { name: 'Launch day', date: day(12) });
  await updateCard(ben, launch['Prepare press kit'], { dueDate: day(6), dateReason: 'blocked' });
  await pass(2);
  for (const [id, start] of [[blog, 2], [pricing, -1], [landing, -6], [launch['Prepare press kit'], 3]]) await updateCard(alice, id, { startDate: day(start), milestoneId });
  await setBlock(alice, { cardId: blog, blockerId: pricing });
  await setBlock(alice, { cardId: launch['Prepare press kit'], blockerId: landing });
  await updateCard(alice, landing, { dueDate: day(1), dateReason: 'client', dateNote: 'No sign-off on the photos yet' });
  await pass(2);
  await updateCard(alice, landing, { dueDate: day(3), dateReason: 'client' });
  await updateCard(carol, landing, { dueDate: day(-1), dateReason: 'priority', helperIds: [ben.id] });
  await pass(1);
  await answerAssignment(ben, { cardId: bug, answer: 'accept' });
  await answerAssignment(carol, { cardId: landing, answer: 'accept' });
  await answerAssignment(carol, { cardId: blog, answer: 'suggest', date: day(6), note: 'I need the final prices first.' });
  await askClient(carol, { cardId: landing, kind: 'approval', clientName: 'Priya at Northside', message: 'Are you happy with these photos for the homepage?' }, liveCard);
  await addTime(carol, { cardId: landing, hours: 3, minutes: 30, note: 'Second round of layouts' });
  await addTime(ben, { cardId: bug, minutes: 45 });

  await pass(1);
  const { id } = await createWelcome(people.devon, { boardName: 'Harbour Cafe site', clientName: 'Sam', remindDays: 3, ...BUILT_IN[0] });
  await sendWelcome(people.devon, { id });

  // Devon only just joined the launch.
  if (live) {
    await addMember(alice, { boardId: launch.boardId, email: people.devon.email, role: 'editor' });
    await updateCard(alice, launch['Prepare press kit'], { assigneeId: people.devon.id });
  }
  await saveStarter(alice, {
    note: 'We\'re getting v1.0 ready for the public. Ask Carol about design and Ben about anything technical.',
    items: live ? 'See who\'s on the team\nPlay the highlights\nAccept the press kit card' : 'Read the launch plan\nJoin the Monday call\nTry signing up as a new customer',
  }, launch.boardId);
  if (!live) await updateCatchup(people.devon, { item: 'Read the launch plan', done: true }, launch.boardId);
  for (const [who, id] of [[ben, launch.boardId], [carol, launch.boardId], ...(live ? [] : [[alice, redesign.boardId], [people.devon, redesign.boardId]])]) await updateCatchup(who, { ready: true }, id);

  // A few weeks of finished work, so there's a pace to forecast from.
  const db = await getDb();
  await db.query('UPDATE boards SET created_at = created_at - interval \'41 days\' WHERE id = $1', [launch.boardId]);
  await db.query('UPDATE onboard_requests SET created_at = now() - interval \'3 days\'');
  await db.query(
    `INSERT INTO cards (column_id, title, position, created_at, updated_at, done_at, archived_at)
     SELECT c.id, ($2::jsonb ->> (n - 1)), 100 + n, (now() AT TIME ZONE 'utc') - interval '40 days', now() AT TIME ZONE 'utc', now() - make_interval(days => 2 + n * n / 8), now()
     FROM columns c, generate_series(1, 16) n WHERE c.board_id = $1 AND c.name = 'Done'`, [launch.boardId, JSON.stringify(EARLIER)]);
  await db.query('UPDATE card_activity SET created_at = created_at - interval \'41 days\' WHERE board_id = $1 AND action = \'member.added\' AND (NOT $2 OR meta ->> \'member\' <> \'Devon Park\')', [launch.boardId, live]);
}
