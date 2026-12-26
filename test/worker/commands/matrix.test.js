import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb, insertMany } from '../../../worker/db/index.js';
import { file, member, project, projectMember, task } from '../../../worker/db/schema.js';
import { aProject, bootstrap, cmd, everything, memberOf, workspaceFor } from '../data-helpers.js';

/* Section 8 of the design, written out by hand. Nothing here is calculated with the code it checks. */
const PERMS = [null, 'view', 'comment', 'edit', 'full'];
const LEVELS = {
  //                 own permission: none       view       comment    edit       full
  lead: { workspace: ['full', 'full', 'full', 'full', 'full'], private: ['full', 'full', 'full', 'full', 'full'] },
  owner: { workspace: ['full', 'full', 'full', 'full', 'full'], private: [null, 'view', 'comment', 'edit', 'full'] },
  admin: { workspace: ['full', 'full', 'full', 'full', 'full'], private: [null, 'view', 'comment', 'edit', 'full'] },
  member: { workspace: ['comment', 'view', 'comment', 'edit', 'full'], private: [null, 'view', 'comment', 'edit', 'full'] },
  guest: { workspace: [null, 'view', 'comment', 'comment', 'comment'], private: [null, 'view', 'comment', 'comment', 'comment'] },
};
/* What each level may do, with one command for each. */
const STATUS = {
  //            view comment edit (files) full
  none: [404, 404, 404, 404, 404, 404, 404, 404],
  view: [200, 403, 403, 403, 403, 403, 403, 403],
  comment: [200, 200, 403, 403, 403, 403, 403, 403],
  edit: [200, 200, 200, 200, 200, 200, 200, 403],
  full: [200, 200, 200, 200, 200, 200, 200, 200],
};
const uuid = () => crypto.randomUUID();
const actions = ({ id, taskId, fileId, deletedFileId }) => [
  ['favorite.set', { kind: 'project', id, on: true }],
  ['comment.create', { id: uuid(), task: taskId, text: 'Hi', mentions: [] }],
  ['task.update', { id: taskId, patch: { priority: 'high' } }],
  ['file.rename', { id: fileId, name: 'New.pdf' }],
  ['file.setTask', { id: fileId, task: null }],
  ['file.delete', { id: fileId }],
  ['file.restore', { id: deletedFileId }],
  ['project.update', { id, patch: { status: 'active' } }],
];

/* One person for each role in the same workspace. */
async function everyRole() {
  const owner = await workspaceFor('budi@mail.com');
  const [admin, person, guest] = await Promise.all([
    memberOf(owner, 'sari@mail.com', 'admin', 'Sari'),
    memberOf(owner, 'ani@mail.com', 'member', 'Ani'),
    memberOf(owner, 'dedi@mail.com', 'guest', 'Dedi'),
  ]);
  return { owner, admin, member: person, guest };
}

it('every level allows exactly what the design says', { timeout: 60_000 }, async () => {
  const people = await everyRole();
  const { id: workspaceId } = people.owner;
  const db = getDb(env);
  const other = uuid(); // leads the projects that the person doesn't lead
  await db.insert(member).values({ id: other, workspaceId, email: 'other@mail.com', name: 'Other', role: 'member', status: 'active' });

  const cases = [];
  for (const role of ['owner', 'admin', 'member', 'guest'])
    for (const leads of [false, true])
      for (const access of ['workspace', 'private'])
        PERMS.forEach((perm, i) =>
          cases.push({
            role,
            leads,
            access,
            perm,
            id: uuid(),
            taskId: uuid(),
            fileId: uuid(),
            deletedFileId: uuid(),
            level: LEVELS[leads ? 'lead' : role][access][i],
            who: people[role],
          }),
        );
  expect(cases).toHaveLength(80);
  const base = { workspaceId, icon: 'globe', color: 'blue', start: '2026-12-01', due: '2026-12-31' };
  const projects = cases.map((c, i) => ({ ...base, id: c.id, key: `P${i}`, name: `Project ${i}`, access: c.access, leadId: c.leads ? c.who.memberId : other }));
  const tasks = cases.map((c, i) => ({ id: c.taskId, workspaceId, projectId: c.id, key: `P${i}-1`, title: 'A task', position: i, createdBy: other }));
  const places = cases.filter(c => c.perm).map(c => ({ projectId: c.id, memberId: c.who.memberId, workspaceId, perm: c.perm }));
  const files = cases.flatMap(c => {
    const row = { workspaceId, projectId: c.id, taskId: c.taskId, name: 'a.pdf', sizeBytes: 1, uploadedBy: other, status: 'ready', deletedAt: null };
    return [
      { ...row, id: c.fileId },
      { ...row, id: c.deletedFileId, deletedAt: 1 },
    ];
  });
  const rows = [
    [project, projects],
    [projectMember, places],
    [task, tasks],
    [file, files],
  ];
  await db.batch(rows.flatMap(([table, list]) => insertMany(db, table, list)));

  // What they get to see.
  for (const [role, who] of Object.entries(people)) {
    const { json } = await bootstrap(who);
    for (const c of cases.filter(c => c.role === role)) {
      const { id, level, taskId, fileId } = c;
      const p = json.projects.find(p => p.id === id);
      const seen = [p?.perm ?? null, p?.locked ?? false, json.tasks.some(t => t.id === taskId), json.files.some(f => f.id === fileId)];
      expect([describeCase(c), ...seen]).toEqual([describeCase(c), level, !level && role !== 'guest', Boolean(level), Boolean(level)]);
    }
  }

  // What they may do: first everything that is refused, which changes nothing.
  const attempts = cases.flatMap(c => actions(c).map(([type, payload], i) => ({ c, type, payload, status: STATUS[c.level ?? 'none'][i] })));
  const run = async list => {
    for (const { c, type, payload, status } of list)
      expect([describeCase(c), type, (await cmd(c.who, type, payload)).status]).toEqual([describeCase(c), type, status]);
  };
  const before = await everything();
  await run(attempts.filter(a => a.status !== 200));
  expect(await everything()).toEqual(before);
  await run(attempts.filter(a => a.status === 200));
});
const describeCase = ({ role, leads, access, perm }) => `${role}${leads ? ' (lead)' : ''}, ${access}, ${perm ?? 'no permission'}`;

