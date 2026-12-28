import { env } from 'cloudflare:workers';
import { afterEach, expect, it, vi } from 'vitest';
import { pruneChanges } from '../../worker/cleanup.js';
import { getDb, insertMany } from '../../worker/db/index.js';
import { file, task } from '../../worker/db/schema.js';
import worker from '../../worker/index.js';
import { purge } from '../../worker/purge.js';
import { aProject, aTask, cmd, everything, insertComment, insertNotification, insertProject, insertTask, withProject, withTask } from './data-helpers.js';
import { stored, upload } from './file-helpers.js';
import { api, count } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const NOW = Date.now();
const NONE = { files: 0, comments: 0, subtasks: 0, tasks: 0, projects: 0, workspaces: 0 };
afterEach(() => vi.restoreAllMocks());

const ok = async (...args) => expect((await cmd(...args)).status, args[1]).toBe(200);
const set = (table, id, column, value) => env.DB.prepare(`update ${table} set ${column} = ? where id = ?`).bind(value, id).run();
const idsIn = async table => (await env.DB.prepare(`select id from ${table} order by id`).all()).results.map(r => r.id);
const objects = async ws => (await env.FILES.list({ prefix: `${ws.id}/` })).objects.length;
const broken = { ...env, FILES: { delete: () => Promise.reject(new Error('R2 does not answer')) } };

/* One of everything that belongs to a project. */
async function fill(ws, project) {
  const [one, two, moved] = [aTask(project, { labels: ['bug'] }), aTask(project), aTask(project)];
  for (const t of [one, two, moved]) await ok(ws, 'task.create', t);
  await ok(ws, 'task.update', { id: two.id, patch: { deps: [one.id] } });
  await ok(ws, 'subtask.create', { id: crypto.randomUUID(), task: one.id, title: 'Part' });
  const commentId = await insertComment(ws, one.id);
  await ok(ws, 'comment.react', { id: commentId, emoji: '👍', on: true });
  await insertNotification(ws, { taskId: one.id, commentId });
  await insertNotification(ws, { projectId: project });
  await ok(ws, 'favorite.set', { kind: 'task', id: one.id, on: true });
  await ok(ws, 'favorite.set', { kind: 'project', id: project, on: true });
  await ok(ws, 'milestone.create', { id: crypto.randomUUID(), project, name: 'Launch', date: '2026-12-31' });
  await ok(ws, 'view.create', { id: crypto.randomUUID(), project, name: 'Mine', type: 'list', filters: [] });
  const files = [(await upload(ws, { project, task: one.id })).id, (await upload(ws, { project })).id];
  return { tasks: [one.id, two.id, moved.id], comment: commentId, files };
}

it('keeps what was deleted less than a week ago', async () => {
  const { ws, project } = await withProject();
  const [late, early] = [NOW - WEEK - 1, NOW - WEEK];
  const kept = [];
  for (const deletedAt of [late, early]) {
    const p = await insertProject(ws, { deletedAt });
    const t = await insertTask(ws, project, { deletedAt });
    const open = await insertTask(ws, project);
    const s = crypto.randomUUID();
    await ok(ws, 'subtask.create', { id: s, task: open, title: 'Part' });
    await set('subtask', s, 'deleted_at', deletedAt);
    const c = await insertComment(ws, open, { deletedAt });
    const { id: f } = await upload(ws, { project });
    await set('file', f, 'deleted_at', deletedAt);
    if (deletedAt === early) kept.push(p, t, s, c, f);
  }
  expect(await purge(env, NOW)).toEqual({ files: 1, comments: 1, subtasks: 1, tasks: 1, projects: 1, workspaces: 0 });
  const [p, t, s, c, f] = kept;
  expect(await idsIn('project')).toEqual([project, p].sort());
  expect(await idsIn('task')).toContain(t);
  expect([await idsIn('subtask'), await idsIn('comment'), await idsIn('file')]).toEqual([[s], [c], [f]]);
  expect([await count('task'), await objects(ws), await stored(ws, f)]).toEqual([3, 1, true]);
  expect(await purge(env, NOW)).toEqual(NONE);
});

it('keeps what is archived', async () => {
  const { ws, project, task: t } = await withTask();
  await upload(ws, { project, task: t });
  await set('task', t, 'archived_at', NOW - 100 * DAY);
  await set('project', project, 'archived_at', NOW - 100 * DAY);
  const before = await everything();
  expect(await purge(env, NOW)).toEqual(NONE);
  expect(await everything()).toEqual(before);
});

