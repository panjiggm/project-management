import { beforeEach, expect, it, vi } from 'vitest';
import { answers, clickToast, el, fields, reset, said, sent, settle } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', async () => {
  const { S } = await import('../../src/core/store.js');
  const { linkTo, pushAddress } = await import('../../src/shell/address.js');
  const go = (route, params = {}) => (pushAddress(linkTo(route, params)), Object.assign(S.ui, { route, params }));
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
const { D, S, proj } = await import('../../src/core/store.js');
const { A } = await import('../../src/actions/actions.js');

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
beforeEach(async () => {
  await settle(); // whatever the test before left behind
  reset(S);
});
const confirm = () => A.confirmOk();
const form = values => {
  Object.assign(S.ui.pform, values);
  Object.assign(fields, { '#p-name': values.name ?? S.ui.pform.name, '#p-desc': values.desc ?? S.ui.pform.desc });
  A.submitProject();
};

it('creates a project that shows at once', async () => {
  A.newProject();
  form({ name: ' Kopi Baru ', tmpl: 'web', due: '2027-01-31' });
  const [id] = D().projOrder;
  expect(proj(id)).toMatchObject({ key: 'KB', name: 'Kopi Baru', status: 'planning', perm: 'full', members: ['m1'] });
  expect(said()).toBe('Created Kopi Baru with 6 starter tasks');
  await settle();
  expect(sent).toEqual([
    {
      type: 'project.create',
      payload: {
        id: uuid,
        name: 'Kopi Baru',
        desc: '',
        icon: expect.any(String),
        color: 'indigo',
        lead: 'm1',
        start: expect.any(String),
        due: '2027-01-31',
        template: 'web',
      },
    },
  ]);
  expect(sent[0].payload.id).toBe(id);
});

it('takes over the key of the server, also in the address, without a step in the history', async () => {
  A.newProject();
  form({ name: 'Kopi Baru', tmpl: 'blank' });
  const [id] = D().projOrder;
  expect(location.pathname).toMatch(/^\/kopi\/project\/kb/i);
  answers.push([{ entity: 'project', id, op: 'put', data: { ...proj(id), key: 'KBX' } }]);
  history.pushState.mockClear();
  await settle();
  expect(location.pathname).toMatch(/^\/kopi\/project\/kbx/i);
  expect(history.pushState).not.toHaveBeenCalled();
});

it('sends only what was changed in the settings of a project', async () => {
  A.editProject(el({ id: 'p1' }));
  form({ name: 'New name', color: 'rose' });
  await settle();
  expect(sent).toEqual([{ type: 'project.update', payload: { id: 'p1', patch: { name: 'New name', color: 'rose' } } }]);
  expect(proj('p1')).toMatchObject({ name: 'New name', color: 'rose' });
});

it('sends nothing when nothing was changed', async () => {
  A.editProject(el({ id: 'p1' }));
  form({});
  await settle();
  expect(sent).toEqual([]);
  expect(S.ui.modals).toEqual([]);
});

const move = (type, payload) => ({ type, payload });
it.each([
  [
    'a status',
    () => ((S.ui.pop = { type: 'pstatus', id: 'p1' }), A.popPick(el({ v: 'active' }))),
    move('project.update', { id: 'p1', patch: { status: 'active' } }),
  ],
  ['a copy', () => A.dupProject(el({ id: 'p1' })), move('project.duplicate', { id: 'p1', newId: uuid, start: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })],
  ['archiving', () => (A.archiveProject(el({ id: 'p1' })), confirm()), move('project.archive', { id: 'p1' }), move('project.unarchive', { id: 'p1' })],
  ['taking out of the archive', () => ((proj('p1').archived = true), A.restoreProject(el({ id: 'p1' }))), move('project.unarchive', { id: 'p1' })],
  [
    'deleting',
    () => (A.delProject(el({ id: 'p1' })), (S.ui.confirmText = 'Project WR'), confirm()),
    move('project.delete', { id: 'p1' }),
    move('project.restore', { id: 'p1' }),
  ],
  ['moving down', () => A.projDown(el({ id: 'p1' })), move('project.reorder', { order: ['p2', 'p1'] })],
  ['moving up', () => A.projUp(el({ id: 'p2' })), move('project.reorder', { order: ['p2', 'p1'] })],
  ['a favorite project', () => A.toggleFavProj(el({ id: 'p1' })), move('favorite.set', { kind: 'project', id: 'p1', on: true })],
  ['a favorite task', () => A.toggleFavTask(el({ id: 't1' })), move('favorite.set', { kind: 'task', id: 't1', on: true })],
  ['deleting a view', () => A.delView(el({ id: 'v1' })), move('view.delete', { id: 'v1' })],
])('saves %s', async (_, act, command, undo) => {
  const before = structuredClone(D());
  act();
  await settle();
  expect(sent).toEqual([command]);
  if (!undo) return;
  clickToast();
  await settle();
  expect(sent).toEqual([command, undo]);
  expect(
    D()
      .projects.map(p => [p.id, p.archived])
      .sort(),
  ).toEqual(before.projects.map(p => [p.id, p.archived]).sort());
  expect(D()).toMatchObject({ projOrder: before.projOrder });
  expect(D().tasks).toHaveLength(before.tasks.length);
});

it('saves a view with its filters, and a new name', async () => {
  S.views['p:p1'] = { filters: [{ f: 'status', op: 'is', v: ['todo'] }], sort: { f: 'manual', dir: 1 }, colW: {}, hide: [] };
  A.saveView(el({ id: 'p1' }));
  Object.assign(fields, { '#sv-name': 'Open', '#sv-type': 'board' });
  A.saveViewSubmit();
  const view = D().savedViews.at(-1);
  A.renameView(el({ id: view.id }));
  fields['#prompt-in'] = 'Still open';
  A.promptSubmit();
  await settle();
  expect(sent).toEqual([
    { type: 'view.create', payload: { id: uuid, project: 'p1', name: 'Open', type: 'board', filters: [{ f: 'status', op: 'is', v: ['todo'] }] } },
    { type: 'view.rename', payload: { id: view.id, name: 'Still open' } },
  ]);
  expect(D().savedViews.at(-1).name).toBe('Still open');
});

it('leaves alone what changed elsewhere while the dialog was open', async () => {
  A.editProject(el({ id: 'p1' }));
  Object.assign(proj('p1'), { color: 'rose', due: '2027-05-05', desc: 'Newer' });
  form({ name: 'New name' });
  await settle();
  expect(sent).toEqual([{ type: 'project.update', payload: { id: 'p1', patch: { name: 'New name' } } }]);
  expect(proj('p1')).toMatchObject({ color: 'rose', due: '2027-05-05', desc: 'Newer' });
});
