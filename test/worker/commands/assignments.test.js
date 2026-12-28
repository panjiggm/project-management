import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { aProject, aTask, bootstrap, cmd, letIn, projectOf, readTask, refused, threePeople } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const CLOSED = [400, "They can't open this project. Share it with them first."];

it('adds a member who gets a task', async () => {
  const { ws, sari, project, task } = await threePeople();
  expect((await projectOf(sari, project)).perm).toBe('comment');
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  expect(await projectOf(sari, project)).toMatchObject({ perm: 'edit', members: [ws.memberId, sari.memberId] });
});

it.each([
  ['task.create', ({ project, assignee }) => aTask(project, { assignee })],
  ['task.bulkUpdate', ({ task, assignee }) => ({ items: [{ id: task, patch: { assignee } }] })],
  ['subtask.update', ({ subtask, assignee }) => ({ id: subtask, patch: { assignee } })],
])('checks who gets one in %s too', async (type, payload) => {
  const { ws, sari, ani, ...ids } = await threePeople();
  const subtask = uuid();
  await cmd(ws, 'subtask.create', { id: subtask, task: ids.task, title: 'Sub' });
  expect(await refused(ws, type, payload({ ...ids, subtask, assignee: ani.memberId }))).toEqual(CLOSED);
  expect((await cmd(ws, type, payload({ ...ids, subtask, assignee: sari.memberId }))).status).toBe(200);
  expect((await projectOf(sari, ids.project)).perm).toBe('edit');
});

it('keeps the permission someone already has', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  await letIn(sari, project, 'view');
  await letIn(ani, project, 'view');
  for (const who of [sari, ani]) {
    expect((await cmd(ws, 'task.update', { id: task, patch: { assignee: who.memberId } })).status).toBe(200);
    expect((await projectOf(who, project)).perm).toBe('view');
  }
});

it("refuses a task for a guest who isn't in the project, or a member who isn't in a private one", async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  expect(await refused(ws, 'task.update', { id: task, patch: { assignee: ani.memberId } })).toEqual(CLOSED);
  await cmd(ws, 'project.setAccess', { id: project, access: 'private' });
  expect(await refused(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } })).toEqual(CLOSED);
  expect((await readTask(ws, task)).assignee).toBe(null);
});

it('a copy of a private project stays private', async () => {
  const { ws, sari, project, task } = await threePeople();
  await cmd(ws, 'project.setAccess', { id: project, access: 'private' });
  await cmd(ws, 'project.addMember', { id: project, member: sari.memberId, perm: 'edit' });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  const [sub, newId] = [uuid(), uuid()];
  await cmd(ws, 'subtask.create', { id: sub, task, title: 'Sub' });
  await cmd(ws, 'subtask.update', { id: sub, patch: { assignee: sari.memberId } });
  await cmd(ws, 'project.duplicate', { id: project, newId, start: '2026-12-26' });
  const { json } = await bootstrap(ws);
  expect(json.projects.find(p => p.id === newId)).toMatchObject({ access: 'private', members: [ws.memberId] });
  expect(json.tasks.find(t => t.project === newId)).toMatchObject({ assignee: null, subtasks: [{ assignee: null }] });
  expect(await projectOf(sari, newId)).toMatchObject({ locked: true });
});

it('a copy of an open project keeps its team and who does what', async () => {
  const { ws, sari, project, task } = await threePeople();
  await env.DB.prepare("insert into team (id, workspace_id, name, icon, color) values ('tm', ?, 'Growth', 'users', 'teal')").bind(ws.id).run();
  await env.DB.prepare("update project set team_id = 'tm'").run();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  const newId = uuid();
  await cmd(ws, 'project.duplicate', { id: project, newId, start: '2026-12-26' });
  const { json } = await bootstrap(sari);
  expect(json.projects.find(p => p.id === newId)).toMatchObject({ team: 'tm', perm: 'edit' });
  expect(json.tasks.find(t => t.project === newId).assignee).toBe(sari.memberId);
});

it('a moved task loses people who cannot open its new project', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  await letIn(ani, project, 'comment');
  const sub = uuid();
  await cmd(ws, 'subtask.create', { id: sub, task, title: 'Sub' });
  await cmd(ws, 'subtask.update', { id: sub, patch: { assignee: ani.memberId } });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  const [open, closed] = [aProject(ws, { name: 'Open' }), aProject(ws, { name: 'Closed' })];
  await cmd(ws, 'project.create', open);
  await cmd(ws, 'project.create', closed);
  await cmd(ws, 'project.setAccess', { id: closed.id, access: 'private' });
  await cmd(ws, 'task.move', { id: task, project: open.id });
  expect(await readTask(ws, task)).toMatchObject({ assignee: sari.memberId, subtasks: [{ assignee: null }] });
  expect((await projectOf(sari, open.id)).perm).toBe('edit');
  await cmd(ws, 'task.move', { id: task, project: closed.id });
  expect((await readTask(ws, task)).assignee).toBe(null);
});

/* Sari may edit the open project, but the task it waits for is in a private one. */
async function hiddenBlocker() {
  const all = await threePeople();
  const { ws, sari, project, task } = all;
  await letIn(sari, project, 'edit');
  const secret = aProject(ws, { name: 'Secret' });
  await cmd(ws, 'project.create', secret);
  await cmd(ws, 'project.setAccess', { id: secret.id, access: 'private' });
  const [hidden, hidden2, other] = [aTask(secret.id), aTask(secret.id), aTask(project)];
  for (const t of [hidden, hidden2, other]) await cmd(ws, 'task.create', t);
  await cmd(ws, 'task.update', { id: task, patch: { deps: [hidden.id] } });
  return { ...all, hidden: hidden.id, hidden2: hidden2.id, other: other.id };
}
it("keeps a blocker this person can't see", async () => {
  const { ws, sari, task, hidden, other } = await hiddenBlocker();
  expect((await readTask(sari, task)).deps).toEqual([hidden]);
  expect((await cmd(sari, 'task.update', { id: task, patch: { deps: [hidden, other] } })).status).toBe(200);
  await cmd(sari, 'task.update', { id: task, patch: { deps: [] } });
  expect((await readTask(ws, task)).deps).toEqual([hidden]);
  await cmd(ws, 'task.update', { id: task, patch: { deps: [] } });
  expect((await readTask(ws, task)).deps).toEqual([]);
});
it("refuses a new blocker this person can't see", async () => {
  const { sari, task, hidden, hidden2 } = await hiddenBlocker();
  expect((await refused(sari, 'task.update', { id: task, patch: { deps: [hidden, hidden2] } }))[0]).toBe(404);
});

it('puts a project in a team of this workspace', async () => {
  const { ws, project } = await threePeople();
  await env.DB.prepare("insert into team (id, workspace_id, name, icon, color) values ('4b0f0a52-6d0b-4c3a-9f0e-3f3f6d1f0a11', ?, 'Growth', 'users', 'teal')")
    .bind(ws.id)
    .run();
  const team = '4b0f0a52-6d0b-4c3a-9f0e-3f3f6d1f0a11';
  await cmd(ws, 'project.update', { id: project, patch: { team } });
  expect((await projectOf(ws, project)).team).toBe(team);
  await cmd(ws, 'project.update', { id: project, patch: { team: null } });
  expect((await projectOf(ws, project)).team).toBe('');
  const p = aProject(ws, { team });
  await cmd(ws, 'project.create', p);
  expect((await projectOf(ws, p.id)).team).toBe(team);
  expect(await refused(ws, 'project.update', { id: project, patch: { team: uuid() } })).toEqual([
    404,
    'That team was deleted or you no longer have access to it.',
  ]);
});
