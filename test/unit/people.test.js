import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aProject, aTask, answers, el, fakeApi, fields, news, reset, said, sent, settle, toasts } from './page.js';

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
const { D, S, mem } = await import('../../src/core/store.js');
const { opened, takeOver } = await import('../../src/sync/save.js');
const { A, IN } = await import('../../src/actions/actions.js');
for (const name of ['account', 'archive', 'milestones', 'subtasks', 'people', 'rights']) await import(`../../src/actions/${name}.js`);
const { pageMember, pageMembers, permsTable, roleRights } = await import('../../src/pages/members.js');
const { settingsBody } = await import('../../src/pages/settings.js');
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { showOnline } = await import('../../src/shell/presence.js');
const { start } = await import('../../src/shell/boot.js');
const access = await import('../../worker/access.js');
const { INVITE_LASTS } = await import('../../worker/invites.js');

const people = () => D().members;
const add = (id, more) => {
  const m = { id, name: `Person ${id}`, email: `${id}@mail.com`, role: 'Member', team: '', title: '', status: 'active', lastSeen: null, tz: '—', ...more };
  D().members.push(m);
  D().people.push(m);
  return m;
};
const as = role => (people()[0].role = role);
const offers = html => [...html.matchAll(/data-a="(\w+)"/g)].map(m => m[1]);
beforeEach(() => {
  takeOver(null);
  takeOver('u1');
  reset(S);
  opened(0);
  api.mockReset().mockImplementation(fakeApi);
  go.mockReset();
  start.mockClear();
  Object.assign(S.ui, { membersTab: 'members', memQ: '', memRole: 'all', online: new Set() });
  Object.assign(D().ws, { permCreate: true, permGuests: true, c: '#5A67D8' });
});

describe('what a role may do', () => {
  /* The same questions, answered by the rules of the server. */
  const allows = check => {
    try {
      check();
      return true;
    } catch {
      return false;
    }
  };
  const open = { access: 'workspace', leadId: 'x' };
  const secret = { access: 'private', leadId: 'x' };
  const able = (role, project, needed, perm) => {
    const got = access.effectivePerm({ role, memberId: 'me' }, project, perm);
    return Boolean(got) && access.atLeast(got, needed);
  };
  const SERVER = {
    openShared: role => able(role, open, 'comment'),
    manageShared: role => able(role, open, 'full'),
    openPrivate: role => able(role, secret, 'view'),
    editAdded: role => able(role, secret, 'edit', 'full'),
    commentAdded: role => able(role, secret, 'comment', 'full'),
    create: (role, ws) => allows(() => access.requireCanCreate({ membership: { role }, ...ws })),
    guests: (role, ws) => access.isAdmin({ role }) || (role === 'member' && ws.permGuests),
    admin: role => allows(() => access.requireAdmin({ membership: { role } })),
    remove: role => role === 'owner',
  };
  it.each([
    [true, true],
    [false, false],
    [true, false],
  ])('shows what a role may do, when members may create projects: %s, and invite guests: %s', (permCreate, permGuests) => {
    const ws = { permCreate, permGuests };
    Object.assign(D().ws, ws);
    const rows = roleRights(D().ws);
    expect(new Set(rows.map(r => r.id))).toEqual(new Set(Object.keys(SERVER)));
    for (const { id, may } of rows) expect([id, may]).toEqual([id, ['owner', 'admin', 'member', 'guest'].map(role => SERVER[id](role, ws))]);
    expect(permsTable()).not.toContain('Billing');
  });
});

