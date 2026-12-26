import { beforeEach, describe, expect, it, vi } from 'vitest';
import './page.js';
import { seed } from '../fixtures/seed.js';

const EVIL = `"'><img src=x onerror=boom>`;

/* Hidden pages count too: they open later, and nobody will think of this then. */
vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  go: () => {},
  render: () => {},
  fxSet: () => {},
  fxc: () => '',
  focusKey: () => null,
  tryFocus: () => {},
  autosize: () => {},
  reduceMotion: () => true,
  showPage: () => {},
  ROUTE_ICONS: {},
}));
vi.mock('../../src/core/features.js', () => ({ PROTOTYPE: true, routeReady: () => true, settingReady: () => true }));
vi.stubGlobal('window', globalThis);
const { D, S } = await import('../../src/core/store.js');
for (const name of ['archive', 'milestones', 'subtasks', 'teams', 'people']) await import(`../../src/actions/${name}.js`);
const { renderShell } = await import('../../src/shell/layout.js');
const { renderLayer, commentHtml } = await import('../../src/overlays/drawer.js');
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { SET_NAV } = await import('../../src/pages/settings.js');
const { PTABS } = await import('../../src/pages/project.js');
const { av } = await import('../../src/ui/helpers.js');
const { renderAuth } = await import('../../src/pages/auth.js');
const { A } = await import('../../src/actions/actions.js');
const { lockedProject } = await import('../../src/sync/data.js');
const { uploads } = await import('../../src/sync/uploads.js');
const { viewOf } = await import('../../src/shell/view-engine.js');

/* Everything a person can type. Descriptions of tasks are HTML, which the server cleans. */
function evilData() {
  const d = seed();
  const now = Date.now();
  const spoil = (list, ...names) => list.forEach(x => names.forEach(n => (x[n] = EVIL)));
  d.teams = ['product', 'design', 'eng', 'mkt'].map(id => ({ id, icon: 'users', c: '#5A67D8' }));
  spoil(d.teams, 'name', 'desc');
  spoil([d.ws, ...d.workspaces], 'name');
  spoil(d.members, 'name', 'email', 'title', 'tz');
  spoil(d.projects, 'name', 'desc');
  d.projects.forEach((p, i) => {
    Object.assign(p, { updatedAt: now, archived: false, access: 'workspace', perm: 'full' });
    p.milestones = [{ id: `ms${i}`, date: p.due }];
    spoil(p.milestones, 'name');
  });
  d.projects[6].archived = true;
  spoil(d.tasks, 'title');
  d.tasks.forEach((t, i) => {
    Object.assign(t, { deps: [d.tasks[(i + 1) % d.tasks.length].id], fav: true, desc: '' });
    if (!t.subtasks.length) t.subtasks = [{ id: `s${i}`, done: false, assignee: 'm1', due: null }];
    spoil(t.subtasks, 'title', 'note');
  });
  d.tasks[2].archived = true;
  spoil(d.comments, 'text');
  d.comments.forEach(c => Object.assign(c, { re: { '👍': ['m2'] }, mentions: ['m2'] }));
  spoil(d.activity, 'verb', 'extra');
  spoil(d.notifs, 'text', 'snippet');
  // One that shows a picture, and ones that don't.
  d.files.forEach((f, i) => Object.assign(f, { name: EVIL + ['.png', '.pdf', ''][i % 3], size: 100, task: 't4' }));
  spoil(d.events, 'title', 'time');
  spoil(d.savedViews, 'name');
  spoil(d.sessions, 'dev', 'loc', 'at');
  d.projects.push(lockedProject({ id: 'p9', key: 'SE', name: EVIL, icon: 'globe', color: 'blue', lead: 'm2', locked: true }));
  d.people = d.members;
  return d;
}
const calm = structuredClone(S.ui);
beforeEach(() => {
  uploads.clear();
  S.data = evilData();
  // Too big, so they fail at once, with their name on the page.
  for (const task of ['t4', null]) uploads.add([{ name: EVIL, size: 1e9 }], { slug: S.data.ws.url, project: 'p1', task });
  uploads.list().forEach(u => (u.error = EVIL));
  S.prefs.name = S.prefs.title = EVIL;
  S.views = {};
  S.recent = [EVIL];
  Object.assign(S.ui, structuredClone(calm), {
    ...{
      boot: 'ready',
      searchQ: EVIL,
      projQ: '',
      drafts: { t4: { text: EVIL, people: [{ id: 'm2', name: EVIL }] } },
      openTasks: { t1: true, t3: true },
      expanded: { p1: true },
      openGroups: {},
    },
    ...{ devices: [{ id: EVIL, userAgent: EVIL, ip: EVIL, signedInAt: Date.now(), current: false }], inboxSel: 'n1' },
  });
});
const safe = html => {
  expect(html.length).toBeGreaterThan(20);
  const at = html.indexOf('<img src=x');
  expect(at < 0 ? '' : html.slice(Math.max(0, at - 200), at + 40)).toBe('');
};
/* A page that breaks shows an error message, which would pass as safe. */
const shown = html => {
  if (S.ui.route !== 'states') expect(html).not.toContain('Something went wrong');
  safe(html);
};

