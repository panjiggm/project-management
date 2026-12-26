import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb } from '../../../worker/db/index.js';
import { file as files, team as teams } from '../../../worker/db/schema.js';
import { COMMANDS } from '../../../worker/commands/index.js';
import { aProject, aTask, bootstrap, cmd, everything, insertComment, insertNotification, workspaceFor } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();

/* For every command: one payload for each id in it, with that id taken from someone else's workspace. */
const CASES = {
  'project.create': (mine, theirs) => [{ ...aProject(mine), lead: theirs.memberId }],
  'project.update': (mine, theirs) => [
    { id: theirs.project, patch: { status: 'active' } },
    { id: mine.project, patch: { lead: theirs.memberId } },
    { id: mine.project, patch: { team: theirs.team } },
  ],
  'member.invite': (mine, theirs) => {
    const people = () => [{ id: uuid(), email: `x${uuid()}@mail.com` }];
    return [
      { people: people(), role: 'member', team: theirs.team },
      { people: people(), role: 'member', project: theirs.project, perm: 'view' },
    ];
  },
  'member.resendInvite': (_, theirs) => [{ id: theirs.memberId }],
  'member.setRole': (_, theirs) => [{ id: theirs.memberId, role: 'admin' }],
  'member.updateProfile': () => [],
  'member.remove': (_, theirs) => [{ id: theirs.memberId }],
  'team.create': (_, theirs) => [{ id: uuid(), name: 'x', desc: '', icon: 'users', color: 'teal', members: [theirs.memberId] }],
  'team.update': (mine, theirs) => [
    { id: theirs.team, patch: { name: 'x' } },
    { id: mine.team, patch: { members: [theirs.memberId] } },
  ],
  'team.delete': (_, theirs) => [{ id: theirs.team }],
  'workspace.update': () => [],
  'workspace.delete': () => [],
  'project.addMember': (mine, theirs) => [
    { id: theirs.project, member: mine.memberId, perm: 'view' },
    { id: mine.project, member: theirs.memberId, perm: 'view' },
  ],
  'project.setPerm': (mine, theirs) => [
    { id: theirs.project, member: theirs.memberId, perm: 'view' },
    { id: mine.project, member: theirs.memberId, perm: 'view' },
  ],
  'project.removeMember': (mine, theirs) => [
    { id: theirs.project, member: theirs.memberId },
    { id: mine.project, member: theirs.memberId },
  ],
  'project.setAccess': (_, theirs) => [{ id: theirs.project, access: 'private' }],
  'project.requestAccess': (_, theirs) => [{ id: theirs.project }],
  'project.duplicate': (_, theirs) => [{ id: theirs.project, newId: uuid(), start: '2026-12-26' }],
  'project.archive': (_, theirs) => [{ id: theirs.project }],
  'project.unarchive': (_, theirs) => [{ id: theirs.project }],
  'project.delete': (_, theirs) => [{ id: theirs.project }],
  'project.restore': (_, theirs) => [{ id: theirs.deletedProject }],
  'project.reorder': (mine, theirs) => [{ order: [mine.project, theirs.project] }],
  'milestone.create': (_, theirs) => [{ id: uuid(), project: theirs.project, name: 'x', date: '2026-12-30' }],
  'milestone.update': (_, theirs) => [{ id: theirs.milestone, patch: { name: 'x' } }],
  'milestone.delete': (_, theirs) => [{ id: theirs.milestone }],
  'view.create': (_, theirs) => [{ id: uuid(), project: theirs.project, name: 'x', type: 'list', filters: [] }],
  'view.rename': (_, theirs) => [{ id: theirs.view, name: 'x' }],
  'view.delete': (_, theirs) => [{ id: theirs.view }],
  'favorite.set': (_, theirs) => [
    { kind: 'project', id: theirs.project, on: true },
    { kind: 'task', id: theirs.task, on: true },
  ],
  'task.create': (mine, theirs) => [aTask(theirs.project), aTask(mine.project, { assignee: theirs.memberId }), aTask(mine.project, { deps: [theirs.task] })],
  'task.update': (mine, theirs) => [
    { id: theirs.task, patch: { status: 'done' } },
    { id: mine.task, patch: { assignee: theirs.memberId } },
    { id: mine.task, patch: { deps: [theirs.task] } },
  ],
  'task.bulkUpdate': (mine, theirs) => [{ items: [mine.task, theirs.task].map(id => ({ id, patch: { status: 'done' } })) }],
  'task.move': (mine, theirs) => [
    { id: theirs.task, project: mine.project },
    { id: mine.task, project: theirs.project },
  ],
  'task.duplicate': (_, theirs) => [{ id: theirs.task, newId: uuid(), subtaskIds: [uuid()] }],
  'task.archive': (mine, theirs) => [{ ids: [mine.task, theirs.task] }],
  'task.unarchive': (mine, theirs) => [{ ids: [mine.task, theirs.task] }],
  'task.delete': (mine, theirs) => [{ ids: [mine.task, theirs.task] }],
  'task.restore': (mine, theirs) => [{ ids: [mine.deletedTask, theirs.deletedTask] }],
  'comment.create': (_, theirs) => [{ id: uuid(), task: theirs.task, text: 'x', mentions: [] }],
  'comment.delete': (_, theirs) => [{ id: theirs.comment }],
  'comment.restore': (_, theirs) => [{ id: theirs.deletedComment }],
  'comment.react': (_, theirs) => [{ id: theirs.comment, emoji: '👍', on: true }],
  'notification.setRead': (mine, theirs) => [{ ids: [mine.notification, theirs.notification], read: true }],
  'notification.markAllRead': () => [],
  'file.rename': (_, theirs) => [{ id: theirs.file, name: 'x' }],
  'file.setTask': (mine, theirs) => [
    { id: theirs.file, task: null },
    { id: mine.file, task: theirs.task },
  ],
  'file.delete': (_, theirs) => [{ id: theirs.file }],
  'file.restore': (_, theirs) => [{ id: theirs.deletedFile }],
  'subtask.create': (_, theirs) => [{ id: uuid(), task: theirs.task, title: 'x' }],
  'subtask.update': (mine, theirs) => [
    { id: theirs.subtask, patch: { done: true } },
    { id: mine.subtask, patch: { assignee: theirs.memberId } },
  ],
  'subtask.delete': (_, theirs) => [{ id: theirs.subtask }],
  'subtask.restore': (_, theirs) => [{ id: theirs.deletedSubtask }],
  'subtask.promote': (_, theirs) => [{ id: theirs.subtask, newId: uuid() }],
};