describe('inviting', () => {
  const open = (emails, more) => {
    A.invite();
    Object.assign(fields, { '#inv-emails': emails, '#inv-role': 'Member', '#inv-team': '', ...more });
  };
  it.each([
    ['', 'Enter at least one email address'],
    ['ani@mail.com, joni', "joni isn't a valid email address"],
    ['<img src=x>', "src=x isn't a valid email address"],
  ])('refuses bad addresses before sending: "%s"', async (typed, message) => {
    open(typed);
    await A.submitInvite();
    expect([S.ui.errors.invite.includes(message.split(' ').slice(-3).join(' ')), sent, S.ui.modals.length]).toEqual([true, [], 1]);
  });
  it('escapes an address that is refused', async () => {
    open('<b>x');
    await A.submitInvite();
    expect(modalHtml(S.ui.modals[0])).not.toContain('<b>x isn');
  });
  it('sends every address once', async () => {
    open(' Ani@mail.com;dedi@mail.com\nani@mail.com ', { '#inv-role': 'Admin' });
    news.push({
      entity: 'people',
      id: 'w1',
      op: 'put',
      data: [
        { id: 'm1', name: 'Budi', role: 'owner', status: 'active' },
        { id: 'm9', name: 'ani', role: 'admin', status: 'invited' },
      ],
    });
    await A.submitInvite();
    expect(sent).toEqual([
      {
        type: 'member.invite',
        payload: {
          role: 'admin',
          people: [
            { id: expect.any(String), email: 'ani@mail.com' },
            { id: expect.any(String), email: 'dedi@mail.com' },
          ],
        },
      },
    ]);
    expect([S.ui.modals, said(), mem('m9').status]).toEqual([[], '2 invitations sent', 'invited']);
  });
  it('sends the team, but not for a guest', async () => {
    D().teams = [{ id: 'tm1', name: 'Design', icon: 'users', c: '#5A67D8' }];
    open('ani@mail.com', { '#inv-team': 'tm1' });
    await A.submitInvite();
    open('dedi@mail.com', { '#inv-team': 'tm1', '#inv-role': 'Guest' });
    await A.submitInvite();
    expect(sent.map(c => c.payload.team)).toEqual(['tm1', undefined]);
  });
  it('shows why the server refused, and keeps what was typed', async () => {
    open('ani@mail.com');
    answers.push(new ApiFailure(400, 'INVALID', 'ani@mail.com was already invited.'));
    await A.submitInvite();
    expect([S.ui.errors.invite, S.ui.inviteDraft, S.ui.modals.length]).toEqual(['ani@mail.com was already invited.', 'ani@mail.com', 1]);
  });
  it('sends the same command again when the first answer never came', async () => {
    open('ani@mail.com');
    answers.push(new ApiFailure(0, 'OFFLINE', 'No connection'));
    await A.submitInvite();
    await A.submitInvite();
    const [first, second] = api.mock.calls.filter(([path]) => path.endsWith('/commands')).map(([, { body }]) => body);
    expect(second).toEqual(first);
  });
  it('says whose email could not be sent', async () => {
    open('ani@mail.com dedi@mail.com');
    answers.push({ unsent: ['dedi@mail.com'] });
    await A.submitInvite();
    expect(said()).toBe("Invited, but the email to dedi@mail.com couldn't be sent. Copy their link from the Members page.");
  });
});

describe('an invitation', () => {
  beforeEach(() => add('m9', { status: 'invited', inviteExpiresAt: Date.now() + INVITE_LASTS }));
  const menu = id => offers(popHtml({ type: 'ctx', ctx: 'member', id, x: 0, y: 0 }));
  it('can be sent again, copied and cancelled', async () => {
    expect(menu('m9')).toEqual(expect.arrayContaining(['resendInvite', 'copyInviteLink', 'removeMember']));
    expect(menu('m2')).not.toContain('resendInvite');
    await A.resendInvite(el({ id: 'm9' }));
    expect([sent.at(-1), said()]).toEqual([{ type: 'member.resendInvite', payload: { id: 'm9' } }, 'Invitation sent to m9@mail.com']);
    answers.push({ unsent: ['m9@mail.com'] });
    await A.resendInvite(el({ id: 'm9' }));
    expect(said()).toBe("The email to m9@mail.com couldn't be sent. Copy their link instead.");
    answers.push(new ApiFailure(400, 'INVALID', 'You just sent this one. Wait a minute and try again.'));
    await A.resendInvite(el({ id: 'm9' }));
    expect(said()).toBe('You just sent this one. Wait a minute and try again.');
  });
  it('copies a new link', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    api.mockImplementation(async (path, opt) => (path.endsWith('/link') ? { url: 'https://app.test/invite/abc' } : fakeApi(path, opt)));
    await A.copyInviteLink(el({ id: 'm9' }));
    expect(writeText).toHaveBeenCalledWith('https://app.test/invite/abc');
    expect(said()).toBe('Link copied. The link in the earlier email no longer works.');
  });
  it('shows when it is too old', () => {
    expect(pageMembers()).toContain('Invited</span>');
    mem('m9').inviteExpiresAt = Date.now() - 1;
    expect(pageMembers()).toContain('Invite expired</span>');
  });
  it('is cancelled after asking', async () => {
    A.removeMember(el({ id: 'm9' }));
    expect(S.ui.modals[0]).toMatchObject({ title: 'Cancel the invitation for m9@mail.com?', ok: 'Cancel invitation' });
    A.confirmOk();
    await settle();
    expect([sent, said()]).toEqual([[{ type: 'member.remove', payload: { id: 'm9' } }], 'Invitation cancelled']);
  });
});

