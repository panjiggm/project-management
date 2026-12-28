import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aProject, aSubtask, aTask, clickToast, el, reset, said, sent, settle, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: name => `<i class="${name}"></i>`, I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  ...{ go: () => {}, render: () => {}, fxSet: () => {}, fxc: () => '', focusKey: () => null, tryFocus: () => {}, autosize: () => {} },
  ...{ reduceMotion: () => true, showPage: () => {}, ROUTE_ICONS: {} },
}));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: (await import('./page.js')).fakeApi }));
vi.stubGlobal('window', globalThis);
const { D, S, canComment, canEditTask, proj, task } = await import('../../src/core/store.js');
const { A, BLUR, DBL, KEY, updateTasks } = await import('../../src/actions/actions.js');
for (const name of ['milestones', 'subtasks', 'archive', 'teams', 'people', 'sharing', 'comments', 'files', 'drag-drop', 'rights'])
  await import(`../../src/actions/${name}.js`);
const { commands } = await import('../../src/overlays/palette.js');
const { renderShell } = await import('../../src/shell/layout.js');
const { drawerHtml } = await import('../../src/overlays/drawer.js');
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { iso, TODAY } = await import('../../src/core/utils.js');

/* Someone who can't create projects, with one project that they have this permission for. */
const DAY = iso(TODAY);
beforeEach(async () => {
  await settle();
  reset(S);
  const d = S.data;
  d.ws.permCreate = false;
  d.members[0].role = 'Member';
  d.projects = [aProject('p1', 'WR', { milestones: [{ id: 'ms1', name: 'Beta', date: DAY }], lead: 'm2', members: ['m1', 'm2'] })];
  d.projOrder = ['p1'];
  const all = { due: DAY, start: DAY, labels: ['qa'], assignee: 'm1', recur: 'Weekly', estimate: '2d' };
  d.tasks = [
    aTask('t1', { ...all, deps: ['t2'], subtasks: [aSubtask('s1', { due: DAY }), aSubtask('s2')] }),
    aTask('t2', all),
    aTask('t3', { due: '2020-01-01' }),
    aTask('t4', { archived: true }),
  ];
  Object.assign(S.ui, { openTasks: { t1: true }, sel: new Set(['t1']), calMode: 'month', calDate: DAY, uploads: [], drafts: {}, drawerTab: 'activity' });
  d.comments = [{ id: 'c1', task: 't1', by: 'm1', at: 1, text: 'Hi', mentions: [], re: { '👍': ['m2'] } }];
  d.notifs = [{ id: 'n1', type: 'comment', by: 'm2', task: 't1', project: 'p1', text: 'commented on', snippet: 'Hi', at: 1, read: false }];
  Object.assign(S.ui, { inboxCat: 'all', inboxUnread: false, notifFilter: 'all', mention: null });
  d.files = ['t1', null].map((task, i) => ({ id: `f${i}`, project: 'p1', task, name: 'photo.png', size: 5, by: 'm2', at: 1 }));
  Object.assign(S.ui, { fileView: 'grid' });
  S.views = {};
  S.prefs.name = 'Budi';
});

