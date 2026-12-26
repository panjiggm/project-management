import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { count } from '../helpers.js';
import { aProject, bootstrap, cmd, workspaceFor } from '../data-helpers.js';

async function withProject() {
  const ws = await workspaceFor('budi@mail.com');
  const p = aProject(ws, { template: 'design' });
  await cmd(ws, 'project.create', p);
  return { ws, p, read: async () => (await bootstrap(ws)).json };
}
const uuid = () => crypto.randomUUID();

it('adds, changes, removes and brings back a milestone', async () => {
  const { ws, p, read } = await withProject();
  const m = { id: uuid(), name: 'Beta', date: '2026-12-30' };
  const milestones = async () => (await read()).projects[0].milestones;
  const r = await cmd(ws, 'milestone.create', { ...m, project: p.id });
  expect(r.json.changes).toMatchObject([{ entity: 'project', id: p.id, op: 'put', data: { milestones: [m] } }]);
  await cmd(ws, 'milestone.update', { id: m.id, patch: { date: '2027-01-02' } });
  expect(await milestones()).toEqual([{ ...m, date: '2027-01-02' }]);
  await cmd(ws, 'milestone.delete', { id: m.id });
  expect(await milestones()).toEqual([]);
  expect((await cmd(ws, 'milestone.create', { ...m, project: p.id })).status).toBe(200);
  expect(await milestones()).toEqual([m]);
});

it('explains what is wrong with a milestone', async () => {
  const { ws, p } = await withProject();
  const why = async values => (await cmd(ws, 'milestone.create', { id: uuid(), project: p.id, name: 'x', date: '2026-12-30', ...values })).json.error.message;
  expect(await why({ name: '  ' })).toBe('Name the milestone');
  expect(await why({ date: '' })).toBe('Pick a date');
});

it('saves, renames and deletes a view', async () => {
  const { ws, p, read } = await withProject();
  const v = { id: uuid(), project: p.id, name: 'Mine', type: 'board', filters: [{ f: 'status', op: 'not', v: ['done'] }] };
  await cmd(ws, 'view.create', v);
  expect((await read()).savedViews).toEqual([v]);
  await cmd(ws, 'view.rename', { id: v.id, name: 'Ours' });
  expect((await read()).savedViews).toEqual([{ ...v, name: 'Ours' }]);
  const r = await cmd(ws, 'view.delete', { id: v.id });
  expect(r.json.changes).toEqual([{ entity: 'view', id: v.id, op: 'delete' }]);
  expect((await read()).savedViews).toEqual([]);
});

it.each([
  [{ type: 'nope' }],
  [{ filters: 'x' }],
  [{ filters: [{ f: 'status', op: 'like', v: [] }] }],
  [{ filters: Array(21).fill({ f: 'status', op: 'is', v: [] }) }],
])('refuses a view with %j', async values => {
  const { ws, p } = await withProject();
  expect((await cmd(ws, 'view.create', { id: uuid(), project: p.id, name: 'x', type: 'list', filters: [], ...values })).status).toBe(400);
});

it('keeps favorites for one person', async () => {
  const { ws, p, read } = await withProject();
  const t = (await read()).tasks[0];
  await cmd(ws, 'favorite.set', { kind: 'project', id: p.id, on: true });
  await cmd(ws, 'favorite.set', { kind: 'task', id: t.id, on: true });
  await cmd(ws, 'favorite.set', { kind: 'task', id: t.id, on: true });
  expect(await count('favorite')).toBe(2);
  const { only_member_id: only } = await env.DB.prepare('select only_member_id from change_log order by seq desc limit 1').first();
  expect(only).toBe(ws.memberId);
  const json = await read();
  expect([json.projects[0].fav, json.tasks.find(x => x.id === t.id).fav]).toEqual([true, true]);
  await cmd(ws, 'favorite.set', { kind: 'task', id: t.id, on: false });
  expect(await count('favorite')).toBe(1);
});
