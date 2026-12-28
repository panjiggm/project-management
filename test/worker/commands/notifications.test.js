import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { api } from '../helpers.js';
import { aTask, bootstrap, cmd, everything, insertNotification, letIn, memberOf, refused, threePeople } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const inbox = async who => (await bootstrap(who)).json.notifications;
const brief = async who => (await inbox(who)).map(n => [n.type, n.text, n.task]);
const say = (task, values = {}) => ({ id: uuid(), task, text: 'Looks good', mentions: [], ...values });
const setPrefs = (who, body) => api('/api/me/notif-prefs', { method: 'PATCH', cookie: who.cookie, body });
const many = (project, n, values) => Array.from({ length: n }, () => aTask(project, values));

it('tells only the person who was picked', async () => {
  const { ws, sari, task } = await threePeople();
  const namesake = await memberOf(ws, 'dedi@mail.com', 'member', 'Sari');
  await cmd(ws, 'comment.create', say(task, { text: '@Sari please look', mentions: [namesake.memberId] }));
  expect(await inbox(namesake)).toMatchObject([
    { type: 'mention', by: ws.memberId, task, text: 'mentioned you in', snippet: '@Sari please look', read: false },
  ]);
  expect(await inbox(sari)).toEqual([]);
});

it('tells who made the task and who has it about a comment, once each', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  await letIn(ani, project, 'comment');
  await cmd(ws, 'task.update', { id: task, patch: { assignee: ani.memberId } });
  await env.DB.prepare('delete from notification').run();
  await cmd(sari, 'comment.create', say(task, { text: 'x'.repeat(5000), mentions: [ani.memberId] }));
  expect(await brief(ws)).toEqual([['comment', 'commented on', task]]);
  expect(await brief(ani)).toEqual([['mention', 'mentioned you in', task]]);
  expect((await inbox(ws))[0].snippet).toHaveLength(200);
  await cmd(sari, 'comment.create', say(task));
  expect((await brief(ani))[0]).toEqual(['comment', 'commented on', task]);
});

it('tells someone about a task they get', async () => {
  const { ws, sari, project, task } = await threePeople();
  const t = aTask(project, { assignee: sari.memberId });
  await cmd(ws, 'task.create', t);
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId, status: 'review' } });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  expect((await brief(sari)).sort()).toEqual(
    [
      ['assign', 'assigned you', t.id],
      ['assign', 'assigned you', task],
    ].sort(),
  );
});

it('says it once when someone gets more than five tasks', async () => {
  const { ws, sari, project } = await threePeople();
  const tasks = many(project, 6);
  for (const t of tasks) await cmd(ws, 'task.create', t);
  const give = (list, patch) => cmd(ws, 'task.bulkUpdate', { items: list.map(({ id }) => ({ id, patch })) });
  await give(tasks.slice(0, 5), { assignee: sari.memberId });
  expect(await inbox(sari)).toHaveLength(5);
  await give(tasks, { assignee: null });
  await env.DB.prepare('delete from notification').run();
  await give(tasks, { assignee: sari.memberId });
  expect(await brief(sari)).toEqual([['assign', 'assigned you 6 tasks', null]]);
  await give(tasks, { status: 'done' });
  expect((await brief(sari))[0]).toEqual(['update', 'updated 6 of your tasks', null]);
});

it('tells who has the task about a new status', async () => {
  const { ws, sari, task } = await threePeople();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  await env.DB.prepare('delete from notification').run();
  await cmd(ws, 'task.update', { id: task, patch: { status: 'review', title: 'New' } });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'review', priority: 'high' } });
  expect(await brief(sari)).toEqual([['update', 'moved to Review', task]]);
});

