/* Each person's own settings. */

import { getDb } from './db.js';
import { calendarUrl } from './connect.js';

export async function getPrefs(user) {
  const [row] = await (await getDb()).query('SELECT email_alerts, email_daily FROM onboard_prefs WHERE user_id = $1', [user.id]);
  return { emailAlerts: row?.email_alerts ?? true, emailDaily: row?.email_daily ?? false, calendar: await calendarUrl(user) };
}

/** The first few things to try. Null once they're all done, or the person has hidden the list. */
export async function getStart(user) {
  const [row] = await (await getDb()).query(
    `SELECT EXISTS (SELECT 1 FROM boards WHERE user_id = $1) AS board,
       EXISTS (SELECT 1 FROM card_activity WHERE user_id = $1 AND action = 'card.created') AS card,
       EXISTS (SELECT 1 FROM boards b JOIN board_members m ON m.board_id = b.id WHERE b.user_id = $1 AND m.user_id <> $1) AS invite,
       EXISTS (SELECT 1 FROM onboard_requests WHERE user_id = $1) AS client,
       coalesce((SELECT start_hidden FROM onboard_prefs WHERE user_id = $1), false) AS hidden`, [user.id]);
  const { hidden, ...steps } = row;
  return hidden || Object.values(steps).every(Boolean) ? null : steps;
}

export async function hideStart(user) {
  await (await getDb()).query(
    `INSERT INTO onboard_prefs (user_id, start_hidden) VALUES ($1, true) ON CONFLICT (user_id) DO UPDATE SET start_hidden = true`, [user.id]);
}

export async function savePrefs(user, body) {
  await (await getDb()).query(
    `INSERT INTO onboard_prefs (user_id, email_alerts, email_daily) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET email_alerts = excluded.email_alerts, email_daily = excluded.email_daily`,
    [user.id, Boolean(body.emailAlerts), Boolean(body.emailDaily)],
  );
  return getPrefs(user);
}
