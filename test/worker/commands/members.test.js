import { env } from 'cloudflare:workers';
import { beforeEach, expect, it } from 'vitest';
import { outbox } from '../../../worker/email/send.js';
import { hashToken } from '../../../worker/invites.js';
import { api } from '../helpers.js';
import { listen } from '../live-helpers.js';
import {
  aProject,
  aTask,
  bootstrap,
  cmd,
  everything,
  heard,
  insertNotification,
  letIn,
  projectOf,
  readTask,
  refused,
  threePeople,
  workspaceFor,
} from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const NO = [403, "You don't have permission to do that."];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const run = (sql, ...values) =>
  env.DB.prepare(sql)
    .bind(...values)
    .run();
const rowOf = id => env.DB.prepare('select * from member where id = ?').bind(id).first();
const people = async who => (await bootstrap(who)).json.members;
const invite = (email, more = {}) => ({ people: [{ id: uuid(), email }], role: 'member', ...more });
const tokenIn = mail => mail.text.match(/\/invite\/(\S+)/)[1];
beforeEach(() => void (outbox.length = 0));

it('sends one email per person, only after saving', async () => {
  const ws = await workspaceFor('budi@mail.com');
  outbox.length = 0;
  const ids = [uuid(), uuid()];
  const payload = {
    people: [
      { id: ids[0], email: ' Dewi@Mail.com ' },
      { id: ids[1], email: 'eko@mail.com' },
    ],
    role: 'admin',
  };
  const r = await cmd(ws, 'member.invite', payload, ids[0]);
  expect(r.status).toBe(200);
  await cmd(ws, 'member.invite', payload, ids[0]); // the same command again
  expect(outbox.map(m => m.to).sort()).toEqual(['dewi@mail.com', 'eko@mail.com']);
  expect(outbox[0]).toMatchObject({ subject: 'Budi invited you to Studio on Assist Projects' });
  expect(outbox[0].text).toContain(`${env.APP_URL}/invite/`);
  expect(outbox[0].text).toContain('7 days');
  expect((await people(ws)).slice(1)).toMatchObject([
    { id: ids[0], name: 'dewi', email: 'dewi@mail.com', role: 'admin', status: 'invited', inviteExpiresAt: expect.any(Number) },
    { id: ids[1], name: 'eko', email: 'eko@mail.com', role: 'admin', status: 'invited' },
  ]);
  expect((await people(ws))[1].inviteExpiresAt).toBeGreaterThan(Date.now() + 7 * DAY - MINUTE);
});

it('stores only a hash of the token', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const payload = invite('dewi@mail.com');
  const r = await cmd(ws, 'member.invite', payload);
  const token = tokenIn(outbox.at(-1));
  expect(token).toMatch(/^[\w-]{43}$/);
  const rows = JSON.stringify(await everything());
  expect(rows).toContain(await hashToken(token));
  expect(rows).not.toContain(token);
  expect(JSON.stringify(r.json)).not.toMatch(new RegExp(`${token}|${await hashToken(token)}`));
});

it('says which emails could not be sent', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const bindings = { APP_ENV: 'staging', EMAIL: { send: async ({ to }) => to.startsWith('eko') && Promise.reject(new Error('no')) } };
  const body = {
    id: uuid(),
    type: 'member.invite',
    payload: {
      people: [
        { id: uuid(), email: 'dewi@mail.com' },
        { id: uuid(), email: 'eko@mail.com' },
      ],
      role: 'member',
    },
  };
  const r = await api(`/api/w/${ws.slug}/commands`, { method: 'POST', cookie: ws.cookie, body, bindings });
  expect([r.status, r.json.reply]).toEqual([200, { unsent: ['eko@mail.com'] }]);
});