const page = (route, params = {}, ui = {}) => {
  Object.assign(S.ui, { route, params, ...ui });
  return renderShell();
};
const tab = (tab, ui) => page('project', { id: 'p1', tab }, ui);
const menu = pop => popHtml({ x: 0, y: 0, q: '', ...pop });
const SCREENS = {
  'an open task': () => drawerHtml(task('t1')),
  'an overdue task': () => drawerHtml(task('t3')),
  'an open subtask': () => ((S.ui.subOpen = { tid: 't1', sid: 's1' }), drawerHtml(task('t1'))),
  'the comments of a task': () => ((S.ui.drawerTab = 'comments'), drawerHtml(task('t1'))) + (canComment(task('t1')) ? menu({ type: 'emoji', id: 'c1' }) : ''),
  'the inbox': () => page('inbox', {}, { inboxSel: 'n1' }) + page('notifications'),
  'a board': () => tab('board'),
  'a list': () => tab('list'),
  'a table': () => tab('table'),
  'a month': () => tab('calendar'),
  'a week': () => tab('calendar', { calMode: 'week' }),
  'a timeline': () => tab('timeline'),
  'the overview of a project': () => tab('overview'),
  'an empty project': () => ((S.data.tasks = []), tab('list')),
  'an empty timeline': () => ((S.data.tasks = []), tab('timeline')),
  'the files of a project': () => tab('files') + tab('files', { fileView: 'list' }),
  'no files': () => ((S.data.files = []), tab('files') + drawerHtml(task('t1'))),
  'the menu of a file': () => menu({ type: 'ctx', ctx: 'file', id: 'f0' }),
  'a file': () => modalHtml({ type: 'filePreview', id: 'f0' }),
  'a saved view': () => tab('v:v1') + menu({ type: 'ctx', ctx: 'savedview', vid: 'v1' }),
  home: () => page('home'),
  'all tasks': () => page('tasks'),
  'my tasks': () => page('mytasks'),
  calendar: () => page('calendar'),
  timeline: () => page('timeline'),
  overview: () => page('overview'),
  projects: () => page('projects'),
  archive: () => page('archive') + page('archive', {}, { archTab: 'projects' }),
  'settings of projects': () => page('settings', { sec: 'projects' }),
  'the menu of a task': () => menu({ type: 'ctx', ctx: 'task', id: 't1' }),
  'the menu of a project': () => menu({ type: 'ctx', ctx: 'project', id: 'p1' }),
  'the menu of a column': () => menu({ type: 'ctx', ctx: 'column', id: 'todo', key: 'p:p1' }) + menu({ type: 'ctx', ctx: 'column', id: 'done', key: 'p:p1' }),
  'the menu for something new': () => menu({ type: 'create' }),
};

/* What changes a task or something in a project, and what changes the project itself. Written out, so that something new has to be put in a list. */
const EDIT = [
  ...['status', 'priority', 'assignee', 'labels', 'date', 'project', 'deps', 'recur', 'estimate', 'subassignee'].map(p => `pop:${p}`),
  ...['bulk-status', 'bulk-assignee', 'bulk-priority'].map(p => `pop:${p}`),
  ...['toggleDone', 'editTask', 'dupTask', 'archiveTask', 'delTask', 'ctxStatus', 'ctxAssign', 'ctxPrio', 'ctxMove', 'bulkDelete', 'selRow', 'selAll'],
  ...['toggleSub', 'promoteSub', 'rmSub', 'startComposer', 'newTask', 'colAdd', 'colDoneAll', 'colArchive', 'colSortPrio', 'milestone'],
  ...['in:uploadFiles', 'drop:files', 'renameFile', 'dupFile', 'delFile', 'detachFile'],
  ...['saveView', 'renameView', 'delView', 'restoreTask', 'purgeTask'],
  ...['drag:card', 'drag:row', 'drag:cal', 'bar', 'contenteditable', 'cmd', 'dbl:editTitle', 'dbl:editCell'],
  ...['blur:commitDrawerTitle', 'blur:commitSubTitle', 'enter:addSub', 'in:subNote'],
];
const FULL = ['pop:pstatus', 'editProject', 'archiveProject', 'delProject', 'restoreProject'];
const COMMENT = ['in:draft', 'postComment', 'insertAt', 'react', 'pop:emoji'];
const CREATE = ['newProject', 'dupProject'];
const READ = [
  ...[
    'openTask',
    'openSub',
    'closeSub',
    'subNav',
    'expandRow',
    'share',
    'closeDrawer',
    'toggleDrawerFull',
    'toggleFavTask',
    'toggleFavProj',
    'copyLink',
    'ctxBtn',
  ],
  ...['go', 'goTasks', 'goFilteredList', 'openProject', 'projUp', 'projDown', 'set', 'setViewMode', 'sortBy', 'toggleGroup', 'toggleCol', 'colCollapse'],
  ...['clearFilters', 'clearSel', 'calNav', 'tlToday', 'toggleSide', 'openMnav', 'toggleExpand', 'openPalette', 'skipToContent', 'closeMnav', 'back'],
  ...['ws', 'help', 'user', 'filter', 'sort', 'group', 'cols', 'daylist', 'create'].map(p => `pop:${p}`),
  ...['previewFile', 'downloadFile', 'openFileTask', 'closeModal', 'in:fileQ', 'in:fileType', 'in:fileSort'],
  ...['delComment', 'selNotif', 'openNotif', 'toggleRead', 'markAllRead', 'toggleUnreadOnly'],
  ...['drag:proj', 'in:viewQ', 'in:tlGroup', 'in:projQ', 'in:projStatus', 'in:projSort', 'in:setPref', 'in:prefSel', 'in:prefToggle', 'noop'],
];
function offers(html) {
  const found = new Set();
  for (const [tag] of html.matchAll(/<\w[^>]*>/g)) {
    const at = name => tag.match(new RegExp(`\\s${name}=["']([^"']*)["']`))?.[1];
    // A box that can't be changed only shows something.
    if (/\s(disabled|readonly)[\s>]/.test(tag)) continue;
    const a = at('data-a');
    if (a) found.add(a === 'pop' ? `pop:${at('data-pop')}` : a);
    for (const kind of ['card', 'row', 'cal', 'proj']) if (at(`data-drag-${kind}`) && at('draggable') === 'true') found.add(`drag:${kind}`);
    if (at('data-bar')) found.add('bar');
    if (at('data-dropzone') || at('data-dropzone-task')) found.add('drop:files');
    if (at('contenteditable') === 'true') found.add('contenteditable');
    if (at('data-cmd')) found.add('cmd');
    for (const [attr, name] of Object.entries({ 'data-dbl': 'dbl', 'data-blur': 'blur', 'data-key-enter': 'enter', 'data-in': 'in' }))
      if (at(attr)) found.add(`${name}:${at(attr)}`);
  }
  return found;
}
const give = perm => (proj('p1').perm = perm);
const known = new Set([...COMMENT, ...EDIT, ...FULL, ...CREATE, ...READ]);
const extra = (html, allowed) => [...offers(html)].filter(x => !allowed.includes(x));

