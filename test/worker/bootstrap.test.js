import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { activity, favorite, milestone, projectMember, projectOrder, savedView, subtask, taskDep, taskKeyAlias, taskLabel } from '../../worker/db/schema.js';
import { api } from './helpers.js';
import { bootstrap, insertProject, insertTask, workspaceFor } from './data-helpers.js';

const BUDI = 'budi@mail.com';
const db = () => getDb(env);
const uuid = () => crypto.randomUUID();

it('returns nothing but the workspace when it is new', async () => {
  const ws = await workspaceFor(BUDI);
  const { status, json } = await bootstrap(ws);
  expect(status).toBe(200);
  expect(json).toMatchObject({ projects: [], tasks: [], savedViews: [], activity: [], projOrder: [], seq: 0 });
  expect(json.workspace).toMatchObject({ id: ws.id, slug: ws.slug, memberId: ws.memberId, role: 'owner' });
  expect(json.members).toEqual([
    { id: ws.memberId, name: 'Budi', email: BUDI, role: 'owner', title: null, color: null, tz: null, status: 'active', lastSeenAt: null },
  ]);
});

it('says when someone was last seen', async () => {
  const ws = await workspaceFor(BUDI);
  await env.DB.prepare('update member set last_seen_at = 1234').run();
  expect((await bootstrap(ws)).json.members[0].lastSeenAt).toBe(1234);
});

it('returns a project and a task in the shape the pages use', async () => {
  const ws = await workspaceFor(BUDI);
  const p = await insertProject(ws, { key: 'WEB', description: 'About' });
  const first = await insertTask(ws, p, { key: 'WEB-1' });
  const t = await insertTask(ws, p, { key: 'WEB-2', title: 'Two', assigneeId: ws.memberId, due: '2026-12-30', position: 2.5, archivedAt: 5 });
  const [m, v, s1, s2] = [uuid(), uuid(), uuid(), uuid()];
  const inWs = { workspaceId: ws.id };
  await db()
    .insert(milestone)
    .values({ id: m, ...inWs, projectId: p, name: 'Beta', date: '2026-12-20' });
  await db()
    .insert(savedView)
    .values({ id: v, ...inWs, projectId: p, name: 'Mine', type: 'list', filters: [{ f: 'status', op: 'is', v: ['todo'] }] });
  await db()
    .insert(taskLabel)
    .values([
      { taskId: t, label: 'qa', ...inWs },
      { taskId: t, label: 'bug', ...inWs },
    ]);
  await db()
    .insert(taskDep)
    .values({ taskId: t, dependsOnId: first, ...inWs });
  await db()
    .insert(taskKeyAlias)
    .values({ taskId: t, key: 'OLD-7', ...inWs });
  await db()
    .insert(subtask)
    .values([
      { id: s2, taskId: t, title: 'second', position: 2, ...inWs },
      { id: s1, taskId: t, title: 'first', position: 1, done: true, note: 'hm', ...inWs },
    ]);
  await db()
    .insert(favorite)
    .values([
      { memberId: ws.memberId, kind: 'task', targetId: t, ...inWs },
      { memberId: ws.memberId, kind: 'project', targetId: p, ...inWs },
    ]);
  const { json } = await bootstrap(ws);
  expect(json.projects).toEqual([
    {
      id: p,
      key: 'WEB',
      name: 'Website',
      icon: 'globe',
      color: 'blue',
      status: 'planning',
      team: '',
      lead: ws.memberId,
      start: '2026-12-01',
      due: '2026-12-31',
      fav: true,
      members: [ws.memberId],
      desc: 'About',
      milestones: [{ id: m, name: 'Beta', date: '2026-12-20' }],
      archived: false,
      archivedAt: null,
      access: 'workspace',
      perm: 'full',
      updatedAt: expect.any(Number),
    },
  ]);
  expect(json.tasks.find(x => x.id === t)).toEqual({
    id: t,
    key: 'WEB-2',
    oldKeys: ['OLD-7'],
    project: p,
    title: 'Two',
    status: 'todo',
    prevStatus: null,
    assignee: ws.memberId,
    priority: 'none',
    due: '2026-12-30',
    start: null,
    labels: ['qa', 'bug'],
    attachments: [],
    deps: [first],
    desc: '',
    estimate: null,
    created: expect.any(Number),
    updated: expect.any(Number),
    completedAt: null,
    order: 2.5,
    fav: true,
    recur: null,
    archived: true,
    archivedAt: 5,
    subtasks: [
      { id: s1, title: 'first', done: true, note: 'hm', assignee: null, due: null },
      { id: s2, title: 'second', done: false, note: '', assignee: null, due: null },
    ],
  });
  expect(json.savedViews).toEqual([{ id: v, project: p, name: 'Mine', type: 'list', filters: [{ f: 'status', op: 'is', v: ['todo'] }] }]);
  expect(json.projOrder).toEqual([p]);
});