it('invites someone into a team and a project', async () => {
  const { ws, project } = await threePeople();
  const team = uuid();
  await run("insert into team (id, workspace_id, name, icon, color) values (?, ?, 'Growth', 'users', 'teal')", team, ws.id);
  const payload = invite('dewi@mail.com', { team, project, perm: 'edit' });
  await cmd(ws, 'member.invite', payload);
  const { id } = payload.people[0];
  expect((await people(ws)).find(m => m.id === id)).toMatchObject({ team, status: 'invited' });
  expect((await projectOf(ws, project)).perms).toMatchObject({ [id]: 'edit' });
  const guest = more => refused(ws, 'member.invite', invite('eko@mail.com', { role: 'guest', ...more }));
  expect(await guest({ project, perm: 'edit' })).toEqual([400, 'Guests can view and comment, but not edit.']);
  expect(await guest({ team })).toEqual([400, "Guests can't be in a team."]);
});

it('a member invites a guest to their own project', async () => {
  const { ws, sari, ani, project } = await threePeople();
  const own = aProject(sari, { name: 'Hers' });
  await cmd(sari, 'project.create', own);
  const guest = (project, more) => invite(`g${uuid()}@mail.com`, { role: 'guest', project, perm: 'comment', ...more });
  const first = guest(own.id);
  expect((await cmd(sari, 'member.invite', first)).status).toBe(200);
  expect(await refused(sari, 'member.invite', guest(project))).toEqual(NO);
  expect(await refused(sari, 'member.invite', guest(undefined))).toEqual(NO);
  for (const role of ['member', 'admin']) expect(await refused(sari, 'member.invite', guest(own.id, { role }))).toEqual(NO);
  expect((await refused(ws, 'member.invite', guest(own.id, { role: 'owner' })))[0]).toBe(400);
  await letIn(ani, own.id, 'full');
  expect(await refused(ani, 'member.invite', guest(own.id))).toEqual(NO);

  const again = { id: first.people[0].id };
  await run('update member set invite_expires_at = invite_expires_at - ? where id = ?', 2 * MINUTE, again.id);
  expect((await cmd(sari, 'member.resendInvite', again)).status).toBe(200);
  const other = invite('eko@mail.com');
  await cmd(ws, 'member.invite', other);
  expect(await refused(sari, 'member.resendInvite', { id: other.people[0].id })).toEqual(NO);
  await cmd(ws, 'member.invite', { ...guest(project) });
  await run('update workspace set perm_guests = 0');
  expect(await refused(sari, 'member.invite', guest(own.id))).toEqual(NO);
  expect(await refused(sari, 'member.resendInvite', again)).toEqual(NO);
  expect((await cmd(ws, 'member.invite', guest(own.id))).status).toBe(200);
});

it('names the address that is already here', async () => {
  const { ws } = await threePeople();
  await cmd(ws, 'member.invite', invite('dewi@mail.com'));
  expect(await refused(ws, 'member.invite', invite('SARI@mail.com'))).toEqual([400, 'sari@mail.com is already in this workspace.']);
  expect(await refused(ws, 'member.invite', invite('dewi@mail.com'))).toEqual([400, 'dewi@mail.com was already invited.']);
  expect(await refused(ws, 'member.invite', invite('not an address'))).toEqual([400, 'Enter a valid email address']);
  const twice = {
    people: [
      { id: uuid(), email: 'eko@mail.com' },
      { id: uuid(), email: 'Eko@mail.com' },
    ],
    role: 'member',
  };
  expect(await refused(ws, 'member.invite', twice)).toEqual([400, 'An email can only be in the list once.']);
});

it('stops after 50 invitations in a day, also when they are cancelled', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const many = n => ({ people: Array.from({ length: n }, () => ({ id: uuid(), email: `p${uuid()}@mail.com` })), role: 'member' });
  expect((await refused(ws, 'member.invite', many(21)))[0]).toBe(400);
  const first = many(20);
  for (const payload of [first, many(20), many(10)]) expect((await cmd(ws, 'member.invite', payload)).status).toBe(200);
  await cmd(ws, 'member.remove', { id: first.people[0].id });
  expect(await refused(ws, 'member.invite', many(1))).toEqual([400, "That's a lot of invitations. Try again tomorrow."]);
  await run('update invite_email set created_at = created_at - ?', DAY + MINUTE);
  expect((await cmd(ws, 'member.invite', many(1))).status).toBe(200);
});

