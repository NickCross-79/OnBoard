/* Emails about what's in someone's inbox, and the optional daily summary.
   To keep the number of emails down, a person gets at most one alert every
   half hour. Whatever comes in between goes out with the next one, or in the
   morning. */

import { getDb } from './db.js';
import { emailConfigured, sendEmail, siteUrl } from './email.js';

const MINUTES_BETWEEN = 30;
const DAILY_HOUR_UTC = 11;

const settingsNote = () => `\n\nChoose which emails you get: ${siteUrl()}/dashboard#settings\n`;
const day = ymd => new Date(ymd).toLocaleDateString('en', { timeZone: 'UTC', month: 'short', day: 'numeric' });

function sentence(n) {
  const who = n.actor || n.meta.client || 'Someone';
  const card = `"${n.card}"`;
  return {
    assigned: `${who} asked you to take on ${card}${n.due ? ` by ${day(n.due)}` : ''}`,
    mention: `${who} mentioned you on ${card}`,
    comment: `${who} commented on ${card}`,
    due: n.meta.to ? `${who} moved the due date of ${card} to ${day(n.meta.to)}` : `${who} removed the due date from ${card}`,
    accepted: `${who} agreed to do ${card}`,
    suggested: `${who} suggested ${n.meta.date ? day(n.meta.date) : 'another date'} for ${card}`,
    declined: `${who} declined ${card}`,
    answered: `${who} answered about ${card}`,
    onboarded: `${who} finished onboarding on "${n.board}"${n.meta.start ? `. The project starts ${day(n.meta.start)}` : ''}`,
    helper: `${who} added you to ${card}`,
    unblocked: `${card} isn't blocked any more`,
    rule: `${card} ${n.meta.why}`,
    form: `${who} sent in ${card}`,
    starter: `${who} finished the starter list on "${n.board}"`,
    board: `${who} added you to the board "${n.board}"`,
  }[n.kind] || `Something changed on ${card}`;
}

/** Email people what they haven't read, if they want that and haven't just had an email. */
export async function sendAlerts(userIds) {
  if (!emailConfigured()) return;
  try {
    for (const id of new Set(userIds)) await alertOne(id);
  } catch (err) {
    console.error('[alerts]', err); // the change itself is already saved
  }
}

async function alertOne(userId) {
  const db = await getDb();
  await db.query('INSERT INTO onboard_prefs (user_id) SELECT id FROM users WHERE id = $1 ON CONFLICT DO NOTHING', [userId]);
  // Claiming the slot first means two changes at once can't both send.
  const [claimed] = await db.query(
    `UPDATE onboard_prefs SET alerted_at = now()
     WHERE user_id = $1 AND email_alerts AND (alerted_at IS NULL OR alerted_at < now() - make_interval(mins => ${MINUTES_BETWEEN}))
       AND NOT EXISTS (SELECT 1 FROM onboard_presence WHERE user_id = $1 AND seen_at > now() - interval '1 minute')
       AND EXISTS (SELECT 1 FROM onboard_notifications WHERE user_id = $1 AND read_at IS NULL AND emailed_at IS NULL)
     RETURNING (SELECT email FROM users WHERE id = $1) AS email`, [userId],
  );
  if (!claimed) return;
  const items = await db.query(
    `SELECT n.kind, n.meta, n.board_id, n.card_id, b.name AS board, k.title AS card, to_char(k.due_date, 'YYYY-MM-DD') AS due,
       u.name AS actor, left(m.body, 300) AS body
     FROM onboard_notifications n JOIN boards b ON b.id = n.board_id LEFT JOIN cards k ON k.id = n.card_id
       LEFT JOIN users u ON u.id = n.actor_id LEFT JOIN onboard_comments m ON m.id = n.comment_id
     WHERE n.id IN (SELECT id FROM onboard_notifications WHERE user_id = $1 AND read_at IS NULL AND emailed_at IS NULL)
       AND (b.user_id = $1 OR EXISTS (SELECT 1 FROM board_members x WHERE x.board_id = b.id AND x.user_id = $1))
     ORDER BY n.id LIMIT 20`, [userId],
  );
  await db.query('UPDATE onboard_notifications SET emailed_at = now() WHERE user_id = $1 AND read_at IS NULL AND emailed_at IS NULL', [userId]);
  if (!items.length) return;
  const lines = items.map(n => `${sentence(n)}${n.body ? `:\n  ${n.body.replace(/\n/g, '\n  ')}` : ''}\n  ${siteUrl()}/dashboard#board/${n.board_id}${n.card_id ? `/card/${n.card_id}` : ''}`);
  await sendEmail(claimed.email, items.length === 1 ? sentence(items[0]) : `${items.length} updates on OnBoard`, lines.join('\n\n') + settingsNote());
}