it('leaves out deleted projects, their tasks, deleted tasks and deleted subtasks', async () => {
  const ws = await workspaceFor(BUDI);
  const gone = await insertProject(ws, { deletedAt: 1 });
  await insertTask(ws, gone);
  const p = await insertProject(ws);
  const deleted = await insertTask(ws, p, { deletedAt: 1 });
  const t = await insertTask(ws, p);
  await db().insert(subtask).values({ id: uuid(), workspaceId: ws.id, taskId: t, title: 'x', position: 1, deletedAt: 1 });
  await db().insert(taskDep).values({ taskId: t, dependsOnId: deleted, workspaceId: ws.id });
  const { json } = await bootstrap(ws);
  expect(json.projects.map(x => x.id)).toEqual([p]);
  expect(json.projOrder).toEqual([p]);
  expect(json.tasks).toMatchObject([{ id: t, subtasks: [], deps: [] }]);
});

it('leaves out a private project the person is not in', async () => {
  const ws = await workspaceFor(BUDI);
  const p = await insertProject(ws, { access: 'private', leadId: null });
  await insertTask(ws, p);
  await db().insert(savedView).values({ id: uuid(), workspaceId: ws.id, projectId: p, name: 'x', type: 'list', filters: [] });
  await db().insert(activity).values({ id: uuid(), workspaceId: ws.id, actorId: ws.memberId, verb: 'created project', projectId: p, createdAt: 1 });
  expect((await bootstrap(ws)).json.projects).toHaveLength(1);
  await db().delete(projectMember);
  expect((await bootstrap(ws)).json).toMatchObject({ projects: [], tasks: [], savedViews: [], activity: [], projOrder: [] });
});

it('sends the 200 newest activities, newest first', async () => {
  const ws = await workspaceFor(BUDI);
  const p = await insertProject(ws);
  const rows = Array.from({ length: 205 }, (_, i) =>
    db()
      .insert(activity)
      .values({ id: uuid(), workspaceId: ws.id, actorId: ws.memberId, verb: 'created', projectId: p, extra: `${i}`, createdAt: i }),
  );
  await db().batch(rows);
  const { json } = await bootstrap(ws);
  expect(json.activity).toHaveLength(200);
  expect(json.activity[0]).toEqual({ id: expect.any(String), by: ws.memberId, verb: 'created', task: null, project: p, at: 204, extra: '204' });
  expect(json.activity.at(-1).at).toBe(5);
});

it('puts projects without a place first, newest first, and then the ones someone sorted', async () => {
  const ws = await workspaceFor(BUDI);
  const [a, b, c, d] = [
    await insertProject(ws, { createdAt: 1 }),
    await insertProject(ws, { createdAt: 2 }),
    await insertProject(ws, { createdAt: 3 }),
    await insertProject(ws, { createdAt: 4 }),
  ];
  const place = (projectId, position) => ({ memberId: ws.memberId, workspaceId: ws.id, projectId, position });
  await db()
    .insert(projectOrder)
    .values([place(a, 1), place(b, 2)]);
  expect((await bootstrap(ws)).json.projOrder).toEqual([d, c, a, b]);
});

it('answers 404 for a workspace of someone else, the same as for one that does not exist', async () => {
  const ws = await workspaceFor(BUDI);
  const other = await workspaceFor('sari@mail.com');
  const [real, missing] = [await bootstrap(other, ws.slug), await bootstrap(other, 'tidak-ada')];
  expect(real.status).toBe(404);
  expect(missing.text).toBe(real.text);
  expect((await api(`/api/w/${ws.slug}/bootstrap`)).status).toBe(401);
});

it('returns 5,000 tasks with labels and subtasks in one call', async () => {
  const ws = await workspaceFor(BUDI);
  const p = await insertProject(ws);
  const series = 'with recursive n(i) as (select 1 union all select i + 1 from n where i < 5000)';
  const run = (sql, ...values) => env.DB.prepare(sql).bind(...values);
  await env.DB.batch([
    run(`insert into task (id, workspace_id, project_id, key, title, position) ${series} select 't' || i, ?, ?, 'BIG-' || i, 'Task ' || i, i from n`, ws.id, p),
    run(`insert into task_label (task_id, label, workspace_id) ${series} select 't' || i, 'bug', ? from n`, ws.id),
    run(`insert into subtask (id, task_id, title, position, workspace_id) ${series} select 's' || i, 't' || i, 'Sub', 1, ? from n`, ws.id),
  ]);
  const { json } = await bootstrap(ws);
  expect(json.tasks).toHaveLength(5000);
  expect(json.tasks.every(t => t.labels[0] === 'bug' && t.subtasks.length === 1)).toBe(true);
});
