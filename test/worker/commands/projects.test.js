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
