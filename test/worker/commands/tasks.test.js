import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { textHash } from '../../../shared/text-hash.js';
import { aTask, bootstrap, cmd, letIn, memberOf, readTask, withProject, withTask } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const update = (ws, id, patch) => cmd(ws, 'task.update', { id, patch });
const verbs = async ws => (await bootstrap(ws)).json.activity.map(a => [a.verb, a.extra]);

it('creates a task with everything the form can send', async () => {
  const { ws, project } = await withProject();
  const other = aTask(project);
  await cmd(ws, 'task.create', other);
  const [s1, s2] = [uuid(), uuid()];
  const values = {
    title: ' Home page ',
    desc: '<p>Hi</p>',
    status: 'progress',
    assignee: ws.memberId,
    priority: 'high',
    due: '2026-12-31',
    start: '2026-12-28',
    labels: ['qa', 'bug'],
    deps: [other.id],
    estimate: '2d',
    recur: 'Weekly',
  };
  const t = aTask(project, {
    ...values,
    subtasks: [
      { id: s1, title: 'One' },
      { id: s2, title: 'Two' },
    ],
  });
  const r = await cmd(ws, 'task.create', t);
  expect(r.status).toBe(200);
  const expected = {
    ...values,
    id: t.id,
    project,
    key: 'WR-2',
    title: 'Home page',
    order: 2,
    completedAt: null,
    subtasks: [
      { id: s1, title: 'One', done: false },
      { id: s2, title: 'Two', done: false },
    ],
  };
  expect(r.json.changes.find(c => c.id === t.id).data).toMatchObject(expected);
  expect(await readTask(ws, t.id)).toMatchObject(expected);
  expect((await verbs(ws))[0]).toEqual(['created', '']);
});

it('never gives two tasks the same number', async () => {
  const { ws, project } = await withProject();
  await Promise.all(Array.from({ length: 4 }, () => cmd(ws, 'task.create', aTask(project))));
  const { json } = await bootstrap(ws);
  expect(json.tasks.map(t => t.key).sort()).toEqual(['WR-1', 'WR-2', 'WR-3', 'WR-4']);
});

it('cleans the description', async () => {
  const { ws, task } = await withTask({ desc: '<p onclick="x()">a</p><script>b</script>' });
  expect((await readTask(ws, task)).desc).toBe('<p>a</p>');
  await update(ws, task, { desc: '<img src=x onerror=alert(1)><p>c</p>' });
  expect((await readTask(ws, task)).desc).toBe('<p>c</p>');
});

it('keeps the columns that are not in the patch', async () => {
  const { ws, task } = await withTask({ labels: ['qa'], desc: '<p>x</p>' });
  const before = await readTask(ws, task);
  await Promise.all([update(ws, task, { status: 'review' }), update(ws, task, { due: '2026-12-31' })]);
  expect(await readTask(ws, task)).toEqual({ ...before, status: 'review', due: '2026-12-31', updated: expect.any(Number) });
});

it('sets completedAt and prevStatus when done, and clears completedAt when reopened', async () => {
  const { ws, task } = await withTask({ status: 'review' });
  await update(ws, task, { status: 'done' });
  expect(await readTask(ws, task)).toMatchObject({ status: 'done', prevStatus: 'review', completedAt: expect.any(Number) });
  await update(ws, task, { status: 'todo' });
  expect(await readTask(ws, task)).toMatchObject({ status: 'todo', completedAt: null });
});

it('writes one activity for every changed field and none for the same value', async () => {
  const { ws, task } = await withTask({ priority: 'low' });
  await update(ws, task, { priority: 'low', status: 'todo', labels: [] });
  expect(await verbs(ws)).toHaveLength(2);
  await update(ws, task, { priority: 'high', assignee: ws.memberId, status: 'todo', labels: ['qa'] });
  expect((await verbs(ws)).slice(0, 3).sort()).toEqual([
    ['assigned', 'to Budi'],
    ['changed priority of', 'to High'],
    ['updated labels on', ''],
  ]);
});

it('schedules the next one only once when a repeating task is reopened and completed again', async () => {
  const { ws, task } = await withTask({ recur: 'Weekly', due: '2026-12-28' });
  await update(ws, task, { status: 'done' });
  await update(ws, task, { status: 'todo' });
  await update(ws, task, { status: 'done' });
  const { json } = await bootstrap(ws);
  expect(json.tasks).toHaveLength(2);
  expect(json.tasks.find(t => t.id !== task)).toMatchObject({ key: 'WR-2', status: 'todo', due: '2027-01-04', start: '2027-01-04', recur: 'Weekly' });
});

it('schedules a new one when the next one was deleted', async () => {
  const { ws, task } = await withTask({ recur: 'Weekly', due: '2026-12-28' });
  await update(ws, task, { status: 'done' });
  await env.DB.prepare('update task set deleted_at = 1 where id != ?').bind(task).run();
  await update(ws, task, { status: 'todo' });
  await update(ws, task, { status: 'done' });
  expect((await bootstrap(ws)).json.tasks.map(t => t.key).sort()).toEqual(['WR-1', 'WR-3']);
});

it('gives the next task the labels, and unchecked subtasks with new ids', async () => {
  const sub = uuid();
  const { ws, task } = await withTask({ recur: 'Daily', due: '2026-12-28', labels: ['qa'], subtasks: [{ id: sub, title: 'Check' }] });
  await env.DB.prepare('update subtask set done = 1').run();
  await update(ws, task, { status: 'done' });
  const next = (await bootstrap(ws)).json.tasks.find(t => t.id !== task);
  expect(next).toMatchObject({ labels: ['qa'], completedAt: null, prevStatus: null, subtasks: [{ title: 'Check', done: false }] });
  expect(next.subtasks[0].id).not.toBe(sub);
});

