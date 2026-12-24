/* Plans. The person who owns a board pays for it, so everything on the board
   follows its owner's plan, whoever is using it. Teammates and clients are
   always free. Without a Stripe key (see stripe.js) there are no plans, and
   everyone has everything.

   Nothing is ever deleted when a plan ends. Boards over the free limit become
   view-only, and paused features keep their settings. */

import { getDb } from './db.js';
import { HttpError } from './http.js';
import { isSample } from './auth.js';
import { sendEmail, siteUrl } from './email.js';

const MB = 1024 * 1024;
export const FREE = { boards: 3, onboardings: 1, historyDays: 30, storage: 100 * MB };
export const PRO = { storage: 5120 * MB };
export const PRICES = { month: 1900, year: 19000 }; // in cents, Canadian
export const TRIAL_DAYS = 14;
const NOTICE_DAYS = 30; // promised in the terms to people who were here before plans

const key = () => process.env.STRIPE_SECRET_KEY || '';
export const billingOn = () => Boolean(key());
/** Test and live plans are kept apart, so a test payment never counts for real. */
export const isLive = () => /^(sk|rk)_live_/.test(key());

/** `own`: whether the person reading it is the one who can upgrade. */
class PlanError extends HttpError {
  constructor(message, own) {
    super(402, message);
    this.own = own;
  }
}
const refuse = (user, ownerId, mine, theirs) => {
  const own = user?.id === ownerId;
  return new PlanError(own ? mine : theirs, own);
};

/* ─── Which plan ────────────────────────────────────────── */

const PAID = ['active', 'trialing', 'past_due']; // Stripe keeps trying the card while it's past due
let startedFor; // { db, live }

/** Remember when plans first came in. Called at the start of every request; it only does something once. */
export async function startPlans() {
  if (!billingOn()) return;
  const db = await getDb();
  if (startedFor?.db === db && startedFor.live === isLive()) return;
  await db.query('INSERT INTO onboard_settings (key, value) VALUES ($1, now()::text) ON CONFLICT (key) DO NOTHING', [`plans_${isLive() ? 'live' : 'test'}`]);
  startedFor = { db, live: isLive() };
}

/** { pro, why: off, sample, paid, trial or notice, until, ... } */
export async function planOf(query, userId) {
  if (!billingOn()) return { pro: true, why: 'off' };
  const [row] = await query(
    `SELECT u.email, p.status, p.customer, p.period_end AS "periodEnd", coalesce(p.cancels, false) AS cancels, p.trial_ends AS "trialEnds",
       coalesce(p.trial_ends > now(), false) AS "onTrial",
       s.value::timestamptz + interval '${NOTICE_DAYS} days' AS "noticeEnds",
       coalesce(u.created_at AT TIME ZONE 'utc' < s.value::timestamptz AND now() < s.value::timestamptz + interval '${NOTICE_DAYS} days', false) AS "onNotice"
     FROM users u LEFT JOIN onboard_settings s ON s.key = $3 LEFT JOIN onboard_plans p ON p.user_id = u.id AND p.live = $2
     WHERE u.id = $1`, [userId, isLive(), `plans_${isLive() ? 'live' : 'test'}`]);
  if (!row) return { pro: false };
  if (isSample(row.email)) return { pro: true, why: 'sample' };
  const about = { customer: row.customer, status: row.status, cancels: row.cancels, trialUsed: Boolean(row.trialEnds), trialEnds: row.trialEnds };
  if (PAID.includes(row.status)) return { ...about, pro: true, why: 'paid', until: row.periodEnd };
  if (row.onTrial) return { ...about, pro: true, why: 'trial', until: row.trialEnds };
  if (row.onNotice) return { ...about, pro: true, why: 'notice', until: row.noticeEnds };
  return { ...about, pro: false };
}

const isPro = async (query, userId) => (await planOf(query, userId)).pro;

/* ─── Limits ────────────────────────────────────────────── */

/** Something only Pro has. `what` starts the sentence, such as "Automations are". */
export async function needPro(query, user, ownerId, what) {
  if (!await isPro(query, ownerId)) {
    throw refuse(user, ownerId, `${what} part of Pro.`, `${what} part of Pro. This board's owner is on the free plan.`);
  }
}

