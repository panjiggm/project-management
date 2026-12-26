import { expect, it } from 'vitest';
import { COMMANDS } from '../../../worker/commands/index.js';
import { aProject, bootstrap, cmd, everything, workspaceFor } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();

/* For every command: one payload for each id in it, with that id taken from someone else's workspace. */
const CASES = {
  'project.create': (mine, theirs) => [{ ...aProject(mine), lead: theirs.memberId }],
  'project.update': (mine, theirs) => [
    { id: theirs.project, patch: { status: 'active' } },
    { id: mine.project, patch: { lead: theirs.memberId } },
  ],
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
  const [task, task2] = (await bootstrap(ws)).json.tasks.map(t => t.id);
  return { ...ws, project: p.id, deletedProject: gone.id, milestone, view, task, task2 };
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
