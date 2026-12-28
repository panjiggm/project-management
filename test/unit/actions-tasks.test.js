import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aSubtask, aTask, answers, clickToast, el, fields, fire, reset, said, sent, settle, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', async () => {
  const { S } = await import('../../src/core/store.js');
  const go = (route, params = {}) => Object.assign(S.ui, { route, params });
  return {
    go,
    render: () => {},
    fxSet: () => {},
    fxc: () => '',
    focusKey: () => null,
    tryFocus: () => {},
    autosize: () => {},
    reduceMotion: () => true,
    showPage: () => {},
    ROUTE_ICONS: {},
  };
});
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: (await import('./page.js')).fakeApi }));
const { D, S, task } = await import('../../src/core/store.js');
const { A, KEY, BLUR, DBL } = await import('../../src/actions/actions.js');
await import('../../src/actions/subtasks.js');
await import('../../src/actions/archive.js');
await import('../../src/actions/drag-drop.js');
const { actText } = await import('../../src/components/task-list.js');

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
beforeEach(async () => {
  await settle(); // whatever the test before left behind
  reset(S);
  task('t1').subtasks = [aSubtask('s1'), aSubtask('s2', { done: true })];
});
const command = (type, payload) => ({ type, payload });
const update = (id, patch) => command('task.update', { id, patch });
const put = (id, more) => ({ entity: 'task', id, op: 'put', data: aTask(id, more) });
const pick = (pop, v) => ((S.ui.pop = pop), A.popPick(el({ v })));
/* The tasks without the times, which Undo doesn't bring back. */
const state = () => {
  const tasks = structuredClone(D().tasks).sort((a, b) => a.id.localeCompare(b.id));
  for (const t of tasks) for (const field of ['updated', 'completedAt', 'prevStatus', 'archivedAt']) delete t[field];
  return tasks;
};
const column = { querySelectorAll: () => [], querySelector: () => null, insertBefore() {} };
const node = dataset => ({
  querySelector: () => column,
  dataset,
  closest: () => node(dataset),
  classList: { add() {}, remove() {} },
  getBoundingClientRect: () => ({ top: 0, height: 10, left: 0, width: 10 }),
  style: {},
});

/* Drags something the way the browser reports it. "over" is what the pointer is above, by selector. */
function drag(source, over, y = 0) {
  const at = found => ({ closest: selector => Object.entries(found).find(([s]) => selector.includes(s))?.[1] ?? null });
  const dataTransfer = { setData() {}, effectAllowed: '', files: [] };
  fire('dragstart', { target: at(source), dataTransfer });
  fire('dragover', { target: at(over), dataTransfer, clientY: y });
  fire('drop', { target: at(over), dataTransfer });
}

it.each([
  ['a status', () => pick({ type: 'status', id: 't1' }, 'progress'), update('t1', { status: 'progress' })],
  ['nobody as the assignee', () => ((task('t1').assignee = 'm1'), pick({ type: 'assignee', id: 't1' }, '')), update('t1', { assignee: null })],
  ['an estimate', () => pick({ type: 'estimate', id: 't1' }, '2d'), update('t1', { estimate: '2d' })],
  [
    'a due date before the start',
    () => ((task('t1').start = '2026-12-20'), pick({ type: 'date', field: 'due', id: 't1' }, '2026-12-10')),
    update('t1', { due: '2026-12-10', start: '2026-12-10' }),
  ],
  ['a label', () => ((S.ui.pop = { type: 'labels', id: 't1' }), A.popToggleLabel(el({ v: 'qa' }))), update('t1', { labels: ['qa'] })],
  ['a blocker', () => ((S.ui.pop = { type: 'deps', id: 't1' }), A.popToggleDep(el({ v: 't2' }))), update('t1', { deps: ['t2'] })],
  ['another project', () => pick({ type: 'project', id: 't1' }, 'p2'), command('task.move', { id: 't1', project: 'p2' })],
  ['a title in the list', () => ((S.ui.editCell = { id: 't1', f: 'title' }), DBL._commitTitle(el({ value: ' New ' }))), update('t1', { title: 'New' })],
  ['a title in the panel', () => BLUR.commitDrawerTitle(el({ id: 't1', value: 'New' })), update('t1', { title: 'New' })],
  ['opening a task again', () => A.toggleDone(el({ id: 't3' })), update('t3', { status: 'review' })],
  ['a finished subtask', () => A.toggleSub(el({ id: 't1', sid: 's1' })), command('subtask.update', { id: 's1', patch: { done: true } })],
  [
    'the title of a subtask',
    () => BLUR.commitSubTitle(el({ id: 't1', sid: 's1', value: 'New' })),
    command('subtask.update', { id: 's1', patch: { title: 'New' } }),
  ],
  [
    'the assignee of a subtask',
    () => pick({ type: 'subassignee', id: 't1', sid: 's1' }, 'm2'),
    command('subtask.update', { id: 's1', patch: { assignee: 'm2' } }),
  ],
  [
    'the date of a subtask',
    () => pick({ type: 'date', field: 'subdue', id: 't1', sid: 's1' }, '2026-12-30'),
    command('subtask.update', { id: 's1', patch: { due: '2026-12-30' } }),
  ],
  ['a new subtask', () => KEY.addSub(el({ id: 't1', value: ' Buy milk ' })), command('subtask.create', { id: uuid, task: 't1', title: 'Buy milk' })],
  ['a task out of the archive', () => ((task('t1').archived = true), A.restoreTask(el({ id: 't1' }))), command('task.unarchive', { ids: ['t1'] })],
  ['deleting from the archive', () => (A.purgeTask(el({ id: 't1' })), A.confirmOk()), command('task.delete', { ids: ['t1'] })],
  [
    'a card in another column',
    () => drag({ 'data-drag-card': node({ dragCard: 't1' }) }, { 'data-drop-col': node({ dropCol: 'done' }) }),
    update('t1', { order: 4, status: 'done' }),
  ],
  [
    'a day in the calendar',
    () => (
      (task('t1').due = '2026-12-10'),
      (task('t1').start = '2026-12-08'),
      drag({ 'data-drag-cal': node({ dragCal: 't1' }) }, { 'data-drop-day': node({ dropDay: '2026-12-20' }) })
    ),
    update('t1', { due: '2026-12-20', start: '2026-12-18' }),
  ],
])('saves %s', async (_, act, ...commands) => {
  act();
  await settle();
  expect(sent).toEqual(commands);
});