/** Before making a board. Holds the account, so two at once can't both take the last place. */
export async function roomForBoard(q, user) {
  if (!billingOn()) return;
  await q('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
  if (await isPro(q, user.id)) return;
  const [{ count }] = await q('SELECT count(*)::int AS count FROM boards WHERE user_id = $1', [user.id]);
  if (count >= FREE.boards) throw refuse(user, user.id, `The free plan includes ${FREE.boards} boards. Upgrade to Pro for as many as you like, or delete one you're done with.`);
}

const OPEN_ONBOARDINGS = `SELECT count(*)::int AS count FROM onboard_welcomes w JOIN boards b ON b.id = w.board_id
  WHERE b.user_id = $1 AND w.finished_at IS NULL AND w.closed_at IS NULL`;

export async function roomForOnboarding(q, user, ownerId) {
  if (!billingOn()) return;
  await q('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [ownerId]);
  if (await isPro(q, ownerId)) return;
  const [{ count }] = await q(OPEN_ONBOARDINGS, [ownerId]);
  if (count >= FREE.onboardings) {
    throw refuse(user, ownerId, 'The free plan includes one client onboarding at a time. Upgrade to Pro to run more, or finish the one that\'s open.',
      'This board\'s owner is on the free plan, which includes one client onboarding at a time.');
  }
}

/** Without plans there's nobody to pay for more, so the free amount applies. */
export const storageLimit = async (query, ownerId) => (billingOn() && await isPro(query, ownerId) ? PRO.storage : FREE.storage);

/**
 * SQL for the boards of owner $1 that stay editable on the free plan: the ones
 * people changed last. A view-only board can't be changed, so it never pushes
 * another one out.
 */
const KEPT = `SELECT b.id FROM boards b WHERE b.user_id = $1
  ORDER BY greatest(b.created_at AT TIME ZONE 'utc', (SELECT max(h.at) FROM onboard_history h WHERE h.board_id = b.id AND h.user_id IS NOT NULL)) DESC NULLS LAST, b.id DESC
  LIMIT ${FREE.boards}`;

/** What the owner's plan means for one board. */
export async function boardPlan(query, board) {
  if (await isPro(query, board.user_id)) return { pro: true, locked: false };
  const kept = await query(KEPT, [board.user_id]);
  return { pro: false, locked: !kept.some(b => b.id === board.id) };
}

export async function needUnlocked(query, user, board) {
  if ((await boardPlan(query, board)).locked) {
    throw refuse(user, board.user_id, `This board is view-only, because the free plan includes ${FREE.boards} boards. Upgrade to Pro to change it.`,
      'This board is view-only for now, because its owner is on the free plan.');
  }
}

/** Which of these people's boards are view-only, for the list of boards. */
export async function lockedBoards(query, ownerIds) {
  const locked = new Set();
  if (!billingOn()) return locked;
  for (const id of new Set(ownerIds)) {
    const own = await query('SELECT id FROM boards WHERE user_id = $1', [id]);
    if (own.length <= FREE.boards || await isPro(query, id)) continue;
    const kept = (await query(KEPT, [id])).map(b => b.id);
    own.filter(b => !kept.includes(b.id)).forEach(b => locked.add(b.id));
  }
  return locked;
}

/* ─── Settings ──────────────────────────────────────────── */

export async function getPlan(user) {
  const db = await getDb();
  const plan = await planOf(db.query, user.id);
  if (plan.why === 'off' || plan.why === 'sample') return { on: false };
  const [[{ boards }], [{ count: onboardings }], [{ storage }]] = await Promise.all([
    db.query('SELECT count(*)::int AS boards FROM boards WHERE user_id = $1', [user.id]),
    db.query(OPEN_ONBOARDINGS, [user.id]),
    db.query(
      `SELECT coalesce(sum(f.size), 0)::bigint AS storage FROM onboard_files f JOIN cards k ON k.id = f.card_id
       JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id WHERE b.user_id = $1`, [user.id]),
  ]);
  const { customer, ...about } = plan;
  return {
    on: true, test: !isLive(), ...about, hasBilling: Boolean(customer), trialDays: TRIAL_DAYS, prices: PRICES,
    usage: { boards, onboardings, storage: Number(storage) },
    limits: plan.pro ? { storage: PRO.storage } : FREE,
  };
}

/** Pro for two weeks, once per account. No card, and nothing to cancel. */
export async function startTrial(user) {
  if (!billingOn() || user.sample) throw new HttpError(404, 'Not found.');
  const db = await getDb();
  if ((await planOf(db.query, user.id)).pro) throw new HttpError(409, 'You already have everything in Pro.');
  const started = await db.query(
    `INSERT INTO onboard_plans (user_id, live, trial_ends) VALUES ($1, $2, now() + interval '${TRIAL_DAYS} days')
     ON CONFLICT (user_id, live) DO UPDATE SET trial_ends = excluded.trial_ends WHERE onboard_plans.trial_ends IS NULL RETURNING 1`, [user.id, isLive()]);
  if (!started.length) throw new HttpError(409, 'You\'ve already had your free trial.');
}

/** Part of the daily job: a word before a free trial runs out. */
export async function remindTrials(pause = () => null) {
  if (!billingOn()) return;
  const db = await getDb();
  const due = await db.query(
    `UPDATE onboard_plans p SET trial_told = true FROM users u
     WHERE u.id = p.user_id AND p.live = $1 AND NOT p.trial_told AND p.trial_ends BETWEEN now() AND now() + interval '3 days'
       AND (p.status IS NULL OR p.status <> ALL ($2)) RETURNING u.name, u.email, to_char(p.trial_ends, 'FMMonth FMDD') AS day`, [isLive(), PAID]);
  for (const { name, email, day } of due) {
    await sendEmail(email, `Your OnBoard Pro trial ends on ${day}`,
      `Hi ${name},\n\nYour free trial of OnBoard Pro ends on ${day}. You haven't given us a card, so you won't be charged.\n\nAfter that you'll be on the free plan. Nothing is deleted. If you own more than ${FREE.boards} boards, the ones you changed least recently become view-only, and automations and intake forms pause.\n\nTo keep Pro, choose a plan here:\n${siteUrl()}/dashboard#settings\n`);
    await pause();
  }
}
