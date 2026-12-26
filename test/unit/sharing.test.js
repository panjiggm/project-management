import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aTask, answers, clickToast, el, fakeApi, reset, said, sent, settle, toasts } from './page.js';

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
const { ApiFailure, api } = await import('../../src/sync/api.js');
const { D, S, me, proj } = await import('../../src/core/store.js');
const { opened, takeOver } = await import('../../src/sync/save.js');
const { A, IN } = await import('../../src/actions/actions.js');
for (const name of ['account', 'archive', 'milestones', 'subtasks', 'people', 'sharing', 'rights']) await import(`../../src/actions/${name}.js`);
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { renderShell } = await import('../../src/shell/layout.js');
const { commands } = await import('../../src/overlays/palette.js');
const { onElsewhere } = await import('../../src/shell/tidy.js');
const { lockedProject } = await import('../../src/sync/data.js');
const { pageAt } = await import('../../src/shell/address.js');

const add = (id, name, more) => {
  const m = { id, name, email: `${name.toLowerCase()}@mail.com`, role: 'Member', team: '', title: '', status: 'active', lastSeen: null, tz: '—', ...more };
  D().members.push(m);
  D().people.push(m);
};
const LOCKED = { id: 'p9', key: 'SE', name: 'Secret', icon: 'globe', color: 'blue', lead: 'm2', locked: true };
beforeEach(() => {
  takeOver(null);
  takeOver('u1');
  reset(S);
  opened(0);
  api.mockReset().mockImplementation(fakeApi);
  Object.assign(S.ui, { asked: new Set(), online: new Set(), expanded: {}, uploads: [], drafts: {}, projView: 'grid', projQ: '', projStatus: 'all' });
  S.prefs.name = 'Budi';
  Object.assign(D().ws, { permCreate: true, permGuests: true, c: '#5A67D8' });
  add('m3', 'Dedi');
  add('m4', 'Tamu', { role: 'Guest' });
  Object.assign(proj('p1'), { members: ['m1', 'm2'], perms: { m1: 'full', m2: 'edit' } });
});
const dialog = () => modalHtml(S.ui.modals.at(-1));
const open = (id = 'p1') => A.share(el({ id }));
const type = (q, perm) => {
  IN.shareQ(el({ value: q }));
  if (perm) IN.shareLevel(el({ value: perm }));
};
const levels = (html, mid) => [...html.match(new RegExp(`<select[^>]*data-mid="${mid}".*?</select>`, 's'))[0].matchAll(/value="(\w+)"/g)].map(m => m[1]);
const page = (route, params = {}) => {
  Object.assign(S.ui, { route, params });
  return renderShell();
};

describe('the dialog', () => {
  it('offers a guest less', () => {
    Object.assign(proj('p1'), { members: ['m1', 'm2', 'm4'], perms: { m1: 'full', m2: 'edit', m4: 'view' } });
    open();
    expect(levels(dialog(), 'm2')).toEqual(['view', 'comment', 'edit', 'full', 'remove']);
    expect(levels(dialog(), 'm4')).toEqual(['view', 'comment', 'remove']);
    expect(dialog()).not.toContain('data-mid="m1"'); // the lead
  });
  it('can only be read without the right to manage the project', () => {
    Object.assign(proj('p1'), { perm: 'edit', lead: 'm2', perms: { m1: 'edit', m2: 'full' } });
    open();
    expect(dialog()).toContain('Sari');
    expect(dialog()).toContain('Can edit');
    expect(dialog()).not.toMatch(/<select|<input|share(Invite|Add)/);
  });
  it('does not offer to change your own permission', () => {
    Object.assign(proj('p1'), { lead: 'm2', perms: { m1: 'full', m2: 'full' } });
    open();
    expect(dialog()).not.toContain('data-mid="m1"');
  });
  it('is still drawn for a project that closed', () => {
    open();
    D().projects[0] = lockedProject({ ...LOCKED, id: 'p1' });
    expect(() => dialog()).not.toThrow();
  });
});