const TOO_MANY = [400, "That's a lot of invitations. Try again tomorrow."];
const twenty = () => ({ people: Array.from({ length: 20 }, () => ({ id: uuid(), email: `p${uuid()}@mail.com` })), role: 'member' });
it('counts an invitation that is sent again', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const payload = twenty();
  await cmd(ws, 'member.invite', payload);
  const { id } = payload.people[0];
  const again = async () => {
    await run('update member set invite_expires_at = invite_expires_at - ? where id = ?', 2 * MINUTE, id);
    return cmd(ws, 'member.resendInvite', { id });
  };
  for (let i = 0; i < 30; i++) expect((await again()).status).toBe(200);
  const r = await again();
  expect([r.status, r.json.error.message]).toEqual(TOO_MANY);
  expect(outbox.filter(m => m.text.includes('/invite/'))).toHaveLength(50);
});

it('counts what someone sends from all their workspaces, also at the same moment', async () => {
  const first = await workspaceFor('budi@mail.com');
  const all = [first];
  for (const slug of ['kedua', 'ketiga', 'keempat']) {
    await api('/api/workspaces', { method: 'POST', cookie: first.cookie, body: { name: slug, slug, color: '#5A67D8' } });
    all.push({ ...first, slug });
  }
  await Promise.all(all.map(ws => cmd(ws, 'member.invite', twenty())));
  expect(outbox.filter(m => m.text.includes('/invite/')).length).toBeLessThanOrEqual(50);
  expect(await refused(all[3], 'member.invite', twenty())).toEqual(TOO_MANY);
});

it('sends an invitation again after a minute, with a new link', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const payload = invite('dewi@mail.com');
  await cmd(ws, 'member.invite', payload);
  const { id } = payload.people[0];
  expect(await refused(ws, 'member.resendInvite', { id })).toEqual([400, 'You just sent this one. Wait a minute and try again.']);
  await run('update member set invite_expires_at = invite_expires_at - ? where id = ?', 2 * MINUTE, id);
  const before = await rowOf(id);
  expect((await cmd(ws, 'member.resendInvite', { id })).status).toBe(200);
  const after = await rowOf(id);
  expect(after.invite_expires_at).toBeGreaterThan(before.invite_expires_at);
  expect(after.invite_token_hash).toBe(await hashToken(tokenIn(outbox.at(-1))));
  expect(after.invite_token_hash).not.toBe(before.invite_token_hash);
  expect((await refused(ws, 'member.resendInvite', { id: ws.memberId }))[0]).toBe(404);
});

it('changes a role, and tells that person to load everything', async () => {
  const { ws, sari, project } = await threePeople();
  const r = await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' });
  expect((await heard(sari, r.json.seq - 1)).changes).toEqual([{ op: 'resync' }]);
  expect((await projectOf(sari, project)).perm).toBe('full');
  expect((await people(ws)).find(m => m.id === sari.memberId).role).toBe('admin');
});

it('leaves the owner and yourself alone, and is only for admins', async () => {
  const { ws, sari, ani } = await threePeople();
  const both = id => [
    ['member.setRole', { id, role: 'member' }],
    ['member.remove', { id }],
  ];
  for (const who of [sari, ani]) for (const [type, payload] of both(who.memberId)) expect(await refused(who, type, payload)).toEqual(NO);
  for (const [type, payload] of both(ani.memberId)) expect(await refused(sari, type, payload)).toEqual(NO);
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' });
  for (const [type, payload] of both(ws.memberId)) expect(await refused(sari, type, payload)).toEqual([400, "The owner can't be changed or removed."]);
  for (const [type, payload] of both(sari.memberId)) expect(await refused(sari, type, payload)).toEqual([400, "You can't do this to yourself."]);
});

