/* Shared by the API tests: fake browsers talking to the real handlers. */

import assert from 'node:assert/strict';
import * as api from '../api/app/[resource].js';
import { setDb } from '../lib/db.js';
import { localDb } from '../scripts/local-db.js';

const ORIGIN = 'https://onboard.test';

/** A browser with its own cookie. */
export function browser(ip = '10.0.0.1') {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await api[method](new Request(`${ORIGIN}/api/app/${path}`, {
      method,
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': ip, cookie, ...headers },
      body: body && JSON.stringify(body),
    }));
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, setCookie: set, ...(await res.json()) };
  };
  return { call, get cookie() { return cookie; }, set cookie(c) { cookie = c; } };
}

export const people = {};
async function join(name) {
  const b = browser();
  const email = `${name}@example.com`;
  const res = await b.call('POST', 'signup', { name, email, password: 'correct horse' });
  assert.equal(res.status, 201);
  return Object.assign(b, { id: res.user.id, email, name });
}

export async function start() {
  await setDb(localDb());
  // One at a time, so their ids are always in this order.
  for (const name of ['owner', 'editor', 'viewer', 'stranger']) people[name] = await join(name);
}
