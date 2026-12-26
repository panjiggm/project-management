import { beforeEach, expect, it, vi } from 'vitest';
import { aSubtask, clickToast, reset, said, sent, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
vi.mock('../../src/shell/render.js', () => ({ render: vi.fn() }));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: (await import('./page.js')).fakeApi }));
const { S, proj, task } = await import('../../src/core/store.js');
const { applyChanges } = await import('../../src/sync/changes.js');
const { render } = await import('../../src/shell/render.js');
const { isGone, onElsewhere, onReplaced } = await import('../../src/shell/tidy.js');

const before = () => new Map([...S.data.tasks, ...S.data.projects].map(x => [x.id, x.desc]));
/* t1 disappears, as it would after applyChanges. */
const remove = id => {
  const known = before();
  S.data.tasks = S.data.tasks.filter(t => t.id !== id);
  onElsewhere([{ entity: 'task', id, op: 'delete', by: 'm2' }], known);
};
beforeEach(() => {
  reset(S);
  Object.assign(S.ui, { sel: new Set(['t1', 't2']), drawer: null, subOpen: null, pop: null, editCell: null, modals: [], form: null });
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

const removeProject = id => {
  const known = before();
  S.data.projects = S.data.projects.filter(p => p.id !== id);
  S.data.tasks = S.data.tasks.filter(t => t.project !== id);
  onElsewhere([{ entity: 'project', id, op: 'delete', by: 'm2' }], known);
};
const NO_TASK = 'That task was deleted or you no longer have access to it.';
const NO_PROJECT = 'That project was deleted or you no longer have access to it.';

it.each([
  ['a menu of a task', { pop: { type: 'deps', id: 't1' } }, () => remove('t1'), NO_TASK],
  ['a title that is being changed', { editCell: { id: 't1', f: 'title' } }, () => remove('t1'), NO_TASK],
  ['the dialog of a task', { modals: [{ type: 'task', edit: 't1' }], form: { project: 'p1' } }, () => remove('t1'), NO_TASK],
  ['a menu of a project', { pop: { type: 'pstatus', id: 'p1' } }, () => removeProject('p1'), NO_PROJECT],
  ['the dialog of a project', { modals: [{ type: 'project', edit: 'p1' }] }, () => removeProject('p1'), NO_PROJECT],
  ['the dialog of a new milestone', { modals: [{ type: 'milestone', project: 'p1' }] }, () => removeProject('p1'), NO_PROJECT],
  ['the dialog of a new view', { modals: [{ type: 'saveView', pid: 'p1' }] }, () => removeProject('p1'), NO_PROJECT],
])('closes %s when that is gone', (_, ui, act, message) => {
  Object.assign(S.ui, ui);
  onElsewhere([], before());
  expect(S.ui).toMatchObject(ui);
  act();
  expect([S.ui.pop, S.ui.editCell, S.ui.modals]).toEqual([null, null, []]);
  expect(toasts).toHaveLength(1);
  expect(said()).toBe(message);
  expect(render).toHaveBeenCalledOnce();
});

it('closes the menu of a subtask that is gone, but not of another one', () => {
  task('t1').subtasks = [aSubtask('s1'), aSubtask('s2')];
  S.ui.pop = { type: 'subassignee', id: 't1', sid: 's2' };
  task('t1').subtasks.shift();
  onElsewhere([], before());
  expect(S.ui.pop).not.toBe(null);
  task('t1').subtasks = [];
  onElsewhere([], before());
  expect(S.ui.pop).toBe(null);
  expect(render).toHaveBeenCalledOnce();
});

it('closes the dialog of a milestone that is gone', () => {
  proj('p1').milestones = [{ id: 'm8', name: 'A', date: '2027-01-01' }];
  S.ui.modals = [{ type: 'milestone', project: 'p1', id: 'm8' }];
  onElsewhere([], before());
  expect(S.ui.modals).toHaveLength(1);
  proj('p1').milestones = [];
  onElsewhere([{ entity: 'milestone', id: 'm8', op: 'delete', by: 'm2' }], before());
  expect(S.ui.modals).toEqual([]);
  expect(said()).toBe('That milestone was deleted.');
});

it('moves a new task that is being written to another project when its project is gone', () => {
  Object.assign(S.ui, { modals: [{ type: 'task' }], form: { title: 'Half written', project: 'p1' } });
  removeProject('p1');
  expect(S.ui.modals).toHaveLength(1);
  expect(S.ui.form).toEqual({ title: 'Half written', project: 'p2' });
  expect(said()).toBe('That project was deleted. Your new task goes to “Project MA” now.');
});

/* The project is still there, but only its name. */
const lock = id => {
  const known = before();
  applyChanges(S.data, [{ entity: 'project', id, op: 'put', data: { id, key: 'WR', name: 'Project WR', lead: 'm2', locked: true } }]);
  onElsewhere([], known);
};
it.each([
  ['a menu', { pop: { type: 'pstatus', id: 'p1' } }, NO_PROJECT],
  ['a dialog', { modals: [{ type: 'project', edit: 'p1' }] }, NO_PROJECT],
  ['an open task', { drawer: 't1' }, NO_TASK],
])('closes %s of a project that became private', (_, ui, message) => {
  Object.assign(S.ui, ui);
  lock('p1');
  expect([S.ui.pop, S.ui.modals, S.ui.drawer]).toEqual([null, [], null]);
  expect(said()).toBe(message);
  expect([isGone('t1'), isGone('p1')]).toEqual([true, false]);
});
it('moves a new task out of a project that became private', () => {
  Object.assign(S.ui, { modals: [{ type: 'task' }], form: { title: 'Half written', project: 'p1' } });
  lock('p1');
  expect(S.ui.form.project).toBe('p2');
  expect(said()).toBe('You no longer have access to that project. Your new task goes to “Project MA” now.');
});

it('moves a new task out of a project that they may only view now', () => {
  Object.assign(S.ui, { modals: [{ type: 'task' }], form: { title: 'Half written', project: 'p1', assignee: 'm2' } });
  Object.assign(proj('p2'), { access: 'private', members: ['m1'] });
  proj('p1').perm = 'view';
  onElsewhere([], before());
  expect(S.ui.form).toMatchObject({ project: 'p2', assignee: null });
  expect(said()).toBe('You can no longer add tasks to that project. Your new task goes to “Project MA” now.');
});

it('closes the dialog of a new task when no project is left', () => {
  Object.assign(S.ui, { modals: [{ type: 'task' }], form: { title: '', project: 'p1' } });
  S.data.projects = S.data.projects.filter(p => p.id === 'p1');
  removeProject('p1');
  expect(S.ui.modals).toEqual([]);
});

it('knows that a view or milestone came back', () => {
  const view = S.data.savedViews.pop();
  onElsewhere([{ entity: 'view', id: view.id, op: 'delete', by: 'm2' }], before());
  expect(isGone(view.id)).toBe(true);
  S.data.savedViews.push(view);
  onElsewhere([{ entity: 'view', id: view.id, op: 'put', by: 'm2', data: view }], before());
  expect(isGone(view.id)).toBe(false);
});

it('offers the text that was replaced', () => {
  onReplaced({ id: 't1', by: 'm2', desc: 'Theirs' });
  expect(said()).toBe('Sari changed this description while you were away. Your version replaced theirs.');
  task('t1').desc = 'Mine';
  clickToast();
  expect(task('t1').desc).toBe('Theirs');
  expect(sent.at(-1)).toEqual({ type: 'task.update', payload: { id: 't1', patch: { desc: 'Theirs' } } });
  remove('t1');
  expect(() => clickToast()).not.toThrow();
});

it('closes the preview of a file that is gone, and says so', () => {
  S.data.files = [{ id: 'f1', project: 'p1', task: 't1', name: 'photo.png', size: 5, by: 'm2', at: 1 }];
  S.ui.modals = [{ type: 'filePreview', id: 'f1' }];
  remove('t1');
  expect(S.ui.modals).toHaveLength(1);
  S.data.files = [];
  onElsewhere([{ entity: 'file', id: 'f1', op: 'delete', by: 'm2' }], before());
  expect([S.ui.modals, said(), isGone('f1')]).toEqual([[], 'That file was deleted or you no longer have access to it.', true]);
});
