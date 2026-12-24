/* ═══════════════════════════════════════════════════════════
   Dashboard API — /api/app/<resource>
   One function handles every route (keeps the function count low).

   session    GET                       → { user, passwordReset, google, connecting }
   signup     POST { name, email, password }
   login      POST { email, password }
   sample     POST                      → { user, boardId }   (a visitor's own copy of the sample project, for a day)
   logout     POST
   forgot     POST { email }
   reset      POST { token, password }
   google     POST { why: login, connect or confirm, password, next } → { url } of Google's page
              | GET → { on, email, hasPassword, confirmed } | DELETE { password } (disconnect it)
   google-callback  GET, where Google sends people back to
   google-connect   POST { password }   (after Google, for an email that already has an account)
   profile    PATCH { name, email, and password if the email changes } | DELETE { password }
   password   POST { currentPassword, newPassword, confirmPassword }

   boards     GET | POST { name, description, starterColumns, template or copyFrom } | PATCH ?id= | DELETE ?id=
   board      GET ?id=[&v=version]      → one board with everything on it
   columns    POST { boardId, name } | PATCH ?id= { name } | DELETE ?id=
   cards      POST { columnId, ...card } | PATCH ?id= { only what changed } | DELETE ?id=
              card: { title, description, dueDate, assigneeId, priority, labelIds }
              startDate, milestoneId, repeats, helperIds,
              and dateReason, dateNote when a due date moves
   card       GET ?id=                  → everything on it: checklist, comments, files, requests, dates, history
   promise    POST { cardId, answer: accept, suggest or decline, date, note }
   suggestion POST { cardId, accept }
   files      GET ?id= | POST ?card= (the file, named in x-file-name) | DELETE ?id=
   requests   POST { cardId, kind, message, clientName, clientEmail, shareFiles } | PATCH ?id= (remind) | DELETE ?id=
   onboarding GET ?board= | POST { boardId or boardName, clientName, clientEmail, remindDays, intro, steps, work, saveAs }
              | PATCH ?id= { clientEmail, remindDays } or { finish } | DELETE ?id= (close it)
   onboarding-send   POST { id, email }      (email it, or note that the link was copied)
   onboarding-step   POST { id, kind, title, message } | PATCH { id, requestId } (ask again after changes)
   onboarding-templates  GET | DELETE ?id=
   catchup    GET ?board= | PATCH { boardId, item, done } or { boardId, ready }   (for people who just joined)
   starter    POST { boardId, note, items }   (what new people see first, one item a line)
   start      DELETE                    (hide the getting-started list)
   milestones POST { boardId, name, date } | PATCH ?id= { name, date } | DELETE ?id=
   blocks     POST { cardId, blockerId, on }
   views      POST { boardId, name, filters } | DELETE ?id=      (each person's own)
   rules      GET ?board= | POST { boardId, event, columnId, action, target } | DELETE ?id=
   rewind     GET ?board= → every step | GET ?board=&step= → the board as it was
   insight    GET ?board=               → forecast, pace, workload, promises, time
   present    POST { boardId, screen } | DELETE ?board=
   time       POST { cardId, hours, minutes, note } | DELETE ?id=
   timer      POST { cardId } to start, {} to stop
   import     POST { name, labels, columns }  (read from a Trello file by the browser)
   export     GET ?board=               → CSV
   form       GET ?board= | POST { boardId, title, intro, columnId, open }
   calendar   POST → a new private address | DELETE | GET ?key= → the feed, for calendar apps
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
   prefs      GET | PATCH { emailAlerts, emailDaily }

   plan       GET                       → { on, pro, why, until, usage, limits, prices }
   trial      POST                      → Pro for 14 days, once
   checkout   POST { every: month or year }  → { url } of Stripe's payment page
   portal     POST                      → { url } of Stripe's page for managing a plan
   An answer of 402 means the plan of whoever owns the board does not cover it, and `own` says if that is you

   For clients, using the token in their link:
   request-view    POST { token }
   request-file    POST { token, id }
   request-upload  POST (the file, with x-request-token and x-file-name)
   request-answer  POST { token, decision, answer }

   welcome-view    POST { token }
   welcome-file    POST { token, id }
   welcome-upload  POST (the file, with x-request-token, x-step and x-file-name)
   welcome-answer  POST { token, step, decision, answer }
   welcome-quiet   POST { token }        (stop the reminders)

   form-view       POST { token }
   form-send       POST { token, name, email, title, details }

   stripe     POST, called by Stripe when a plan changes
   daily      GET, called once a day by Vercel (see vercel.json)
   ═══════════════════════════════════════════════════════════ */

