/* ═══════════════════════════════════════════════════════════
   Accounts and sessions
   Signing in issues a signed, HttpOnly session cookie. The signature is
   tied to the account's current password, so changing it signs that person
   out everywhere else. The signing secret is generated on first use and
   kept in the database.
   ═══════════════════════════════════════════════════════════ */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getDb, hit, clearHits } from './db.js';
import { HttpError, clientIp } from './http.js';
import { sendPasswordReset, emailConfigured } from './email.js';

const COOKIE = 'onboard_session';
const SESSION_DAYS = 14;
const RESET_MINUTES = 60;
export const MIN_PASSWORD_LENGTH = 8;

// People in a visitor's copy of the sample project (see sample.js).
export const SAMPLE_DOMAIN = 'sample.invalid';
export const SAMPLE_HOURS = 24;
export const isSample = email => email.endsWith(`@${SAMPLE_DOMAIN}`);

const sha256 = (s) => createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => timingSafeEqual(sha256(a), sha256(b));

/* ─── Passwords ─────────────────────────────────────────── */

const HASH_COST = Number(process.env.BCRYPT_COST) || 12; // lowered only in tests

// Written as $2y$ (the same algorithm as $2b$), the prefix the original app uses.
async function hashPassword(password) {
  return (await bcrypt.hash(password, HASH_COST)).replace(/^\$2[ab]\$/, '$2y$');
}

const DUMMY_HASH = '$2y$12$abcdefghijklmnopqrstuuS0vVnUHXYYAxC8k5oKQHIFwKIcqeq2e';

const checkPassword = (given, hash) => bcrypt.compare(String(given), hash);

// People who only use Google have a random value here that no password matches. It still ties their session to the account.
const noPassword = () => `!${randomBytes(32).toString('base64url')}`;
export const hasPassword = user => user.password.startsWith('$');

function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (Buffer.byteLength(password) > 72) return 'Please use a shorter password (72 characters at most).';
  return null;
}

export function cleanEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !isSample(email) ? email : null;
}

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return name && name.length <= 100 ? name : null;
}

const invalid = (errors) => new HttpError(422, Object.values(errors)[0], errors);

/* ─── Sessions ──────────────────────────────────────────── */

let secretFor; // { db, secret }

async function appSecret() {
  const db = await getDb();
  if (secretFor?.db === db) return secretFor.secret;
  await db.query(
    'INSERT INTO onboard_settings (key, value) VALUES (\'session_secret\', $1) ON CONFLICT (key) DO NOTHING',
    [randomBytes(32).toString('base64url')],
  );
  const [{ value }] = await db.query('SELECT value FROM onboard_settings WHERE key = \'session_secret\'');
  secretFor = { db, secret: value };
  return value;
}

/** A link that works without an account, e.g. for a client. It can be made again any time from the id. */
export async function linkToken(kind, id) {
  return `${id}.${createHmac('sha256', await appSecret()).update(`${kind}:${id}`).digest('base64url').slice(0, 32)}`;
}

/** The id in a link, or null if it isn't one of ours. */
export async function readLink(kind, token) {
  const id = /^(\d{1,15})\./.exec(String(token))?.[1];
  return id && safeEqual(token, await linkToken(kind, id)) ? Number(id) : null;
}

async function sign(payload, user) {
  return createHmac('sha256', `${await appSecret()}:${user.password}`).update(payload).digest('base64url');
}

export function cookie(request, name, value, maxAge, sameSite = 'Strict') {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}

/** Something to keep in a cookie that can't be changed, for a while. `kind` stops one being used as another. */
export async function seal(kind, data, minutes) {
  const text = Buffer.from(JSON.stringify({ ...data, until: Date.now() + minutes * 60_000 })).toString('base64url');
  return `${text}.${createHmac('sha256', await appSecret()).update(`${kind}:${text}`).digest('base64url')}`;
}

export async function unseal(kind, value) {
  const [text, given] = String(value || '').split('.');
  if (!given || !safeEqual(given, createHmac('sha256', await appSecret()).update(`${kind}:${text}`).digest('base64url'))) return null;
  const data = JSON.parse(Buffer.from(text, 'base64url').toString());
  return data.until > Date.now() ? data : null;
}

export async function sessionCookie(request, user, now = Date.now()) {
  const seconds = SESSION_DAYS * 86400;
  const payload = `${user.id}.${now + seconds * 1000}`;
  return cookie(request, COOKIE, `${payload}.${await sign(payload, user)}`, seconds);
}

export const clearedCookie = request => cookie(request, COOKIE, '', 0);