async function fullWorkspace(email) {
  const ws = await workspaceFor(email);
  const [p, gone] = [aProject(ws, { template: 'design' }), aProject(ws, { name: 'Gone' })];
  await cmd(ws, 'project.create', p);
  await cmd(ws, 'project.create', gone);
  await cmd(ws, 'project.delete', { id: gone.id });
  const [milestone, view] = [uuid(), uuid()];
  await cmd(ws, 'milestone.create', { id: milestone, project: p.id, name: 'Beta', date: '2026-12-30' });
  await cmd(ws, 'view.create', { id: view, project: p.id, name: 'Mine', type: 'list', filters: [] });
  const [task, deletedTask] = (await bootstrap(ws)).json.tasks.map(t => t.id);
  await cmd(ws, 'task.delete', { ids: [deletedTask] });
  const [subtask, deletedSubtask] = [uuid(), uuid()];
  for (const id of [subtask, deletedSubtask]) await cmd(ws, 'subtask.create', { id, task, title: 'Sub' });
  await cmd(ws, 'subtask.delete', { id: deletedSubtask });
  const [file, deletedFile] = [uuid(), uuid()];
  const row = { workspaceId: ws.id, projectId: p.id, name: 'a.pdf', sizeBytes: 1, uploadedBy: ws.memberId, status: 'ready' };
  await getDb(env)
    .insert(files)
    .values([
      { ...row, id: file },
      { ...row, id: deletedFile, deletedAt: 1 },
    ]);
  const team = uuid();
  await getDb(env).insert(teams).values({ id: team, workspaceId: ws.id, name: 'Growth', icon: 'users', color: 'teal' });
  const [comment, deletedComment] = [await insertComment(ws, task), await insertComment(ws, task, { deletedAt: 1 })];
  const notification = await insertNotification(ws, { taskId: task });
  return {
    ...ws,
    team,
    file,
    deletedFile,
    comment,
    deletedComment,
    notification,
    project: p.id,
    deletedProject: gone.id,
    milestone,
    view,
    task,
    deletedTask,
    subtask,
    deletedSubtask,
  };
}

it('has a case for every command', () => expect(Object.keys(CASES).sort()).toEqual(Object.keys(COMMANDS).sort()));

it('refuses ids from another workspace and changes nothing', async () => {
  const [mine, theirs] = [await fullWorkspace('budi@mail.com'), await fullWorkspace('sari@mail.com')];
  const before = await everything();
  for (const [type, make] of Object.entries(CASES))
    for (const payload of make(mine, theirs)) {
      const r = await cmd(mine, type, payload);
      expect([type, payload, r.status]).toEqual([type, payload, 404]);
    }
  expect(await everything()).toEqual(before);
});