it('someone who leads a project has to hand it over before becoming a guest', async () => {
  const { ws, sari, project, task } = await threePeople();
  await cmd(ws, 'project.update', { id: project, patch: { lead: sari.memberId, name: 'Coffee' } });
  const guest = { id: sari.memberId, role: 'guest' };
  expect(await refused(ws, 'member.setRole', guest)).toEqual([400, 'Choose another lead for Coffee first.']);
  await cmd(sari, 'project.setAccess', { id: project, access: 'private' });
  await cmd(sari, 'project.removeMember', { id: project, member: ws.memberId });
  expect(await refused(ws, 'member.setRole', guest)).toEqual([400, 'Choose another lead for a private project first.']);
  await run('update project set lead_id = ?', ws.memberId);
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  await cmd(ws, 'member.setRole', guest);
  // Still in the project, so the task stays. The permission goes down to what a guest can have.
  expect((await readTask(ws, task)).assignee).toBe(sari.memberId);
  expect((await projectOf(ws, project)).perms[sari.memberId]).toBe('comment');
});

it('a new guest loses the tasks in projects they are not in', async () => {
  const { ws, sari, project, task } = await threePeople();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  await run('delete from project_member where member_id = ?', sari.memberId);
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'guest' });
  expect((await readTask(ws, task)).assignee).toBe(null);
  expect(await projectOf(sari, project)).toBeUndefined();
});

it('changes your own title and color', async () => {
  const { ws, ani } = await threePeople();
  await letIn(ani, (await bootstrap(ws)).json.projects[0].id, 'view');
  await cmd(ani, 'member.updateProfile', { patch: { title: ' Designer ', color: '#23918A' } });
  expect((await people(ws)).find(m => m.id === ani.memberId)).toMatchObject({ title: 'Designer', color: '#23918A' });
  await cmd(ani, 'member.updateProfile', { patch: { title: '' } });
  expect((await people(ws)).find(m => m.id === ani.memberId).title).toBe(null);
  expect((await refused(ani, 'member.updateProfile', { patch: { color: 'red;x' } }))[0]).toBe(400);
  expect((await refused(ani, 'member.updateProfile', { patch: { title: 'x'.repeat(81) } }))[0]).toBe(400);
});

it('a removed person loses everything and gets nothing back', async () => {
  const { ws, sari, project, task } = await threePeople();
  const own = aProject(sari, { name: 'Hers' });
  await cmd(sari, 'project.create', own);
  await cmd(sari, 'project.setAccess', { id: own.id, access: 'private' });
  await cmd(ws, 'task.update', { id: task, patch: { assignee: sari.memberId } });
  const [t, sub] = [aTask(own.id, { assignee: sari.memberId }), uuid()];
  await cmd(sari, 'task.create', t);
  await cmd(ws, 'subtask.create', { id: sub, task, title: 'Sub' });
  await cmd(ws, 'subtask.update', { id: sub, patch: { assignee: sari.memberId } });
  await cmd(sari, 'favorite.set', { kind: 'project', id: project, on: true });
  await insertNotification(sari, { projectId: project });

  const r = await cmd(ws, 'member.remove', { id: sari.memberId });
  expect(r.json.changes).toEqual([{ op: 'resync' }]); // Budi got a project
  expect((await bootstrap(sari)).status).toBe(404);
  expect(await projectOf(ws, own.id)).toMatchObject({ lead: ws.memberId, perm: 'full', members: [ws.memberId] });
  expect(await readTask(ws, task)).toMatchObject({ assignee: null, subtasks: [{ assignee: null }] });
  expect((await readTask(ws, t.id)).assignee).toBe(null);
  expect((await people(ws)).find(m => m.id === sari.memberId)).toEqual({ id: sari.memberId, name: 'Sari', color: null, status: 'removed' });
  const rows = await everything();
  for (const table of ['project_member', 'project_order', 'favorite', 'notification'])
    expect([table, rows[table].filter(x => x.member_id === sari.memberId)]).toEqual([table, []]);

  await run('update member set invite_expires_at = null');
  await cmd(ws, 'member.invite', invite('sari@mail.com'));
  expect(await rowOf(sari.memberId)).toMatchObject({ status: 'invited', user_id: null, team_id: null });
  expect(await projectOf(ws, project)).toMatchObject({ members: [ws.memberId] });
});

