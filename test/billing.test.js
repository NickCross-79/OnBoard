import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import * as api from '../api/app/[resource].js';
import { getDb } from '../lib/db.js';
import { signedByStripe } from '../lib/stripe.js';
import { FREE, remindTrials } from '../lib/billing.js';
import { browser, start } from './helpers.js';

/* A stand-in for Stripe, with just enough of it. */
const S = { calls: [], subs: [], sessions: [], prices: [], made: 0, down: false };
const realFetch = globalThis.fetch;
const emails = [];
async function fake(url, opts = {}) {
  if (String(url).includes('resend.com')) { emails.push(JSON.parse(opts.body)); return new Response('{}'); }
  const u = new URL(url);
  assert.equal(u.host, 'api.stripe.com');
  if (S.down) throw new Error('offline');
  const path = u.pathname.replace('/v1/', '');
  const data = Object.fromEntries(opts.method === 'GET' ? u.searchParams : new URLSearchParams(opts.body));
  S.calls.push({ method: opts.method, path, data, auth: opts.headers.authorization });
  const reply = body => new Response(JSON.stringify(body));
  const id = (kind) => { S.made += 1; return { id: `${kind}_${S.made}` }; };
  if (path === 'subscriptions') return reply({ data: S.subs.filter(s => s.customer === data.customer) });
  if (opts.method === 'DELETE') { S.subs.find(s => path.endsWith(s.id)).status = 'canceled'; return reply({}); }
  if (path === 'prices' && opts.method === 'GET') return reply({ data: S.prices.filter(p => p.lookup_key === data['lookup_keys[0]']) });
  if (path === 'prices') { const p = { ...id('price'), ...data }; S.prices.push(p); return reply(p); }
  if (path === 'checkout/sessions' && opts.method === 'GET') return reply({ data: S.sessions });
  if (path === 'checkout/sessions') return reply({ url: 'https://checkout.stripe.com/pay' });
  if (path.endsWith('/expire')) { S.sessions = []; return reply({}); }
  if (path === 'billing_portal/sessions') return reply({ url: 'https://billing.stripe.com/manage' });
  return reply(id({ customers: 'cus', products: 'prod', 'billing_portal/configurations': 'bpc' }[path]));
}

let old; // here before plans
let n = 0;
async function join(name) {
  n += 1;
  const b = browser(`10.1.0.${n}`);
  const { user } = await b.call('POST', 'signup', { name, email: `${name}${n}@example.com`, password: 'correct horse' });
  return Object.assign(b, user);
}
before(async () => {
  process.env.NODE_ENV = 'test';
  await start();
  old = await join('old');
  await (await getDb()).query('UPDATE users SET created_at = created_at - interval \'1 day\' WHERE id = $1', [old.id]);
  Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', SITE_URL: 'https://onboard.test' });
  globalThis.fetch = fake;
  await old.call('GET', 'session'); // the first request with a key is when plans begin
  // Sign-up times are kept to the second, so make sure everyone below clearly joined later.
  await (await getDb()).query('UPDATE onboard_settings SET value = (now() - interval \'1 minute\')::text WHERE key = \'plans_test\'');
});
after(() => { globalThis.fetch = realFetch; delete process.env.STRIPE_SECRET_KEY; });
beforeEach(() => { S.calls.length = 0; S.down = false; });

const q = async (sql, params) => (await getDb()).query(sql, params);
const board = async (who, name = 'B') => who.call('POST', 'boards', { name, template: 'blank' });
const firstCard = async (who, id) => { const { columns } = await who.call('GET', `board?id=${id}`); return (c => who.call('POST', 'cards', { columnId: c.id, title: 'Card' }))(columns[0]); };
const setTrial = (who, when) => q(`INSERT INTO onboard_plans (user_id, live, trial_ends) VALUES ($1, false, now() + $2::interval) ON CONFLICT (user_id, live) DO UPDATE SET trial_ends = excluded.trial_ends`, [who.id, when]);
const customerOf = async who => (await q('SELECT customer FROM onboard_plans WHERE user_id = $1 AND NOT live', [who.id]))[0].customer;
const sub = (customer, status, more = {}) => ({ id: `sub_${customer}`, customer, status, cancel_at_period_end: false, cancel_at: null, items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] }, ...more });
async function send(event, secret = 'whsec_x') {
  const body = JSON.stringify({ livemode: false, ...event });
  const t = Math.floor(Date.now() / 1000);
  const res = await api.POST(new Request('https://onboard.test/api/app/stripe', {
    method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')},v0=ab` },
  }));
  return res.status;
}
const changed = customer => send({ type: 'customer.subscription.updated', data: { object: { id: 'x', customer } } });

