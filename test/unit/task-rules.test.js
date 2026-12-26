import { expect, it } from 'vitest';
import { activityFor, needsSpacing, nextDue } from '../../worker/commands/task-rules.js';

it.each([
  ['Daily', '2027-01-01'],
  ['Weekly', '2027-01-07'],
  ['Every 2 weeks', '2027-01-14'],
  ['Monthly', '2027-01-30'],
])('repeats %s', (recur, next) => expect(nextDue('2026-12-31', recur)).toBe(next));

it('knows when two cards are too close', () => {
  expect(needsSpacing(1.0000001, [1, 2])).toBe(true);
  expect(needsSpacing(1.5, [1, 2])).toBe(false);
  expect(needsSpacing(1, [])).toBe(false);
});

const task = {
  title: 'Old',
  desc: '',
  status: 'todo',
  assignee: 'm1',
  priority: 'none',
  due: '2026-12-30',
  start: null,
  labels: ['qa'],
  deps: [],
  estimate: null,
  recur: null,
  order: 1,
};
it.each([
  [{ status: 'done' }, 'completed', ''],
  [{ status: 'progress' }, 'moved', 'from To Do to In Progress'],
  [{ assignee: 'm2' }, 'assigned', 'to Sari'],
  [{ assignee: null }, 'assigned', '(unassigned)'],
  [{ priority: 'high' }, 'changed priority of', 'to High'],
  [{ due: '2026-12-31' }, 'changed due date of', 'to 2026-12-31'],
  [{ due: null }, 'changed due date of', '(cleared)'],
  [{ start: '2026-12-31' }, 'changed start date of', 'to 2026-12-31'],
  [{ labels: ['qa', 'bug'] }, 'updated labels on', ''],
  [{ title: 'New' }, 'renamed', 'to “New”'],
  [{ recur: 'Every 2 weeks' }, 'set repeat on', 'every 2 weeks'],
  [{ estimate: '2d' }, 'estimated', '2d'],
  [{ deps: ['t2'] }, 'updated dependencies of', ''],
])('describes %j', (patch, verb, extra) => expect(activityFor(task, patch, { m1: 'Budi', m2: 'Sari' })).toEqual([{ verb, extra }]));

it('says when repeating and the estimate are turned off', () => {
  expect(activityFor({ ...task, recur: 'Daily', estimate: '2d' }, { recur: null, estimate: null }, {})).toEqual([
    { verb: 'set repeat on', extra: 'off' },
    { verb: 'estimated', extra: 'none' },
  ]);
});

it('stays quiet about the same values, the description and the order', () =>
  expect(activityFor(task, { ...task, desc: '<p>x</p>', order: 9 }, {})).toEqual([]));
