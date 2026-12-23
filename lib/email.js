/* Emails, sent through Resend. Optional: without the two variables nothing is sent. */

import { hit } from './db.js';

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

// Resend's free plan stops at 100 a day. This leaves room for password resets, which aren't counted.
const DAILY_LIMIT = Number(process.env.EMAIL_DAILY_LIMIT) || 80;

export function siteUrl() {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.SITE_URL || (host ? `https://${host}` : 'http://localhost:3000')).replace(/\/$/, '');
}

/** Returns whether it was handed over. Never throws: an email problem shouldn't undo someone's work. */
async function send(to, subject, text, replyTo) {
  if (!emailConfigured() || to.endsWith('.invalid')) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject: subject.replace(/\s+/g, ' ').slice(0, 150), text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!res.ok) console.error('[email] Resend refused the message', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('[email] Could not reach Resend', err.message);
    return false;
  }
}

/** Anything but a password reset goes through here, and counts towards the daily limit. */
export async function sendEmail(to, subject, text, replyTo) {
  if (!emailConfigured() || to.endsWith('.invalid')) return false;
  if (await hit('email:all', 86400) > DAILY_LIMIT) { console.error('[email] Daily limit reached'); return false; }
  return send(to, subject, text, replyTo);
}

export async function sendPasswordReset(user, token, minutes) {
  // The token goes after the #, so it never reaches a server log.
  const link = `${siteUrl()}/reset-password#${token}`;
  await send(user.email, 'Reset your OnBoard password', `Hi ${user.name},\n\nUse this link to choose a new password:\n${link}\n\nIt works once and expires in ${minutes} minutes. If you didn't ask for this, you can ignore this email.\n`);
}