test('the free plan stops at three boards, however they are made', async () => {
  const a = await join('ann');
  assert.deepEqual([(await a.call('GET', 'plan')).pro, (await a.call('GET', 'plan')).limits.boards], [false, 3]);
  for (let i = 0; i < 3; i++) assert.equal((await board(a)).status, 201);
  const no = await board(a);
  assert.deepEqual([no.status, no.own], [402, true]);
  assert.equal((await a.call('POST', 'import', { name: 'T', columns: [{ name: 'L', cards: [] }] })).status, 402);
  assert.equal((await a.call('POST', 'onboarding', { boardName: 'C', clientName: 'P', steps: [{ kind: 'question', title: 'Q' }] })).status, 402);
  const { boards } = await a.call('GET', 'boards');
  assert.equal(boards.length, 3);
  assert.ok(boards.every(b => !b.locked && !('ownerId' in b)));
  await a.call('DELETE', `boards?id=${boards[0].id}`);
  const both = await Promise.all([board(a), board(a)]);
  assert.deepEqual(both.map(r => r.status).sort(), [201, 402]);
});

test('one client onboarding at a time, counted for the board owner', async () => {
  const a = await join('bea');
  const e = await join('ed');
  const ask = (who, more) => who.call('POST', 'onboarding', { clientName: 'P', steps: [{ kind: 'question', title: 'Q' }], ...more });
  const { board: { id } } = await board(a);
  await a.call('POST', 'members', { boardId: id, email: e.email, role: 'editor' });
  const first = await ask(a, { boardName: 'One' });
  assert.equal(first.status, 201);
  const theirs = await ask(e, { boardId: id });
  assert.deepEqual([theirs.status, theirs.own], [402, false]);
  assert.equal((await ask(a, { boardName: 'Two' })).status, 402);
  assert.equal((await a.call('GET', 'boards')).boards.length, 2); // no empty board left behind
  assert.equal((await ask(e, { boardName: 'Their own' })).status, 201);
  assert.equal((await a.call('DELETE', `onboarding?id=${first.onboarding.id}`)).status, 200);
  assert.equal((await ask(e, { boardId: id })).status, 201);
});

test('automations, forms and the forecast are Pro, and pause when it ends', async () => {
  const a = await join('cat');
  const { board: { id } } = await board(a);
  const { columns } = await a.call('GET', `board?id=${id}`);
  const rule = () => a.call('POST', 'rules', { boardId: id, event: 'created', columnId: columns[0].id, action: 'priority', target: 'high' });
  const form = () => a.call('POST', 'form', { boardId: id, title: 'Ask', columnId: columns[0].id, open: true });
  assert.deepEqual([(await rule()).status, (await form()).status], [402, 402]);
  assert.equal((await a.call('GET', `insight?board=${id}`)).forecast.needsPro, true);

  const trial = await a.call('POST', 'trial');
  assert.deepEqual([trial.why, trial.pro], ['trial', true]);
  assert.ok(Math.abs(Date.parse(trial.until) - Date.now() - 14 * 86400000) < 60000);
  assert.deepEqual([(await rule()).status, (await form()).status], [201, 200]);
  assert.equal((await a.call('GET', `insight?board=${id}`)).forecast.needsPro, undefined);
  const token = (await a.call('GET', `form?board=${id}`)).link.split('#')[1];
  assert.equal((await browser().call('POST', 'form-view', { token })).title, 'Ask');
  const priorities = async () => (await a.call('GET', `board?id=${id}`)).columns[0].cards.map(k => k.priority);
  await firstCard(a, id);
  assert.deepEqual(await priorities(), ['high']);

  await setTrial(a, '-1 minute');
  await firstCard(a, id);
  assert.deepEqual(await priorities(), ['high', null]);
  assert.equal((await browser().call('POST', 'form-view', { token })).status, 410);
  assert.equal((await a.call('GET', `rules?board=${id}`)).rules.length, 1); // kept
  assert.equal((await a.call('POST', 'trial')).status, 409); // once
});