describe('someone who is here', () => {
  it('gets another role', async () => {
    S.ui.pop = { type: 'role', id: 'm2', x: 0, y: 0 };
    expect(offers(popHtml(S.ui.pop))).toEqual(['setRole', 'setRole', 'setRole']);
    await A.setRole(el({ id: 'm2', v: 'Admin' }));
    expect([sent, mem('m2').role, said(), S.ui.pop]).toEqual([
      [{ type: 'member.setRole', payload: { id: 'm2', role: 'admin' } }],
      'Admin',
      'Sari is now an Admin',
      null,
    ]);
  });
  it('says nothing went well when the server refuses the role', async () => {
    const { ApiFailure: Failure } = await import('../../src/sync/api.js');
    answers.push(new Failure(400, 'INVALID', 'Choose another lead for Web first.'));
    A.setRole(el({ id: 'm2', v: 'Guest' }));
    A.confirmOk();
    await settle();
    expect(toasts.map(t => t.innerHTML).join()).not.toContain('is now');
  });
  it('becomes a guest only after hearing what that means', async () => {
    D().projects.find(p => p.id === 'p1').members = ['m1'];
    D().tasks.push(aTask('t8', { assignee: 'm2', project: 'p1' }));
    A.setRole(el({ id: 'm2', v: 'Guest' }));
    const { title, body } = S.ui.modals[0];
    expect(title).toBe('Make Sari a guest?');
    expect(body).toContain("only see the projects they're in");
    expect(body.replace(/<\/?b>/g, '')).toContain('1 open task in other projects will have no assignee.');
    expect([sent, mem('m2').role]).toEqual([[], 'Member']);
    A.confirmOk();
    await settle();
    expect(sent).toEqual([{ type: 'member.setRole', payload: { id: 'm2', role: 'guest' } }]);
    expect(said()).toBe('Sari is now a Guest');
  });
  it('is removed after hearing what happens, without a way back', async () => {
    D().projects.push(aProject('p3', 'SE', { name: 'Se<b>cret', lead: 'm2', archived: true }));
    D().tasks.push(aTask('t8', { assignee: 'm2' }), aTask('t9', { assignee: 'm2', status: 'done' }));
    Object.assign(S.ui, { route: 'member', params: { id: 'm2' } });
    A.removeMember(el({ id: 'm2' }));
    const { title, body } = S.ui.modals[0];
    expect(title).toBe('Remove Sari?');
    expect(body.replace(/<\/?b>/g, '')).toBe(
      "Sari will lose access to Kopi right away. Their 1 open task will have no assignee. You'll become the lead of Se&lt;b&gt;cret. This can't be undone.",
    );
    expect(sent).toEqual([]);
    A.confirmOk();
    await settle();
    expect([sent, said()]).toEqual([[{ type: 'member.remove', payload: { id: 'm2' } }], 'Removed Sari']);
    expect(toasts.at(-1).innerHTML).not.toContain('Undo');
    expect(go).toHaveBeenCalledWith('members');
  });
  it('can be given a task in a project that they can open', () => {
    Object.assign(D().projects[0], { access: 'private' });
    A.newTask(el({ assignee: 'm2' }));
    expect(S.ui.form).toMatchObject({ assignee: 'm2', project: 'p2' });
    Object.assign(D().projects[1], { access: 'private' });
    S.ui.modals = [];
    A.newTask(el({ assignee: 'm2' }));
    expect([S.ui.modals, said()]).toEqual([[], "Sari can't open any project that you can add tasks to."]);
  });
});

