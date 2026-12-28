import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { aProject, aTask, bootstrap, cmd, readTask, withProject, withTask } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
async function withTwoProjects() {
  const { ws, project: web, task } = await withTask();
  const mob = aProject(ws, { name: 'Mobile App' });
  await cmd(ws, 'project.create', mob);
  return { ws, web, mob: mob.id, task };
}

it('gives a moved task its old number back when it returns', async () => {
  const { ws, web, mob, task } = await withTwoProjects();
  await cmd(ws, 'task.move', { id: task, project: mob });
  expect(await readTask(ws, task)).toMatchObject({ key: 'MA-1', oldKeys: ['WR-1'], project: mob });
  expect((await bootstrap(ws)).json.activity[0]).toMatchObject({ verb: 'moved', extra: 'to Mobile App' });
  await cmd(ws, 'task.create', aTask(web));
  await cmd(ws, 'task.move', { id: task, project: web });
  expect(await readTask(ws, task)).toMatchObject({ key: 'WR-1', oldKeys: ['MA-1'] });
  expect((await bootstrap(ws)).json.tasks.map(t => t.key).sort()).toEqual(['WR-1', 'WR-2']);
});

it('does nothing when a task moves to the project it is in', async () => {
  const { ws, web, task } = await withTwoProjects();
  const r = await cmd(ws, 'task.move', { id: task, project: web });
  expect([r.status, r.json.changes]).toEqual([200, []]);
});

it('gives a copy its own number, the subtask ids that were sent, and " (copy)" in the title', async () => {
  const { ws, project } = await withProject();
  const [first, t] = [aTask(project), aTask(project, { title: 'x'.repeat(250), labels: ['qa'], subtasks: [{ id: uuid(), title: 'Sub' }] })];
  await cmd(ws, 'task.create', first);
  await cmd(ws, 'task.create', { ...t, deps: [first.id] });
  await cmd(ws, 'favorite.set', { kind: 'task', id: t.id, on: true });
  const [newId, sub] = [uuid(), uuid()];
  expect((await cmd(ws, 'task.duplicate', { id: t.id, newId, subtaskIds: [] })).status).toBe(400);
  expect((await cmd(ws, 'task.duplicate', { id: t.id, newId, subtaskIds: [sub] })).status).toBe(200);
  expect(await readTask(ws, newId)).toMatchObject({
    key: 'WR-3',
    title: 'x'.repeat(243) + ' (copy)',
    labels: ['qa'],
    deps: [first.id],
    fav: false,
    subtasks: [{ id: sub, title: 'Sub', done: false }],
  });
});

it('hides a deleted task everywhere, and brings back its subtasks, labels and links', async () => {
  const { ws, project, task } = await withTask({ labels: ['qa'], subtasks: [{ id: uuid(), title: 'Sub' }] });
  const waiting = aTask(project, { deps: [task] });
  await cmd(ws, 'task.create', waiting);
  const before = await readTask(ws, task);
  const gone = await cmd(ws, 'task.delete', { ids: [task] });
  expect(gone.json.changes).toContainEqual({ entity: 'task', id: task, op: 'delete' });
  expect(gone.json.changes.find(c => c.id === waiting.id).data.deps).toEqual([]);
  expect(await readTask(ws, task)).toBeUndefined();
  const back = await cmd(ws, 'task.restore', { ids: [task] });
  expect(back.json.changes.find(c => c.id === waiting.id).data.deps).toEqual([task]);
  expect(await readTask(ws, task)).toEqual({ ...before, updated: expect.any(Number) });
});

it('archives a task and takes it out again', async () => {
  const { ws, task } = await withTask();
  await cmd(ws, 'task.archive', { ids: [task] });
  expect(await readTask(ws, task)).toMatchObject({ archived: true, archivedAt: expect.any(Number) });
  await cmd(ws, 'task.unarchive', { ids: [task] });
  expect(await readTask(ws, task)).toMatchObject({ archived: false, archivedAt: null });
  expect((await bootstrap(ws)).json.activity.map(a => a.verb)).toEqual(['restored', 'archived', 'created', 'created project']);
});

it('deletes 500 tasks in one command', async () => {
  const { ws, project } = await withProject();
  const ids = Array.from({ length: 500 }, uuid);
  await env.DB.prepare("insert into task (id, workspace_id, project_id, key, title, position) select value, ?, ?, 'BIG-' || key, 'T', key from json_each(?)")
    .bind(ws.id, project, JSON.stringify(ids))
    .run();
  expect((await cmd(ws, 'task.delete', { ids })).status).toBe(200);
  expect((await bootstrap(ws)).json.tasks).toEqual([]);
  expect((await cmd(ws, 'task.delete', { ids: [...ids, uuid()] })).status).toBe(400);
});
