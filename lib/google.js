/* ═══════════════════════════════════════════════════════════
   Continue with Google
   Off unless GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.

   Sending someone to Google sets a signed cookie that says what they were
   doing. It's separate from the login cookie, which browsers don't send when
   a person arrives from another site.

   OnBoard doesn't check that people own the email they sign up with. So a
   Google account never opens an existing OnBoard account just because the
   emails match: its password is needed once, to connect the two.
   ═══════════════════════════════════════════════════════════ */

import { createHash, randomBytes } from 'node:crypto';
import { getDb, hit } from './db.js';
import { HttpError, ConfigError, clientIp } from './http.js';
import {
  addPerson, confirmCurrent, cookie, hasPassword, proofCookie, proven, readCookie, requireUser, seal, sessionCookie, unseal,
} from './auth.js';

const FLOW = 'onboard_google';
const LINK = 'onboard_google_link';
const MINUTES = 15;

const id = () => process.env.GOOGLE_CLIENT_ID;
export const googleOn = () => Boolean(id() && process.env.GOOGLE_CLIENT_SECRET);

const random = () => randomBytes(32).toString('base64url');
const callbackUrl = request => `${new URL(request.url).origin}/api/app/google-callback`;
const linkOf = async (query, userId) => (await query('SELECT sub, email FROM onboard_google WHERE user_id = $1', [userId]))[0];

/** Where to send the browser. `why`: login, connect (add Google to an account) or confirm (prove it's you). */
export async function startGoogle(request, body) {
  if (!googleOn()) throw new HttpError(404, 'Google sign-in isn\'t set up.');
  if (await hit(`google:${clientIp(request)}`, 900) > 60) throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
  const why = ['connect', 'confirm'].includes(body.why) ? body.why : 'login';
  let user = null;
  if (why !== 'login') {
    user = await requireUser(request);
    if (user.sample) throw new HttpError(403, 'That\'s turned off in the sample project.');
    if (why === 'connect') await confirmCurrent(user, body.password, 'password');
  }
  const flow = {
    why, state: random(), nonce: random(), verifier: random(), user: user?.id,
    // The board link someone arrived with, so they land there after logging in.
    next: /^#(board|tasks|inbox|team|activity|settings)[\w/-]{0,60}$/.test(body.next) ? body.next : '',
  };
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: id(), redirect_uri: callbackUrl(request), response_type: 'code', scope: 'openid email profile',
    state: flow.state, nonce: flow.nonce, prompt: 'select_account',
    code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  return { url: url.href, cookies: [cookie(request, FLOW, await seal('google-flow', flow, MINUTES), MINUTES * 60, 'Lax')] };
}

/** Swap the code for who they are. This comes straight from Google over HTTPS, so its signature needn't be checked. */
async function whoIs(request, code, flow) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: id(), client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(request), code_verifier: flow.verifier,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ConfigError(`Google refused the sign-in: ${data.error || res.status} ${data.error_description || ''}`);
  const who = JSON.parse(Buffer.from(String(data.id_token).split('.')[1], 'base64url').toString());
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(who.iss) || who.aud !== id()
    || !(who.exp * 1000 > Date.now()) || who.nonce !== flow.nonce || !who.sub) throw new Error('Google\'s answer didn\'t match the request.');
  return { sub: String(who.sub), email: String(who.email || '').toLowerCase(), verified: String(who.email_verified) === 'true', name: who.name };
}

/** Connect the two, unless either is already connected to something else. */
async function connect(userId, { sub, email }) {
  const [made] = await (await getDb()).query(
    'INSERT INTO onboard_google (user_id, sub, email) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1', [userId, sub, email]);
  return Boolean(made);
}

const FIND = 'SELECT u.id, u.name, u.email, u.password FROM users u';

/** Google sends people back here. Returns where they go next, and cookies to set. */
export async function finishGoogle(request, query) {
  const done = cookie(request, FLOW, '', 0, 'Lax');
  const flow = await unseal('google-flow', readCookie(request, FLOW));
  const settings = flow && flow.why !== 'login';
  const go = (code, ...cookies) => ({ to: settings ? `/dashboard?google=${code}#settings` : `/login?google=${code}${flow?.next || ''}`, cookies: [done, ...cookies] });
  if (!googleOn() || !flow || flow.state !== query.get('state')) return go('expired');
  if (query.has('error') || !query.get('code')) return go(query.get('error') === 'access_denied' ? 'cancelled' : 'failed');

  try {
    const who = await whoIs(request, query.get('code'), flow);
    const db = await getDb();
    const [linked] = await db.query(`${FIND} JOIN onboard_google g ON g.user_id = u.id WHERE g.sub = $1`, [who.sub]);

    if (flow.why === 'confirm') {
      return linked?.id === flow.user ? go('confirmed', await proofCookie(request, linked)) : go('different');
    }
    if (flow.why === 'connect') {
      if (linked) return go(linked.id === flow.user ? 'connected' : 'taken');
      return go(await connect(flow.user, who) ? 'connected' : 'taken');
    }

    const enter = async user => ({ to: `/dashboard${flow.next}`, cookies: [done, await sessionCookie(request, user)] });
    if (linked) return enter(linked);
    if (!who.verified) return go('unverified');
    const [same] = await db.query(`${FIND} WHERE lower(u.email) = $1`, [who.email]);
    if (same) {
      if (!hasPassword(same)) return go('other');
      return go('connect', cookie(request, LINK, await seal('google-link', { user: same.id, sub: who.sub, email: who.email }, MINUTES), MINUTES * 60));
    }
    if (await hit(`register:${clientIp(request)}`, 3600) > 20) return go('busy');
    const user = await db.tx(async (q) => {
      const made = await addPerson(q, who.name, who.email);
      if (made) await q('INSERT INTO onboard_google (user_id, sub, email) VALUES ($1, $2, $3)', [made.id, who.sub, who.email]);
      return made;
    });
    return user ? enter(user) : go('failed');
  } catch (err) {
    console.error('[onboard] Google sign-in', err.message);
    return go('failed');
  }
}

/** The email someone still has to enter their password for, if they've just come back from Google. */
export const waitingToConnect = async request => (await unseal('google-link', readCookie(request, LINK)))?.email;

/** Their OnBoard password, so the account is theirs: connect Google and log in. */
export async function connectWithPassword(request, body) {
  const wait = await unseal('google-link', readCookie(request, LINK));
  const [user] = wait ? await (await getDb()).query(`${FIND} WHERE u.id = $1 AND lower(u.email) = $2`, [wait.user, wait.email]) : [];
  if (!user || !hasPassword(user)) throw new HttpError(422, 'That took too long. Please choose Continue with Google again.');
  await confirmCurrent(user, body.password, 'password');
  if (!await connect(user.id, wait) && (await linkOf((await getDb()).query, user.id))?.sub !== wait.sub) {
    throw new HttpError(409, 'This account is already connected to a different Google account.');
  }
  return { user, cookies: [cookie(request, LINK, '', 0)] };
}

/** For Settings. */
export async function googleStatus(request, user) {
  const link = await linkOf((await getDb()).query, user.id);
  return { on: googleOn(), email: link?.email || null, hasPassword: hasPassword(user), confirmed: await proven(request, user) };
}

export async function disconnectGoogle(user, body) {
  if (!hasPassword(user)) throw new HttpError(422, 'Add a password first, so you can still log in.');
  await confirmCurrent(user, body.password, 'password');
  await (await getDb()).query('DELETE FROM onboard_google WHERE user_id = $1', [user.id]);
}
