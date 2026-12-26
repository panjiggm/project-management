import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { bootstrap, cmd, heard, letIn, projectOf, readTask, refused, threePeople } from '../data-helpers.js';

const NO = "You don't have permission to do that.";
const GONE = 'That project was deleted or you no longer have access to it.';
const RESYNC = [{ op: 'resync' }];

it('adds someone, changes what they may do, and takes them out', async () => {
  const { ws, ani, project: id } = await threePeople();
  const member = ani.memberId;
  const added = await cmd(ws, 'project.addMember', { id, member, perm: 'view' });
  expect(added.json.changes.find(c => c.entity === 'project').data).toMatchObject({
    members: [ws.memberId, member],
    perms: { [ws.memberId]: 'full', [member]: 'view' },
  });
  expect(await projectOf(ani, id)).toMatchObject({ perm: 'view' });
  expect((await heard(ani, added.json.seq - 1)).changes).toEqual(RESYNC);

  const changed = await cmd(ws, 'project.setPerm', { id, member, perm: 'comment' });
  expect((await heard(ani, changed.json.seq - 1)).changes[0]).toMatchObject({ entity: 'project', data: { perm: 'comment' } });

  const out = await cmd(ws, 'project.removeMember', { id, member });
  expect(out.json.changes.find(c => c.entity === 'project').data.members).toEqual([ws.memberId]);
  expect(await projectOf(ani, id)).toBeUndefined();
  expect((await heard(ani, out.json.seq - 1)).changes).toEqual(RESYNC);
});

it('only people with full access share a project', async () => {
  const { ws, sari, ani, project: id } = await threePeople();
  await letIn(sari, id, 'edit');
  const member = ani.memberId;
  const all = [
    ['project.addMember', { id, member, perm: 'view' }],
    ['project.setPerm', { id, member: sari.memberId, perm: 'full' }],
    ['project.removeMember', { id, member: ws.memberId }],
    ['project.setAccess', { id, access: 'private' }],
  ];
  for (const [type, payload] of all) expect([type, await refused(sari, type, payload)]).toEqual([type, [403, NO]]);
  for (const [type, payload] of all) expect([type, await refused(ani, type, payload)]).toEqual([type, [404, GONE]]);
});

it('keeps the lead, and never lets a guest edit', async () => {
  const { ws, ani, sari, project: id } = await threePeople();
  const LEAD = [400, 'Choose another lead first.'];
  expect(await refused(ws, 'project.setPerm', { id, member: ws.memberId, perm: 'view' })).toEqual(LEAD);
  expect(await refused(ws, 'project.removeMember', { id, member: ws.memberId })).toEqual(LEAD);
  const GUEST = [400, 'Guests can view and comment, but not edit.'];
  expect(await refused(ws, 'project.addMember', { id, member: ani.memberId, perm: 'edit' })).toEqual(GUEST);
  await letIn(ani, id, 'view');
  expect(await refused(ws, 'project.setPerm', { id, member: ani.memberId, perm: 'full' })).toEqual(GUEST);
  expect((await refused(ws, 'project.setPerm', { id, member: sari.memberId, perm: 'view' }))[0]).toBe(404);
});

it('adds someone who has not accepted their invitation, but does not let them lead', async () => {
  const { ws, sari, project: id } = await threePeople();
  await env.DB.prepare("update member set status = 'invited', user_id = null where id = ?").bind(sari.memberId).run();
  expect((await cmd(ws, 'project.addMember', { id, member: sari.memberId, perm: 'edit' })).status).toBe(200);
  expect((await refused(ws, 'project.update', { id, patch: { lead: sari.memberId } }))[0]).toBe(404);
});

it('making a project private keeps the one who did it inside', async () => {
  const { ws, sari, project: id } = await threePeople();
  await cmd(ws, 'project.update', { id, patch: { lead: sari.memberId } });
  await env.DB.prepare('delete from project_member where member_id = ?').bind(ws.memberId).run();
  const r = await cmd(ws, 'project.setAccess', { id, access: 'private' });
  expect(r.json.changes).toEqual(RESYNC);
  expect(await projectOf(ws, id)).toMatchObject({ perm: 'full', access: 'private' });
  expect((await heard(sari, r.json.seq - 1)).changes).toEqual(RESYNC);
});