it.each([
  ['completing', () => A.toggleDone(el({ id: 't1' })), update('t1', { status: 'done' }), update('t1', { status: 'todo' })],
  ['archiving', () => A.archiveTask(el({ id: 't1' })), command('task.archive', { ids: ['t1'] }), command('task.unarchive', { ids: ['t1'] })],
  [
    'archiving a column',
    () => ((S.ui.pop = { key: 'p:p1' }), A.colArchive()),
    command('task.archive', { ids: ['t3'] }),
    command('task.unarchive', { ids: ['t3'] }),
  ],
  ['deleting', () => (A.delTask(el({ id: 't1' })), A.confirmOk()), command('task.delete', { ids: ['t1'] }), command('task.restore', { ids: ['t1'] })],
  [
    'deleting the selection',
    () => (S.ui.sel.add('t1').add('t3'), A.bulkDelete(), A.confirmOk()),
    command('task.delete', { ids: ['t1', 't3'] }),
    command('task.restore', { ids: ['t1', 't3'] }),
  ],
  ['deleting a subtask', () => A.rmSub(el({ id: 't1', sid: 's1' })), command('subtask.delete', { id: 's1' }), command('subtask.restore', { id: 's1' })],
])('undoes %s', async (_, act, change, undo) => {
  task('t2').deps = ['t1'];
  const before = state();
  act();
  expect(state()).not.toEqual(before);
  await settle();
  clickToast();
  await settle();
  expect(sent).toEqual([change, undo]);
  expect(state()).toEqual(before);
});

it('sends nothing for a value that stays the same', async () => {
  pick({ type: 'status', id: 't1' }, 'todo');
  await settle();
  expect(sent).toEqual([]);
});

it('says so when a task that was just completed left no trace of an earlier status', async () => {
  Object.assign(task('t3'), { prevStatus: null });
  A.toggleDone(el({ id: 't3' }));
  await settle();
  expect(sent).toEqual([update('t3', { status: 'todo' })]);
});