describe.each(Object.entries(SCREENS))('%s', (name, draw) => {
  it.each(['view', 'comment'])('offers nothing that changes something with "%s"', perm => {
    give(perm);
    const html = draw();
    expect(html.length).toBeGreaterThan(name.startsWith('the menu for') ? -1 : 50);
    expect(extra(html, [...READ, ...(perm === 'comment' ? COMMENT : []), 'enter:blur'])).toEqual([]);
  });
  it('offers what belongs to "edit" and "full"', () => {
    give('edit');
    expect(extra(draw(), [...READ, ...COMMENT, ...EDIT, 'enter:blur'])).toEqual([]);
    give('full');
    expect(extra(draw(), [...READ, ...COMMENT, ...EDIT, ...FULL, 'enter:blur'])).toEqual([]);
  });
});
it('offers everything somewhere to someone who may do everything', () => {
  give('full');
  D().ws.permCreate = true;
  D().projects.push(aProject('p2', 'MA', { archived: true }));
  const seen = new Set();
  const d = structuredClone(S.data);
  for (const draw of Object.values(SCREENS)) {
    S.data = structuredClone(d);
    Object.assign(S.ui, { subOpen: null, calMode: 'month', archTab: 'tasks' });
    for (const x of offers(draw())) seen.add(x);
  }
  expect([...COMMENT, ...EDIT, ...FULL, ...CREATE].filter(x => !seen.has(x))).toEqual([]);
  expect([...seen].filter(x => !known.has(x) && x !== 'enter:blur')).toEqual([]);
});

