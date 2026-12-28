import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { aProject, bootstrap, cmd, workspaceFor } from '../data-helpers.js';

const BUDI = 'budi@mail.com';
const run = (sql, ...values) =>
  env.DB.prepare(sql)
    .bind(...values)
    .run();

it('creates a project with its creator as a full member, on top of the list', async () => {
  const ws = await workspaceFor(BUDI);
  const first = aProject(ws, { name: 'Marketing' });
  await cmd(ws, 'project.create', first);
  const second = aProject(ws, { desc: 'New look' });
  expect((await cmd(ws, 'project.create', second)).status).toBe(200);
  const { json } = await bootstrap(ws);
  expect(json.projOrder).toEqual([second.id, first.id]);
  expect(json.projects.find(p => p.id === second.id)).toMatchObject({
    key: 'WR',
    name: 'Website Redesign',
    desc: 'New look',
    status: 'planning',
    start: '2026-12-26',
    due: '2027-01-25',
    lead: ws.memberId,
    members: [ws.memberId],
    perm: 'full',
    milestones: [],
  });
  expect(json.activity[0]).toMatchObject({ verb: 'created project', project: second.id, by: ws.memberId, task: null });
});

it('never repeats a key, not even one of a deleted project', async () => {
  const ws = await workspaceFor(BUDI);
  await cmd(ws, 'project.create', aProject(ws));
  await run('update project set deleted_at = 1');
  const r = await cmd(ws, 'project.create', aProject(ws));
  expect(r.json.changes.find(c => c.entity === 'project').data.key).toBe('WRX');
});

it('adds the starter tasks of a template', async () => {
  const ws = await workspaceFor(BUDI);
  const r = await cmd(ws, 'project.create', aProject(ws, { template: 'web' }));
  expect(r.json.changes.filter(c => c.entity === 'task')).toHaveLength(6);
  const { json } = await bootstrap(ws);
  const tasks = json.tasks.sort((a, b) => a.order - b.order);
  expect(tasks.map(t => t.key)).toEqual(['WR-1', 'WR-2', 'WR-3', 'WR-4', 'WR-5', 'WR-6']);
  expect(tasks[0]).toMatchObject({
    title: 'Sitemap & information architecture',
    status: 'todo',
    priority: 'high',
    assignee: ws.memberId,
    start: '2026-12-26',
    due: '2026-12-31',
  });
  expect(tasks[1]).toMatchObject({ status: 'backlog', priority: 'medium', assignee: null, start: '2026-12-31', due: '2027-01-05' });
});

it('lets members create projects only when the workspace allows it', async () => {
  const ws = await workspaceFor(BUDI);
  await run('update workspace set perm_create = 0');
  expect((await cmd(ws, 'project.create', aProject(ws))).status).toBe(200);
  await run("update member set role = 'member'");
  const r = await cmd(ws, 'project.create', aProject(ws, { name: 'Two' }));
  expect([r.status, r.json.error.code]).toEqual([403, 'FORBIDDEN']);
  await run('update workspace set perm_create = 1');
  expect((await cmd(ws, 'project.create', aProject(ws, { name: 'Two' }))).status).toBe(200);
  await run("update member set role = 'guest'");
  expect((await cmd(ws, 'project.create', aProject(ws, { name: 'Three' }))).status).toBe(403);
});

it.each([
  [{ name: ' ' }],
  [{ name: 'x'.repeat(81) }],
  [{ desc: 'x'.repeat(2001) }],
  [{ due: '2026-02-30' }],
  [{ due: 'soon' }],
  [{ color: '"><b>' }],
  [{ icon: 'nope' }],
  [{ template: 'nope' }],
  [{ id: 'p1' }],
])('refuses a project with %j', async values => {
  const ws = await workspaceFor(BUDI);
  const r = await cmd(ws, 'project.create', aProject(ws, values));
  expect([r.status, r.json.error.code]).toEqual([400, 'INVALID']);
});

/* A project that exists, with everything a page can show about it. */
async function withProject(values) {
  const ws = await workspaceFor(BUDI);
  const p = aProject(ws, values);
  await cmd(ws, 'project.create', p);
  return { ws, p };
}
const read = async (ws, id) => (await bootstrap(ws)).json.projects.find(p => p.id === id);

it('changes only what is in the patch', async () => {
  const { ws, p } = await withProject();
  const before = await read(ws, p.id);
  const r = await cmd(ws, 'project.update', { id: p.id, patch: { status: 'active', name: ' New name ' } });
  expect(r.status).toBe(200);
  expect(await read(ws, p.id)).toEqual({ ...before, status: 'active', name: 'New name', updatedAt: expect.any(Number) });
});

it.each([[{ due: '2026-02-30' }], [{ color: 'red' }], [{ icon: '<b>' }], [{ status: 'nope' }], [{ key: 'X' }], [{}]])('refuses the patch %j', async patch => {
  const { ws, p } = await withProject();
  expect((await cmd(ws, 'project.update', { id: p.id, patch })).status).toBe(400);
});