describe('new tasks', () => {
  const values = { status: 'todo', assignee: 'm1', priority: 'medium', due: null, start: null, labels: [], recur: null, desc: '' };

  it('come from the dialog, with subtasks', async () => {
    A.newTask(el({ project: 'p1' }));
    KEY.formAddSub(el({ value: 'First' }));
    Object.assign(fields, { '#f-title': 'Call <Sari>', '#f-desc': 'a < b' });
    A.submitTask();
    const t = D().tasks.at(-1);
    expect(t).toMatchObject({ key: 'WR', title: 'Call <Sari>', order: 4 });
    expect(said()).toBe('Created “Call &lt;Sari&gt;” in Project WR');
    A.copyLink(el({ id: t.id }));
    expect(said()).toBe('Still saving. Try again in a moment.');
    await settle();
    expect(sent).toEqual([
      command('task.create', { ...values, id: t.id, project: 'p1', title: 'Call <Sari>', desc: '<p>a &lt; b</p>', subtasks: [{ id: uuid, title: 'First' }] }),
    ]);
  });

  it('come from the line under a list', async () => {
    S.ui.composer = { ctx: 'p:p1', gb: { status: 'review', assignee: null } };
    fields['#composer-in'] = ' Quick one ';
    A.commitComposer();
    await settle();
    expect(sent).toEqual([command('task.create', { id: uuid, project: 'p1', title: 'Quick one', status: 'review', assignee: null })]);
  });

  it('come from a copy', async () => {
    A.dupTask(el({ id: 't1' }));
    const copy = D().tasks.at(-1);
    expect(copy).toMatchObject({ key: 'WR', title: 'Task t1 (copy)', subtasks: [{ title: 'Sub s1' }, { title: 'Sub s2', done: true }] });
    await settle();
    expect(sent).toEqual([command('task.duplicate', { id: 't1', newId: copy.id, subtaskIds: copy.subtasks.map(s => s.id) })]);
    expect(copy.subtasks[0].id).not.toBe('s1');
  });

  it('come from a subtask', async () => {
    S.ui.subOpen = { tid: 't1', sid: 's2' };
    A.promoteSub(el({ id: 't1', sid: 's2' }));
    const t = D().tasks.at(-1);
    expect(t).toMatchObject({ title: 'Sub s2', status: 'done', project: 'p1' });
    expect(task('t1').subtasks.map(s => s.id)).toEqual(['s1']);
    expect(said()).toBe('Converted “Sub s2” to a task');
    await settle();
    expect(sent).toEqual([command('subtask.promote', { id: 's2', newId: t.id })]);
  });
});

it('keeps the dialog open when the description is too long', async () => {
  A.newTask(el({ project: 'p1' }));
  Object.assign(fields, { '#f-title': 'Long', '#f-desc': 'x'.repeat(100_001) });
  A.submitTask();
  await settle();
  expect(sent).toEqual([]);
  expect(S.ui.modals).toHaveLength(1);
  expect(said()).toBe('This description is too long to save. Shorten it to keep your changes.');
});

it('saves only what was changed in the dialog', async () => {
  task('t1').desc = '<p>Some <b>bold</b> text</p>';
  A.editTask(el({ id: 't1' }));
  A.formRmSub(el({ i: 0 }));
  KEY.formAddSub(el({ value: 'Another' }));
  Object.assign(S.ui.form, { priority: 'high', project: 'p2' });
  Object.assign(fields, { '#f-title': 'Task t1', '#f-desc': S.ui.form.desc });
  A.submitTask();
  await settle();
  expect(sent).toEqual([
    command('task.move', { id: 't1', project: 'p2' }),
    update('t1', { priority: 'high' }),
    command('subtask.delete', { id: 's1' }),
    command('subtask.create', { id: uuid, task: 't1', title: 'Another' }),
  ]);
  expect(task('t1').subtasks.map(s => s.title)).toEqual(['Sub s2', 'Another']);
});

describe('many tasks at once', () => {
  it('get a value together', async () => {
    S.ui.sel.add('t1').add('t2');
    A.bulkSet(el({ f: 'priority', v: 'high' }));
    await settle();
    expect(sent).toEqual([command('task.bulkUpdate', { items: ['t1', 't2'].map(id => ({ id, patch: { priority: 'high' } })) })]);
    expect(said()).toBe('Updated 2 tasks');
  });

  it('are sent 500 at a time', async () => {
    D().tasks = Array.from({ length: 501 }, (_, i) => aTask(`t${i + 1}`));
    D().tasks.forEach(t => S.ui.sel.add(t.id));
    A.bulkSet(el({ f: 'priority', v: 'high' }));
    A.bulkDelete();
    A.confirmOk();
    await settle();
    expect(sent.map(c => [c.type, (c.payload.items ?? c.payload.ids).length])).toEqual([
      ['task.bulkUpdate', 500],
      ['task.bulkUpdate', 1],
      ['task.delete', 500],
      ['task.delete', 1],
    ]);
  });

  it('are sorted by priority inside their column', async () => {
    task('t2').priority = 'high';
    S.ui.pop = { key: 'p:p1' };
    A.colSortPrio(el({ id: 'todo' }));
    expect(
      D()
        .tasks.filter(t => t.status === 'todo')
        .sort((a, b) => a.order - b.order)
        .map(t => t.id),
    ).toEqual(['t2', 't1']);
    await settle();
    expect(sent).toEqual([
      command('task.bulkUpdate', {
        items: [
          { id: 't2', patch: { order: expect.any(Number) } },
          { id: 't1', patch: { order: expect.any(Number) } },
        ],
      }),
    ]);
  });
});