describe('who sees which buttons', () => {
  const MANAGE = ['invite', 'pop', 'saveWorkspace', 'wsColor', 'delWorkspace', 'removeMember', 'ctxRole', 'resendInvite', 'copyInviteLink'];
  const found = () => {
    add('m9', { status: 'invited', inviteExpiresAt: Date.now() + 1000 });
    const pages = [pageMembers(), ...['members', 'permissions', 'workspace'].map(sec => settingsBody(sec, sec))];
    const menus = ['m2', 'm9'].map(id => popHtml({ type: 'ctx', ctx: 'member', id, x: 0, y: 0 }));
    const html = [...pages, ...menus].join('');
    return [MANAGE.filter(a => offers(html).includes(a)), /data-in="wsToggle"/.test(html)];
  };
  it('the owner may do everything', () => expect(found()).toEqual([MANAGE, true]));
  it('an admin may not delete the workspace', () => {
    as('Admin');
    expect(found()).toEqual([MANAGE.filter(a => a !== 'delWorkspace'), true]);
  });
  it.each(['Member', 'Guest'])('a %s only looks', role => {
    as(role);
    expect(found()).toEqual([[], false]);
  });
  it('nobody changes themselves or the owner', () => {
    as('Admin');
    add('m7', { role: 'Owner' });
    for (const id of ['m1', 'm7']) expect(offers(popHtml({ type: 'ctx', ctx: 'member', id, x: 0, y: 0 }))).not.toContain('removeMember');
    expect(pageMembers().match(/data-pop="role"/g)).toHaveLength(1);
  });
  it('a guest gets a page about people they know no more of than a name', () => {
    as('Guest');
    Object.assign(mem('m2'), { email: '', role: undefined, title: '' });
    S.ui.params = { id: 'm2' };
    for (const html of [pageMembers(), pageMember(), settingsBody('members', 'Members')]) expect(html).not.toMatch(/undefined|mailto|copyText/);
    S.ui.memQ = 'sari';
    expect(pageMembers()).toContain('Sari');
  });
  it('shows no page for someone who left', () => {
    Object.assign(mem('m2'), { status: 'removed' });
    D().members = D().members.filter(m => m.id !== 'm2');
    S.ui.params = { id: 'm2' };
    expect(pageMember()).toContain('Page not found');
  });
  it.each([
    ['invite', () => A.invite()],
    ['change a role', () => A.setRole(el({ id: 'm2', v: 'Admin' }))],
    ['remove someone', () => A.removeMember(el({ id: 'm2' }))],
    ['change a setting', () => IN.wsToggle({ ...el({ k: 'permCreate' }), checked: false })],
  ])('a button from before somebody lost their role does nothing: %s', async (_, press) => {
    as('Member');
    press();
    await settle();
    expect([sent, S.ui.modals, said()]).toEqual([[], [], 'Only admins can do that.']);
  });
});

describe('the workspace', () => {
  it('gets another name, color and rules', async () => {
    fields['#ws-name'] = ' Kopi Kita ';
    await A.saveWorkspace();
    A.wsColor(el({ v: '#23918A' }));
    IN.wsToggle({ ...el({ k: 'permGuests' }), checked: false });
    await settle();
    expect(sent.map(c => [c.type, c.payload.patch])).toEqual([
      ['workspace.update', { name: 'Kopi Kita' }],
      ['workspace.update', { color: '#23918A' }],
      ['workspace.update', { permGuests: false }],
    ]);
    expect(D().ws).toMatchObject({ name: 'Kopi Kita', c: '#23918A', permGuests: false });
  });
  it('needs a name', async () => {
    fields['#ws-name'] = ' ';
    await A.saveWorkspace();
    expect([sent, S.ui.errors.ws]).toEqual([[], 'Name your workspace']);
  });
  it('is deleted after typing its name, and then another one opens', async () => {
    A.delWorkspace();
    expect(S.ui.modals[0].typeName).toBe('Kopi');
    S.ui.confirmText = 'Kopi';
    A.confirmOk();
    await settle();
    expect(sent).toEqual([{ type: 'workspace.delete', payload: { name: 'Kopi' } }]);
    expect([location.pathname, said()]).toEqual(['/', 'Deleted Kopi']);
    expect(start).toHaveBeenCalledOnce();
  });
  it('shows its address, which stays the same', () => {
    const html = settingsBody('workspace', 'Workspace');
    expect(html).toContain('kopi');
    expect(html).not.toContain('id="ws-url"');
  });
});

describe('the profile', () => {
  it('saves the title and the color', async () => {
    api.mockImplementation(async (path, opt) => (path === '/api/me/profile' ? { user: { name: opt.body.name } } : fakeApi(path, opt)));
    Object.assign(fields, { '#pf-name': 'Budi S', '#pf-title': ' Lead ' });
    await A.saveProfile();
    A.myColor(el({ v: '#C54B78' }));
    await settle();
    expect(sent.map(c => c.payload.patch)).toEqual([{ title: 'Lead' }, { color: '#C54B78' }]);
    expect(mem('m1')).toMatchObject({ name: 'Budi S', title: 'Lead', c: '#C54B78' });
  });
});

it('keeps "Online" up to date without drawing the page again', () => {
  const cell = { dataset: { lastSeen: 'm2' }, innerHTML: '' };
  document.querySelectorAll = selector => (selector === '[data-last-seen]' ? [cell] : []);
  showOnline(['m1', 'm2']);
  expect(cell.innerHTML).toContain('Online');
  showOnline(['m1']);
  expect(cell.innerHTML).toBe('just now');
  showOnline([]);
  expect(cell.innerHTML).toBe('just now');
  document.querySelectorAll = () => [];
  expect(pageMembers()).toContain('data-last-seen="m2"');
});
