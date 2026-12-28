import { beforeEach, expect, it, vi } from 'vitest';
import { clickToast, el, fields, reset, sent, settle } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, wsLogo: () => '' }));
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
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: (await import('./page.js')).fakeApi }));
const { S, proj } = await import('../../src/core/store.js');
const { A } = await import('../../src/actions/actions.js');
await import('../../src/actions/milestones.js');

const list = () => proj('p1').milestones;
const fill = (name, date) => Object.assign(fields, { '#ms-name': name, '#ms-date': date });
beforeEach(async () => {
  await settle();
  reset(S);
  S.ui.errors = {};
  proj('p1').milestones = [{ id: 'm9', name: 'Beta', date: '2027-02-01' }];
});

it('adds a milestone', async () => {
  A.milestone(el({ project: 'p1' }));
  fill('  Launch ', '2027-01-05');
  A.saveMilestone();
  await settle();
  const added = { id: expect.stringMatching(/^[0-9a-f-]{36}$/), name: 'Launch', date: '2027-01-05' };
  expect(list()).toEqual([{ id: 'm9', name: 'Beta', date: '2027-02-01' }, added]);
  expect(sent).toEqual([{ type: 'milestone.create', payload: { project: 'p1', ...added } }]);
  expect(S.ui.modals).toEqual([]);
});

it.each([
  ['', '', { msName: 'Name the milestone', msDate: 'Pick a date' }],
  ['Launch', '', { msDate: 'Pick a date' }],
  [' ', '2027-01-05', { msName: 'Name the milestone' }],
])('asks for what is missing in "%s", "%s", and keeps the rest', (name, date, errors) => {
  A.milestone(el({ project: 'p1' }));
  fill(name, date);
  A.saveMilestone();
  expect(S.ui.errors).toEqual(errors);
  expect(S.ui.modals).toEqual([expect.objectContaining({ name: name.trim(), date })]);
  expect(sent).toEqual([]);
});

it('sends only what was changed', async () => {
  const change = async (name, date) => {
    A.milestone(el({ project: 'p1', id: 'm9' }));
    fill(name, date);
    A.saveMilestone();
    await settle();
  };
  await change('Beta', '2027-02-01');
  expect(sent).toEqual([]);
  await change('Beta', '2027-02-03');
  expect(sent).toEqual([{ type: 'milestone.update', payload: { id: 'm9', patch: { date: '2027-02-03' } } }]);
  expect(list()).toEqual([{ id: 'm9', name: 'Beta', date: '2027-02-03' }]);
});

it('deletes a milestone, with Undo', async () => {
  const before = structuredClone(list());
  A.milestone(el({ project: 'p1', id: 'm9' }));
  A.delMilestone();
  expect(list()).toEqual([]);
  await settle();
  clickToast();
  await settle();
  expect(list()).toEqual(before);
  expect(sent).toEqual([
    { type: 'milestone.delete', payload: { id: 'm9' } },
    { type: 'milestone.create', payload: { ...before[0], project: 'p1' } },
  ]);
});

it('leaves alone what changed elsewhere while the dialog was open', async () => {
  A.milestone(el({ project: 'p1', id: 'm9' }));
  list()[0].date = '2027-03-03';
  fill('Beta 2', '2027-02-01');
  A.saveMilestone();
  await settle();
  expect(sent).toEqual([{ type: 'milestone.update', payload: { id: 'm9', patch: { name: 'Beta 2' } } }]);
  expect(list()[0]).toMatchObject({ name: 'Beta 2', date: '2027-03-03' });
});
