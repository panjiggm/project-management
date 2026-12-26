import { getTableColumns, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import * as authSchema from './auth-schema.ts';
import * as appSchema from './schema.js';

export const schema = { ...authSchema, ...appSchema };
export const getDb = env => drizzle(env.DB, { schema });

/* D1 allows 100 values per query, so a list of ids travels as one JSON value. */
export const inList = (column, list) => sql`${column} in (select value from json_each(${JSON.stringify(list)}))`;

/* Insert statements for any number of rows. D1 allows 100 values per statement. */
export function insertMany(db, table, rows) {
  const perStatement = Math.floor(100 / Object.keys(getTableColumns(table)).length);
  const statements = [];
  for (let i = 0; i < rows.length; i += perStatement) statements.push(db.insert(table).values(rows.slice(i, i + perStatement)));
  return statements;
}