it('notes a new status in the activity, and nothing when it stays the same', async () => {
  const { ws, p } = await withProject();
  const status = value => cmd(ws, 'project.update', { id: p.id, patch: { status: value } });
  await status('active');
  await status('active');
  const { activity } = (await bootstrap(ws)).json;
  expect(activity.filter(a => a.verb === 'changed status of project')).toEqual([
    expect.objectContaining({ project: p.id, task: null, extra: expect.stringMatching(/^to /) }),
  ]);
});

it('lets only people with full access change a project', async () => {
  const { ws, p } = await withProject();
  await run("update member set role = 'member'");
  await run('update project set lead_id = null');
  await run("update project_member set perm = 'edit'");
  const r = await cmd(ws, 'project.update', { id: p.id, patch: { status: 'active' } });
  expect([r.status, r.json.error.code]).toEqual([403, 'FORBIDDEN']);
});

it('copies a project with its open tasks', async () => {
  const { ws, p } = await withProject({ template: 'design' });
  const { tasks } = (await bootstrap(ws)).json;
  const [a, b, c] = tasks.sort((x, y) => x.order - y.order);
  await run("update task set status = 'done', completed_at = 5 where id = ?", a.id);
  await run('update task set archived_at = 5 where id = ?', c.id);
  await run('insert into task_dep (task_id, depends_on_id, workspace_id) values (?, ?, ?), (?, ?, ?)', b.id, a.id, ws.id, b.id, c.id, ws.id);
  await run("insert into task_label (task_id, label, workspace_id) values (?, 'qa', ?)", b.id, ws.id);
  await run("insert into subtask (id, task_id, workspace_id, title, position, done) values ('s1', ?, ?, 'Sub', 1, 1)", b.id, ws.id);
  await run("insert into milestone (id, project_id, workspace_id, name, date) values ('m1', ?, ?, 'Beta', '2026-12-30')", p.id, ws.id);
  const newId = crypto.randomUUID();
  const r = await cmd(ws, 'project.duplicate', { id: p.id, newId, start: '2026-12-28' });
  expect(r.json.changes).toEqual([{ op: 'resync' }]);

  const { json } = await bootstrap(ws);
  expect(json.projOrder[0]).toBe(newId);
  expect(json.projects.find(x => x.id === newId)).toMatchObject({
    name: 'Website Redesign copy',
    key: 'WRC',
    status: 'planning',
    start: '2026-12-28',
    milestones: [],
  });
  const copies = json.tasks.filter(t => t.project === newId).sort((x, y) => x.order - y.order);
  expect(copies.map(t => t.key)).toEqual(['WRC-1', 'WRC-2', 'WRC-3', 'WRC-4']);
  expect(copies[0]).toMatchObject({ title: a.title, status: 'todo', completedAt: null });
  expect(copies[1]).toMatchObject({ deps: [copies[0].id], labels: ['qa'], subtasks: [{ title: 'Sub', done: true }] });
  expect(copies[1].subtasks[0].id).not.toBe('s1');
  expect(json.tasks.filter(t => t.project === p.id)).toHaveLength(5);
});

it('gives the copy of the longest name a name that fits', async () => {
  const { ws, p } = await withProject({ name: 'x'.repeat(80) });
  const newId = crypto.randomUUID();
  expect((await cmd(ws, 'project.duplicate', { id: p.id, newId, start: '2026-12-28' })).status).toBe(200);
  expect((await read(ws, newId)).name).toBe('x'.repeat(75) + ' copy');
});

it('archives, deletes and brings back a project with everything in it', async () => {
  const { ws, p } = await withProject({ template: 'design' });
  const stable = json => ({ ...json, seq: 0, projects: json.projects.map(x => ({ ...x, updatedAt: 0 })) });
  const before = stable((await bootstrap(ws)).json);
  await cmd(ws, 'project.archive', { id: p.id });
  expect(await read(ws, p.id)).toMatchObject({ archived: true, archivedAt: expect.any(Number) });
  await cmd(ws, 'project.unarchive', { id: p.id });

  const gone = await cmd(ws, 'project.delete', { id: p.id });
  expect(gone.json.changes).toContainEqual({ entity: 'project', id: p.id, op: 'delete' });
  expect((await bootstrap(ws)).json).toMatchObject({ projects: [], tasks: [], projOrder: [] });
  expect((await cmd(ws, 'project.update', { id: p.id, patch: { status: 'active' } })).status).toBe(404);

  const back = await cmd(ws, 'project.restore', { id: p.id });
  expect(back.json.changes).toEqual([{ op: 'resync' }]);
  expect(stable((await bootstrap(ws)).json)).toEqual(before);
});

it('sorts the sidebar', async () => {
  const { ws, p } = await withProject();
  const second = aProject(ws, { name: 'Two' });
  await cmd(ws, 'project.create', second);
  const r = await cmd(ws, 'project.reorder', { order: [p.id, second.id] });
  expect(r.json.changes).toEqual([{ entity: 'order', id: ws.memberId, op: 'put', data: [p.id, second.id] }]);
  expect((await bootstrap(ws)).json.projOrder).toEqual([p.id, second.id]);
  expect((await cmd(ws, 'project.reorder', { order: [p.id, crypto.randomUUID()] })).status).toBe(404);
  expect((await cmd(ws, 'project.reorder', { order: [p.id, p.id] })).status).toBe(400);
  expect((await bootstrap(ws)).json.projOrder).toEqual([p.id, second.id]);
});
