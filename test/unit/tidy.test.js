import { beforeEach, expect, it, vi } from 'vitest';
import { aSubtask, reset, said, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
vi.mock('../../src/shell/render.js', () => ({ render: vi.fn() }));
const { S, task } = await import('../../src/core/store.js');
const { render } = await import('../../src/shell/render.js');
const { isGone, onElsewhere } = await import('../../src/shell/tidy.js');

const before = () => new Map(S.data.tasks.map(t => [t.id, t.desc]));
/* t1 disappears, as it would after applyChanges. */
const remove = id => {
  const known = before();
  S.data.tasks = S.data.tasks.filter(t => t.id !== id);
  onElsewhere([{ entity: 'task', id, op: 'delete', by: 'm2' }], known);
};
beforeEach(() => {
  reset(S);
  Object.assign(S.ui, { sel: new Set(['t1', 't2']), drawer: null, subOpen: null });
  render.mockClear();
});

it('forgets selected tasks that are gone', () => {
  remove('t1');
  expect([...S.ui.sel]).toEqual(['t2']);
  expect([toasts.length, render.mock.calls.length]).toEqual([0, 0]);
});

it('closes a task that is gone, at once, and says so', () => {
  S.ui.drawer = 't1';
  remove('t2');
  expect(S.ui.drawer).toBe('t1');
  remove('t1');
  expect(S.ui.drawer).toBe(null);
  expect(said()).toBe('That task was deleted or you no longer have access to it.');
  expect(render).toHaveBeenCalledOnce();
});

it('goes back to the task when the open subtask is gone', () => {
  task('t1').subtasks = [aSubtask('s1')];
  Object.assign(S.ui, { drawer: 't1', subOpen: { tid: 't1', sid: 's1' } });
  onElsewhere([], before());
  expect(S.ui.subOpen).not.toBe(null);
  task('t1').subtasks = [];
  onElsewhere([], before());
  expect([S.ui.subOpen, S.ui.drawer]).toEqual([null, 't1']);
});

it('knows what is gone, until it comes back', () => {
  const kept = task('t1');
  remove('t1');
  expect([isGone('t1'), isGone('t2'), isGone('x'), isGone(undefined)]).toEqual([true, false, false, false]);
  S.data.tasks.push(kept);
  expect(isGone('t1')).toBe(false);
});

it.each([
  ['m2', 'Sari changed this description while you were editing it. Yours replaces it if you keep typing.'],
  ['m1', 'This description was changed in another tab or device. Yours replaces it if you keep typing.'],
  [null, 'Someone changed this description while you were editing it. Yours replaces it if you keep typing.'],
])('names who changed the description that is open (%s)', (by, message) => {
  document.activeElement = { dataset: { rte: 't1' } };
  onElsewhere([{ entity: 'task', id: 't1', op: 'put', by, data: { ...task('t1'), desc: 'Theirs' } }], before());
  document.activeElement = null;
  expect(said()).toBe(message);
});