describe('repeating tasks', () => {
  const next = put('t9', { title: 'Report', recur: 'Weekly', due: '2027-01-07' });

  it('say when the next one is', async () => {
    Object.assign(task('t1'), { title: 'Report', recur: 'Weekly', due: '2026-12-31' });
    answers.push([put('t1', { status: 'done' }), next]);
    A.toggleDone(el({ id: 't1' }));
    expect(D().tasks).toHaveLength(3);
    await settle();
    expect(said()).toMatch(/^Next “Report” scheduled for Jan 7/);
    expect(task('t9')).toBeDefined();
  });

  it.each([
    ['after', true],
    ['before', false],
  ])('are taken back by Undo, clicked %s the answer', async (_, wait) => {
    answers.push([put('t1', { status: 'done' }), put('t2', { status: 'done' }), next]);
    S.ui.pop = { key: 'p:p1' };
    A.colDoneAll(el({ id: 'todo' }));
    if (wait) await settle();
    clickToast();
    if (wait) expect(task('t9')).toBeUndefined();
    await settle();
    expect(sent.slice(1)).toEqual([
      command('task.bulkUpdate', { items: ['t1', 't2'].map(id => ({ id, patch: { status: 'todo' } })) }),
      command('task.delete', { ids: ['t9'] }),
    ]);
  });
});

it('moves a row to the project of its new group', async () => {
  D().tasks.push(aTask('t4', { project: 'p2' }));
  S.views['all'] = { group: 'project', sort: { f: 'manual', dir: 1 }, filters: [], colW: {}, hide: [] };
  const row = (id, group) => node({ taskRow: id, group, lkey: 'all', dragRow: id });
  drag({ 'data-drag-row': row('t1', 'p1'), trow: row('t1', 'p1') }, { 'data-task-row': row('t4', 'p2') }, 9);
  await settle();
  expect(sent).toEqual([command('task.move', { id: 't1', project: 'p2' }), update('t1', { order: 5 })]);
  expect(toasts).toEqual([]);
});

it('formats dates in the activity, but not in a title', () => {
  expect(actText({ verb: 'changed due date of', extra: 'to 2026-12-31' })).toBe('to Dec 31');
  expect(actText({ verb: 'changed start date of', extra: '(cleared)' })).toBe('(cleared)');
  expect(actText({ verb: 'renamed', extra: 'to 2026-12-31' })).toBe('to 2026-12-31');
});

it('leaves alone what changed elsewhere while the dialog was open', async () => {
  task('t1').desc = '<p>old</p>';
  A.editTask(el({ id: 't1' }));
  Object.assign(task('t1'), { status: 'done', priority: 'urgent', due: '2027-01-09', labels: ['x'], desc: '<p>new, <b>longer</b></p>' });
  Object.assign(fields, { '#f-title': 'Only the title', '#f-desc': 'old' });
  A.submitTask();
  await settle();
  expect(sent).toEqual([update('t1', { title: 'Only the title' })]);
  expect(task('t1')).toMatchObject({ status: 'done', due: '2027-01-09', desc: '<p>new, <b>longer</b></p>' });
});

it('keeps the start before the due date when each changed in another place', async () => {
  A.editTask(el({ id: 't1' }));
  Object.assign(task('t1'), { start: '2027-01-20', due: '2027-01-30' });
  S.ui.form.due = '2027-01-10';
  Object.assign(fields, { '#f-title': 'Task t1', '#f-desc': '' });
  A.submitTask();
  await settle();
  expect(sent).toEqual([update('t1', { due: '2027-01-10', start: '2027-01-10' })]);
});

it('gives a value to the right subtask when the one before it is gone', async () => {
  S.ui.pop = { type: 'subassignee', id: 't1', sid: 's2' };
  task('t1').subtasks = [aSubtask('s2'), aSubtask('s3')];
  A.popPick(el({ v: 'm2' }));
  await settle();
  expect(sent).toEqual([command('subtask.update', { id: 's2', patch: { assignee: 'm2' } })]);
});

it('does not add a task to a project that is gone', async () => {
  S.ui.composer = { ctx: 'p:p1', gb: {} };
  D().projects = D().projects.filter(p => p.id !== 'p1');
  fields['#composer-in'] = 'Late';
  A.commitComposer();
  await settle();
  expect(sent).toEqual([]);
  expect(S.ui.composer).toBe(null);
  expect(said()).toBe('That project was deleted or you no longer have access to it.');
});