it('tells how many tasks lost their assignee', async () => {
  const { ws, sari, project: id, task } = await threePeople();
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  const r = await cmd(ws, 'project.setAccess', { id, access: 'private' });
  expect(r.json.reply).toEqual({ released: 1 });
  expect((await readTask(ws, task)).assignee).toBe(null);
  expect((await cmd(ws, 'project.setAccess', { id, access: 'workspace' })).json.reply).toBeUndefined();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  await cmd(ws, 'project.addMember', { id, member: sari.memberId, perm: 'edit' });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  expect((await cmd(ws, 'project.removeMember', { id, member: sari.memberId })).json.reply).toEqual({ released: 1 });
});

it('locks a private project for others, and opens it again', async () => {
  const { ws, sari, ani, project: id } = await threePeople();
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  expect(await projectOf(sari, id)).toMatchObject({ locked: true });
  expect((await bootstrap(sari)).json.tasks).toEqual([]);
  expect(await projectOf(ani, id)).toBeUndefined();
  await cmd(ws, 'project.setAccess', { id, access: 'workspace' });
  expect(await projectOf(sari, id)).toMatchObject({ perm: 'comment' });
});

it('tells a new lead to load everything', async () => {
  const { ws, sari, project: id } = await threePeople();
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  const r = await cmd(ws, 'project.update', { id, patch: { lead: sari.memberId } });
  expect((await heard(sari, r.json.seq - 1)).changes).toEqual(RESYNC);
  expect(await projectOf(sari, id)).toMatchObject({ perm: 'full' });
});

it('asks for access once', async () => {
  const { ws, sari, ani, project: id } = await threePeople();
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  const r = await cmd(sari, 'project.requestAccess', { id });
  expect(r).toMatchObject({ status: 200, json: { changes: [] } });
  const inbox = async () => (await bootstrap(ws)).json.notifications;
  expect(await inbox()).toMatchObject([{ type: 'access', by: sari.memberId, project: id, text: 'asked for access to', read: false }]);
  expect((await heard(ws, r.json.seq - 1)).changes).toMatchObject([{ entity: 'inbox', data: [{ type: 'access' }] }]);
  await cmd(sari, 'project.requestAccess', { id });
  expect(await inbox()).toHaveLength(1);
  await env.DB.prepare('update notification set read_at = 1').run();
  await cmd(sari, 'project.requestAccess', { id });
  expect(await inbox()).toHaveLength(2);
  expect(await refused(ani, 'project.requestAccess', { id })).toEqual([404, GONE]);
});

it('has nothing to ask for when the project is open or archived', async () => {
  const { ws, sari, project: id } = await threePeople();
  expect((await cmd(sari, 'project.requestAccess', { id })).status).toBe(200);
  expect((await bootstrap(ws)).json.notifications).toEqual([]);
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  await cmd(ws, 'project.archive', { id });
  expect(await refused(sari, 'project.requestAccess', { id })).toEqual([404, GONE]);
});

it('clears tasks of people who lose access', async () => {
  const { ws, sari, ani, project: id, task } = await threePeople();
  await cmd(ws, 'project.addMember', { id, member: ani.memberId, perm: 'comment' });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: ani.memberId } });
  const old = crypto.randomUUID();
  await cmd(ws, 'task.create', { id: old, project: id, title: 'Old', assignee: ani.memberId });
  await cmd(ws, 'task.archive', { ids: [old] });
  const [kept, sub] = [crypto.randomUUID(), crypto.randomUUID()];
  await cmd(ws, 'task.create', { id: kept, project: id, title: 'Kept', assignee: sari.memberId, subtasks: [{ id: sub, title: 'Hers' }] });
  await cmd(ws, 'subtask.update', { id: sub, patch: { assignee: ani.memberId } });
  await cmd(ws, 'project.removeMember', { id, member: ani.memberId });
  expect([(await readTask(ws, task)).assignee, (await readTask(ws, old)).assignee]).toEqual([null, null]);
  expect(await readTask(ws, kept)).toMatchObject({ assignee: sari.memberId, subtasks: [{ assignee: null }] });

  // Sari can still open a project of the workspace, but not a private one.
  await cmd(ws, 'project.removeMember', { id, member: sari.memberId });
  expect((await readTask(ws, kept)).assignee).toBe(sari.memberId);
  await cmd(ws, 'project.setAccess', { id, access: 'private' });
  expect((await readTask(ws, kept)).assignee).toBe(null);
});