import {
  register, login, sessionUser, sessionCookie, clearedCookie, requireUser, requireSameOrigin,
  updateProfile, changePassword, deleteAccount, requestReset, resetPassword, clearExpired,
} from '../../lib/auth.js';
import {
  googleOn, startGoogle, finishGoogle, waitingToConnect, connectWithPassword, googleStatus, disconnectGoogle,
} from '../../lib/google.js';
import * as boards from '../../lib/boards.js';
import * as cards from '../../lib/cards.js';
import * as inbox from '../../lib/inbox.js';
import { answerAssignment, answerSuggestion } from '../../lib/promises.js';
import * as files from '../../lib/files.js';
import * as requests from '../../lib/requests.js';
import * as plan from '../../lib/plan.js';
import * as rules from '../../lib/rules.js';
import * as insight from '../../lib/insight.js';
import * as catchup from '../../lib/catchup.js';
import * as connect from '../../lib/connect.js';
import * as welcome from '../../lib/welcome.js';
import { getPlan, startPlans, startTrial, remindTrials } from '../../lib/billing.js';
import * as stripe from '../../lib/stripe.js';
import { getPrefs, savePrefs, getStart, hideStart } from '../../lib/prefs.js';
import { runDaily } from '../../lib/alerts.js';
import { startSample, deleteOldSamples } from '../../lib/sample.js';
import { emailConfigured } from '../../lib/email.js';
import { handle, json, readJson, HttpError } from '../../lib/http.js';

const { toId } = boards;
const publicUser = ({ id, name, email, sample }) => ({ id, name, email, ...(sample && { sample }) });
const ok = () => json({ ok: true });
const onCard = { liveCard: boards.liveCard, touch: cards.touch };

function withCookies(response, cookies) {
  cookies.forEach(c => response.headers.append('set-cookie', c));
  return response;
}

async function signedIn(request, user, status = 200, cookies = []) {
  return withCookies(json({ user: publicUser(user) }, status), [await sessionCookie(request, user), ...cookies]);
}

/* Routes anyone can use. */
const open = {
  'GET session': async (request) => {
    const user = await sessionUser(request);
    return json({ user: user && publicUser(user), passwordReset: emailConfigured(), google: googleOn(), connecting: user ? undefined : await waitingToConnect(request) });
  },
  'POST google': async (request) => {
    const { url, cookies } = await startGoogle(request, await readJson(request));
    return withCookies(json({ url }), cookies);
  },
  'GET google-callback': async (request, query) => {
    const { to, cookies } = await finishGoogle(request, query);
    return withCookies(new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } }), cookies);
  },
  'POST google-connect': async (request) => {
    const { user, cookies } = await connectWithPassword(request, await readJson(request));
    return signedIn(request, user, 200, cookies);
  },
  'POST signup': async request => signedIn(request, await register(request, await readJson(request)), 201),
  'POST login': async request => signedIn(request, await login(request, await readJson(request))),
  'POST sample': async (request) => {
    const current = await sessionUser(request);
    if (current && !current.sample) throw new HttpError(409, 'You\'re already logged in.');
    const { user, boardId } = await startSample(request);
    return json({ user: publicUser(user), boardId }, 201, { 'set-cookie': await sessionCookie(request, user) });
  },
  'POST logout': async request => json({ ok: true }, 200, { 'set-cookie': clearedCookie(request) }),
  'POST forgot': async (request) => { await requestReset(request, await readJson(request)); return ok(); },
  'POST request-view': async request => json(await requests.viewRequest(request, await readJson(request))),
  'POST request-file': async request => requests.clientFile(request, await readJson(request)),
  'POST request-upload': async request => json({ file: await requests.clientUpload(request, await files.readFile(request)) }, 201),
  'POST request-answer': async (request) => { await requests.answerRequest(request, await readJson(request)); return ok(); },
  'POST welcome-view': async request => json(await welcome.viewWelcome(request, await readJson(request))),
  'POST welcome-file': async request => welcome.welcomeFile(request, await readJson(request)),
  'POST welcome-upload': async request => json({ file: await welcome.welcomeUpload(request, await files.readFile(request)) }, 201),
  'POST welcome-answer': async request => json(await welcome.answerWelcome(request, await readJson(request))),
  'POST welcome-quiet': async (request) => { await welcome.quietWelcome(request, await readJson(request)); return ok(); },
  'POST form-view': async request => json(await connect.viewForm(await readJson(request))),
  'POST form-send': async (request) => { await connect.sendForm(request, await readJson(request)); return ok(); },
  'GET calendar': async (request, query) => connect.calendarFeed(query.get('key')),
  'GET daily': async () => json(await runDaily(new Date(), async (pause) => { await welcome.remindClients(pause); await remindTrials(pause); }, async () => { await deleteOldSamples(); await clearExpired(); })),
  'POST stripe': async (request) => { await stripe.webhook(request); return ok(); },
  'POST reset': async request => signedIn(request, await resetPassword(request, await readJson(request))),
};