export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** The signed-in user, or null. */
export async function sessionUser(request, now = Date.now()) {
  const match = /^(\d{1,15})\.(\d{1,15})\.([\w-]+)$/.exec(readCookie(request, COOKIE) || '');
  if (!match || Number(match[2]) <= now) return null;
  const [user] = await (await getDb()).query(
    `SELECT id, name, email, password FROM users WHERE id = $1
       AND (email NOT LIKE $2 OR created_at > (now() AT TIME ZONE 'utc') - make_interval(hours => ${SAMPLE_HOURS}))`, [Number(match[1]), `%@${SAMPLE_DOMAIN}`]);
  if (!user || !safeEqual(match[3], await sign(`${match[1]}.${match[2]}`, user))) return null;
  return isSample(user.email) ? { ...user, sample: true } : user;
}

/** Block state-changing requests sent from another website. */
export function requireSameOrigin(request) {
  if (['GET', 'HEAD'].includes(request.method)) return;
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Cross-site request blocked.');
}

export async function requireUser(request) {
  const user = await sessionUser(request);
  if (!user) throw new HttpError(401, 'Please log in.');
  return user;
}

/* ─── Account actions ───────────────────────────────────── */

export async function register(request, body) {
  const errors = {};
  const name = cleanName(body.name);
  const email = cleanEmail(body.email);
  if (!name) errors.name = 'Enter your name.';
  if (!email) errors.email = 'Enter a valid email address.';
  const problem = passwordProblem(body.password);
  if (problem) errors.password = problem;
  if (Object.keys(errors).length) throw invalid(errors);

  if (await hit(`register:${clientIp(request)}`, 3600) > 20) {
    throw new HttpError(429, 'Too many new accounts from this connection. Please try again in an hour.');
  }
  const taken = invalid({ email: 'There\'s already an account with that email. Try logging in.' });
  const db = await getDb();
  if ((await db.query('SELECT 1 FROM users WHERE lower(email) = $1', [email])).length) throw taken;
  const [user] = await db.query(
    ADD_PERSON, [name, email, await hashPassword(body.password)],
  );
  if (!user) throw taken;
  return user;
}

const ADD_PERSON = `INSERT INTO users (name, email, password, created_at, updated_at)
  VALUES ($1, $2, $3, now() AT TIME ZONE 'utc', now() AT TIME ZONE 'utc')
  ON CONFLICT (email) DO NOTHING RETURNING id, name, email, password`;

/** Someone new, from Google. Undefined if we can't use their email. */
export async function addPerson(q, name, email) {
  if (!cleanEmail(email)) return undefined;
  const short = typeof name === 'string' ? name.slice(0, 100) : '';
  const [user] = await q(ADD_PERSON, [cleanName(short) || email.split('@')[0].slice(0, 100), cleanEmail(email), noPassword()]);
  return user;
}

export async function login(request, body) {
  const email = cleanEmail(body.email);
  const ip = clientIp(request);
  const key = `login:${ip}:${email}`;
  if (await hit(key, 900) > 8 || await hit(`login:${ip}`, 900) > 60) {
    throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
  }
  const [user] = email
    ? await (await getDb()).query('SELECT id, name, email, password FROM users WHERE lower(email) = $1', [email])
    : [];
  // Always do the same work, so timing doesn't reveal which emails exist.
  const ok = await checkPassword(typeof body.password === 'string' ? body.password.slice(0, 200) : '', user && hasPassword(user) ? user.password : DUMMY_HASH);
  if (!user || !hasPassword(user) || !ok) throw new HttpError(401, 'That email and password don\'t match.');
  await clearHits(key);
  return user;
}

export async function updateProfile(request, user, body) {
  const errors = {};
  const name = cleanName(body.name);
  const email = cleanEmail(body.email);
  if (!name) errors.name = 'Enter your name.';
  if (!email) errors.email = 'Enter a valid email address.';
  const db = await getDb();
  if (email && (await db.query('SELECT 1 FROM users WHERE lower(email) = $1 AND id <> $2', [email, user.id])).length) {
    errors.email = 'Another account already uses that email.';
  }
  if (Object.keys(errors).length) throw invalid(errors);
  // Whoever has the email can reset the password, so changing it takes more than an open browser.
  if (email !== user.email.toLowerCase()) await confirmOwner(request, user, body.password, 'password');
  const [saved] = await db.query(
    `UPDATE users SET name = $2, email = $3, updated_at = now() AT TIME ZONE 'utc'
     WHERE id = $1 RETURNING id, name, email`,
    [user.id, name, email],
  );
  return saved;
}

export async function confirmCurrent(user, password, field) {
  if (await hit(`confirm:${user.id}`, 900) > 10) {
    throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
  }
  if (!(await checkPassword(String(password || '').slice(0, 200), user.password))) {
    throw invalid({ [field]: 'That isn\'t your current password.' });
  }
}