test('boards over the limit become view-only, and nothing is lost', async () => {
  const a = await join('dan');
  const e = await join('eve');
  await setTrial(a, '1 day');
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await board(a, `B${i}`)).board.id);
  const cardId = (await firstCard(a, ids[1])).card.id;
  await a.call('POST', 'members', { boardId: ids[1], email: e.email, role: 'editor' });
  await firstCard(a, ids[0]); // the oldest board is the one in use
  await q(`UPDATE onboard_history SET at = now() + interval '1 second' WHERE board_id = $1`, [ids[0]]);
  await q(`UPDATE onboard_history SET at = now() - interval '9 days' WHERE board_id = $1`, [ids[1]]);
  await q(`UPDATE boards SET created_at = created_at - interval '10 days' WHERE id = $1`, [ids[1]]);
  await setTrial(a, '-1 minute');
  const locked = async who => (await who.call('GET', 'boards')).boards.filter(b => b.locked).map(b => b.id).sort((x, y) => x - y);
  assert.deepEqual(await locked(a), [ids[1], ids[2]]);
  assert.deepEqual(await locked(e), [ids[1]]);

  const seen = await a.call('GET', `board?id=${ids[1]}`);
  assert.deepEqual([seen.board.locked, seen.board.pro, seen.columns[0].cards.length], [true, false, 1]);
  assert.equal((await firstCard(a, ids[1])).status, 402);
  const edit = await e.call('PATCH', `cards?id=${cardId}`, { title: 'New' });
  assert.deepEqual([edit.status, edit.own], [402, false]);
  assert.equal((await firstCard(a, ids[0])).status, 201);
  assert.deepEqual(await locked(a), [ids[1], ids[2]]);
  assert.equal((await e.call('DELETE', `members?board=${ids[1]}&user=${e.id}`)).status, 200); // leaving still works
  assert.equal((await a.call('DELETE', `boards?id=${ids[4]}`)).status, 200);
  assert.equal((await locked(a)).length, 1);
  await setTrial(a, '1 day');
  assert.deepEqual(await locked(a), []);
  assert.equal((await firstCard(a, ids[1])).status, 201);
});

test('rewind goes back a month on the free plan, except for what new people are shown', async () => {
  const a = await join('fay');
  const { board: { id } } = await board(a);
  await a.call('POST', 'milestones', { boardId: id, name: 'Launch', date: '2030-01-01' });
  await firstCard(a, id);
  await firstCard(a, id);
  const { steps } = await a.call('GET', `rewind?board=${id}`);
  assert.equal(steps.length, 3);
  await q('UPDATE onboard_history SET at = at - interval \'40 days\' WHERE id <= $1', [steps[1].id]);
  await q('UPDATE card_activity SET created_at = created_at - interval \'40 days\' WHERE board_id = $1 AND action = \'milestone.created\'', [id]);
  const now = await a.call('GET', `rewind?board=${id}`);
  assert.deepEqual([now.steps.length, now.limitedTo], [1, 30]);
  assert.equal((await a.call('GET', `rewind?board=${id}&step=${steps[2].id}`)).status, 200);
  assert.equal((await a.call('GET', `rewind?board=${id}&step=${steps[1].id}`)).status, 402);
  const { moments } = await a.call('GET', `catchup?board=${id}`);
  assert.equal(moments[0].step, steps[0].id);
  assert.equal((await a.call('GET', `rewind?board=${id}&step=${steps[0].id}`)).status, 200);
  await setTrial(a, '1 day');
  const all = await a.call('GET', `rewind?board=${id}`);
  assert.deepEqual([all.steps.length, all.limitedTo], [3, null]);
});

test('storage follows the plan', async () => {
  const a = await join('gus');
  const { board: { id } } = await board(a);
  const { card } = await firstCard(a, id);
  const upload = async () => (await api.POST(new Request(`https://onboard.test/api/app/files?card=${card.id}`, {
    method: 'POST', headers: { origin: 'https://onboard.test', cookie: a.cookie, 'content-type': 'image/png', 'x-file-name': 'a.png' }, body: 'png' }))).status;
  assert.equal(await upload(), 201);
  await q('UPDATE onboard_files SET size = $2 WHERE card_id = $1', [card.id, FREE.storage]);
  assert.equal(await upload(), 422);
  await setTrial(a, '1 day');
  assert.equal(await upload(), 201);
});