const PAGES = ['home', 'inbox', 'mytasks', 'favorites', 'notifications', 'search', 'overview', 'projects', 'tasks', 'calendar', 'timeline'];
const MORE = ['members', 'teams', 'activity', 'system', 'states', 'archive'];
const EVERY_PAGE = [
  ...[...PAGES, ...MORE].map(r => [r, {}]),
  ...['m1', 'm2', 'm8'].map(id => ['member', { id }]),
  ...['design', 'mkt'].map(id => ['team', { id }]),
  ...[...PTABS.map(([tab]) => tab), 'v:v1'].map(tab => ['project', { id: 'p1', tab }]),
  ['project', { id: 'p9' }],
  ...SET_NAV.flatMap(([, items]) => items.map(([sec]) => ['settings', { sec }])),
];
it.each(EVERY_PAGE)('the page %s %o escapes what people typed', (route, params) => {
  Object.assign(S.ui, { route, params });
  shown(renderShell());
});

it.each([
  ['the projects as a list', 'projects', { projView: 'list' }],
  ['the projects as a table', 'projects', { projView: 'table' }],
  ['a search for projects', 'projects', { projQ: EVIL }],
  ['the archived projects', 'archive', { archTab: 'projects' }],
  ['the tasks in a calendar', 'mytasks', { myView: 'calendar' }],
  ['the week in a calendar', 'calendar', { calMode: 'week' }],
  ['the timeline by project', 'timeline', { tlGroup: 'project' }],
  ['the timeline by person', 'timeline', { tlGroup: 'assignee' }],
  ['the roles', 'members', { membersTab: 'roles' }],
  ['a title being edited', 'tasks', { editCell: { id: 't1', f: 'title' } }],
  ['the files as a list', 'project', { params: { id: 'p1', tab: 'files' }, fileView: 'list' }],
  ['a search for files', 'project', { params: { id: 'p1', tab: 'files' }, fileQ: EVIL }],
  ['a search that finds something', 'search', { searchQ: 'img' }],
])('%s escapes what people typed', (_, route, ui) => {
  Object.assign(S.ui, { route, params: {}, ...ui });
  shown(renderShell());
});
it.each(['list', 'board', 'table'].flatMap(mode => ['assignee', 'project', 'status'].map(group => [mode, group])))('tasks in a %s by %s', (mode, group) => {
  Object.assign(viewOf('tasks'), { mode, group, filters: [{ f: 'project', op: 'is', v: ['p1', 'p2'] }] });
  Object.assign(S.ui, { route: 'tasks', params: {} });
  shown(renderShell());
});

