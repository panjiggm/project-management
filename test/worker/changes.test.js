import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb, insertMany } from '../../worker/db/index.js';
import { changeLog, member, project, team } from '../../worker/db/schema.js';
import { api } from './helpers.js';
import { aProject, aTask, bootstrap, cmd, insertComment, insertNotification, letIn, memberOf, withProject, withTask, workspaceFor } from './data-helpers.js';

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
  const data = { id: 'secret', key: 'SE', name: 'Hidden plan', icon: 'globe', color: 'blue', lead: 'm2', locked: true };
  expect(r.json.changes).toEqual([{ entity: 'project', id: 'secret', op: 'put', by: 'm2', data }]);
  await env.DB.prepare("update member set role = 'guest' where id = ?").bind(ws.memberId).run();
  expect((await changes(ws, 1)).text).not.toContain('Hidden');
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

it('sends teams, people, the workspace, the inbox and comments as they are when everything is loaded', async () => {
  const { ws, task } = await withTask();
  await getDb(env).insert(team).values({ id: 'tm', workspaceId: ws.id, name: 'Growth', icon: 'users', color: 'teal' });
  const c = await insertComment(ws, task);
  await insertNotification(ws, { taskId: task, commentId: c });
  const refs = { people: ws.id, teams: ws.id, workspace: ws.id, inbox: ws.memberId, comment: c };
  let seq = 3;
  for (const [entity, entityId] of Object.entries(refs)) await logged(ws, seq++, 1, { entity, entityId, actorId: ws.memberId });
  const found = Object.fromEntries((await changes(ws, 2)).json.changes.map(x => [x.entity, x.data]));
  const { json } = await bootstrap(ws);
  expect(found).toEqual({ people: json.members, teams: json.teams, workspace: json.workspace, inbox: json.notifications, comment: json.comments[0] });
  expect(json.comments).toHaveLength(1);
});

it('sends new people to a guest with the change that shows them', async () => {
  const { ws, project: p, task } = await withTask();
  const sari = await memberOf(ws, 'sari@mail.com', 'guest', 'Sari');
  const ani = await memberOf(ws, 'ani@mail.com', 'admin', 'Ani');
  await letIn(sari, p, 'comment');
  await cmd(ani, 'task.update', { id: task, patch: { title: 'New' } });
  const people = r => r.json.changes.find(x => x.entity === 'people')?.data.map(m => m.name);
  expect(people(await changes(sari, 2))).toEqual(['Budi', 'Sari', 'Ani']);
  expect(people(await changes(ws, 2))).toBeUndefined();
  expect((await changes(sari, 3)).json.changes).toEqual([]);
});

it('tells a guest nothing about projects they are not in, not even that something is gone', async () => {
  const { ws, project: open, task } = await withTask();
  const sari = await memberOf(ws, 'sari@mail.com', 'guest', 'Sari');
  const ani = await memberOf(ws, 'ani@mail.com', 'admin', 'Ani');
  await letIn(sari, open, 'comment');
  const { seq } = (await bootstrap(ws)).json;
  const secret = aProject(ws, { name: 'Secret Plan' });
  await cmd(ani, 'project.create', secret);
  const hidden = aTask(secret.id);
  await cmd(ani, 'task.create', hidden);
  await cmd(ani, 'task.delete', { ids: [hidden.id] });
  const quiet = await changes(sari, seq);
  expect(quiet.json.changes.map(c => c.entity)).toEqual(['people']);
  for (const id of [secret.id, hidden.id, ani.memberId]) expect(quiet.text).not.toContain(id);
  expect(tasksIn(await changes(ws, seq))).toMatchObject([{ id: hidden.id, op: 'delete' }]);

  // What they did have still goes away: a task that moves out of sight, and a project that is deleted.
  const before = quiet.json.seq;
  await cmd(ws, 'task.move', { id: task, project: secret.id });
  expect(tasksIn(await changes(sari, before))).toMatchObject([{ id: task, op: 'delete' }]);
  await cmd(ws, 'project.delete', { id: open });
  expect((await changes(sari, before + 1)).json.changes).toContainEqual(expect.objectContaining({ entity: 'project', id: open, op: 'delete' }));
});

it('gives a guest no old number from a project they are not in', async () => {
  const { ws, project: open } = await withTask();
  const sari = await memberOf(ws, 'sari@mail.com', 'guest', 'Sari');
  await letIn(sari, open, 'comment');
  const secret = aProject(ws, { name: 'Secret Plan' });
  await cmd(ws, 'project.create', secret);
  const t = aTask(secret.id);
  await cmd(ws, 'task.create', t);
  const { seq } = (await bootstrap(ws)).json;
  await cmd(ws, 'task.move', { id: t.id, project: open });
  const oldKeys = list => list.find(x => x.id === t.id).oldKeys;
  expect(oldKeys((await bootstrap(ws)).json.tasks)).toEqual(['SP-1']);
  expect(oldKeys((await bootstrap(sari)).json.tasks)).toEqual([]);
  expect(oldKeys(tasksIn(await changes(sari, seq)).map(c => c.data))).toEqual([]);
});