/* Routes for signed-in users: (user, request, query) → Response. */
const secured = {
  'PATCH profile': async (user, request) => json({ user: publicUser(await updateProfile(request, user, await readJson(request))) }),
  'DELETE profile': async (user, request) => {
    await deleteAccount(request, user, await readJson(request), stripe.stopPaying);
    return json({ ok: true }, 200, { 'set-cookie': clearedCookie(request) });
  },
  'GET google': async (user, request) => json(await googleStatus(request, user)),
  'DELETE google': async (user, request) => { await disconnectGoogle(user, await readJson(request)); return ok(); },
  'POST password': async (user, request) => signedIn(request, await changePassword(request, user, await readJson(request))),

  'GET boards': async (user) => {
    const [list, start] = await Promise.all([boards.listBoards(user), getStart(user)]);
    return json({ boards: list, start });
  },
  'DELETE start': async (user) => { await hideStart(user); return ok(); },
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
  'POST promise': async (user, request) => { await answerAssignment(user, await readJson(request)); return ok(); },
  'POST suggestion': async (user, request) => { await answerSuggestion(user, await readJson(request)); return ok(); },
  'GET files': async (user, request, query) => files.getFile(user, toId(query.get('id'))),
  'POST files': async (user, request, query) => json({ file: await files.addFile(user, toId(query.get('card')), await files.readFile(request), onCard) }, 201),
  'DELETE files': async (user, request, query) => { await files.deleteFile(user, toId(query.get('id')), onCard); return ok(); },
  'POST requests': async (user, request) => json(await requests.askClient(user, await readJson(request), boards.liveCard), 201),
  'PATCH requests': async (user, request, query) => { await requests.remindClient(user, toId(query.get('id'))); return ok(); },
  'DELETE requests': async (user, request, query) => { await requests.cancelRequest(user, toId(query.get('id'))); return ok(); },
  'GET onboarding': async (user, request, query) => json({ onboarding: await welcome.getWelcome(user, toId(query.get('board'))) }),
  'POST onboarding': async (user, request) => json({ onboarding: await welcome.createWelcome(user, await readJson(request)) }, 201),
  'PATCH onboarding': async (user, request, query) => { await welcome.updateWelcome(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE onboarding': async (user, request, query) => { await welcome.closeWelcome(user, toId(query.get('id'))); return ok(); },
  'POST onboarding-send': async (user, request) => json(await welcome.sendWelcome(user, await readJson(request))),
  'POST onboarding-step': async (user, request) => { await welcome.addStep(user, await readJson(request)); return ok(); },
  'PATCH onboarding-step': async (user, request) => { await welcome.askAgain(user, await readJson(request)); return ok(); },
  'GET onboarding-templates': async user => json({ templates: await welcome.listTemplates(user) }),
  'DELETE onboarding-templates': async (user, request, query) => { await welcome.deleteTemplate(user, toId(query.get('id'))); return ok(); },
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

  'POST milestones': async (user, request) => json({ milestone: await plan.createMilestone(user, await readJson(request)) }, 201),
  'PATCH milestones': async (user, request, query) => { await plan.updateMilestone(user, toId(query.get('id')), await readJson(request)); return ok(); },
  'DELETE milestones': async (user, request, query) => { await plan.deleteMilestone(user, toId(query.get('id'))); return ok(); },
  'POST blocks': async (user, request) => { await plan.setBlock(user, await readJson(request)); return ok(); },
  'POST views': async (user, request) => json({ view: await plan.saveView(user, await readJson(request)) }, 201),
  'DELETE views': async (user, request, query) => { await plan.deleteView(user, toId(query.get('id'))); return ok(); },
  'GET rules': async (user, request, query) => json({ rules: await rules.listRules(user, toId(query.get('board'))) }),
  'POST rules': async (user, request) => json({ rule: await rules.createRule(user, await readJson(request)) }, 201),
  'DELETE rules': async (user, request, query) => { await rules.deleteRule(user, toId(query.get('id'))); return ok(); },

  'GET rewind': async (user, request, query) => {
    const board = toId(query.get('board'));
    return json(query.has('step') ? await insight.rewindTo(user, board, toId(query.get('step'))) : await insight.rewindSteps(user, board));
  },
  'GET catchup': async (user, request, query) => json(await catchup.getCatchup(user, toId(query.get('board')))),
  'PATCH catchup': async (user, request) => {
    const body = await readJson(request);
    await catchup.updateCatchup(user, body, toId(body.boardId));
    return ok();
  },
  'POST starter': async (user, request) => {
    const body = await readJson(request);
    await catchup.saveStarter(user, body, toId(body.boardId));
    return ok();
  },
  'GET insight': async (user, request, query) => json(await insight.getInsight(user, toId(query.get('board')))),
  'POST present': async (user, request) => {
    const body = await readJson(request);
    await insight.present(user, body, toId(body.boardId));
    return ok();
  },
  'DELETE present': async (user, request, query) => { await insight.present(user, null, toId(query.get('board'))); return ok(); },

  'POST time': async (user, request) => { await connect.addTime(user, await readJson(request)); return ok(); },
  'DELETE time': async (user, request, query) => { await connect.deleteTime(user, toId(query.get('id'))); return ok(); },
  'POST timer': async (user, request) => { await connect.setTimer(user, await readJson(request)); return ok(); },
  'POST import': async (user, request) => json({ board: await connect.importBoard(user, await readJson(request, 4_000_000)) }, 201),
  'GET export': async (user, request, query) => connect.exportCsv(user, toId(query.get('board'))),
  'GET form': async (user, request, query) => json(await connect.getForm(user, toId(query.get('board')))),
  'POST form': async (user, request) => json(await connect.saveForm(user, await readJson(request))),
  'POST calendar': async user => json({ url: await connect.newCalendar(user) }, 201),
  'DELETE calendar': async (user) => { await connect.stopCalendar(user); return ok(); },

  'GET plan': async (user) => { await stripe.refreshPlan(user); return json(await getPlan(user)); },
  'POST trial': async (user) => { await startTrial(user); return json(await getPlan(user)); },
  'POST checkout': async (user, request) => json({ url: await stripe.checkout(user, await readJson(request), new URL(request.url).origin) }),
  'POST portal': async (user, request) => json({ url: await stripe.portal(user, new URL(request.url).origin) }),

  'GET prefs': async user => json({ ...await getPrefs(user), emailWorks: emailConfigured() }),
  'PATCH prefs': async (user, request) => json(await savePrefs(user, await readJson(request))),
  'GET tasks': async user => json({ tasks: await boards.myTasks(user) }),
  'GET search': async (user, request, query) => json(await inbox.search(user, query.get('q'))),
  'GET inbox': async (user, request, query) => json(query.has('count') ? { unread: await inbox.unreadCount(user), timer: await connect.myTimer(user) } : await inbox.listInbox(user)),
  'POST inbox': async (user, request) => json({ unread: await inbox.markRead(user, await readJson(request)) }),
  'GET activity': async user => json({ activity: await boards.recentActivity(user) }),
};

// What an anonymous visitor in the sample project can't do: reach real people, or store files.
const NOT_IN_SAMPLE = ['DELETE google', 'PATCH profile', 'DELETE profile', 'POST password', 'POST members', 'POST files', 'POST import', 'PATCH requests'];

const route = handle(async (request) => {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname.replace(/\/+$/, '').split('/').pop()}`;
  requireSameOrigin(request);
  await startPlans();
  if (Object.hasOwn(open, key)) return open[key](request, url.searchParams);
  if (!Object.hasOwn(secured, key)) throw new HttpError(404, 'Not found.');
  const user = await requireUser(request);
  if (user.sample && NOT_IN_SAMPLE.includes(key)) throw new HttpError(403, 'That\'s turned off in the sample project. Create a free account to use it.');
  return secured[key](user, request, url.searchParams);
});

export { route as GET, route as POST, route as PATCH, route as DELETE };
