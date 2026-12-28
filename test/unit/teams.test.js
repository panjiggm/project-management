import { beforeEach, describe, expect, it, vi } from 'vitest';
import { el, fields, fakeApi, reset, said, sent, settle, toasts } from './page.js';

vi.stubGlobal('window', globalThis);
const go = vi.fn();
vi.mock('../../src/sync/api.js', async load => ({ ...(await load()), api: vi.fn() }));
vi.mock('../../src/core/icons.js', () => ({ ic: name => `<svg data-icon="${name}"></svg>`, I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  go: (...a) => go(...a),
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
vi.mock('../../src/shell/boot.js', () => ({ start: vi.fn(async () => 'ready') }));
const { api } = await import('../../src/sync/api.js');
const { D, S, me, proj } = await import('../../src/core/store.js');
const { opened, takeOver } = await import('../../src/sync/save.js');
const { A } = await import('../../src/actions/actions.js');
for (const name of ['account', 'archive', 'milestones', 'subtasks', 'people', 'teams', 'rights']) await import(`../../src/actions/${name}.js`);
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { renderShell } = await import('../../src/shell/layout.js');
const { onElsewhere } = await import('../../src/shell/tidy.js');
const { toTeams } = await import('../../src/sync/data.js');

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
beforeEach(() => {
  takeOver(null);
  takeOver('u1');
  reset(S);
  opened(0);
  api.mockReset().mockImplementation(fakeApi);
  go.mockReset();
  Object.assign(S.ui, { online: new Set(), expanded: {}, uploads: [], drafts: {}, membersTab: 'members' });
  S.prefs.name = 'Budi';
  D().teams = toTeams([
    { id: 'tm1', name: 'Design', icon: 'palette', color: 'rose', desc: 'Looks' },
    { id: 'tm2', name: 'Growth', icon: 'users', color: 'teal', desc: '' },
  ]);
  mem('m2').team = 'tm1';
  const guest = { id: 'm4', name: 'Tamu', email: 't@mail.com', role: 'Guest', team: '', title: '', status: 'active' };
  D().members.push(guest);
  D().people.push(guest);
});
const mem = id => D().members.find(m => m.id === id);
const team = id => D().teams.find(t => t.id === id);
const dialog = () => modalHtml(S.ui.modals.at(-1));
const submit = (name, desc = '') => {
  Object.assign(fields, { '#tm-name': name, '#tm-desc': desc });
  A.submitTeam();
  return settle();
};
const page = (route, params = {}) => {
  Object.assign(S.ui, { route, params });
  return renderShell();
};

it('shows the color that the server stores by name', () => expect(team('tm2').c).toMatch(/^#/));

it('makes a team that shows at once', async () => {
  A.newTeam();
  A.tformMember(el({ id: 'm1' }));
  A.tformSet(el({ f: 'icon', v: 'globe' }));
  await submit('  Ops ', ' Keeps it running ');
  const [{ type, payload }] = sent;
  expect([type, payload]).toEqual(['team.create', { id: uuid, name: 'Ops', desc: 'Keeps it running', icon: 'globe', color: 'teal', members: ['m1'] }]);
  expect(team(payload.id)).toMatchObject({ name: 'Ops', icon: 'globe' });
  expect(mem('m1').team).toBe(payload.id);
  expect(go).toHaveBeenCalledWith('team', { id: payload.id });
});
it('sends only what changed', async () => {
  A.editTeam(el({ id: 'tm1' }));
  await submit('Design', 'Looks and words');
  A.editTeam(el({ id: 'tm1' }));
  A.tformMember(el({ id: 'm1' }));
  A.tformMember(el({ id: 'm2' }));
  await submit('Design', 'Looks and words');
  A.editTeam(el({ id: 'tm1' }));
  await submit('Design', 'Looks and words');
  expect(sent).toEqual([
    { type: 'team.update', payload: { id: 'tm1', patch: { desc: 'Looks and words' } } },
    { type: 'team.update', payload: { id: 'tm1', patch: { members: ['m1'] } } },
  ]);
  expect([mem('m1').team, mem('m2').team]).toEqual(['tm1', '']);
  expect(S.ui.modals).toEqual([]);
});
it.each([
  ['', 'Give the team a name'],
  ['growth', 'There is already a team with that name.'],
])('refuses the name "%s"', async (name, why) => {
  A.editTeam(el({ id: 'tm1' }));
  await submit(name);
  expect(dialog()).toContain(why);
  expect(sent).toEqual([]);
});
it('offers no guests, because they can not be in a team', () => {
  A.newTeam();
  expect(dialog()).toContain('Sari');
  expect(dialog()).not.toContain('Tamu');
});
it('deletes a team after asking, without a way back', async () => {
  proj('p1').team = 'tm1';
  A.editTeam(el({ id: 'tm1' }));
  A.delTeam(el({ id: 'tm1' }));
  expect(S.ui.modals).toHaveLength(1);
  expect(dialog()).toContain("can't be undone");
  A.confirmOk();
  await settle();
  expect(sent).toEqual([{ type: 'team.delete', payload: { id: 'tm1' } }]);
  expect([D().teams.length, mem('m2').team, proj('p1').team]).toEqual([1, '', '']);
  expect(said()).toBe('Deleted Design');
  expect(toasts.at(-1).innerHTML).not.toContain('Undo');
});
it('closes a team that is gone', () => {
  A.editTeam(el({ id: 'tm1' }));
  D().teams.shift();
  onElsewhere([{ entity: 'teams', id: 'w1', op: 'put', data: [] }], new Map());
  expect(S.ui.modals).toEqual([]);
  expect(said()).toBe('That team was deleted.');
});

describe('the team of a project', () => {
  const save = async values => {
    Object.assign(S.ui.pform, values);
    Object.assign(fields, { '#p-name': 'Project WR', '#p-desc': '' });
    A.submitProject();
    await settle();
  };
  it('can be chosen, and taken away', async () => {
    A.editProject(el({ id: 'p1' }));
    expect(dialog()).toMatch(/id="p-team".*?<option value="" selected>No team<\/option>.*?Design/s);
    await save({ team: 'tm1' });
    A.editProject(el({ id: 'p1' }));
    await save({ team: '' });
    expect(sent.map(c => c.payload)).toEqual([
      { id: 'p1', patch: { team: 'tm1' } },
      { id: 'p1', patch: { team: null } },
    ]);
    expect(proj('p1').team).toBe('');
  });
  it('goes along with a new project', async () => {
    A.newProject();
    await save({ team: 'tm2' });
    A.newProject();
    await save({});
    expect(sent.map(c => c.payload.team)).toEqual(['tm2', undefined]);
  });
});

describe('who may change teams', () => {
  const OFFER = /data-a="(new|edit|del)Team"/;
  const all = () => [
    page('teams'),
    page('team', { id: 'tm1' }),
    page('settings', { sec: 'teams' }),
    ((S.ui.membersTab = 'teams'), page('members')),
    popHtml({ type: 'create', x: 0, y: 0, q: '' }),
  ];
  it('is an admin', () => {
    for (const html of all()) expect(html).toMatch(OFFER);
  });
  it('is not a member, who does see them', async () => {
    me().role = 'Member';
    for (const html of all()) expect(html).not.toMatch(OFFER);
    expect(page('teams')).toContain('Design');
    A.newTeam();
    A.editTeam(el({ id: 'tm1' }));
    A.delTeam(el({ id: 'tm1' }));
    expect(S.ui.modals).toEqual([]);
    expect(said()).toBe('Only admins can do that.');
  });
  it('a guest sees none', () => {
    me().role = 'Guest';
    D().teams = [];
    for (const html of [page('home'), page('project', { id: 'p1', tab: 'overview' }), page('projects')]) expect(html).not.toMatch(/teams?"|No team/);
  });
});
