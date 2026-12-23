/* Builds lib/sample-data.js, the project visitors get a copy of. It's made by
   the app itself, from demo-data.js, so its history and inbox are real.
   Run it again after changing demo-data.js or how boards are stored:
   npm run build-sample */

import { writeFile } from 'node:fs/promises';
import { setDb } from '../lib/db.js';
import { localDb } from './local-db.js';
import { addDemoData } from './demo-data.js';

// Each table after the ones it refers to.
const TABLES = ['users', 'boards', 'board_members', 'onboard_labels', 'columns', 'onboard_milestones', 'cards', 'onboard_card_labels', 'onboard_checklist',
  'onboard_comments', 'card_activity', 'onboard_history', 'onboard_date_changes', 'onboard_welcomes', 'onboard_requests', 'onboard_blocks', 'onboard_helpers',
  'onboard_time', 'onboard_starters', 'onboard_notifications'];

const db = await setDb(localDb());
await addDemoData(true);

const tables = {};
for (const table of TABLES) {
  const rows = (await db.query(`SELECT to_json(t) AS row FROM ${table} t`)).map(r => r.row);
  if (rows[0]?.id) rows.sort((a, b) => a.id - b.id);
  tables[table] = table === 'users' ? rows.map(({ id, name }) => ({ id, name })) : rows;
}
const empty = await db.query('SELECT relname AS name FROM pg_stat_user_tables');
for (const { name } of empty) {
  if (TABLES.includes(name) || ['onboard_settings', 'onboard_rate_limits', 'onboard_prefs', 'onboard_presence'].includes(name)) continue;
  if ((await db.query(`SELECT 1 FROM ${name} LIMIT 1`)).length) throw new Error(`The sample now uses ${name}. Add it to TABLES.`);
}
const [{ id: boardId }] = await db.query('SELECT id FROM boards WHERE name = \'Product Launch\'');
const data = { madeAt: new Date().toISOString(), visitor: 'Devon Park', boardId, tables };
await writeFile(new URL('../lib/sample-data.js', import.meta.url), `/* Made by scripts/build-sample.js. Don't edit it by hand. */\nexport default ${JSON.stringify(data)};\n`);
console.log(Object.entries(tables).map(([name, rows]) => `${name} ${rows.length}`).join(', '));