describe('on top of a page', () => {
  const POPS = [
    ...['status', 'priority', 'assignee', 'labels', 'project', 'recur', 'estimate', 'date'].flatMap(type => [
      { type, id: 't4' },
      { type, id: '__form' },
    ]),
    { type: 'deps', id: 't4' },
    ...['create', 'ws', 'user', 'help', 'emoji', 'bulk-status', 'bulk-priority', 'bulk-assignee'].map(type => ({ type })),
    ...['sort', 'group', 'cols', 'filter'].map(type => ({ type, key: 'tasks' })),
    ...[0, 1, 2].map(i => ({ type: 'fvals', key: 'tasks', i })),
    { type: 'subassignee', id: 't4', first: true },
    { type: 'pstatus', id: 'p1' },
    { type: 'role', id: 'm2' },
    { type: 'event', id: 'e1' },
    { type: 'daylist' },
    ...[
      ['task', 't4'],
      ['project', 'p1'],
      ['column', 'todo'],
      ['member', 'm8'],
      ['file', 'f1'],
    ].map(([ctx, id]) => ({ type: 'ctx', ctx, id })),
    { type: 'ctx', ctx: 'savedview', vid: 'v1' },
  ];
  it.each(POPS)('the menu %o', pop => {
    viewOf('tasks').filters = ['assignee', 'project', 'status'].map(f => ({ f, op: 'is', v: [] }));
    A.newTask({ dataset: {} });
    S.ui.pop = { field: 'due', m: '2026-12-01', date: D().events[0].date, q: '', x: 0, y: 0, ...pop };
    if (pop.first) S.ui.pop.sid = D().tasks.find(t => t.id === pop.id).subtasks[0].id;
    const html = popHtml(S.ui.pop);
    safe(html);
    S.ui.pop.q = EVIL;
    safe(popHtml(S.ui.pop) || html);
  });

  it.each([
    ['share', () => ({ id: 'p1', q: EVIL, err: EVIL, level: 'edit' })],
    ['share', () => ((D().projects[0].perm = 'view'), { id: 'p1', q: '', level: 'edit' })],
    ['invite', () => ((S.ui.errors = { invite: EVIL }), (S.ui.inviteDraft = EVIL), {})],
    ['confirm', () => ({ title: EVIL, body: '', ok: EVIL, needs: EVIL })],
    ['prompt', () => ({ title: EVIL, label: EVIL, value: EVIL })],
    ['shortcuts', () => ({})],
    ['team', () => ({})],
    ['team', () => ({ edit: 'design' })],
    ...[0, 1, 2].map(i => ['filePreview', () => ({ id: D().files[i].id })]),
    ['milestone', () => ({ project: 'p1', id: 'ms0', name: EVIL, date: EVIL })],
    ['saveView', () => ({ pid: 'p1', nf: 1 })],
  ])('the dialog %s', (type, more) => {
    S.ui.tform = { name: EVIL, desc: EVIL, icon: 'users', c: '#5A67D8', members: ['m1'] };
    safe(modalHtml({ type, ...more() }));
  });
  it.each([
    ['a new task', () => A.newTask({ dataset: {} })],
    ['an old task', () => A.editTask({ dataset: { id: 't4' } })],
    ['a new project', () => A.newProject()],
    ['an old project', () => A.editProject({ dataset: { id: 'p1' } })],
    ['deleting a task', () => A.delTask({ dataset: { id: 't4' } })],
    ['deleting a project', () => A.delProject({ dataset: { id: 'p1' } })],
    ['archiving a project', () => A.archiveProject({ dataset: { id: 'p1' } })],
    ['deleting for good', () => A.purgeTask({ dataset: { id: 't4' } })],
    ['removing a person', () => ((D().projects[0].lead = 'm2'), A.removeMember({ dataset: { id: 'm2' } }))],
    ['cancelling an invitation', () => ((D().members[1].status = 'invited'), A.removeMember({ dataset: { id: 'm2' } }))],
  ])('the dialog for %s', (_, open) => {
    open();
    if (S.ui.form && S.ui.modals.at(-1)?.type === 'task') {
      Object.assign(S.ui.form, { title: EVIL, desc: EVIL, subtasks: [{ title: EVIL }], files: [{ name: EVIL, size: 5 }] });
    }
    expect(S.ui.modals).toHaveLength(1);
    safe(modalHtml(S.ui.modals[0]));
  });

  it.each(['comments', 'activity'])('an open task with its %s', drawerTab => {
    Object.assign(S.ui, {
      drawer: 't4',
      drawerTab,
      mention: { tid: 't4', q: '', field: 'd-cmt', end: 0 },
    });
    shown(renderLayer());
    S.ui.subOpen = { tid: 't4', sid: D().tasks.find(t => t.id === 't4').subtasks[0].id };
    shown(renderLayer());
  });
  it('a comment', () => safe(commentHtml(D().comments[0])));
  it.each([
    ['cmd', ''],
    ['cmd', EVIL],
    ['search', 'img'],
    ['ws', ''],
  ])('the command menu in mode %s with "%s"', (mode, q) => {
    S.ui.palette = { mode, q, hl: 0, scope: 'all' };
    shown(renderLayer());
  });
});

it.each(['login', 'signup', 'forgot', 'forgot-sent', 'reset', 'reset-done', 'verify', 'code'])('the screen %s', auth => {
  Object.assign(S.ui, { auth, tfa: { code: EVIL }, af: { email: EVIL, name: EVIL }, errors: { form: EVIL, email: EVIL, name: EVIL } });
  safe(renderAuth());
});
it.each([
  ['someone signed out', null, {}],
  ['the right person', EVIL, {}],
  ['someone else', 'budi@mail.com', {}],
  ['someone too late', null, { failed: true }],
])('an invitation for %s', (_, email, more) => {
  S.email = email;
  Object.assign(S.ui, { auth: 'invite', errors: { form: EVIL }, invite: { workspace: { name: EVIL, color: '#5A67D8' }, email: EVIL, token: 'x', ...more } });
  safe(renderAuth());
});
it.each([0, 1, 2, 3, 4, 5])('step %d of setting up', onb => {
  const onbData = { use: 'product', team: 'kanban', ws: EVIL, url: EVIL, project: EVIL, tmpl: 'blank', emails: EVIL };
  Object.assign(S.ui, { auth: 'onboarding', onb, onbData, errors: { form: EVIL, ws: EVIL, url: EVIL, project: EVIL, invite: EVIL } });
  safe(renderAuth());
});
it('initials', () => {
  D().members[0].name = '<b >c';
  expect(av('m1')).toMatch(/>&lt;&gt;<\/span>$/);
});
