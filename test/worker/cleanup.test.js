import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { pruneAccounts, pruneChanges, pruneNotifications } from '../../worker/cleanup.js';
import { getDb, insertMany } from '../../worker/db/index.js';
import { changeLog, workspace } from '../../worker/db/schema.js';
import worker from '../../worker/index.js';
import { insertNotification, withTask } from './data-helpers.js';
import { api, count, signedIn } from './helpers.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.now();

async function logged(ages) {
  const db = getDb(env);
  await db.insert(workspace).values({ id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8' });
  const row = (age, i) => ({ workspaceId: 'w1', seq: i + 1, ordinal: 0, commandId: `c${i}`, entity: 'task', entityId: 't', op: 'put', createdAt: NOW - age });
  await db.batch(insertMany(db, changeLog, ages.map(row)));
}

it('forgets changes after seven days', async () => {
  await logged([8 * DAY, 7 * DAY + MINUTE, 7 * DAY - MINUTE, 0]);
  expect(await pruneChanges(env, NOW)).toBe(2);
  expect((await getDb(env).select().from(changeLog)).map(r => r.seq)).toEqual([3, 4]);
});

it('removes more than one round', async () => {
  await logged(Array(5001).fill(8 * DAY));
  expect(await pruneChanges(env, NOW)).toBe(5001);
  expect(await count('change_log')).toBe(0);
});

it('forgets notifications after ninety days, every day', async () => {
  const { ws, task } = await withTask();
  const ages = [91, 90.01, 89, 0];
  const ids = [];
  for (const age of ages) ids.push(await insertNotification(ws, { taskId: task, createdAt: NOW - age * DAY }));
  expect(await pruneNotifications(env, NOW - 30 * DAY)).toBe(0);
  await worker.scheduled({}, env);
  const { results } = await env.DB.prepare('select id from notification order by created_at').all();
  expect(results.map(r => r.id)).toEqual(ids.slice(2));
});

it('forgets sent invitations once they no longer count', async () => {
  const { ws } = await withTask();
  const add = (id, age) =>
    env.DB.prepare("insert into invite_email (id, workspace_id, user_id, created_at) values (?, ?, 'u', ?)")
      .bind(id, ws.id, Date.now() - age)
      .run();
  await add('old', 2 * DAY + MINUTE);
  await add('new', DAY);
  await worker.scheduled({}, env);
  const { results } = await env.DB.prepare('select id from invite_email').all();
  expect(results).toEqual([{ id: 'new' }]);
});

it('runs every day, and a browser that was away too long loads everything again', async () => {
  const { ws } = await withTask();
  await env.DB.prepare('update change_log set created_at = 0').run();
  await worker.scheduled({}, env);
  const changes = async since => (await api(`/api/w/${ws.slug}/changes?since=${since}`, { cookie: ws.cookie })).json;
  expect(await changes(1)).toEqual({ seq: 2, changes: [{ op: 'resync' }] });
  expect(await changes(2)).toEqual({ seq: 2, changes: [] });
});

it('forgets expired sessions and old attempts, and keeps the rest', async () => {
  const cookie = await signedIn('budi@mail.com');
  await signedIn('sari@mail.com');
  await env.DB.batch(
    ['session', 'verification', 'rate_limit'].map(t =>
      env.DB.prepare(`delete from ${t} where ${t === 'session' ? "user_id <> (select id from user where email = 'budi@mail.com')" : 'true'}`),
    ),
  );
  const [
    {
      results: [mine],
    },
  ] = await env.DB.batch([env.DB.prepare('select * from session')]);
  const add = (sql, ...values) =>
    env.DB.prepare(sql)
      .bind(...values)
      .run();
  for (const [id, ends] of [
    ['old', NOW - 1],
    ['open', NOW + MINUTE],
  ]) {
    await add('insert into session (id, expires_at, token, updated_at, user_id, ip_address) values (?, ?, ?, 0, ?, ?)', id, ends, id, mine.user_id, '1.2.3.4');
    await add('insert into verification (id, identifier, value, expires_at) values (?, ?, ?, ?)', id, id, 'x', ends);
  }
  await add(
    "insert into rate_limit (id, key, count, last_request) values ('old', '1.2.3.4|/sign-in', 5, ?), ('open', '1.2.3.5|/sign-in', 5, ?)",
    NOW - DAY - 1,
    NOW - DAY,
  );
  await pruneAccounts(env, NOW);
  const left = async table => (await env.DB.prepare(`select id from ${table}`).all()).results.map(r => r.id).sort();
  expect(await left('session')).toEqual([mine.id, 'open'].sort());
  expect([await left('verification'), await left('rate_limit')]).toEqual([['open'], ['open']]);
  expect((await api('/api/me', { cookie })).json.user.email).toBe('budi@mail.com');
  // And every day.
  await env.DB.prepare("update session set expires_at = 0 where id = 'open'").run();
  await worker.scheduled({}, env);
  expect(await left('session')).toEqual([mine.id]);
});