/**
 * Once a day (Vercel calls it, see vercel.json): alerts that are still waiting,
 * and the summary for people who asked for one. Anyone can call the address,
 * but it only ever does its work once a day, so there's nothing to gain.
 */
export async function runDaily(now = new Date(), remindClients = null, tidy = null) {
  if (tidy) await tidy();
  if (!emailConfigured() || now.getUTCHours() < DAILY_HOUR_UTC) return { ran: false };
  const db = await getDb();
  const today = now.toISOString().slice(0, 10);
  const claimed = await db.query(
    `INSERT INTO onboard_settings (key, value) VALUES ('daily', $1)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE onboard_settings.value < excluded.value RETURNING key`, [today],
  );
  if (!claimed.length) return { ran: false };

  const waiting = await db.query('SELECT DISTINCT user_id AS id FROM onboard_notifications WHERE read_at IS NULL AND emailed_at IS NULL');
  for (const { id } of waiting) { await sendAlerts([id]); await pause(); }

  const people = await db.query('SELECT u.id, u.name, u.email FROM onboard_prefs p JOIN users u ON u.id = p.user_id WHERE p.email_daily');
  for (const person of people) {
    const text = await summary(db, person, today);
    if (text) { await sendEmail(person.email, 'Your day on OnBoard', text); await pause(); }
  }
  if (remindClients) await remindClients(pause);
  return { ran: true };
}

// Resend takes two messages a second.
const pause = () => (process.env.NODE_ENV === 'test' ? null : new Promise((r) => { setTimeout(r, 550); }));

async function summary(db, person, today) {
  const cards = await db.query(
    `SELECT k.id, k.title, k.assignment, b.id AS board_id, b.name AS board, to_char(k.due_date, 'YYYY-MM-DD') AS due
     FROM cards k JOIN columns c ON c.id = k.column_id JOIN boards b ON b.id = c.board_id
     WHERE k.assignee_id = $1 AND k.done_at IS NULL AND k.archived_at IS NULL AND c.archived_at IS NULL
       AND (k.assignment = 'asked' OR k.due_date <= $2::date + 3) ORDER BY k.due_date NULLS LAST LIMIT 50`, [person.id, today],
  );
  if (!cards.length) return null;
  const groups = [
    ['Waiting for your answer', cards.filter(c => c.assignment === 'asked')],
    ['Overdue', cards.filter(c => c.assignment !== 'asked' && c.due < today)],
    ['Due today', cards.filter(c => c.assignment !== 'asked' && c.due === today)],
    ['Due in the next 3 days', cards.filter(c => c.assignment !== 'asked' && c.due > today)],
  ].filter(([, list]) => list.length);
  return `Hi ${person.name},\n\n${groups.map(([title, list]) => `${title}\n${list.map(c => `- ${c.title} (${c.board}${c.due ? `, ${day(c.due)}` : ''})\n  ${siteUrl()}/dashboard#board/${c.board_id}/card/${c.id}`).join('\n')}`).join('\n\n')}${settingsNote()}`;
}
