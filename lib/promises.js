/* Agreeing on work. Someone who's given a card accepts it, suggests another
   date or declines. Until then it's a request, not a promise. */

import { HttpError } from './http.js';
import { NOW, toId, text, dateOnly, edit, boardOf, log, notify } from './core.js';
import { liveCard, dateMoved, REASONS } from './boards.js';

export async function answerAssignment(user, body) {
  const id = toId(body.cardId);
  // Even someone with view-only access can answer for their own card.
  await edit(user, await boardOf('card', id), 'viewer', async (q, board) => {
    const card = await liveCard(q, id);
    if (card.assigneeId !== user.id) throw new HttpError(403, 'Only the person this card is assigned to can answer.');
    const note = text(body.note, 300, 'note');
    const tell = (kind, meta = {}) => notify(q, board, user, [card.askedBy], kind, { cardId: id, meta: { ...meta, note } });

    if (body.answer === 'accept') {
      if (card.assignment === 'accepted') return;
      await q(`UPDATE cards SET assignment = 'accepted', proposal = NULL, updated_at = ${NOW} WHERE id = $1`, [id]);
      await log(q, board, user, 'promise.accepted', { card: card.title, due: card.dueDate }, id);
      await tell('accepted');
    } else if (body.answer === 'suggest') {
      const date = dateOnly(body.date);
      if (!date) throw new HttpError(422, 'Choose the date you can do it by.', { date: 'Choose the date you can do it by.' });
      if (date === card.dueDate) throw new HttpError(422, 'That\'s the current date. Choose another, or accept the card.', { date: 'That\'s the current date.' });
      await q(`UPDATE cards SET assignment = 'asked', proposal = $2::jsonb, updated_at = ${NOW} WHERE id = $1`, [id, JSON.stringify({ date, note })]);
      await log(q, board, user, 'promise.suggested', { card: card.title, due: date }, id);
      await tell('suggested', { date });
    } else if (body.answer === 'decline') {
      await q(`UPDATE cards SET assignee_id = NULL, assignment = NULL, proposal = NULL, asked_by = NULL, updated_at = ${NOW} WHERE id = $1`, [id]);
      await log(q, board, user, 'promise.declined', { card: card.title }, id);
      await tell('declined');
    } else throw new HttpError(422, 'Choose accept, suggest or decline.');
  });
}

/** An editor's reply to a suggested date: take it, or keep the one that was asked for. */
export async function answerSuggestion(user, body) {
  const id = toId(body.cardId);
  await edit(user, await boardOf('card', id), 'editor', async (q, board) => {
    const card = await liveCard(q, id);
    if (!card.proposal) throw new HttpError(409, 'That suggestion has already been dealt with.');
    if (body.accept) {
      const { date } = card.proposal;
      const reason = Object.hasOwn(REASONS, body.dateReason) ? body.dateReason : 'people';
      if (card.dueDate) await dateMoved(q, id, user, card.dueDate, date, reason, card.proposal.note);
      await q(`UPDATE cards SET due_date = $2::date, assignment = 'accepted', proposal = NULL, updated_at = ${NOW} WHERE id = $1`, [id, date]);
      await log(q, board, user, 'card.updated', { card: card.title, changes: { dueDate: [card.dueDate, date] } }, id);
      await notify(q, board, user, [card.assigneeId], 'due', { cardId: id, meta: { from: card.dueDate, to: date } });
    } else {
      await q(`UPDATE cards SET proposal = NULL, asked_by = $2, updated_at = ${NOW} WHERE id = $1`, [id, user.id]);
      await log(q, board, user, 'promise.kept', { card: card.title }, id);
      await notify(q, board, user, [card.assigneeId], 'assigned', { cardId: id });
    }
  });
}
