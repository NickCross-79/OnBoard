/* Each person's own settings. */

import { getDb } from './db.js';
import { calendarUrl } from './connect.js';

export async function getPrefs(user) {
  const [row] = await (await getDb()).query('SELECT email_alerts, email_daily FROM onboard_prefs WHERE user_id = $1', [user.id]);
  return { emailAlerts: row?.email_alerts ?? true, emailDaily: row?.email_daily ?? false, calendar: await calendarUrl(user) };
}

export async function savePrefs(user, body) {
  await (await getDb()).query(
    `INSERT INTO onboard_prefs (user_id, email_alerts, email_daily) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET email_alerts = excluded.email_alerts, email_daily = excluded.email_daily`,
    [user.id, Boolean(body.emailAlerts), Boolean(body.emailDaily)],
  );
  return getPrefs(user);
}
