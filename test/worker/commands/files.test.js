import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { LIMITS } from '../../../shared/limits.js';
import { aProject, aTask, bootstrap, cmd, heard, letIn, refused, threePeople, withTask } from '../data-helpers.js';
import { download, fileRow, stored, upload } from '../file-helpers.js';
import { api } from '../helpers.js';

const filesOf = async who => (await bootstrap(who)).json.files;
const copy = (who, id, newId = crypto.randomUUID()) =>
  api(`/api/w/${who.slug}/files/${id}/copy`, { method: 'POST', cookie: who.cookie, body: { id: newId } }).then(r => ({ ...r, id: newId }));

it('renames, attaches, detaches, deletes and brings back a file', async () => {
  const { ws, project, task } = await withTask();
  const { id, json } = await upload(ws, { project, name: 'plan.pdf', content: 'hello' });
  const shape = { id, project, task: null, name: 'plan.pdf', size: 5, by: ws.memberId, at: expect.any(Number) };
  expect(await filesOf(ws)).toEqual([shape]);
  expect((await heard(ws, json.seq - 1)).changes).toContainEqual({ entity: 'file', id, op: 'put', data: shape, by: ws.memberId });

  const step = async (type, payload) => (await cmd(ws, type, { id, ...payload })).json.changes.find(c => c.entity === 'file');
  expect((await step('file.rename', { name: ' a/b.pdf ' })).data.name).toBe('a-b.pdf');
  expect((await step('file.setTask', { task })).data.task).toBe(task);
  expect((await step('file.setTask', { task: null })).data.task).toBe(null);
  expect((await step('file.delete')).op).toBe('delete');
  expect([await filesOf(ws), (await download(ws, id)).status]).toEqual([[], 404]);
  expect((await cmd(ws, 'file.delete', { id })).status).toBe(404);
  expect((await step('file.restore')).data).toEqual({ ...shape, name: 'a-b.pdf' });
  expect((await download(ws, id)).text).toBe('hello');
  expect(await refused(ws, 'file.rename', { id, name: ' ' })).toEqual([400, 'Give the file a name']);
});

it('does not attach to a task in another project', async () => {
  const { ws, project } = await withTask();
  const other = aProject(ws, { name: 'Other' });
  const t = aTask(other.id);
  await cmd(ws, 'project.create', other);
  await cmd(ws, 'task.create', t);
  const { id } = await upload(ws, { project });
  expect((await refused(ws, 'file.setTask', { id, task: t.id }))[0]).toBe(404);
});

it('copies a file with its contents', async () => {
  const { ws, sari, project, task } = await threePeople();
  const { id } = await upload(ws, { project, task, name: 'plan.pdf', content: 'hello' });
  const made = await copy(ws, id);
  expect(made.status).toBe(200);
  expect((await copy(ws, id, made.id)).json).toEqual(made.json);
  expect((await filesOf(ws)).map(f => [f.name, f.task])).toEqual([
    ['plan.pdf', task],
    ['plan copy.pdf', task],
  ]);
  await cmd(ws, 'file.delete', { id });
  expect((await download(ws, made.id)).text).toBe('hello');
  expect((await copy(sari, made.id)).status).toBe(403);
  await env.DB.prepare('update file set size_bytes = ? where id = ?')
    .bind(LIMITS.workspaceFiles - 1, id)
    .run();
  expect((await copy(ws, made.id)).json.error.code).toBe('FULL');
});

it('moves files along with their task', async () => {
  const { ws, ani, project, task } = await threePeople();
  await letIn(ani, project, 'view');
  const [kept, gone] = [await upload(ws, { project, task }), await upload(ws, { project, task })];
  await cmd(ws, 'file.delete', { id: gone.id });
  const loose = await upload(ws, { project });
  const other = aProject(ws, { name: 'Other' });
  await cmd(ws, 'project.create', other);
  const { seq } = (await bootstrap(ws)).json;
  expect((await download(ani, kept.id)).status).toBe(200);
  await cmd(ws, 'task.move', { id: task, project: other.id });
  expect([(await fileRow(kept.id)).project_id, (await fileRow(gone.id)).project_id, (await fileRow(loose.id)).project_id]).toEqual([
    other.id,
    other.id,
    project,
  ]);
  expect((await download(ani, kept.id)).status).toBe(404);
  expect((await filesOf(ani)).map(f => f.id)).toEqual([loose.id]);
  expect((await heard(ani, seq)).changes).toContainEqual(expect.objectContaining({ entity: 'file', id: kept.id, op: 'delete' }));
  expect((await heard(ws, seq)).changes).toContainEqual(expect.objectContaining({ entity: 'file', id: kept.id, op: 'put' }));
});

it('hides files of a deleted task until it is back', async () => {
  const { ws, project, task } = await withTask();
  const { id } = await upload(ws, { project, task });
  const of = r => r.json.changes.filter(c => c.entity === 'file').map(c => [c.id, c.op]);
  expect(of(await cmd(ws, 'task.delete', { ids: [task] }))).toEqual([[id, 'delete']]);
  expect(await filesOf(ws)).toEqual([]);
  expect(of(await cmd(ws, 'task.restore', { ids: [task] }))).toEqual([[id, 'put']]);
});

it('tells a guest nothing about files in other projects', async () => {
  const { ws, ani, project, task } = await threePeople();
  const { seq } = (await bootstrap(ws)).json;
  const { id } = await upload(ws, { project, task, name: 'secret.pdf' });
  await cmd(ws, 'file.delete', { id });
  const { changes } = await heard(ani, seq);
  expect(changes.filter(c => c.entity !== 'people')).toEqual([]);
  expect((await bootstrap(ani)).text).not.toContain('secret');
});

it('does not copy files when a task or project is duplicated', async () => {
  const { ws, project, task } = await withTask();
  const { id } = await upload(ws, { project, task });
  await cmd(ws, 'task.duplicate', { id: task, newId: crypto.randomUUID(), subtaskIds: [] });
  await cmd(ws, 'project.duplicate', { id: project, newId: crypto.randomUUID(), start: '2026-12-26' });
  expect((await filesOf(ws)).map(f => f.id)).toEqual([id]);
  expect(await stored(ws, id)).toBe(true);
});
