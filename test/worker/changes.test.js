import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb, insertMany } from '../../worker/db/index.js';
import { changeLog, member, project } from '../../worker/db/schema.js';
import { api } from './helpers.js';
import { aTask, cmd, withProject, withTask, workspaceFor } from './data-helpers.js';

const changes = (ws, since, slug = ws.slug) => api(`/api/w/${slug}/changes?since=${since}`, { cookie: ws.cookie });
const tasksIn = r => r.json.changes.filter(c => c.entity === 'task');
/* Rows put straight into the log, numbered on from what is there. */
async function logged(ws, first, count, values = {}) {
  const row = i => ({ workspaceId: ws.id, seq: first + i, ordinal: 0, commandId: `c${first + i}`, entity: 'task', entityId: `t${i}`, op: 'put', ...values });
  const db = getDb(env);
  await db.batch(
    insertMany(
      db,
      changeLog,
      Array.from({ length: count }, (_, i) => row(i)),
    ),
  );
  await env.DB.prepare('update workspace set seq = ? where id = ?')
    .bind(first + count - 1, ws.id)
    .run();
}

it('answers with what changed since a number', async () => {
  const { ws, project } = await withTask({ title: 'First' });
  const second = aTask(project, { title: 'Second' });
  const saved = await cmd(ws, 'task.create', second);
  const r = await changes(ws, saved.json.seq - 1);
  expect(r.status).toBe(200);
  expect(r.json.seq).toBe(saved.json.seq);
  expect(tasksIn(r)).toEqual([{ entity: 'task', id: second.id, op: 'put', by: ws.memberId, data: expect.objectContaining({ title: 'Second' }) }]);
  expect(r.json.changes.map(c => c.entity).sort()).toEqual(saved.json.changes.map(c => c.entity).sort());
});

it('answers with nothing when nothing is new', async () => {
  const { ws } = await withTask();
  expect((await changes(ws, 2)).json).toEqual({ seq: 2, changes: [] });
});

it('reports a deleted task', async () => {
  const { ws, task } = await withTask();
  await cmd(ws, 'task.delete', { ids: [task] });
  expect(tasksIn(await changes(ws, 2))).toEqual([{ entity: 'task', id: task, op: 'delete', by: ws.memberId }]);
});

it('sends a thing once when it changed twice, as it is now', async () => {
  const { ws, task } = await withTask();
  for (const title of ['Two', 'Three']) await cmd(ws, 'task.update', { id: task, patch: { title } });
  const found = tasksIn(await changes(ws, 2));
  expect(found.map(c => c.data.title)).toEqual(['Three']);
});

it('leaves out what belongs to another member, but moves on', async () => {
  const { ws, task } = await withTask();
  await logged(ws, 3, 1, { entityId: task, onlyMemberId: 'someone-else' });
  expect((await changes(ws, 2)).json).toEqual({ seq: 3, changes: [] });
});

it('hides a private project of someone else', async () => {
  const { ws, project: id } = await withProject();
  const db = getDb(env);
  await db.insert(member).values({ id: 'm2', workspaceId: ws.id, email: 'x@mail.com', name: 'X', role: 'member', status: 'active' });
  await db
    .insert(project)
    .values({ id: 'secret', workspaceId: ws.id, key: 'SE', name: 'Hidden plan', icon: 'globe', color: 'blue', leadId: 'm2', access: 'private' });
  await logged(ws, 2, 1, { entity: 'project', entityId: 'secret', projectId: 'secret', actorId: 'm2' });
  const r = await changes(ws, 1);
  expect(r.json.changes).toEqual([{ entity: 'project', id: 'secret', op: 'delete', by: 'm2' }]);
  expect(r.text).not.toContain('Hidden');
  expect((await changes(ws, 0)).text).toContain(id);
});

it.each([
  ['the first changes are gone', 3, 1, 0],
  ['all changes are gone', 0, 0, 0],
  ['the number is from the future', 1, 1, 9],
  ['there are more than 1,000', 1, 1001, 0],
])('asks to load everything again when %s', async (_, first, count, since) => {
  const ws = await workspaceFor('budi@mail.com');
  if (count) await logged(ws, first, count);
  else await env.DB.prepare('update workspace set seq = 5').run();
  const r = await changes(ws, since);
  expect(r.json.changes).toEqual([{ op: 'resync' }]);
});

it('refuses a bad number', async () => {
  const ws = await workspaceFor('budi@mail.com');
  for (const since of ['', '-1', '1.5', 'abc']) {
    const r = await changes(ws, since);
    expect([since, r.status, r.json.error?.code]).toEqual([since, 400, 'INVALID']);
  }
});

it('needs a member', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const other = await workspaceFor('sari@mail.com');
  expect((await changes({ slug: ws.slug }, 0)).status).toBe(401);
  expect((await changes(other, 0, ws.slug)).status).toBe(404);
});
