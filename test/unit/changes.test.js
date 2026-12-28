import { beforeEach, expect, it } from 'vitest';
import { applyChanges } from '../../src/sync/changes.js';

let data;
beforeEach(() => {
  data = {
    projects: [{ id: 'p1' }, { id: 'p2' }],
    tasks: [
      { id: 't1', project: 'p1', deps: [] },
      { id: 't2', project: 'p2', deps: ['t1', 'hidden'] },
    ],
    savedViews: [{ id: 'v1', project: 'p1' }],
    activity: [{ id: 'a1', at: 10 }],
    comments: [
      { id: 'c1', task: 't1' },
      { id: 'c2', task: 't2' },
    ],
    files: [
      { id: 'f1', project: 'p1' },
      { id: 'f2', project: 'p2' },
    ],
    notifs: [],
    projOrder: ['p1', 'p2'],
  };
});
import { PCOLORS } from '../../shared/vocab.js';
const put = (entity, id, more) => ({ entity, id, op: 'put', data: { id, ...more } });
const del = (entity, id) => ({ entity, id, op: 'delete' });
const ids = list => list.map(x => x.id);

it('adds new things and replaces known ones in their place', () => {
  expect(
    applyChanges(data, [put('task', 't1', { project: 'p1', title: 'New' }), put('task', 't3', { project: 'p1' }), put('view', 'v2'), put('project', 'p3')]),
  ).toBe(false);
  expect(data.tasks[0]).toEqual({ id: 't1', project: 'p1', title: 'New' });
  expect(ids(data.tasks)).toEqual(['t1', 't2', 't3']);
  expect(ids(data.savedViews)).toEqual(['v1', 'v2']);
  expect(ids(data.projects)).toEqual(['p1', 'p2', 'p3']);
});

it('deletes, and does not mind something that is already gone', () => {
  applyChanges(data, [del('task', 't1'), del('task', 'nope'), del('view', 'v1')]);
  expect([ids(data.tasks), data.savedViews]).toEqual([['t2'], []]);
});

it('drops the tasks and views of a deleted project', () => {
  applyChanges(data, [del('project', 'p1')]);
  expect([ids(data.projects), ids(data.tasks), data.savedViews, data.projOrder]).toEqual([['p2'], ['t2'], [], ['p2']]);
  expect(data.tasks[0].deps).toEqual(['hidden']);
});
it('still knows that a task waits for one in a project that became private', () => {
  applyChanges(data, [put('project', 'p1', { locked: true })]);
  expect(data.tasks[0].deps).toEqual(['t1', 'hidden']);
});

it('drops the files of a deleted project', () => {
  applyChanges(data, [del('project', 'p1')]);
  expect(ids(data.files)).toEqual(['f2']);
  applyChanges(data, [put('file', 'f3', { project: 'p2' }), put('project', 'p2', { locked: true })]);
  expect(data.files).toEqual([]);
});

it('replaces the order of the projects', () => {
  applyChanges(data, [{ entity: 'order', id: 'm1', op: 'put', data: ['p2', 'p1'] }]);
  expect(data.projOrder).toEqual(['p2', 'p1']);
});

it('puts new activity first and keeps 200', () => {
  data.activity = Array.from({ length: 200 }, (_, i) => ({ id: `old${i}`, at: 200 - i }));
  applyChanges(data, [put('activity', 'a', { at: 300 }), put('activity', 'b', { at: 301 })]);
  expect(data.activity).toHaveLength(200);
  expect(ids(data.activity).slice(0, 3)).toEqual(['b', 'a', 'old0']);
});

it('keeps comments with their task', () => {
  applyChanges(data, [put('comment', 'c3', { task: 't1' }), put('comment', 'c2', { task: 't2', text: 'New' })]);
  expect([ids(data.comments), data.comments[1].text]).toEqual([['c1', 'c2', 'c3'], 'New']);
  applyChanges(data, [del('comment', 'c3'), del('task', 't2')]);
  expect(ids(data.comments)).toEqual(['c1']);
  applyChanges(data, [del('project', 'p1')]);
  expect(data.comments).toEqual([]);
});

it('locks a project, and drops what was in it', () => {
  const locked = { key: 'WR', name: 'Website', lead: 'm2', locked: true };
  applyChanges(data, [put('project', 'p1', locked)]);
  expect(data.projects[0]).toMatchObject({ ...locked, members: [], milestones: [], desc: '', perm: null });
  expect([ids(data.tasks), data.savedViews, ids(data.comments), data.projOrder]).toEqual([['t2'], [], ['c2'], ['p2']]);
});

it('replaces the people, the teams and the inbox', () => {
  const people = [
    { id: 'm1', name: 'Budi', email: 'budi@mail.com', role: 'admin', status: 'active' },
    { id: 'm2', name: 'Sari', color: '#23918A', status: 'removed' },
  ];
  const whole = (entity, value) => ({ entity, id: 'w1', op: 'put', data: value });
  applyChanges(data, [whole('people', people), whole('teams', [{ id: 'e1', name: 'Design', color: 'rose' }]), whole('inbox', [{ id: 'n1' }])]);
  expect([ids(data.people), ids(data.members), data.members[0].role]).toEqual([['m1', 'm2'], ['m1'], 'Admin']);
  expect([data.teams, data.notifs]).toEqual([[{ id: 'e1', name: 'Design', color: 'rose', c: PCOLORS.rose }], [{ id: 'n1' }]]);
});

it('shows a new name of the workspace everywhere', () => {
  data.ws = { id: 'w1', name: 'Kopi' };
  data.workspaces = [{ id: 'w2', name: 'Teh' }, data.ws];
  applyChanges(data, [put('workspace', 'w1', { name: 'Kopi Enak', slug: 'kopi', color: '#5A67D8', permCreate: false, permGuests: true })]);
  expect(data.ws).toMatchObject({ name: 'Kopi Enak', url: 'kopi', c: '#5A67D8', permCreate: false });
  expect(data.workspaces.map(w => w.name)).toEqual(['Teh', 'Kopi Enak']);
});

it('says when everything has to be loaded again', () => expect(applyChanges(data, [{ op: 'resync' }])).toBe(true));

it('lists a project that someone else just made or brought back, at the top', () => {
  const order = [...data.projOrder];
  applyChanges(data, [put('project', 'p7', { key: 'NEW', name: 'New' }), put('project', 'p8', { key: 'NEX', name: 'Newer' })]);
  expect(data.projOrder).toEqual(['p8', 'p7', ...order]);
  applyChanges(data, [put('project', 'p7', { key: 'NEW', name: 'Renamed' }), put('project', 'p9', { key: 'SE', name: 'Secret', lead: 'm2', locked: true })]);
  expect(data.projOrder).toEqual(['p8', 'p7', ...order]);
});
