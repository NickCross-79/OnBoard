/* ═══════════════════════════════════════════════════════════
   Dashboard API — /api/app/<resource>
   One function handles every route (keeps the function count low).

   session    GET                       → { user, passwordReset }
   signup     POST { name, email, password }
   login      POST { email, password }
   logout     POST
   forgot     POST { email }
   reset      POST { token, password }
   profile    PATCH { name, email } | DELETE { password }
   password   POST { currentPassword, newPassword, confirmPassword }

   boards     GET | POST { name, description, starterColumns } | PATCH ?id= | DELETE ?id=
   board      GET ?id=[&v=version]      → one board with everything on it
   columns    POST { boardId, name } | PATCH ?id= { name } | DELETE ?id=
   cards      POST { columnId, ...card } | PATCH ?id= { only what changed } | DELETE ?id=
              card: { title, description, dueDate, assigneeId, priority, labelIds }
   card       GET ?id=                  → its checklist, comments and history
   move       POST { cardId, columnId, position }
   checklist  POST { cardId, text } | PATCH ?id= { text, done } | DELETE ?id=
   comments   POST { cardId, body } | PATCH ?id= { body } | DELETE ?id=
   labels     POST { boardId, name, color } | PATCH ?id= { name, color } | DELETE ?id=
   archive    GET ?board= | POST { cardId or columnId, archived }
   members    POST { boardId, email, role } | PATCH { boardId, userId, role } | DELETE ?board=&user=
   tasks      GET                       → cards assigned to you
   search     GET ?q=                   → matching cards and boards
   inbox      GET [?count] | POST { id, cardId or all }   (marks as read)
   activity   GET                       → recent changes on all your boards
   ═══════════════════════════════════════════════════════════ */

import {
  register, login, sessionUser, sessionCookie, clearedCookie, requireUser, requireSameOrigin,
  updateProfile, changePassword, deleteAccount, requestReset, resetPassword,
} from '../../lib/auth.js';
import * as boards from '../../lib/boards.js';
import * as cards from '../../lib/cards.js';
import * as inbox from '../../lib/inbox.js';
import { emailConfigured } from '../../lib/email.js';
import { handle, json, readJson, HttpError } from '../../lib/http.js';

const { toId } = boards;
const publicUser = ({ id, name, email }) => ({ id, name, email });
const ok = () => json({ ok: true });

async function signedIn(request, user, status = 200) {
  return json({ user: publicUser(user) }, status, { 'set-cookie': await sessionCookie(request, user) });
}

/* Routes anyone can use. */
const open = {
  'GET session': async (request) => {
    const user = await sessionUser(request);
    return json({ user: user && publicUser(user), passwordReset: emailConfigured() });
  },
  'POST signup': async request => signedIn(request, await register(request, await readJson(request)), 201),
  'POST login': async request => signedIn(request, await login(request, await readJson(request))),
  'POST logout': async request => json({ ok: true }, 200, { 'set-cookie': clearedCookie(request) }),
  'POST forgot': async (request) => { await requestReset(request, await readJson(request)); return ok(); },
  'POST reset': async request => signedIn(request, await resetPassword(request, await readJson(request))),
};

/* Routes for signed-in users: (user, request, query) → Response. */
const secured = {
  'PATCH profile': async (user, request) => json({ user: publicUser(await updateProfile(user, await readJson(request))) }),
  'DELETE profile': async (user, request) => {
    await deleteAccount(user, await readJson(request));
    return json({ ok: true }, 200, { 'set-cookie': clearedCookie(request) });
  },
  'POST password': async (user, request) => signedIn(request, await changePassword(user, await readJson(request))),

  'GET boards': async user => json({ boards: await boards.listBoards(user) }),
  'POST boards': async (user, request) => json({ board: await boards.createBoard(user, await readJson(request)) }, 201),
  'PATCH boards': async (user, request, query) => { await boards.updateBoard(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE boards': async (user, request, query) => { await boards.deleteBoard(user, toId(query.get('id'))); return ok(); },
  'GET board': async (user, request, query) => {
    const [board, unread] = await Promise.all([
      boards.getBoard(user, toId(query.get('id')), query.get('v')), inbox.unreadCount(user),
    ]);
    return json({ ...board, unread });
  },

  'POST columns': async (user, request) => json({ column: await boards.createColumn(user, await readJson(request)) }, 201),
  'PATCH columns': async (user, request, query) => { await boards.renameColumn(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE columns': async (user, request, query) => { await boards.deleteColumn(user, toId(query.get('id'))); return ok(); },

  'POST cards': async (user, request) => json({ card: await boards.createCard(user, await readJson(request)) }, 201),
  'PATCH cards': async (user, request, query) => { await boards.updateCard(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE cards': async (user, request, query) => { await boards.deleteCard(user, toId(query.get('id'))); return ok(); },
  'POST move': async (user, request) => { await boards.moveCard(user, await readJson(request)); return ok(); },

  'GET card': async (user, request, query) => json(await cards.getCard(user, toId(query.get('id')))),
  'POST checklist': async (user, request) => json({ item: await cards.addItem(user, await readJson(request)) }, 201),
  'PATCH checklist': async (user, request, query) => { await cards.updateItem(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE checklist': async (user, request, query) => { await cards.deleteItem(user, toId(query.get('id'))); return ok(); },
  'POST comments': async (user, request) => json({ comment: await cards.addComment(user, await readJson(request)) }, 201),
  'PATCH comments': async (user, request, query) => { await cards.updateComment(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE comments': async (user, request, query) => { await cards.deleteComment(user, toId(query.get('id'))); return ok(); },
  'POST labels': async (user, request) => json({ label: await cards.createLabel(user, await readJson(request)) }, 201),
  'PATCH labels': async (user, request, query) => { await cards.updateLabel(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE labels': async (user, request, query) => { await cards.deleteLabel(user, toId(query.get('id'))); return ok(); },
  'GET archive': async (user, request, query) => json(await cards.listArchive(user, toId(query.get('board')))),
  'POST archive': async (user, request) => { await cards.setArchived(user, await readJson(request)); return ok(); },

  'POST members': async (user, request) => { await boards.addMember(user, await readJson(request)); return ok(); },
  'PATCH members': async (user, request) => { await boards.updateMember(user, await readJson(request)); return ok(); },
  'DELETE members': async (user, request, query) => {
    await boards.removeMember(user, toId(query.get('board')), toId(query.get('user')));
    return ok();
  },

  'GET tasks': async user => json({ tasks: await boards.myTasks(user) }),
  'GET search': async (user, request, query) => json(await inbox.search(user, query.get('q'))),
  'GET inbox': async (user, request, query) => json(query.has('count') ? { unread: await inbox.unreadCount(user) } : await inbox.listInbox(user)),
  'POST inbox': async (user, request) => json({ unread: await inbox.markRead(user, await readJson(request)) }),
  'GET activity': async user => json({ activity: await boards.recentActivity(user) }),
};

const route = handle(async (request) => {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname.replace(/\/+$/, '').split('/').pop()}`;
  requireSameOrigin(request);
  if (Object.hasOwn(open, key)) return open[key](request);
  if (!Object.hasOwn(secured, key)) throw new HttpError(404, 'Not found.');
  return secured[key](await requireUser(request), request, url.searchParams);
});

export { route as GET, route as POST, route as PATCH, route as DELETE };