it.each([
  ['a title of 251 characters', { title: 'x'.repeat(251) }],
  ['an empty title', { title: ' ' }],
  ['a description over 100,000 characters', { desc: 'x'.repeat(100_001) }],
  ['an unknown label', { labels: ['nope'] }],
  ['the same label twice', { labels: ['qa', 'qa'] }],
  ['an unknown status', { status: 'nope' }],
  ['an unknown estimate', { estimate: '99y' }],
  ['a date that does not exist', { due: '2026-02-30' }],
  ['a place that is not a number', { order: '1' }],
])('refuses %s', async (_, patch) => {
  const { ws, project, task } = await withTask();
  for (const r of [await update(ws, task, patch), await cmd(ws, 'task.create', aTask(project, patch))])
    expect([r.status, r.json.error.code]).toEqual([400, 'INVALID']);
});

it('refuses a task that waits for itself, 501 items and the same task twice', async () => {
  const { ws, task } = await withTask();
  expect((await update(ws, task, { deps: [task] })).status).toBe(400);
  const bulk = ids => cmd(ws, 'task.bulkUpdate', { items: ids.map(id => ({ id, patch: { status: 'done' } })) });
  expect((await bulk(Array.from({ length: 501 }, uuid))).status).toBe(400);
  expect((await bulk([task, task])).status).toBe(400);
});

it('answers 404 for a deleted task', async () => {
  const { ws, task } = await withTask();
  await env.DB.prepare('update task set deleted_at = 1').run();
  const r = await update(ws, task, { status: 'done' });
  expect([r.status, r.json.error.message]).toEqual([404, 'That task was deleted or you no longer have access to it.']);
});

it('lets people who may only comment change nothing', async () => {
  const { ws, project, task } = await withTask();
  await env.DB.prepare("update member set role = 'member'").run();
  await env.DB.prepare('update project set lead_id = null').run();
  await env.DB.prepare("update project_member set perm = 'comment'").run();
  expect((await update(ws, task, { status: 'done' })).status).toBe(403);
  expect((await cmd(ws, 'task.create', aTask(project))).status).toBe(403);
});

async function manyTasks(ws, project, n) {
  const series = `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${n})`;
  const id = "printf('00000000-0000-4000-8000-%012d', i)";
  await env.DB.prepare(`insert into task (id, workspace_id, project_id, key, title, position) ${series} select ${id}, ?, ?, 'BIG-' || i, 'T' || i, i from n`)
    .bind(ws.id, project)
    .run();
  return Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
}

it('updates 500 tasks in one command, each with its own values', async () => {
  const { ws, project } = await withProject();
  const ids = await manyTasks(ws, project, 500);
  const items = ids.map((id, i) => ({ id, patch: { status: 'done', labels: ['qa'], priority: i % 2 ? 'high' : 'low' } }));
  const r = await cmd(ws, 'task.bulkUpdate', { items });
  expect(r.status).toBe(200);
  const { tasks } = (await bootstrap(ws)).json;
  expect(tasks.every(t => t.status === 'done' && t.labels[0] === 'qa')).toBe(true);
  expect(tasks.filter(t => t.priority === 'high')).toHaveLength(250);
});

it('spaces a column out again when two cards get too close', async () => {
  const { ws, project } = await withProject();
  const [a, b, c, elsewhere] = await manyTasks(ws, project, 4);
  await update(ws, elsewhere, { status: 'done' });
  const r = await update(ws, c, { order: 1.0000001 });
  const { tasks } = (await bootstrap(ws)).json;
  const place = id => tasks.find(t => t.id === id).order;
  expect([a, c, b].map(place)).toEqual([1, 2, 3]);
  expect(place(elsewhere)).toBe(4);
  // The first card stayed where it was.
  expect(
    r.json.changes
      .filter(x => x.entity === 'task')
      .map(x => x.id)
      .sort(),
  ).toEqual([b, c]);
});

/* Two people who both write in the description of one task. */
async function twoWriters() {
  const { ws, project, task } = await withTask();
  const sari = await memberOf(ws, 'sari@mail.com');
  await letIn(sari, project, 'edit');
  const write = async (who, desc, base) =>
    (await cmd(who, 'task.update', { id: task, patch: { desc }, ...(base !== undefined && { base: textHash(base) }) })).json;
  return { ws, sari, task, write };
}
it('tells who wrote the description that was replaced', async () => {
  const { ws, sari, task, write } = await twoWriters();
  await write(ws, '<p>Mine</p>');
  const { reply } = await write(sari, '<p>Hers</p>', '');
  expect(reply).toEqual({ replaced: { id: task, by: ws.memberId, desc: '<p>Mine</p>' } });
  expect((await readTask(ws, task)).desc).toBe('<p>Hers</p>');
});
it('says nothing when the newest text was known', async () => {
  const { ws, sari, write } = await twoWriters();
  await write(ws, '<p>Mine</p>');
  expect((await write(sari, '<p>Hers</p>', '<p>Mine</p>')).reply).toBeUndefined();
});
it('says nothing about your own text', async () => {
  const { sari, write } = await twoWriters();
  await write(sari, '<p>One</p>', '');
  expect((await write(sari, '<p>Two</p>', '')).reply).toBeUndefined();
});
it('says nothing when only the title changed, or when both wrote the same', async () => {
  const { ws, sari, task, write } = await twoWriters();
  await cmd(ws, 'task.update', { id: task, patch: { title: 'New' } });
  expect((await write(sari, '<p>Hers</p>', '')).reply).toBeUndefined();
  expect((await write(ws, '<p>Hers</p>', '')).reply).toBeUndefined();
});