/* People without a password go through Google again instead. That gives them a cookie that's good for 10 minutes. */
const PROOF = 'onboard_proof';
const PROOF_MINUTES = 10;

export async function proofCookie(request, user) {
  const until = Date.now() + PROOF_MINUTES * 60_000;
  return cookie(request, PROOF, `${until}.${await sign(`proof:${user.id}.${until}`, user)}`, PROOF_MINUTES * 60);
}

export async function proven(request, user) {
  const [until, given] = (readCookie(request, PROOF) || '').split('.');
  return Boolean(given) && Number(until) > Date.now() && safeEqual(given, await sign(`proof:${user.id}.${until}`, user));
}

/** Before anything serious: is this really the account's owner? */
async function confirmOwner(request, user, password, field) {
  if (hasPassword(user)) await confirmCurrent(user, password, field);
  else if (!await proven(request, user)) throw new HttpError(403, 'Confirm it\'s you with Google first.');
}

async function setPassword(userId, password) {
  const [user] = await (await getDb()).query(
    `UPDATE users SET password = $2, updated_at = now() AT TIME ZONE 'utc'
     WHERE id = $1 RETURNING id, name, email, password`,
    [userId, await hashPassword(password)],
  );
  return user;
}

export async function changePassword(request, user, body) {
  await confirmOwner(request, user, body.currentPassword, 'currentPassword');
  const problem = passwordProblem(body.newPassword);
  if (problem) throw invalid({ newPassword: problem });
  if (body.newPassword !== body.confirmPassword) throw invalid({ confirmPassword: 'The passwords don\'t match.' });
  return setPassword(user.id, body.newPassword);
}

/** Boards go first. Left to the database, a card that refers to its owner twice blocks the whole thing. */
export async function deletePeople(q, where, params) {
  await q(`DELETE FROM boards WHERE user_id IN (SELECT id FROM users WHERE ${where})`, params);
  await q(`DELETE FROM users WHERE ${where}`, params);
}

export async function deleteAccount(request, user, body, first) {
  await confirmOwner(request, user, body.password, 'password');
  await first(user);
  await (await getDb()).tx(async (q) => {
    await q('DELETE FROM password_reset_tokens WHERE email = $1', [user.email]);
    await deletePeople(q, 'id = $1', [user.id]);
  });
}

/** Part of the daily job: records that have done their work. */
export async function clearExpired() {
  const db = await getDb();
  await db.query('DELETE FROM onboard_rate_limits WHERE resets_at < now()');
  await db.query(`DELETE FROM password_reset_tokens WHERE created_at < (now() AT TIME ZONE 'utc') - make_interval(mins => ${RESET_MINUTES})`);
}

/* ─── Forgotten passwords ───────────────────────────────── */

export async function requestReset(request, body) {
  if (!emailConfigured()) throw new HttpError(404, 'Password reset emails aren\'t set up.');
  const email = cleanEmail(body.email);
  if (!email) throw invalid({ email: 'Enter a valid email address.' });
  if (await hit(`forgot:${clientIp(request)}`, 3600) > 10 || await hit(`forgot:${email}`, 3600) > 3) {
    throw new HttpError(429, 'Too many requests. Please try again in an hour.');
  }
  const db = await getDb();
  const [user] = await db.query('SELECT id, name, email FROM users WHERE lower(email) = $1', [email]);
  if (!user) return; // the reply is the same either way
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO password_reset_tokens (email, token, created_at) VALUES ($1, $2, now() AT TIME ZONE 'utc')
     ON CONFLICT (email) DO UPDATE SET token = excluded.token, created_at = excluded.created_at`,
    [user.email, sha256(token).toString('hex')],
  );
  await sendPasswordReset(user, token, RESET_MINUTES);
}

export async function resetPassword(request, body) {
  if (await hit(`reset:${clientIp(request)}`, 3600) > 20) throw new HttpError(429, 'Too many attempts. Please try again in an hour.');
  const problem = passwordProblem(body.password);
  if (problem) throw invalid({ password: problem });
  const db = await getDb();
  const [row] = await db.query(
    `DELETE FROM password_reset_tokens
     WHERE token = $1 AND created_at > (now() AT TIME ZONE 'utc') - make_interval(mins => $2::int) RETURNING email`,
    [sha256(body.token || '').toString('hex'), RESET_MINUTES],
  );
  const [user] = row ? await db.query('SELECT id FROM users WHERE email = $1', [row.email]) : [];
  if (!user) throw new HttpError(422, 'That reset link has expired or was already used. Please request a new one.');
  // Whoever can read this email owns the account, so a Google account with another email has to go.
  await db.query('DELETE FROM onboard_google g USING users u WHERE u.id = g.user_id AND u.id = $1 AND lower(g.email) <> lower(u.email)', [user.id]);
  return setPassword(user.id, body.password);
}