it('tells about copies, but not about the next one of a repeating task', async () => {
  const { ws, sari, project, task } = await threePeople();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId, recur: 'Weekly', due: '2026-12-30' } });
  await env.DB.prepare('delete from notification').run();
  await cmd(ws, 'task.update', { id: task, patch: { status: 'done' } });
  expect(await brief(sari)).toEqual([['update', 'moved to Done', task]]);
  await env.DB.prepare('delete from notification').run();
  const copy = uuid();
  await cmd(ws, 'task.duplicate', { id: task, newId: copy, subtaskIds: [] });
  expect(await brief(sari)).toEqual([['assign', 'assigned you', copy]]);
  await env.DB.prepare('delete from notification').run();
  await cmd(ws, 'project.addMember', { id: project, member: sari.memberId, perm: 'full' });
  await cmd(ws, 'project.duplicate', { id: project, newId: uuid(), start: '2026-12-26' });
  const told = await brief(sari);
  expect(told.length).toBeGreaterThan(0);
  expect(told.every(([type]) => type === 'assign')).toBe(true);
});

it('says nothing about your own actions', async () => {
  const { ws, project, task } = await threePeople();
  await cmd(ws, 'task.create', aTask(project, { assignee: ws.memberId }));
  await cmd(ws, 'task.update', { id: task, patch: { assignee: ws.memberId } });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'done' } });
  await cmd(ws, 'comment.create', say(task, { mentions: [ws.memberId] }));
  expect(await inbox(ws)).toEqual([]);
});

it('respects what someone turned off', async () => {
  const { ws, sari, task } = await threePeople();
  expect((await setPrefs(sari, { assign: false, status: false })).json).toEqual({ notifPrefs: { assign: false, status: false } });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'done' } });
  expect(await inbox(sari)).toEqual([]);
  await cmd(ws, 'comment.create', say(task));
  expect(await brief(sari)).toEqual([['comment', 'commented on', task]]);
  expect((await setPrefs(sari, { comment: false, status: true })).json.notifPrefs).toEqual({ assign: false, status: true, comment: false });
  await cmd(ws, 'comment.create', say(task));
  await cmd(ws, 'comment.create', say(task, { mentions: [sari.memberId] }));
  await cmd(ws, 'task.update', { id: task, patch: { status: 'todo' } });
  expect((await brief(sari)).map(n => n[0]).sort()).toEqual(['comment', 'mention', 'update']);
  expect((await setPrefs(sari, { mention: false })).status).toBe(200);
  await cmd(ws, 'comment.create', say(task, { mentions: [sari.memberId] }));
  expect(await inbox(sari)).toHaveLength(3);
  for (const wrong of [{ access: false }, { mention: 'no' }, []]) expect((await setPrefs(sari, wrong)).status).toBe(400);
});

it('marks as read and unread', async () => {
  const { ws, task } = await threePeople();
  const [a, b] = [await insertNotification(ws, { taskId: task }), await insertNotification(ws, { taskId: task })];
  const r = await cmd(ws, 'notification.setRead', { ids: [a, b], read: true });
  expect(r.json.changes).toMatchObject([{ entity: 'inbox', data: [{ read: true }, { read: true }] }]);
  await cmd(ws, 'notification.setRead', { ids: [a], read: false });
  expect((await inbox(ws)).map(n => [n.id, n.read])).toEqual([
    [b, true],
    [a, false],
  ]);
});

it('a notification that comes in meanwhile stays unread', async () => {
  const { ws, task } = await threePeople();
  const now = Date.now();
  const seen = await insertNotification(ws, { taskId: task, createdAt: now - 1000 });
  const late = await insertNotification(ws, { taskId: task, createdAt: now });
  await cmd(ws, 'notification.markAllRead', { until: now - 1000 });
  expect((await inbox(ws)).map(n => [n.id, n.read])).toEqual([
    [late, false],
    [seen, true],
  ]);
});

it("can't read or change someone else's notifications", async () => {
  const { ws, sari, task } = await threePeople();
  const [mine, hers] = [await insertNotification(ws, { taskId: task }), await insertNotification(sari, { taskId: task })];
  expect((await inbox(ws)).map(n => n.id)).toEqual([mine]);
  const before = await everything();
  expect((await refused(ws, 'notification.setRead', { ids: [mine, hers], read: true }))[0]).toBe(404);
  expect(await everything()).toEqual(before);
  await cmd(ws, 'notification.markAllRead', { until: Date.now() });
  expect((await inbox(sari))[0].read).toBe(false);
});
