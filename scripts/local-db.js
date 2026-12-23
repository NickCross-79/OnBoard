/* A temporary Postgres that runs inside Node, for development and tests. */

import { PGlite } from '@electric-sql/pglite';

export function localDb() {
  const lite = new PGlite();
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows,
    tx: fn => lite.transaction(t => fn(async (sql, params) => (await t.query(sql, params)).rows)),
  };
}
