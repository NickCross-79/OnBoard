import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as api from '../api/app/[resource].js';
import { getDb } from '../lib/db.js';
import { start } from './helpers.js';

const SITE = 'https://onboard.test';
const realFetch = globalThis.fetch;
const ENV = { GOOGLE_CLIENT_ID: 'our-id', GOOGLE_CLIENT_SECRET: 'our-secret', RESEND_API_KEY: 'x', EMAIL_FROM: 'x@example.com' };
let google; // what the stand-in for Google will say
let asked;
let emails = [];

before(async () => {
  await start();
  Object.assign(process.env, ENV);
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('resend.com')) { emails.push(JSON.parse(opts.body)); return new Response('{}'); }
    assert.equal(String(url), 'https://oauth2.googleapis.com/token');
    asked = Object.fromEntries(new URLSearchParams(opts.body));
    if (google.refuse) return new Response('{"error":"invalid_client"}', { status: 401 });
    return new Response(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(google.token)).toString('base64url')}.x` }));
  };
});
after(() => { globalThis.fetch = realFetch; Object.keys(ENV).forEach(k => delete process.env[k]); });
beforeEach(() => { google = {}; emails = []; });

let n = 0;
/** A browser that keeps every cookie, and leaves out Strict ones when it arrives from another site. */
function person() {
  n += 1;
  const ip = `10.9.0.${n}`;
  const jar = new Map();
  const call = async (method, path, body, fromElsewhere = false) => {
    const cookie = [...jar].filter(([, c]) => !fromElsewhere || c.lax).map(([k, c]) => `${k}=${c.value}`).join('; ');
    const res = await api[method](new Request(`${SITE}/api/app/${path}`, {
      method, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, cookie, ...(method !== 'GET' && { origin: SITE }) }, body: body && JSON.stringify(body),
    }));
    for (const set of res.headers.getSetCookie()) {
      assert.match(set, /HttpOnly.*Secure/);
      const [, k, value] = /^([^=]+)=([^;]*)/.exec(set);
      if (/Max-Age=0/.test(set)) jar.delete(k); else jar.set(k, { value, lax: /SameSite=Lax/.test(set) });
    }
    return { status: res.status, to: res.headers.get('location'), ...(await res.json().catch(() => ({}))) };
  };
  const leave = async (body = { why: 'login' }) => {
    const res = await call('POST', 'google', body);
    return { ...res, sent: res.url && Object.fromEntries(new URL(res.url).searchParams) };
  };
  const comeBack = (sent, who, over = {}) => {
    google.token = { iss: 'https://accounts.google.com', aud: 'our-id', exp: Date.now() / 1000 + 600, nonce: sent.nonce, email_verified: true, ...who, ...over };
    return call('GET', `google-callback?code=abc&state=${sent.state}`, undefined, true);
  };
  const viaGoogle = async (who, body) => comeBack((await leave(body)).sent, who);
  return { jar, call, leave, comeBack, viaGoogle, me: async () => (await call('GET', 'session')).user };
}
const who = name => ({ sub: `sub-${name}`, email: `${name}@gmail.com`, name });
const signup = (p, name, password = 'correct horse') => p.call('POST', 'signup', { name, email: `${name}@gmail.com`, password });

test('someone new gets an account, and the same one next time', async () => {
  const p = person();
  const { url, sent } = await p.leave({ why: 'login', next: '#board/12' });
  assert.match(url, /^https:\/\/accounts\.google\.com\//);
  assert.deepEqual([sent.scope, sent.redirect_uri], ['openid email profile', `${SITE}/api/app/google-callback`]);
  assert.equal((await p.comeBack(sent, { ...who('new'), name: 'New Person' })).to, '/dashboard#board/12');
  assert.equal(createHash('sha256').update(asked.code_verifier).digest('base64url'), sent.code_challenge);
  const me = await p.me();
  assert.deepEqual([me.name, me.email], ['New Person', 'new@gmail.com']);
  assert.equal(me.password, undefined);
  const again = person();
  await again.viaGoogle({ ...who('new'), email: 'renamed@gmail.com' }); // Google's id counts, not the email
  assert.equal((await again.me()).id, me.id);
});

test('an existing account needs its password once', async () => {
  const p = person();
  const { user } = await signup(p, 'has');
  const g = person();
  assert.equal((await g.viaGoogle(who('has'))).to, '/login?google=connect');
  const session = await g.call('GET', 'session');
  assert.deepEqual([session.user, session.connecting], [null, 'has@gmail.com']);
  assert.equal((await g.call('POST', 'google-connect', { password: 'wrong' })).status, 422);
  assert.equal((await g.me()), null);
  assert.equal((await g.call('POST', 'google-connect', { password: 'correct horse' })).user.id, user.id);
  const later = person();
  assert.equal((await later.viaGoogle(who('has'))).to, '/dashboard');
  assert.equal((await person().call('POST', 'google-connect', { password: 'correct horse' })).status, 422); // nothing waiting
});

test('answers that don\'t match the request are refused', async () => {
  const p = person();
  for (const over of [{ nonce: 'x' }, { aud: 'someone-else' }, { iss: 'https://evil.test' }, { exp: 1 }, { sub: '' }]) {
    const { sent } = await p.leave();
    assert.equal((await p.comeBack(sent, who('bad'), over)).to, '/login?google=failed', JSON.stringify(over));
  }
  const { sent } = await p.leave();
  assert.equal((await person().comeBack(sent, who('bad'))).to, '/login?google=expired'); // another browser
  assert.equal((await p.comeBack({ ...sent, state: 'x' }, who('bad'))).to, '/login?google=expired');
  assert.equal((await p.comeBack(sent, who('bad'))).to, '/login?google=expired'); // only one go
  const again = await p.leave();
  assert.equal((await p.comeBack(again.sent, who('bad'), { email_verified: false })).to, '/login?google=unverified');
  await p.leave();
  p.jar.get('onboard_google').value = p.jar.get('onboard_google').value.replace(/^./, 'f');
  assert.equal((await p.comeBack(again.sent, who('bad'))).to, '/login?google=expired');
  const no = await p.leave();
  assert.equal((await p.call('GET', `google-callback?error=access_denied&state=${no.sent.state}`, undefined, true)).to, '/login?google=cancelled');
  google.refuse = true;
  assert.equal((await p.viaGoogle(who('bad'))).to, '/login?google=failed');
  assert.equal(await p.me(), null);
});

test('without a password, Google confirms it\'s you', async () => {
  const p = person();
  await p.viaGoogle(who('only'));
  for (const password of ['', '!', 'null']) assert.equal((await person().call('POST', 'login', { email: 'only@gmail.com', password })).status, 401);
  assert.deepEqual(await p.call('GET', 'google'), { status: 200, to: null, on: true, email: 'only@gmail.com', hasPassword: false, confirmed: false });
  const add = { newPassword: 'a new password', confirmPassword: 'a new password' };
  assert.equal((await p.call('POST', 'password', add)).status, 403);
  assert.equal((await p.call('DELETE', 'profile', {})).status, 403);
  assert.equal((await p.call('DELETE', 'google', {})).status, 422);
  assert.equal((await p.viaGoogle(who('someoneelse'), { why: 'confirm' })).to, '/dashboard?google=different#settings');
  assert.equal((await p.viaGoogle(who('only'), { why: 'confirm' })).to, '/dashboard?google=confirmed#settings');
  const proof = p.jar.get('onboard_proof');

  const other = person(); // someone else's proof is no use
  await other.viaGoogle(who('victim'));
  other.jar.set('onboard_proof', proof);
  assert.equal((await other.call('DELETE', 'profile', {})).status, 403);

  assert.equal((await p.call('POST', 'password', add)).status, 200);
  assert.equal((await p.call('GET', 'google')).hasPassword, true);
  assert.equal((await p.call('DELETE', 'profile', {})).status, 422); // the password is needed now
  assert.equal((await person().call('POST', 'login', { email: 'only@gmail.com', password: 'a new password' })).status, 200);
  await other.viaGoogle(who('victim'), { why: 'confirm' });
  assert.equal((await other.call('DELETE', 'profile', {})).status, 200);
  assert.equal(await other.me(), null);
});

test('connecting and disconnecting in Settings', async () => {
  const p = person();
  await signup(p, 'settings');
  assert.equal((await p.leave({ why: 'connect', password: 'wrong' })).status, 422);
  assert.equal((await person().leave({ why: 'connect', password: 'x' })).status, 401);
  const body = { why: 'connect', password: 'correct horse' };
  assert.equal((await p.viaGoogle(who('new'), body)).to, '/dashboard?google=taken#settings');
  assert.equal((await p.viaGoogle({ ...who('settings'), email: 'home@gmail.com' }, body)).to, '/dashboard?google=connected#settings');
  assert.equal((await p.call('GET', 'google')).email, 'home@gmail.com');
  assert.equal((await p.call('DELETE', 'google', { password: 'wrong' })).status, 422);
  assert.equal((await p.call('DELETE', 'google', { password: 'correct horse' })).status, 200);
  assert.equal((await p.call('GET', 'google')).email, null);
});

test('resetting a password removes a Google account with another email', async () => {
  const squatter = person();
  await signup(squatter, 'mine');
  await squatter.viaGoogle({ ...who('squatter') }, { why: 'connect', password: 'correct horse' });
  const reset = async (email) => {
    const p = person();
    await p.call('POST', 'forgot', { email });
    const token = /reset-password#([\w-]+)/.exec(JSON.stringify(emails.at(-1)))[1];
    return { p, res: await p.call('POST', 'reset', { token, password: 'really mine now' }) };
  };
  const { p, res } = await reset('mine@gmail.com');
  assert.equal(res.status, 200);
  assert.equal((await p.call('GET', 'google')).email, null);
  assert.equal(await squatter.me(), null);
  await person().viaGoogle(who('squatter'));
  const [{ count }] = await (await getDb()).query('SELECT count(*)::int FROM users WHERE email = \'squatter@gmail.com\'');
  assert.equal(count, 1); // an account of their own, not the one they took

  await person().viaGoogle(who('keeps'));
  assert.equal((await (await reset('keeps@gmail.com')).p.call('GET', 'google')).email, 'keeps@gmail.com');
});

test('an email whose account uses another Google account isn\'t opened', async () => {
  const p = person();
  await p.viaGoogle(who('first'));
  const change = { name: 'First', email: 'wanted@gmail.com' };
  assert.equal((await p.call('PATCH', 'profile', change)).status, 403);
  assert.equal((await p.call('PATCH', 'profile', { name: 'Renamed', email: 'First@gmail.com' })).status, 200); // the same email
  await p.viaGoogle(who('first'), { why: 'confirm' });
  assert.equal((await p.call('PATCH', 'profile', change)).user.email, 'wanted@gmail.com');
  assert.equal((await person().viaGoogle(who('wanted'))).to, '/login?google=other');
});

test('it\'s hidden and closed until it\'s set up, and in the sample project', async (t) => {
  const p = person();
  await p.call('POST', 'sample');
  assert.equal((await p.leave({ why: 'connect' })).status, 403);
  delete process.env.GOOGLE_CLIENT_SECRET;
  t.after(() => { process.env.GOOGLE_CLIENT_SECRET = ENV.GOOGLE_CLIENT_SECRET; });
  assert.equal((await person().leave()).status, 404);
  assert.equal((await person().call('GET', 'session')).google, false);
});
