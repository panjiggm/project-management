import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { pruneChanges, pruneNotifications } from '../../worker/cleanup.js';
import { getDb, insertMany } from '../../worker/db/index.js';
import { changeLog, workspace } from '../../worker/db/schema.js';
import worker from '../../worker/index.js';
import { insertNotification, withTask } from './data-helpers.js';
import { api, count } from './helpers.js';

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