const NO = 'You can view this project, but not change it.';
it.each([
  ['a status', () => ((S.ui.pop = { type: 'status', id: 't1' }), A.popPick(el({ v: 'done' })))],
  ['a checkbox', () => A.toggleDone(el({ id: 't1' }))],
  ['a title', () => BLUR.commitDrawerTitle(el({ id: 't1', value: 'New' }))],
  ['renaming in the list', () => DBL.editTitle({ closest: () => ({ dataset: { taskRow: 't1' } }) })],
  ['renaming in the table', () => DBL.editCell(el({ id: 't1', f: 'title' }))],
  ['E for the dialog', () => A.editTask(el({ id: 't1' }))],
  ['a finished subtask', () => A.toggleSub(el({ id: 't1', sid: 's1' }))],
  ['a new subtask', () => KEY.addSub(el({ id: 't1', value: 'More' }))],
  ['a subtask that becomes a task', () => A.promoteSub(el({ id: 't1', sid: 's1' }))],
  ['a copy', () => A.dupTask(el({ id: 't1' }))],
  ['the archive', () => A.archiveTask(el({ id: 't1' }))],
  ['deleting', () => A.delTask(el({ id: 't1' }))],
  ['a milestone', () => A.milestone(el({ project: 'p1' }))],
  ['a saved view', () => A.saveView(el({ id: 'p1' }))],
  ['the settings of the project', () => A.editProject(el({ id: 'p1' }))],
  ['the status of the project', () => ((S.ui.pop = { type: 'pstatus', id: 'p1' }), A.popPick(el({ v: 'risk' })))],
])("a shortcut can't change a task you may only view: %s", async (_, act) => {
  give('view');
  const before = structuredClone(S.data);
  act();
  await settle();
  expect(S.data).toEqual(before);
  expect([sent, S.ui.modals, S.ui.editCell]).toEqual([[], [], null]);
  expect(said()).toBe(NO);
});

it.each([
  ['a task', () => (A.editTask(el({ id: 't1' })), (S.ui.form.title = 'New')), () => A.submitTask()],
  ['a new task', () => (A.newTask(), (S.ui.form.title = 'New')), () => A.submitTask()],
  ['a milestone', () => A.milestone(el({ project: 'p1' })), () => A.saveMilestone()],
  ['a project', () => A.editProject(el({ id: 'p1' })), () => A.submitProject()],
])('a dialog that was already open keeps what was typed, and saves nothing: %s', async (_, open, save) => {
  open();
  give('view');
  save();
  await settle();
  expect([sent, S.ui.modals.length, said()]).toEqual([[], 1, NO]);
});
it('takes the blockers out of a deleted project along, also when it is undone', async () => {
  D().projects.push(aProject('p2', 'MA'));
  D().projOrder.push('p2');
  task('t1').project = 'p2';
  A.delProject(el({ id: 'p1' }));
  S.ui.confirmText = 'Project WR';
  A.confirmOk();
  expect(task('t1').deps).toEqual([]);
  clickToast();
  expect(task('t1').deps).toEqual(['t2']);
  await settle();
});

it.each([
  ['N', () => A.newTask(), "You can't add tasks to any project yet."],
  ['P', () => A.newProject(), 'Only admins can create projects here.'],
])('the shortcut %s says why it does nothing', (_, act, message) => {
  give('comment');
  act();
  expect([S.ui.modals, said()]).toEqual([[], message]);
});

describe('a mixed selection changes only what it may', () => {
  beforeEach(() => {
    D().projects.push(aProject('p2', 'MA', { perm: 'view' }));
    D().projOrder.push('p2');
    task('t2').project = 'p2';
    S.ui.sel = new Set(['t1', 't2', 't3']);
  });
  it('a priority', async () => {
    A.bulkSet(el({ f: 'priority', v: 'urgent' }));
    await settle();
    expect(D().tasks.map(t => t.priority)).toEqual(['urgent', 'none', 'urgent', 'none']);
    expect(sent.flatMap(c => c.payload.items.map(i => i.id))).toEqual(['t1', 't3']);
    expect(said()).toBe("Updated 2 tasks. You can't change the other one.");
  });
  it('deleting', async () => {
    A.bulkDelete();
    expect(S.ui.modals[0].title).toBe('Delete 2 tasks?');
    A.confirmOk();
    await settle();
    expect(sent).toEqual([{ type: 'task.delete', payload: { ids: ['t1', 't3'] } }]);
  });
  it('nothing at all', () => {
    give('view');
    A.bulkSet(el({ f: 'priority', v: 'urgent' }));
    A.bulkDelete();
    expect([sent, S.ui.modals, said()]).toEqual([[], [], NO]);
  });
  it('a whole column', async () => {
    S.ui.pop = { type: 'ctx', ctx: 'column', id: 'todo', key: 'tasks' };
    A.colDoneAll(el({ id: 'todo' }));
    await settle();
    expect(task('t2').status).toBe('todo');
    expect(said()).toBe('Marked 2 tasks as done');
  });
  it('and leaves the others out when tasks are changed together', async () => {
    updateTasks(['t1', 't2'].map(id => ({ id, patch: { title: 'New' } })));
    await settle();
    expect(sent).toEqual([{ type: 'task.update', payload: { id: 't1', patch: { title: 'New' } } }]);
    expect([canEditTask(task('t1')), canEditTask(task('t2')), canEditTask(undefined)]).toEqual([true, false, false]);
  });
});

