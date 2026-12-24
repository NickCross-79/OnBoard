/* Automations: "when this happens on a board, do that". A rule never sets off
   another rule, so they can't chase each other in circles. */

import { HttpError } from './http.js';
import { getDb } from './db.js';
import { NOW, toId, access, edit, boardOf, log, notify } from './core.js';
import { needPro, planOf } from './billing.js';
import { liveCard, placeCard } from './boards.js';

const MAX_RULES = 30;
const EVENTS = ['moved', 'created', 'checked', 'answered']; // the first two are about one column
const ACTIONS = ['move', 'assign', 'notify', 'label', 'priority', 'archive'];

export async function listRules(user, boardId) {
  const db = await getDb();
  await access(db.query, user, boardId);
  return db.query('SELECT id, event, column_id AS "columnId", action, target FROM onboard_rules WHERE board_id = $1 ORDER BY id', [boardId]);
}

const onBoard = {
  move: 'SELECT 1 FROM columns WHERE id = $2 AND board_id = $1 AND archived_at IS NULL',
  assign: 'SELECT 1 FROM boards b WHERE b.id = $1 AND (b.user_id = $2 OR EXISTS (SELECT 1 FROM board_members m WHERE m.board_id = $1 AND m.user_id = $2))',
  label: 'SELECT 1 FROM onboard_labels WHERE id = $2 AND board_id = $1',
};

async function targetExists(q, boardId, action, target) {
  if (action === 'archive') return true;
  if (action === 'priority') return ['low', 'medium', 'high', 'urgent'].includes(target);
  if (action === 'notify' && target === 'assignee') return true;
  if (!/^\d{1,15}$/.test(target || '')) return false;
  return (await q(onBoard[action === 'notify' ? 'assign' : action], [boardId, Number(target)])).length > 0;
}

export async function createRule(user, body) {
  const { event, action } = body;
  if (!EVENTS.includes(event) || !ACTIONS.includes(action)) throw new HttpError(422, 'Choose what should happen, and when.');
  const needsColumn = event === 'moved' || event === 'created';
  const columnId = needsColumn && body.columnId ? toId(body.columnId) : null;
  const target = action === 'archive' ? null : String(body.target || '');
  return edit(user, toId(body.boardId), 'editor', async (q, board) => {
    await needPro(q, user, board.user_id, 'Automations are');
    if (needsColumn && !(columnId && (await q(onBoard.move, [board.id, columnId])).length)) throw new HttpError(422, 'Choose a column.', { columnId: 'Choose a column.' });
    if (!await targetExists(q, board.id, action, target)) throw new HttpError(422, 'Finish the second half of the rule.', { target: 'Finish the second half of the rule.' });
    if (event === 'moved' && action === 'move' && String(columnId) === target) throw new HttpError(422, 'The card would already be there. Choose another column.', { target: 'Choose another column.' });
    const [{ count }] = await q('SELECT count(*)::int AS count FROM onboard_rules WHERE board_id = $1', [board.id]);
    if (count >= MAX_RULES) throw new HttpError(422, `A board can have up to ${MAX_RULES} automations.`);
    const [rule] = await q('INSERT INTO onboard_rules (board_id, event, column_id, action, target) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [board.id, event, columnId, action, target]);
    return rule;
  });
}

export async function deleteRule(user, id) {
  await edit(user, await boardOf('rule', id), 'editor', q => q('DELETE FROM onboard_rules WHERE id = $1', [id]), { evenLocked: true });
}

/** Something happened to a card. Run the rules that match. */
export async function runRules(q, board, user, event, cardId, columnId = null) {
  const rules = await q(
    'SELECT action, target FROM onboard_rules WHERE board_id = $1 AND event = $2 AND (column_id IS NULL OR column_id = $3) ORDER BY id', [board.id, event, columnId]);
  if (rules.length && !(await planOf(q, board.user_id)).pro) return; // paused until the owner is on Pro again
  for (const { action, target } of rules) {
    // The person or column a rule names may be gone by now.
    if (!await targetExists(q, board.id, action, target)) continue;
    const card = await liveCard(q, cardId);
    const auto = { id: null };
    const id = Number(target);
    if (action === 'move') {
      if (card.columnId !== id) await placeCard(q, board, auto, card, id, 0);
    } else if (action === 'assign') {
      if (card.assigneeId === id) continue;
      const own = id === user.id;
      await q('UPDATE cards SET assignee_id = $2, assignment = $3, asked_by = $4, proposal = NULL WHERE id = $1', [cardId, id, own ? 'accepted' : 'asked', user.id]);
      await q('DELETE FROM onboard_helpers WHERE card_id = $1 AND user_id = $2', [cardId, id]);
      const [to] = await q('SELECT name FROM users WHERE id = $1', [id]);
      await log(q, board, auto, 'card.updated', { card: card.title, changes: { assignee: [card.assigneeName, to.name] } }, cardId);
      await notify(q, board, user, [id], 'assigned', { cardId });
    } else if (action === 'notify') {
      const [column] = columnId ? await q('SELECT name FROM columns WHERE id = $1', [columnId]) : [];
      const why = { moved: `was moved to ${column?.name}`, created: `was added to ${column?.name}`, checked: 'has its whole checklist done', answered: 'has a reply from the client' }[event];
      await notify(q, board, user, [target === 'assignee' ? card.assigneeId : id], 'rule', { cardId, meta: { why } });
    } else if (action === 'label') {
      await q('INSERT INTO onboard_card_labels (card_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [cardId, id]);
    } else if (action === 'priority') {
      await q('UPDATE cards SET priority = $2 WHERE id = $1', [cardId, target]);
    } else if (action === 'archive') {
      await q('UPDATE cards SET archived_at = now() WHERE id = $1', [cardId]);
      await log(q, board, auto, 'card.archived', { card: card.title }, cardId);
      return;
    }
    await q(`UPDATE cards SET updated_at = ${NOW} WHERE id = $1`, [cardId]);
  }
}
