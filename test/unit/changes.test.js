import { beforeEach, expect, it } from 'vitest';
import { applyChanges } from '../../src/sync/changes.js';

let data;
beforeEach(() => {
  data = {
    projects: [{ id: 'p1' }, { id: 'p2' }],
    tasks: [
      { id: 't1', project: 'p1' },
      { id: 't2', project: 'p2' },
    ],
    savedViews: [{ id: 'v1', project: 'p1' }],
    activity: [{ id: 'a1', at: 10 }],
    projOrder: ['p1', 'p2'],
  };
});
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

it("replaces this browser's own notes about a change with those of the server", () => {
  data.activity.unshift({ id: 'mine', at: 11, local: true });
  applyChanges(data, [put('activity', 'a2', { at: 12 })]);
  expect(ids(data.activity)).toEqual(['a2', 'a1']);
});

it('says when everything has to be loaded again', () => expect(applyChanges(data, [{ op: 'resync' }])).toBe(true));