test('people who were here before plans get 30 days, and the sample has no plans', async () => {
  const plan = await old.call('GET', 'plan');
  assert.deepEqual([plan.pro, plan.why], [true, 'notice']);
  assert.ok(Math.abs(Date.parse(plan.until) - Date.now() - 30 * 86400000) < 600000);
  await q('UPDATE onboard_settings SET value = (now() - interval \'31 days\')::text WHERE key = \'plans_test\'');
  assert.equal((await old.call('GET', 'plan')).pro, false);
  await q('UPDATE onboard_settings SET value = now()::text WHERE key = \'plans_test\'');

  const v = browser('10.3.0.1');
  await v.call('POST', 'sample');
  assert.equal((await v.call('GET', 'plan')).on, false);
  assert.equal((await v.call('POST', 'checkout', { every: 'month' })).status, 404);
  assert.equal((await v.call('POST', 'trial')).status, 404);
  assert.equal(S.calls.length, 0);
});

test('paying, a failed card, cancelling and coming back', async () => {
  const a = await join('hal');
  await q('UPDATE onboard_settings SET value = (now() - interval \'31 days\')::text WHERE key = \'plans_test\'');
  assert.equal((await a.call('POST', 'checkout', { every: 'week' })).status, 422);
  S.sessions = [{ id: 'cs_old' }];
  const pay = await a.call('POST', 'checkout', { every: 'year' });
  assert.equal(pay.url, 'https://checkout.stripe.com/pay');
  const made = S.calls.at(-1).data;
  assert.equal(S.calls.at(-1).auth, 'Bearer sk_test_x');
  assert.deepEqual([made.mode, made['line_items[0][quantity]'], made.success_url], ['subscription', '1', 'https://onboard.test/dashboard?paid=1#settings']);
  assert.equal(made['subscription_data[trial_end]'], undefined);
  assert.deepEqual([S.prices.at(-1).unit_amount, S.prices.at(-1).currency, S.prices.at(-1)['recurring[interval]']], ['19000', 'cad', 'year']);
  assert.ok(S.calls.some(c => c.path === 'checkout/sessions/cs_old/expire'));
  assert.equal((await a.call('GET', 'plan')).pro, false); // opening the page isn't paying

  const customer = await customerOf(a);
  const mine = sub(customer, 'active');
  S.subs.push(mine);
  // Coming back from Stripe is enough, even if its message never arrives.
  assert.deepEqual((({ pro, why, cancels }) => [pro, why, cancels])(await a.call('GET', 'plan')), [true, 'paid', false]);
  assert.equal((await a.call('POST', 'checkout', { every: 'month' })).status, 409);
  assert.equal((await a.call('POST', 'trial')).status, 409);
  assert.equal((await a.call('POST', 'portal')).url, 'https://billing.stripe.com/manage');

  const stored = async () => (await q('SELECT status, cancels FROM onboard_plans WHERE customer = $1', [customer]))[0];
  mine.status = 'past_due';
  assert.equal(await changed(customer), 200);
  assert.equal((await stored()).status, 'past_due');
  S.down = true; // the last known plan is still shown
  assert.deepEqual((({ pro, status }) => [pro, status])(await a.call('GET', 'plan')), [true, 'past_due']);
  assert.equal(await changed(customer), 502); // so Stripe sends it again
  S.down = false;
  Object.assign(mine, { status: 'active', cancel_at: Math.floor(Date.now() / 1000) + 86400 });
  await changed(customer);
  assert.deepEqual(await stored(), { status: 'active', cancels: true });
  mine.status = 'canceled';
  await changed(customer);
  assert.equal((await stored()).status, null);
  assert.equal((await a.call('GET', 'plan')).pro, false);
  assert.equal((await a.call('POST', 'checkout', { every: 'month' })).status, 200);
  assert.equal(await customerOf(a), customer);
});