describe('adding someone', () => {
  it.each(['Dedi', 'dedi@mail.com', ' DEDI '])('finds "%s"', async q => {
    open();
    type(q, 'full');
    A.shareInvite();
    await settle();
    expect(sent).toEqual([{ type: 'project.addMember', payload: { id: 'p1', member: 'm3', perm: 'full' } }]);
    expect(proj('p1')).toMatchObject({ members: ['m1', 'm2', 'm3'], perms: { m3: 'full' } });
    expect(said()).toBe('Dedi can now manage Project WR');
    expect(S.ui.modals[0].q).toBe('');
  });
  it('asks which one when two people have that name', async () => {
    add('m5', 'Dedi', { email: 'dedi@lain.com' });
    open();
    type('Dedi');
    await A.shareInvite();
    expect(S.ui.modals[0].err).toBe('More than one person has that name. Pick one from the list.');
    expect(dialog()).toContain('dedi@lain.com');
    proj('p1').members.push('m3'); // the other one may be the one they mean
    await A.shareInvite();
    expect(sent).toEqual([]);
    type('dedi@lain.com');
    A.shareInvite();
    await settle();
    expect(sent[0].payload.member).toBe('m5');
  });
  it('gives a guest no more than comments', async () => {
    open();
    type('tam', 'full');
    expect(dialog()).toContain('Guest · can comment');
    A.shareAdd(el({ mid: 'm4' }));
    await settle();
    expect(sent[0].payload).toEqual({ id: 'p1', member: 'm4', perm: 'comment' });
  });
  it('invites a new address as a guest', async () => {
    open();
    type('Baru@Mail.com', 'edit');
    expect(dialog()).toContain('baru@mail.com');
    await A.shareInvite();
    expect(sent).toEqual([
      { type: 'member.invite', payload: { people: [{ id: expect.any(String), email: 'baru@mail.com' }], role: 'guest', project: 'p1', perm: 'comment' } },
    ]);
    expect(said()).toBe('Invitation sent to baru@mail.com');
  });
  it('says why an invitation was refused, and keeps the address', async () => {
    answers.push(new ApiFailure(400, 'INVALID', 'That is enough for today.'));
    open();
    type('baru@mail.com');
    await A.shareInvite();
    expect(dialog()).toContain('That is enough for today.');
    expect(S.ui.modals[0].q).toBe('baru@mail.com');
  });
  it.each([
    ['nobody', 'No one here has that name. Enter an email address to invite someone new.'],
    ['Sari', 'Sari is already in this project.'],
    ['', 'Enter a name or an email address'],
  ])('refuses "%s"', async (q, why) => {
    open();
    type(q);
    await A.shareInvite();
    expect(S.ui.modals[0].err).toBe(why);
    expect(sent).toEqual([]);
  });
  it('leaves inviting guests to admins when the workspace says so', async () => {
    D().ws.permGuests = false;
    me().role = 'Member';
    open();
    type('baru@mail.com');
    await A.shareInvite();
    expect(S.ui.modals[0].err).toBe('Only admins can invite new people here.');
    expect(sent).toEqual([]);
  });
});

