/* Payments, through Stripe. Card details go straight to Stripe's own pages and
   never touch OnBoard. The only setup is STRIPE_SECRET_KEY: the prices and the
   page for managing a plan are made in Stripe the first time they're needed.

   Stripe is the one that knows who has paid. We keep a copy in onboard_plans,
   and read it again whenever Stripe tells us something changed, or when
   someone with a plan opens their settings. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { getDb, hit } from './db.js';
import { HttpError, ConfigError } from './http.js';
import { PRICES, billingOn, isLive, planOf } from './billing.js';
import { siteUrl } from './email.js';

const VERSION = '2026-12-16.endive';

/** { a: { b: [1] } } as a[b][0]=1, which is how Stripe reads forms. */
function form(data, prefix = '') {
  return Object.entries(data).flatMap(([k, v]) => {
    const name = prefix ? `${prefix}[${k}]` : k;
    if (v === null || v === undefined) return [];
    return typeof v === 'object' ? form(v, name) : [[name, String(v)]];
  });
}

async function stripe(method, path, data = {}, idempotencyKey = null) {
  const fields = new URLSearchParams(form(data)).toString();
  const get = method === 'GET';
  let res;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}${get && fields ? `?${fields}` : ''}`, {
      method,
      headers: {
        authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'stripe-version': VERSION,
        ...(get ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(get ? {} : { body: fields }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    console.error('[stripe] Could not reach Stripe', err.message);
    throw new HttpError(502, 'Couldn\'t reach our payment company. Please try again in a minute.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[stripe]', method, path.split('/')[0], res.status, body.error?.type, body.error?.code, body.error?.message);
    const err = new HttpError(502, 'Something went wrong with our payment company. Please try again.');
    err.stripe = body.error?.code;
    throw err;
  }
  return body;
}

/** Something made once in Stripe and remembered here. */
async function once(name, make) {
  const db = await getDb();
  const key = `stripe_${name}_${isLive() ? 'live' : 'test'}`;
  const [row] = await db.query('SELECT value FROM onboard_settings WHERE key = $1', [key]);
  if (row) return row.value;
  const { id } = await make();
  await db.query('INSERT INTO onboard_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, id]);
  return id;
}

async function priceId(every) {
  const lookup = `onboard_pro_${every}_${PRICES[every]}`; // a new amount gets a new price
  const { data } = await stripe('GET', 'prices', { lookup_keys: [lookup], active: true });
  if (data[0]) return data[0].id;
  const product = await once('product', () => stripe('POST', 'products', { name: 'OnBoard Pro' }, 'onboard-pro-product'));
  const made = await stripe('POST', 'prices', {
    product, currency: 'cad', unit_amount: PRICES[every], recurring: { interval: every }, lookup_key: lookup, tax_behavior: 'exclusive',
  }, lookup);
  return made.id;
}

/* ─── Keeping up with Stripe ────────────────────────────── */

const RANK = ['active', 'trialing', 'past_due', 'unpaid', 'paused']; // the ones that still count as having a plan
const OVER = ['canceled', 'incomplete_expired'];
const subscriptions = async customer => (await stripe('GET', 'subscriptions', { customer, status: 'all', limit: 20 })).data;

/** Copy where someone's plan stands from Stripe. */
async function refresh(customer) {
  const list = (await subscriptions(customer)).filter(s => RANK.includes(s.status)).sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status));
  const [s] = list;
  const ends = s && (s.cancel_at || s.items?.data?.[0]?.current_period_end || s.current_period_end);
  await (await getDb()).query(
    `UPDATE onboard_plans SET status = $3, period_end = to_timestamp($4::float8), cancels = $5 WHERE customer = $1 AND live = $2`,
    [customer, isLive(), s?.status || null, ends || null, Boolean(s && (s.cancel_at_period_end || s.cancel_at))]);
}

/** Before showing someone their plan. If Stripe can't be reached, what we have will do. */
export async function refreshPlan(user) {
  if (!billingOn() || user.sample) return;
  const { customer } = await planOf((await getDb()).query, user.id);
  if (customer) await refresh(customer).catch(err => console.error('[stripe] Showing the last known plan', err.message));
}

const TOLERANCE = 300;

export function signedByStripe(header, body, secret, now = Date.now()) {
  const parts = (header || '').split(',').map(p => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!/^\d+$/.test(t || '') || Math.abs(now / 1000 - Number(t)) > TOLERANCE) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  return parts.some(([k, v]) => {
    const given = k === 'v1' ? Buffer.from(v || '', 'hex') : null;
    return given?.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Stripe says something happened. We only take the customer from it and look up the rest, so the order messages arrive in doesn't matter. */
export async function webhook(request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!billingOn() || !secret) throw new ConfigError('Stripe sent a message, but STRIPE_WEBHOOK_SECRET isn\'t set.');
  const body = await request.text();
  if (!signedByStripe(request.headers.get('stripe-signature'), body, secret)) throw new HttpError(400, 'Not signed by Stripe.');
  const event = JSON.parse(body);
  const { customer } = event.data?.object || {};
  if (/^(customer\.subscription\.|checkout\.session\.completed$)/.test(event.type) && typeof customer === 'string' && event.livemode === isLive()) await refresh(customer);
}

/* ─── Paying ────────────────────────────────────────────── */

async function customerOf(user) {
  const db = await getDb();
  const { customer } = await planOf(db.query, user.id);
  if (customer) return customer;
  const made = await stripe('POST', 'customers', { email: user.email, name: user.name, metadata: { onboard_user: user.id } });
  const [row] = await db.query(
    `INSERT INTO onboard_plans (user_id, live, customer) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, live) DO UPDATE SET customer = coalesce(onboard_plans.customer, excluded.customer) RETURNING customer`, [user.id, isLive(), made.id]);
  return row.customer;
}

/** The address of Stripe's payment page. */
export async function checkout(user, body, origin) {
  if (!billingOn() || user.sample) throw new HttpError(404, 'Not found.');
  if (!Object.hasOwn(PRICES, body.every)) throw new HttpError(422, 'Choose monthly or yearly.');
  if (await hit(`checkout:${user.id}`, 3600) > 20) throw new HttpError(429, 'Too many tries. Please wait an hour.');
  const customer = await customerOf(user);
  await refresh(customer);
  const plan = await planOf((await getDb()).query, user.id);
  if (plan.status) throw new HttpError(409, 'You already have a plan. Choose “Manage plan” to change it.');

  // A payment page left open in another tab would start a second plan.
  const { data: left } = await stripe('GET', 'checkout/sessions', { customer, status: 'open', limit: 20 });
  for (const s of left) await stripe('POST', `checkout/sessions/${s.id}/expire`).catch(() => null);

  // Someone still on a free trial, or in their notice, isn't charged until it ends. Stripe needs at least two days.
  const free = plan.pro && plan.until - Date.now() > 49 * 3600000 ? Math.floor(plan.until / 1000) : null;
  const tax = process.env.STRIPE_TAX === 'on';
  const { url } = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription', customer, client_reference_id: user.id,
    line_items: [{ price: await priceId(body.every), quantity: 1 }],
    success_url: `${origin}/dashboard?paid=1#settings`, cancel_url: `${origin}/dashboard#settings`,
    ...(free ? { subscription_data: { trial_end: free } } : {}),
    ...(tax ? { automatic_tax: { enabled: true }, billing_address_collection: 'required', customer_update: { address: 'auto', name: 'auto' }, tax_id_collection: { enabled: true } } : {}),
  });
  return url;
}

/** The address of Stripe's page for changing the card, getting receipts and cancelling. */
export async function portal(user, origin) {
  if (!billingOn() || user.sample) throw new HttpError(404, 'Not found.');
  const { customer } = await planOf((await getDb()).query, user.id);
  if (!customer) throw new HttpError(409, 'You don\'t have a plan to manage yet.');
  const configuration = await once('portal', () => stripe('POST', 'billing_portal/configurations', {
    business_profile: { privacy_policy_url: `${siteUrl()}/privacy`, terms_of_service_url: `${siteUrl()}/terms` },
    features: {
      customer_update: { enabled: true, allowed_updates: ['email', 'address', 'tax_id'] },
      invoice_history: { enabled: true }, payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
    },
  }));
  return (await stripe('POST', 'billing_portal/sessions', { customer, configuration, return_url: `${origin}/dashboard#settings` })).url;
}

/** Before an account is deleted. If this fails the account stays, so nobody pays for one that's gone. */
export async function stopPaying(user) {
  if (!billingOn()) return;
  const { customer } = await planOf((await getDb()).query, user.id);
  if (!customer) return;
  for (const s of await subscriptions(customer)) if (!OVER.includes(s.status)) await stripe('DELETE', `subscriptions/${s.id}`);
}