it('removes a project with everything in it', async () => {
  const { ws, project: next } = await withProject();
  const beside = await fill(ws, next);
  const before = await everything();
  const p = aProject(ws, { name: 'Old things' });
  await ok(ws, 'project.create', p);
  const gone = await fill(ws, p.id);
  // One that came from the other project, one that went there, and an upload that never finished.
  await ok(ws, 'task.move', { id: gone.tasks[2], project: next });
  await ok(ws, 'task.move', { id: beside.tasks[2], project: p.id });
  await set('file', gone.files[1], 'status', 'pending');
  await ok(ws, 'project.delete', { id: p.id });
  const later = NOW + WEEK + DAY;
  expect(await purge(env, later)).toEqual({ files: 2, comments: 1, subtasks: 1, tasks: 3, projects: 1, workspaces: 0 });
  await pruneChanges(env, later);
  const left = await everything();
  const text = JSON.stringify(left);
  for (const id of [p.id, gone.tasks[0], gone.tasks[1], beside.tasks[2], gone.comment, ...gone.files]) expect(text).not.toContain(id);
  // Next to it nothing changed, except for the two that moved.
  for (const table of ['comment', 'subtask', 'file', 'favorite', 'milestone', 'saved_view', 'task_label', 'task_dep', 'reaction', 'notification'])
    expect(left[table], table).toEqual(before[table]);
  expect(await idsIn('task')).toEqual([beside.tasks[0], beside.tasks[1], gone.tasks[2]].sort());
  expect(await objects(ws)).toBe(2);
});

it('removes a workspace and frees its address', async () => {
  const { ws, project } = await withProject();
  const { files } = await fill(ws, project);
  await set('workspace', ws.id, 'deleted_at', NOW - WEEK - 1);
  const again = () => api('/api/workspaces', { method: 'POST', body: { name: 'New', slug: ws.slug, color: '#5A67D8' }, cookie: ws.cookie });
  expect((await again()).status).toBe(409);
  expect(await purge(env, NOW)).toEqual({ files: 2, comments: 1, subtasks: 1, tasks: 3, projects: 1, workspaces: 1 });
  expect([await objects(ws), await stored(ws, files[0])]).toEqual([0, false]);
  expect(JSON.stringify(await everything())).not.toContain(ws.id);
  expect((await again()).status).toBe(201);
});

it('removes files that never finished', async () => {
  const { ws, project } = await withProject();
  const [old, fresh] = [await upload(ws, { project }), await upload(ws, { project })];
  for (const [{ id }, age] of [
    [old, DAY + 1],
    [fresh, DAY],
  ]) {
    await set('file', id, 'status', 'pending');
    await set('file', id, 'created_at', NOW - age);
  }
  expect(await purge(env, NOW)).toEqual({ ...NONE, files: 1 });
  expect([await idsIn('file'), await stored(ws, old.id), await stored(ws, fresh.id)]).toEqual([[fresh.id], false, true]);
});

it('keeps the row when the object could not be removed', async () => {
  const { ws, project, task: t } = await withTask();
  const { id } = await upload(ws, { project, task: t });
  await set('task', t, 'deleted_at', NOW - 8 * DAY);
  await expect(purge(broken, NOW)).rejects.toThrow('R2 does not answer');
  expect([await idsIn('file'), await idsIn('task'), await stored(ws, id)]).toEqual([[id], [t], true]);
  expect(await purge(env, NOW)).toEqual({ ...NONE, files: 1, tasks: 1 });
  expect(await stored(ws, id)).toBe(false);
});

it('goes on with the next workspace, and still reports the failure', async () => {
  const { ws, project } = await withProject();
  const { id } = await upload(ws, { project });
  await set('file', id, 'deleted_at', NOW - 8 * DAY);
  const others = [];
  for (const slug of ['a-other', 'z-other']) {
    const { json } = await api('/api/workspaces', { method: 'POST', body: { name: 'B', slug, color: '#5A67D8' }, cookie: ws.cookie });
    others.push(json.workspace.id);
    await set('workspace', json.workspace.id, 'deleted_at', NOW - 8 * DAY);
  }
  await expect(purge(broken, NOW)).rejects.toThrow();
  expect(await idsIn('workspace')).toEqual([ws.id]);
});

