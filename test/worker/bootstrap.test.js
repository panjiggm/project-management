import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import {
  activity,
  comment,
  favorite,
  milestone,
  projectMember,
  project,
  projectOrder,
  reaction,
  savedView,
  subtask,
  taskDep,
  taskKeyAlias,
  taskLabel,
  team,
} from '../../worker/db/schema.js';
import { api } from './helpers.js';
import { bootstrap, insertComment, insertNotification, insertProject, insertTask, letIn, memberOf, threePeople, workspaceFor } from './data-helpers.js';

const BUDI = 'budi@mail.com';
const db = () => getDb(env);
const uuid = () => crypto.randomUUID();

it('returns nothing but the workspace when it is new', async () => {
  const ws = await workspaceFor(BUDI);
  const { status, json } = await bootstrap(ws);
  expect(status).toBe(200);
  expect(json).toMatchObject({
    projects: [],
    tasks: [],
    savedViews: [],
    activity: [],
    projOrder: [],
    teams: [],
    comments: [],
    files: [],
    notifications: [],
    seq: 0,
  });
  expect(json.workspace).toMatchObject({ id: ws.id, slug: ws.slug, memberId: ws.memberId, role: 'owner', permCreate: true, permGuests: true });
  expect(json.members).toEqual([
    {
      id: ws.memberId,
      name: 'Budi',
      email: BUDI,
      role: 'owner',
      team: '',
      title: null,
      color: null,
      photo: null,
      tz: null,
      status: 'active',
      lastSeenAt: null,
      inviteExpiresAt: null,
    },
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
      perms: { [ws.memberId]: 'full' },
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
  const { json } = await bootstrap(ws);
  expect(json).toMatchObject({ tasks: [], savedViews: [], activity: [], projOrder: [] });
  expect(json.projects.map(p => p.locked)).toEqual([true]);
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

it('does not let a busy private project push out the activity someone may see', async () => {
  const { ws, sari, ani, project: open } = await threePeople();
  await letIn(ani, open, 'view');
  const hidden = await insertProject(ws, { key: 'HID', access: 'private' });
  const row = (projectId, createdAt) =>
    db().insert(activity).values({ id: uuid(), workspaceId: ws.id, actorId: ws.memberId, verb: 'created', projectId, createdAt });
  const later = Date.now() + 1000;
  await db().batch([row(open, later), ...Array.from({ length: 205 }, (_, i) => row(hidden, later + 1 + i))]);
  for (const who of [sari, ani]) expect((await bootstrap(who)).json.activity[0]).toMatchObject({ project: open, at: later });
  expect((await bootstrap(ws)).json.activity[0].project).toBe(hidden);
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

/* ---------- what each person gets ---------- */
const teamIn = async (ws, name) => {
  const id = uuid();
  await db().insert(team).values({ id, workspaceId: ws.id, name, icon: 'users', color: 'teal', description: 'All of us' });
  return id;
};
/* Budi's workspace with two projects. Sari is a guest in the first, and Ani works in the second. */
async function guestIn(perm = 'comment') {
  const ws = await workspaceFor(BUDI);
  const teamId = await teamIn(ws, 'Growth');
  const shared = await insertProject(ws, { name: 'Shared', teamId });
  const other = await insertProject(ws, { name: 'Other plan' });
  const hidden = await insertProject(ws, { name: 'Hidden plan', access: 'private' });
  const sari = await memberOf(ws, 'sari@mail.com', 'guest', 'Sari');
  const ani = await memberOf(ws, 'ani@mail.com', 'member', 'Ani');
  await env.DB.prepare("update member set title = 'Director', tz = 'Asia/Jakarta', last_seen_at = 1234, color = '#111111', team_id = ?").bind(teamId).run();
  await letIn(sari, shared, perm);
  await letIn(ani, other, 'edit');
  return { ws, sari, ani, shared, other, hidden };
}

it('a guest gets only names, colors and photos', async () => {
  const { ws, sari, shared } = await guestIn();
  await db().insert(activity).values({ id: uuid(), workspaceId: ws.id, actorId: ws.memberId, verb: 'changed roles', createdAt: 1 });
  const { json, text } = await bootstrap(sari);
  expect(json.members).toEqual([
    { id: ws.memberId, name: 'Budi', color: '#111111', photo: null, status: 'active' },
    expect.objectContaining({ id: sari.memberId, email: 'sari@mail.com', role: 'guest', title: 'Director' }),
  ]);
  expect(json).toMatchObject({ teams: [], activity: [], projOrder: [shared], projects: [{ id: shared, team: '', perm: 'comment' }] });
  for (const secret of [BUDI, 'ani@mail.com', 'Ani', 'Growth', 'Other plan', 'Hidden plan']) expect(text).not.toContain(secret);
  expect(text.match(/Director|Asia\/Jakarta|1234\b/g)).toHaveLength(3); // their own
});

it('a guest still sees who wrote an old comment, was given a task or reacted', async () => {
  const { ws, sari, ani, shared } = await guestIn();
  const names = async () => (await bootstrap(sari)).json.members.map(m => m.name).sort();
  expect(await names()).toEqual(['Budi', 'Sari']);
  const t = await insertTask(ws, shared);
  const c = await insertComment(ws, t);
  await db().insert(reaction).values({ commentId: c, memberId: ani.memberId, emoji: '👍', workspaceId: ws.id });
  expect(await names()).toEqual(['Ani', 'Budi', 'Sari']);
  await db().delete(reaction);
  await insertComment(ani, t);
  expect(await names()).toEqual(['Ani', 'Budi', 'Sari']);
  await db().delete(comment);
  await db().insert(subtask).values({ id: uuid(), workspaceId: ws.id, taskId: t, title: 'x', position: 1, assigneeId: ani.memberId });
  expect(await names()).toEqual(['Ani', 'Budi', 'Sari']);
  await env.DB.prepare('update task set deleted_at = 1').run();
  expect(await names()).toEqual(['Budi', 'Sari']);
});

it('shows a private project as locked', async () => {
  const { ws, ani, hidden } = await guestIn();
  await insertTask(ws, hidden, { title: 'Hidden task' });
  const { json, text } = await bootstrap(ani);
  const [{ key }] = await db().select().from(project).where(eq(project.id, hidden));
  expect(json.projects.find(p => p.id === hidden)).toEqual({
    id: hidden,
    key,
    name: 'Hidden plan',
    icon: 'globe',
    color: 'blue',
    lead: ws.memberId,
    locked: true,
  });
  expect(json.projOrder).not.toContain(hidden);
  expect(text).not.toContain('Hidden task');
  await env.DB.prepare('update project set archived_at = 1').run();
  expect((await bootstrap(ani)).text).not.toContain('Hidden plan');
});

it('keeps the name of someone who was removed', async () => {
  const { ws, ani } = await guestIn();
  await env.DB.prepare("update member set status = 'removed' where id = ?").bind(ani.memberId).run();
  const { json, text } = await bootstrap(ws);
  expect(json.members.find(m => m.id === ani.memberId)).toEqual({ id: ani.memberId, name: 'Ani', color: '#111111', status: 'removed' });
  expect(text).not.toContain('ani@mail.com');
});

it('returns teams, comments and notifications in the shape the pages use', async () => {
  const { ws, sari, shared } = await guestIn();
  const t = await insertTask(ws, shared);
  const c = await insertComment(sari, t, { body: '@Budi hi', mentions: [ws.memberId], createdAt: 5 });
  await db()
    .insert(reaction)
    .values(['👍', '🎉'].map(emoji => ({ commentId: c, memberId: ws.memberId, emoji, workspaceId: ws.id })));
  const notif = await insertNotification(ws, {
    type: 'mention',
    actorId: sari.memberId,
    taskId: t,
    commentId: c,
    text: 'mentioned you in',
    snippet: '@Budi hi',
  });
  const { json } = await bootstrap(ws);
  expect(json.teams).toEqual([{ id: expect.any(String), name: 'Growth', icon: 'users', color: 'teal', desc: 'All of us' }]);
  expect(json.comments).toEqual([
    { id: c, task: t, by: sari.memberId, at: 5, text: '@Budi hi', mentions: [ws.memberId], re: { '👍': [ws.memberId], '🎉': [ws.memberId] } },
  ]);
  expect(json.notifications).toEqual([
    {
      id: notif,
      type: 'mention',
      by: sari.memberId,
      task: t,
      project: shared,
      text: 'mentioned you in',
      snippet: '@Budi hi',
      at: expect.any(Number),
      read: false,
    },
  ]);
  expect((await bootstrap(sari)).json.notifications).toEqual([]);
});

it('hides comments and notifications with their project, task or comment', async () => {
  const { ws, ani, other } = await guestIn();
  const t = await insertTask(ws, other);
  const c = await insertComment(ws, t);
  await insertNotification(ani, { taskId: t });
  await insertNotification(ani, { taskId: t, commentId: c });
  const counts = async () => {
    const { comments, notifications } = (await bootstrap(ani)).json;
    return [comments.length, notifications.length];
  };
  const set = (sql, value) => env.DB.prepare(sql).bind(value).run();
  expect(await counts()).toEqual([1, 2]);
  await set('update comment set deleted_at = ?', 1);
  expect(await counts()).toEqual([0, 1]);
  await set('update comment set deleted_at = ?', null);
  await set('update task set deleted_at = ?', 1);
  expect(await counts()).toEqual([0, 0]);
  await set('update task set deleted_at = ?', null);
  await set("update project set access = 'private' where id = ?", other);
  expect(await counts()).toEqual([1, 2]);
  await db().delete(projectMember).where(eq(projectMember.memberId, ani.memberId));
  expect(await counts()).toEqual([0, 0]);
});

it('shows a request for access only to the lead', async () => {
  const { ws, ani, other } = await guestIn();
  await insertNotification(ws, { type: 'access', projectId: other, actorId: ani.memberId, text: 'asked for access to' });
  expect((await bootstrap(ws)).json.notifications).toMatchObject([{ type: 'access', project: other, task: null }]);
  await db().update(project).set({ leadId: ani.memberId }).where(eq(project.id, other));
  expect((await bootstrap(ws)).json.notifications).toEqual([]);
});

it('sends at most 100 notifications, newest first', async () => {
  const ws = await workspaceFor(BUDI);
  const p = await insertProject(ws);
  await env.DB.prepare(
    `with recursive n(i) as (select 1 union all select i + 1 from n where i < 105)
     insert into notification (id, workspace_id, member_id, type, project_id, text, created_at) select 'n' || i, ?, ?, 'assign', ?, 'x', i from n`,
  )
    .bind(ws.id, ws.memberId, p)
    .run();
  const { notifications } = (await bootstrap(ws)).json;
  expect([notifications.length, notifications[0].at, notifications.at(-1).at]).toEqual([100, 105, 6]);
});