test('paying during a trial keeps the free days', async () => {
  const a = await join('ivy');
  await a.call('POST', 'trial');
  await a.call('POST', 'checkout', { every: 'month' });
  const until = Date.parse((await a.call('GET', 'plan')).until);
  assert.equal(S.calls.find(c => c.method === 'POST' && c.path === 'checkout/sessions').data['subscription_data[trial_end]'], String(Math.floor(until / 1000)));
  await setTrial(a, '1 day'); // too short for Stripe
  S.calls.length = 0;
  await a.call('POST', 'checkout', { every: 'month' });
  assert.equal(S.calls.find(c => c.method === 'POST' && c.path === 'checkout/sessions').data['subscription_data[trial_end]'], undefined);
});

test('only Stripe can say someone paid', async () => {
  const a = await join('jan');
  await a.call('POST', 'checkout', { every: 'month' });
  const customer = await customerOf(a);
  const event = { type: 'customer.subscription.created', data: { object: { customer, status: 'active' } } };
  assert.equal(await send(event, 'wrong'), 400);
  assert.equal(await send(event), 200);
  assert.equal((await a.call('GET', 'plan')).pro, false); // Stripe has no such plan, whatever the message says
  const now = Date.now();
  const sign = (t, body) => `t=${t},v1=${createHmac('sha256', 's').update(`${t}.${body}`).digest('hex')}`;
  const t = Math.floor(now / 1000);
  assert.ok(signedByStripe(sign(t, 'x'), 'x', 's', now));
  assert.ok(!signedByStripe(sign(t, 'x'), 'y', 's', now));
  assert.ok(!signedByStripe(sign(t - 400, 'x'), 'x', 's', now)); // too old
  for (const bad of [null, '', 't=1', 'v1=ab', `t=${t}`, `t=${t},v1=zz`, `t=${t},v1`]) assert.ok(!signedByStripe(bad, 'x', 's', now));
});

test('test plans don\'t count once payments are live', async () => {
  const a = await join('kim');
  await a.call('POST', 'trial');
  assert.equal((await a.call('GET', 'plan')).pro, true);
  process.env.STRIPE_SECRET_KEY = 'sk_live_x';
  try {
    await q('INSERT INTO onboard_settings (key, value) VALUES (\'plans_live\', (now() - interval \'31 days\')::text)');
    const live = await a.call('GET', 'plan');
    assert.deepEqual([live.pro, live.test, live.trialUsed], [false, false, false]);
  } finally { process.env.STRIPE_SECRET_KEY = 'sk_test_x'; }
});

test('deleting an account stops its payments first', async () => {
  const a = await join('lee');
  await a.call('POST', 'checkout', { every: 'month' });
  const mine = sub(await customerOf(a), 'active');
  S.subs.push(mine);
  assert.equal((await a.call('DELETE', 'profile', { password: 'wrong' })).status, 422);
  assert.equal(mine.status, 'active');
  S.down = true;
  assert.equal((await a.call('DELETE', 'profile', { password: 'correct horse' })).status, 502);
  S.down = false;
  assert.ok((await a.call('GET', 'session')).user);
  assert.equal((await a.call('DELETE', 'profile', { password: 'correct horse' })).status, 200);
  assert.equal(mine.status, 'canceled');
  assert.equal((await q('SELECT 1 FROM onboard_plans WHERE user_id = $1', [a.id])).length, 0);
});

test('a reminder before the trial ends, once', async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'x', EMAIL_FROM: 'x@example.com' });
  const a = await join('may');
  await a.call('POST', 'trial');
  emails.length = 0;
  await remindTrials();
  assert.equal(emails.filter(m => m.to[0] === a.email).length, 0);
  await setTrial(a, '2 days');
  await remindTrials();
  await remindTrials();
  assert.equal(emails.filter(m => m.to[0] === a.email).length, 1);
  delete process.env.RESEND_API_KEY;
});

test('without a key there are no plans', async () => {
  const a = await join('ned');
  delete process.env.STRIPE_SECRET_KEY;
  try {
    for (let i = 0; i < 4; i++) assert.equal((await board(a)).status, 201);
    assert.equal((await a.call('GET', 'plan')).on, false);
    assert.equal((await a.call('POST', 'checkout', { every: 'month' })).status, 404);
  } finally { process.env.STRIPE_SECRET_KEY = 'sk_test_x'; }
});