it('works through more than one round', async () => {
  const { ws, project } = await withProject();
  const db = getDb(env);
  const old = NOW - 8 * DAY;
  const many = Array.from({ length: 1200 }, (_, i) => i);
  const tasks = many.map(i => ({ id: `t${i}`, workspaceId: ws.id, projectId: project, key: `X-${i}`, title: 'T', position: i, deletedAt: old }));
  const files = many.map(i => ({ id: `f${i}`, workspaceId: ws.id, projectId: project, name: 'a', sizeBytes: 1, uploadedBy: ws.memberId, deletedAt: old }));
  await db.batch([...insertMany(db, task, tasks), ...insertMany(db, file, files)]);
  expect(await purge(env, NOW)).toEqual({ ...NONE, files: 1200, tasks: 1200 });
  expect([await count('task'), await count('file')]).toEqual([0, 0]);
});

it('never gives a number out again', async () => {
  const { ws, project, task: t } = await withTask();
  const other = aProject(ws, { name: 'Other' });
  await ok(ws, 'project.create', other);
  const last = aTask(project);
  await ok(ws, 'task.create', last);
  await ok(ws, 'task.move', { id: t, project: other.id });
  await set('task', last.id, 'deleted_at', NOW - 8 * DAY);
  expect((await purge(env, NOW)).tasks).toBe(1);
  const next = aTask(project);
  await ok(ws, 'task.create', next);
  const keyOf = async id => (await env.DB.prepare('select key from task where id = ?').bind(id).first()).key;
  expect(await keyOf(next.id)).toBe('WR-3');

  // Links to WR-1 still lead to the task that moved, so a new project doesn't get WR while it exists.
  await set('project', project, 'deleted_at', NOW - 8 * DAY);
  expect((await purge(env, NOW)).projects).toBe(1);
  const again = aProject(ws);
  await ok(ws, 'project.create', again);
  const { key } = await env.DB.prepare('select key from project where id = ?').bind(again.id).first();
  expect(key).not.toBe('WR');
});

it('runs every day, and logs numbers only', async () => {
  const { ws, project } = await withProject();
  const { id } = await upload(ws, { project, name: 'salary.pdf' });
  await set('file', id, 'deleted_at', Date.now() - 8 * DAY);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await worker.scheduled({}, env);
  expect(await count('file')).toBe(0);
  const said = JSON.stringify(log.mock.calls);
  expect(said).toContain('files');
  expect(said).not.toMatch(new RegExp(`salary|${id}|${ws.id}`));
});

it('takes nothing that came back at the same moment', async () => {
  const { ws, project } = await withProject();
  const [gone, late] = [await upload(ws, { project }), await upload(ws, { project })];
  await set('file', gone.id, 'deleted_at', NOW - 8 * DAY);
  await set('file', late.id, 'status', 'pending');
  await set('file', late.id, 'created_at', NOW - 2 * DAY);
  const answers = [];
  const slow = {
    ...env,
    FILES: {
      async delete(keys) {
        answers.push((await cmd(ws, 'file.restore', { id: gone.id })).status, (await upload(ws, { project, id: late.id })).status);
        return env.FILES.delete(keys);
      },
    },
  };
  await purge(slow, NOW);
  // Whoever is too late hears so, instead of losing it afterwards.
  expect(answers).toEqual([404, 404]);
  expect([await idsIn('file'), await objects(ws)]).toEqual([[], 0]);
});

it('finishes the next night, also for files that only just started to go', async () => {
  const { ws, project } = await withProject();
  const { id } = await upload(ws, { project });
  await set('file', id, 'deleted_at', NOW - 8 * DAY);
  await expect(purge(broken, NOW)).rejects.toThrow();
  expect((await cmd(ws, 'file.restore', { id })).status).toBe(404);
  expect(await purge(env, NOW)).toEqual({ ...NONE, files: 1 });
});

it('finds the notifications of a task without reading all of them', async () => {
  const { ws, project, task: t } = await withTask();
  const db = env.DB;
  await db
    .prepare(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < 2000)
       insert into notification (id, workspace_id, member_id, type, task_id, text) select 'n' || i, ?, ?, 'comment', ?, 'x' from n`,
    )
    .bind(ws.id, ws.memberId, t)
    .run();
  const other = await insertTask(ws, project);
  const c = await insertComment(ws, t);
  const p = await insertProject(ws);
  for (const [table, id] of [
    ['task', other],
    ['comment', c],
    ['project', p],
  ])
    expect((await db.prepare(`delete from ${table} where id = ?`).bind(id).run()).meta.rows_read, table).toBeLessThan(100);
});