describe('changing who can open it', () => {
  it('gives another permission', async () => {
    IN.sharePerm({ ...el({ id: 'p1', mid: 'm2' }), value: 'view' });
    await settle();
    expect(sent).toEqual([{ type: 'project.setPerm', payload: { id: 'p1', member: 'm2', perm: 'view' } }]);
    expect(proj('p1').perms.m2).toBe('view');
  });
  it('takes someone out, says what Undo does not bring back, and undoes the rest', async () => {
    D().tasks = [aTask('t1', { assignee: 'm2' }), aTask('t2', { assignee: 'm2' }), aTask('t3')];
    answers.push({ changes: [1, 2].map(n => ({ entity: 'task', id: `t${n}`, op: 'put', data: aTask(`t${n}`) })), reply: { released: 2 } });
    IN.sharePerm({ ...el({ id: 'p1', mid: 'm2' }), value: 'remove' });
    await settle();
    expect(sent).toEqual([{ type: 'project.removeMember', payload: { id: 'p1', member: 'm2' } }]);
    expect(proj('p1').members).toEqual(['m1']);
    expect(said()).toBe("Removed Sari. 2 tasks have no assignee now, and Undo won't change that.");
    clickToast();
    await settle();
    expect(sent[1]).toEqual({ type: 'project.addMember', payload: { id: 'p1', member: 'm2', perm: 'edit' } });
    expect(proj('p1')).toMatchObject({ members: ['m1', 'm2'], perms: { m2: 'edit' } });
  });
  it('says which tasks lost their assignee when it becomes private', async () => {
    answers.push({ changes: [{ op: 'resync' }], reply: { released: 1 } });
    IN.shareAccess({ ...el({ id: 'p1' }), value: 'private' });
    await settle();
    expect(toasts[0].innerHTML).toContain('Only people in the project can open Project WR now. 1 task has no assignee now, and Undo won&#39;t change that.');
  });
  it('makes it private', async () => {
    open();
    IN.shareAccess({ ...el({ id: 'p1' }), value: 'private' });
    await settle();
    expect(sent).toEqual([{ type: 'project.setAccess', payload: { id: 'p1', access: 'private' } }]);
    expect(dialog()).toContain('Only the people listed above can open this project.');
  });
  it('refuses all of it without the right to manage the project', async () => {
    open();
    proj('p1').perm = 'edit';
    type('Dedi');
    A.shareAdd(el({ mid: 'm3' }));
    A.shareInvite();
    IN.sharePerm({ ...el({ id: 'p1', mid: 'm2' }), value: 'remove' });
    IN.shareAccess({ ...el({ id: 'p1' }), value: 'private' });
    await settle();
    expect(sent).toEqual([]);
    expect(proj('p1').members).toEqual(['m1', 'm2']);
    expect(toasts).toHaveLength(4);
  });
});

describe('a project that is closed for someone', () => {
  beforeEach(() => D().projects.push(lockedProject(LOCKED)));
  it('is listed, with a way to ask for access', async () => {
    expect(page('projects')).toMatch(/Secret.*data-a="requestAccess" data-id="p9"/s);
    expect(page('home').split('id="side-projects"')[1]).not.toContain('Secret');
    S.ui.projQ = 'nothing';
    expect(page('projects')).not.toContain('requestAccess');
  });
  it('shows that access was requested, until it opens', async () => {
    A.requestAccess(el({ id: 'p9' }));
    await settle();
    expect(sent).toEqual([{ type: 'project.requestAccess', payload: { id: 'p9' } }]);
    for (const html of [page('projects'), page('project', { id: 'p9' })]) {
      expect(html).toContain('Requested');
      expect(html).not.toContain('requestAccess');
    }
    onElsewhere([{ entity: 'project', id: 'p9', op: 'put', data: { id: 'p9' } }], new Map());
    expect(page('projects')).toContain('requestAccess');
  });
  it('can be asked for again when that failed', async () => {
    answers.push(new ApiFailure(404, 'NOT_FOUND', 'Gone'));
    A.requestAccess(el({ id: 'p9' }));
    await settle();
    expect(S.ui.asked.size).toBe(0);
  });
  it('is what the link of one of its tasks leads to', () => {
    expect(pageAt({ route: 'task', params: { key: 'se-4' } })).toMatchObject({ route: 'project', params: { id: 'p9' } });
    expect(pageAt({ route: 'task', params: { key: 'XX-4' } }).route).toBe('notfound');
  });
});

it('shows a guest no members', () => {
  me().role = 'Guest';
  proj('p1').perm = 'comment';
  expect(page('home')).not.toContain('data-r="members"');
  expect(commands().map(c => c.id)).not.toContain('c-mem');
  expect(page('settings', { sec: 'profile' })).not.toMatch(/data-sec="(members|permissions|workspace)"/);
  expect(popHtml({ type: 'ws', x: 0, y: 0, q: '' })).not.toContain('data-sec="workspace"');
});