it('only offers projects someone may add tasks to', () => {
  for (const [id, perm] of [
    ['p2', 'comment'],
    ['p3', 'edit'],
  ]) {
    D().projects.push(aProject(id, id, { perm }));
    D().projOrder.unshift(id);
  }
  give('view');
  A.newTask();
  expect(S.ui.form.project).toBe('p3');
  S.ui.pop = { q: '' };
  const html = menu({ type: 'project', id: '__form' });
  expect([html.includes('Project p3'), html.includes('Project p2'), html.includes('Project WR')]).toEqual([true, false, false]);
});

describe('people to give a task to', () => {
  const names = (pop, open = true) => {
    S.ui.pop = { q: '' };
    return ['Budi', 'Sari', 'Ani', 'Dedi'].filter(name => menu(pop).includes(`${name}`) === open);
  };
  beforeEach(() => {
    for (const [id, name, role] of [
      ['m3', 'Ani', 'Member'],
      ['m4', 'Dedi', 'Guest'],
    ])
      D().members.push({ id, name, role, email: '', status: 'active', c: '#5A67D8' });
  });
  it('leaves out who can not open the project', () => {
    expect(names({ type: 'assignee', id: 't1' })).toEqual(['Budi', 'Sari', 'Ani']);
    proj('p1').access = 'private';
    expect(names({ type: 'assignee', id: 't1' })).toEqual(['Budi', 'Sari']);
    expect(names({ type: 'subassignee', id: 't1', sid: 's1' })).toEqual(['Budi', 'Sari']);
    proj('p1').members.push('m4');
    expect(names({ type: 'assignee', id: 't1' })).toEqual(['Budi', 'Sari', 'Dedi']);
  });
  it('for a selection, needs all of its projects', () => {
    D().projects.push(aProject('p2', 'MA', { access: 'private', members: ['m1', 'm3'] }));
    task('t2').project = 'p2';
    S.ui.sel = new Set(['t1', 't2']);
    expect(names({ type: 'bulk-assignee' })).toEqual(['Budi', 'Ani']);
  });
  it('clears the person when a new task goes to a project that they can not open', () => {
    D().projects.push(aProject('p2', 'MA', { access: 'private', members: ['m1'] }));
    A.newTask();
    S.ui.form.assignee = 'm3';
    S.ui.pop = { type: 'project', id: '__form' };
    A.popPick(el({ v: 'p2' }));
    expect(S.ui.form).toMatchObject({ project: 'p2', assignee: null });
  });
});

describe('a task that waits for one in a private project', () => {
  beforeEach(() => (task('t1').deps = ['hidden', 't2']));
  it('shows a private blocker without its title', () => {
    const html = drawerHtml(task('t1'));
    expect(html).toContain('Private task');
    expect(html).toContain('class="lock"');
    expect(html).not.toContain('hidden"');
    S.views['p:p1'] = undefined;
    S.ui.pop = null;
    tab('table');
    S.views['p:p1'].hidden = [];
    expect(tab('table')).toContain('Private task');
  });
  it('keeps a private blocker when another one is removed', async () => {
    S.ui.pop = { type: 'deps', id: 't1', q: '' };
    A.popToggleDep(el({ v: 't2' }));
    await settle();
    expect(task('t1').deps).toEqual(['hidden']);
    expect(sent.at(-1).payload.patch).toEqual({ deps: ['hidden'] });
  });
});

it('the command menu only has what someone may do', () => {
  const ids = () => commands().map(c => c.id);
  give('view');
  expect(ids()).not.toContain('c-task');
  expect(ids()).not.toContain('c-proj');
  give('edit');
  D().ws.permCreate = true;
  expect(ids()).toEqual(expect.arrayContaining(['c-task', 'c-proj']));
});
it('a favorite is still possible for someone who may only view', async () => {
  give('view');
  A.toggleFavTask(el({ id: 't1' }));
  await settle();
  expect([sent.at(-1).type, toasts.length]).toEqual(['favorite.set', 1]);
});