it('removes someone without a project without loading everything again', async () => {
  const { ws, sari } = await threePeople();
  const r = await cmd(ws, 'member.remove', { id: sari.memberId });
  expect(r.json.changes).toMatchObject([{ entity: 'people' }]);
  expect(await refused(ws, 'member.remove', { id: sari.memberId })).toEqual([404, 'That person was deleted or you no longer have access to it.']);
});

const live = async who => {
  const { default: worker } = await import('../../../worker/index.js');
  void worker;
  const { exports } = await import('cloudflare:workers');
  const headers = { upgrade: 'websocket', origin: env.APP_URL, cookie: who.cookie };
  return listen(await exports.default.fetch(new Request(`${env.APP_URL}/api/w/${who.slug}/live`, { headers })));
};
it('closes the connections of a removed person', async () => {
  const { ws, sari, ani } = await threePeople();
  const [mine, hers, his] = [await live(ws), await live(sari), await live(ani)];
  const r = await cmd(ws, 'member.remove', { id: sari.memberId });
  expect((await hers.closed).code).toBe(4401);
  await cmd(ws, 'member.setRole', { id: ani.memberId, role: 'member' });
  expect((await his.closed).code).toBe(4000);
  await expect.poll(() => mine.all('seq')).toEqual([r.json.seq, r.json.seq + 1]);
});

it('shows a new name to the others', async () => {
  const { ws, sari } = await threePeople();
  const { seq } = (await bootstrap(ws)).json;
  await api('/api/me/profile', { method: 'PATCH', cookie: sari.cookie, body: { name: 'Sari Dewi' } });
  const { changes } = await heard(ws, seq);
  expect(changes).toMatchObject([{ entity: 'people', by: sari.memberId }]);
  expect(changes[0].data.find(m => m.id === sari.memberId).name).toBe('Sari Dewi');
});

it('someone who is a guest for a while gets their permissions and team back', async () => {
  const { ws, sari, project } = await threePeople();
  const [team, gone] = [uuid(), uuid()];
  const other = aProject(ws, { name: 'Other' });
  await cmd(ws, 'project.create', other);
  for (const id of [project, other.id]) await cmd(ws, 'project.addMember', { id, member: sari.memberId, perm: 'full' });
  const role = r => cmd(ws, 'member.setRole', { id: sari.memberId, role: r });
  const now = async () => [
    (await people(ws)).find(m => m.id === sari.memberId).team,
    (await projectOf(ws, project)).perms[sari.memberId],
    (await projectOf(ws, other.id)).perms[sari.memberId],
  ];
  for (const [id, name] of [
    [team, 'Growth'],
    [gone, 'Gone'],
  ])
    await cmd(ws, 'team.create', { id, name, icon: 'users', color: 'teal', desc: '', members: id === team ? [sari.memberId] : [] });
  await role('guest');
  expect(await now()).toEqual(['', 'comment', 'comment']);
  // What was chosen while they were a guest counts.
  await cmd(ws, 'project.setPerm', { id: other.id, member: sari.memberId, perm: 'view' });
  const { seq } = (await bootstrap(ws)).json;
  await role('member');
  expect(await now()).toEqual([team, 'full', 'view']);
  expect((await heard(ws, seq)).changes.filter(c => c.entity === 'project').map(c => c.id)).toEqual([project]);

  await role('guest');
  await cmd(ws, 'team.delete', { id: team });
  await role('admin');
  expect((await now())[0]).toBe('');
});

it('someone who is invited again keeps their name', async () => {
  const { ws, sari } = await threePeople();
  await cmd(ws, 'member.remove', { id: sari.memberId });
  await run('update member set name = ? where id = ?', 'Sari Dewi', sari.memberId);
  await run('update member set invite_expires_at = null');
  outbox.length = 0;
  await cmd(ws, 'member.invite', invite('sari@mail.com'));
  expect((await people(ws)).find(m => m.id === sari.memberId)).toMatchObject({ name: 'Sari Dewi', status: 'invited' });
  expect(outbox[0].text).toContain('Sari Dewi');
});