it('every workspace action allows exactly the roles in the design', { timeout: 60_000 }, async () => {
  const people = await everyRole();
  const { owner } = people;
  const roles = Object.keys(people);
  const extra = uuid(); // whom the admins change and remove
  await getDb(env).insert(member).values({ id: extra, workspaceId: owner.id, email: 'other@mail.com', name: 'Other', role: 'member', status: 'active' });
  const own = {};
  for (const role of roles) {
    own[role] = uuid();
    const leadId = people[role].memberId;
    const row = { ...aProject(owner), id: own[role], workspaceId: owner.id, key: role.toUpperCase(), leadId };
    await getDb(env).insert(project).values(row);
  }
  const invite = values => ({ people: [{ id: uuid(), email: `p${uuid()}@mail.com` }], ...values });
  /* make(role) → [type, payload], and the answer for the owner, an admin, a member and a guest. */
  const check = async (name, make, expected) => {
    const got = [];
    for (const role of roles) {
      const before = await everything();
      const { status } = await cmd(people[role], ...make(role));
      got.push(status);
      if (status !== 200) expect([name, role, await everything()]).toEqual([name, role, before]);
    }
    expect([name, ...got]).toEqual([name, ...expected]);
  };
  const setting = patch => cmd(owner, 'workspace.update', { patch });

  const create = role => ['project.create', aProject(people[role], { name: `New ${role}`, ...(role === 'guest' && { lead: owner.memberId }) })];
  await check('create a project', create, [200, 200, 200, 403]);
  await setting({ permCreate: false });
  await check('create a project, only for admins', create, [200, 200, 403, 403]);

  for (const role of ['admin', 'member']) await check(`invite: ${role}`, () => ['member.invite', invite({ role })], [200, 200, 403, 403]);
  const guest = role => ['member.invite', invite({ role: 'guest', project: own[role], perm: 'comment' })];
  await check('invite a guest to an own project', guest, [200, 200, 200, 403]);
  await setting({ permGuests: false });
  await check('invite a guest, only for admins', guest, [200, 200, 403, 403]);

  const admins = [200, 200, 403, 403];
  const next = { owner: 'admin', admin: 'member', member: 'admin', guest: 'admin' };
  await check('change a role', role => ['member.setRole', { id: extra, role: next[role] }], admins);
  const team = Object.fromEntries(roles.map(role => [role, uuid()]));
  const fields = role => ({ id: team[role], name: `Team ${role}`, desc: '', icon: 'users', color: 'teal', members: [] });
  await check('create a team', role => ['team.create', fields(role)], admins);
  const teamOf = role => (role === 'admin' ? team.admin : team.owner);
  await check('change a team', role => ['team.update', { id: teamOf(role), patch: { desc: role } }], admins);
  await check('delete a team', role => ['team.delete', { id: role === 'owner' ? team.owner : team.admin }], [200, 200, 403, 403]);
  await check('change the settings', role => ['workspace.update', { patch: { name: `Studio ${role}` } }], admins);
  await check('change the owner', () => ['member.setRole', { id: owner.memberId, role: 'member' }], [400, 400, 403, 403]);
  await check('remove the owner', () => ['member.remove', { id: owner.memberId }], [400, 400, 403, 403]);
  await check('remove a member', () => ['member.remove', { id: extra }], [200, 404, 403, 403]);

  const { name } = (await bootstrap(owner)).json.workspace;
  for (const role of ['admin', 'member', 'guest']) expect((await cmd(people[role], 'workspace.delete', { name })).status).toBe(403);
  expect((await cmd(owner, 'workspace.delete', { name })).status).toBe(200);
});
