import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../lib/db.js';
import { browser, people, start } from './helpers.js';

before(start);

test('signing up, logging in and out', async () => {
  const b = browser('10.0.0.2');
  assert.equal((await b.call('GET', 'session')).user, null);
  assert.equal((await b.call('GET', 'boards')).status, 401);
  const res = await b.call('POST', 'signup', { name: ' Sam  Lee ', email: 'SAM@Example.com', password: 'longenough' });
  assert.deepEqual([res.user.name, res.user.email], ['Sam Lee', 'sam@example.com']);
  assert.match(res.setCookie, /HttpOnly; SameSite=Strict; .*Secure/);
  assert.equal((await b.call('GET', 'session')).user.name, 'Sam Lee');
  await b.call('POST', 'logout');
  assert.equal((await b.call('GET', 'session')).user, null);
  assert.equal((await b.call('POST', 'login', { email: 'sam@example.com', password: 'wrong' })).status, 401);
  assert.equal((await b.call('POST', 'login', { email: 'sam@example.com ', password: 'longenough' })).status, 200);
});

test('sign-up checks its input', async () => {
  const b = browser('10.0.0.3');
  const res = await b.call('POST', 'signup', { name: '', email: 'nope', password: 'short' });
  assert.equal(res.status, 422);
  assert.deepEqual(Object.keys(res.details), ['name', 'email', 'password']);
  assert.ok((await b.call('POST', 'signup', { name: 'X', email: 'owner@example.com', password: 'longenough' })).details.email);
});

test('accounts from the original app can log in with their old password', async () => {
  // Hash of "password" in the original app's format.
  const { default: bcrypt } = await import('bcryptjs');
  const hash = (await bcrypt.hash('password', 4)).replace('$2b$', '$2y$');
  await (await getDb()).query('INSERT INTO users (name, email, password) VALUES (\'Old\', \'old@example.com\', $1)', [hash]);
  assert.equal((await browser('10.0.0.4').call('POST', 'login', { email: 'old@example.com', password: 'password' })).status, 200);
});

test('repeated wrong passwords are blocked', async () => {
  const b = browser('10.0.0.5');
  for (let i = 0; i < 8; i++) assert.equal((await b.call('POST', 'login', { email: 'owner@example.com', password: 'x' })).status, 401);
  assert.equal((await b.call('POST', 'login', { email: 'owner@example.com', password: 'correct horse' })).status, 429);
});

test('tampered cookies and cross-site requests are refused', async () => {
  const b = browser();
  b.cookie = people.owner.cookie.replace(`=${people.owner.id}.`, `=${people.editor.id}.`);
  assert.equal((await b.call('GET', 'boards')).status, 401);
  assert.equal((await people.owner.call('POST', 'boards', { name: 'x' }, { origin: 'https://evil.test' })).status, 403);
});

test('changing a password signs out other browsers only', async () => {
  const a = browser('10.0.0.6');
  await a.call('POST', 'signup', { name: 'P', email: 'p@example.com', password: 'first password' });
  const other = browser('10.0.0.6');
  await other.call('POST', 'login', { email: 'p@example.com', password: 'first password' });
  const change = { currentPassword: 'first password', newPassword: 'second password', confirmPassword: 'second password' };
  assert.ok((await a.call('POST', 'password', { ...change, currentPassword: 'no' })).details.currentPassword);
  assert.equal((await a.call('POST', 'password', change)).status, 200);
  assert.equal((await a.call('GET', 'boards')).status, 200);
  assert.equal((await other.call('GET', 'boards')).status, 401);
});

test('password reset links work once', async (t) => {
  const b = browser('10.0.0.7');
  await b.call('POST', 'signup', { name: 'R', email: 'r@example.com', password: 'forgotten one' });
  assert.equal((await b.call('POST', 'forgot', { email: 'r@example.com' })).status, 404); // email not set up

  process.env.RESEND_API_KEY = 'test'; process.env.EMAIL_FROM = 'x@example.com';
  t.after(() => { delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM; });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}'); });
  assert.equal((await b.call('POST', 'forgot', { email: 'nobody@example.com' })).status, 200);
  assert.equal(sent.length, 0);
  await b.call('POST', 'forgot', { email: 'r@example.com' });
  const token = /#([\w-]+)/.exec(sent[0].text)[1];
  assert.equal((await b.call('POST', 'reset', { token: 'wrong', password: 'brand new one' })).status, 422);
  assert.equal((await b.call('POST', 'reset', { token, password: 'brand new one' })).status, 200);
  assert.equal((await b.call('POST', 'reset', { token, password: 'brand new two' })).status, 422);
  assert.equal((await b.call('POST', 'login', { email: 'r@example.com', password: 'brand new one' })).status, 200);
});

test('deleting an account needs the password', async () => {
  const b = browser('10.0.0.8');
  await b.call('POST', 'signup', { name: 'Gone', email: 'gone@example.com', password: 'temporary one' });
  assert.equal((await b.call('DELETE', 'profile', { password: 'no' })).status, 422);
  assert.equal((await b.call('DELETE', 'profile', { password: 'temporary one' })).status, 200);
  assert.equal((await b.call('GET', 'boards')).status, 401);
});

test('deleting an account that has cards assigned to itself on its own board', async () => {
  const o = people.owner; // last in this file: the owner is gone afterwards
  const { board } = await o.call('POST', 'boards', { name: 'Mine', starterColumns: true });
  const { columns } = await o.call('GET', `board?id=${board.id}`);
  await o.call('POST', 'members', { boardId: board.id, email: people.editor.email, role: 'editor' });
  await o.call('POST', 'milestones', { boardId: board.id, name: 'M', date: '2027-01-01' });
  const { milestones } = await o.call('GET', `board?id=${board.id}`);
  const { card } = await o.call('POST', 'cards', { columnId: columns[0].id, title: 'A', assigneeId: people.editor.id });
  await o.call('PATCH', `cards?id=${card.id}`, { assigneeId: o.id, milestoneId: milestones[0].id });
  await people.editor.call('POST', 'cards', { columnId: columns[0].id, title: 'B', assigneeId: o.id });
  const { card: mine } = await o.call('POST', 'cards', { columnId: columns[0].id, title: 'C', assigneeId: people.editor.id });
  await people.editor.call('PATCH', `cards?id=${mine.id}`, { assigneeId: o.id });
  assert.equal((await o.call('DELETE', 'profile', { password: 'correct horse' })).status, 200);
});

test('changing your email takes your password', async () => {
  const b = browser('10.0.0.31');
  await b.call('POST', 'signup', { name: 'M', email: 'mover@example.com', password: 'correct horse' });
  const change = { name: 'M', email: 'moved@example.com' };
  assert.ok((await b.call('PATCH', 'profile', change)).details.password);
  assert.ok((await b.call('PATCH', 'profile', { ...change, password: 'wrong' })).details.password);
  assert.equal((await b.call('GET', 'session')).user.email, 'mover@example.com');
  assert.equal((await b.call('PATCH', 'profile', { name: 'Em', email: 'Mover@example.com' })).user.name, 'Em'); // just the name
  assert.equal((await b.call('PATCH', 'profile', { ...change, password: 'correct horse' })).user.email, 'moved@example.com');
});
