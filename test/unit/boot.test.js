import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { S } from '../../src/core/store.js';

const loadSession = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/session.js', () => ({ loadSession }));
vi.mock('../../src/shell/render.js', () => ({ render: () => {}, showPage: (route, params) => Object.assign(S.ui, { route, params }) }));
const api = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/api.js', async load => ({ ...(await load()), api }));
const watch = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/live.js', () => ({ live: { watch } }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../../src/ui/toast.js', () => ({ toast }));
const rescueDrafts = vi.hoisted(() => vi.fn());
vi.mock('../../src/ui/drafts.js', () => ({ rescueDrafts }));
vi.mock('../../src/shell/skeletons.js', () => ({ skeleton: () => '' }));
vi.mock('../../src/pages/errors.js', () => ({ stateFailed: () => '', page404: () => '' }));
const { ApiFailure } = await import('../../src/sync/api.js');
const { returnTo, setAuth } = await import('../../src/shell/address.js');
const { openAddress, start } = await import('../../src/shell/boot.js');

/* The address bar and its history, as far as the app uses them. */
let pages;
const visit = path => {
  pages = [path];
  const url = new URL(path, 'https://app.test');
  vi.stubGlobal('location', { origin: url.origin, pathname: url.pathname, search: url.search });
};
const address = () => location.pathname + location.search;
const go = path => Object.assign(location, { pathname: path.split('?')[0], search: path.includes('?') ? path.slice(path.indexOf('?')) : '' });
/* What loading a workspace leaves behind. */
const signedIn = slug => {
  S.data = {
    ws: { url: slug ?? 'kopi' },
    projects: [{ id: 'p9', key: 'WEB' }],
    tasks: [{ id: 't1', key: 'WEB-3', oldKeys: ['APP-7'], project: 'p9' }],
    files: [{ id: 'f1', project: 'p9' }],
  };
  return 'ready';
};

beforeEach(() => {
  loadSession.mockReset();
  api.mockReset();
  S.email = null;
  S.ui.af = { email: '', name: '' };
  Object.assign(S, { data: null });
  Object.assign(S.ui, { modals: [], auth: null, route: null, params: {}, boot: 'loading', errors: {}, notice: null, linkFailed: false });
  S.prefs.home = 'home';
  vi.stubGlobal('history', {
    state: null,
    pushState: (_, __, path) => (pages.push(path), go(path)),
    replaceState: (_, __, path) => ((pages[pages.length - 1] = path), go(path)),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('opens the page in the address', async () => {
  visit('/teh/settings/password');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(loadSession).toHaveBeenCalledWith('teh');
  expect(S.ui).toMatchObject({ boot: 'ready', auth: null, route: 'settings', params: { sec: 'password' } });
  expect(pages).toEqual(['/teh/settings/password']);
});

it('opens Home when the address names no page and the preferred one is not ready', async () => {
  visit('/');
  S.prefs.home = 'files';
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui.route).toBe('home');
  expect(pages).toEqual(['/kopi']);
});

it.each([
  ['missing', [['teh']]],
  ['ready', [['teh']]],
  ['guest', []],
  ['error', []],
])('offers unsent comments again when the workspace turns out to be "%s"', async (result, calls) => {
  visit('/teh/tasks');
  rescueDrafts.mockClear();
  loadSession.mockImplementation(async slug => (result === 'ready' ? signedIn(slug) : result));
  await start();
  expect(rescueDrafts.mock.calls).toEqual(calls);
});

it('finds a project by its key', async () => {
  visit('/kopi/project/web/list');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui.params).toEqual({ id: 'p9', tab: 'list' });
});

it.each(['WEB-3', 'web-3', 'APP-7', 'app-7'])('opens the task %s in its project, at the same address', async key => {
  visit(`/kopi/task/${key}`);
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui).toMatchObject({ route: 'project', params: { id: 'p9', tab: 'board' }, drawer: 't1' });
  expect(pages).toEqual([`/kopi/task/${key}`]);
});

it('says that a task does not exist', async () => {
  visit('/kopi/task/WEB-99');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui).toMatchObject({ route: 'notfound', drawer: null });
});

it('keeps an address without a page, so it can be corrected', async () => {
  visit('/kopi/nowhere');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui.route).toBe('notfound');
  expect(pages).toEqual(['/kopi/nowhere']);
});

it('says a workspace was not found and keeps its address', async () => {
  visit('/rahasia/tasks');
  loadSession.mockResolvedValue('missing');
  await start();
  expect(S.ui.boot).toBe('missing');
  expect(pages).toEqual(['/rahasia/tasks']);
});

it('tries the same workspace again after a failure', async () => {
  visit('/teh');
  loadSession.mockResolvedValueOnce('error').mockImplementationOnce(async slug => signedIn(slug));
  await start();
  expect(S.ui.boot).toBe('error');
  await start();
  expect(loadSession.mock.calls).toEqual([['teh'], ['teh']]);
  expect(S.ui.boot).toBe('ready');
});

it.each([
  ['/', 'login', '/login'],
  ['/onboarding', 'login', '/login'],
  ['/signup', 'signup', '/signup'],
  ['/kopi/settings/password', 'login', '/login?next=%2Fkopi%2Fsettings%2Fpassword'],
])('shows someone who is signed out at %s the %s screen', async (from, screen, to) => {
  visit(from);
  loadSession.mockResolvedValue('guest');
  await start();
  expect(S.ui.auth).toBe(screen);
  expect(address()).toBe(to);
});

it.each([
  ['/login?next=%2Fteh%2Fsettings%2Fpassword', '/teh/settings/password'],
  ['/login?next=https%3A%2F%2Fevil.test', '/kopi'],
  ['/login?next=%2Flogin', '/kopi'],
  ['/signup', '/kopi'],
])('takes someone who signed in from %s to %s', async (from, to) => {
  visit(from);
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui.auth).toBeNull();
  expect(pages).toEqual([to]);
});

it.each(['onboarding', 'ready'])('shows onboarding at its address when the session is "%s"', async result => {
  visit('/onboarding');
  loadSession.mockImplementation(async () => (result === 'ready' ? signedIn() : result));
  await start();
  expect(S.ui.auth).toBe('onboarding');
  expect(pages).toEqual(['/onboarding']);
});

it('leaves everything to the newer call when two overlap', async () => {
  visit('/teh');
  loadSession.mockResolvedValue('stale');
  await start();
  expect(S.ui.boot).toBe('loading');
});

it('shows another page of the open workspace without loading it again, and adds no history', () => {
  visit('/kopi/members');
  signedIn('kopi');
  S.ui.boot = 'ready';
  openAddress();
  expect(S.ui.route).toBe('members');
  expect(loadSession).not.toHaveBeenCalled();
  expect(pages).toEqual(['/kopi/members']);
});

it('loads the workspace when the address moves to another one', () => {
  visit('/teh/members');
  signedIn('kopi');
  S.ui.boot = 'ready';
  loadSession.mockResolvedValue('stale');
  openAddress();
  expect(loadSession).toHaveBeenCalledWith('teh');
});

it.each([
  ['/verify?done=1&next=%2Fteh', 'login', '/login?next=%2Fteh', { notice: 'verified', linkFailed: false }],
  ['/verify?done=1&error=INVALID_TOKEN', 'verify', '/verify', { notice: null, linkFailed: true }],
  ['/verify', 'verify', '/verify', { notice: null, linkFailed: false }],
  ['/login?error=SIGNUP_NOT_ALLOWED&next=%2Fteh', 'login', '/login?next=%2Fteh', { errors: { form: expect.stringContaining('invited') } }],
  ['/reset?token=abc', 'reset', '/reset?token=abc', { linkFailed: false }],
  ['/reset?error=INVALID_TOKEN', 'reset', '/reset', { linkFailed: true }],
  ['/reset', 'reset', '/reset', { linkFailed: true }],
])('someone signed out who arrives at %s sees %s', async (from, screen, to, state) => {
  visit(from);
  loadSession.mockResolvedValue('guest');
  await start();
  expect(S.ui).toMatchObject({ auth: screen, ...state });
  expect(address()).toBe(to);
});

it.each(['ready', 'onboarding'])('opens a reset link even when the session is "%s"', async result => {
  visit('/reset?token=abc');
  loadSession.mockImplementation(async () => (result === 'ready' ? signedIn() : result));
  await start();
  expect(S.ui.auth).toBe('reset');
  expect(address()).toBe('/reset?token=abc');
});

it('forgets the message of an earlier arrival', async () => {
  visit('/login');
  Object.assign(S.ui, { notice: 'verified', linkFailed: true, errors: { form: 'Old' } });
  S.ui.boot = 'ready';
  openAddress();
  expect(S.ui).toMatchObject({ auth: 'login', notice: null, linkFailed: false, errors: {} });
});

/* Better Auth refuses other characters in an address to return to. */
const PLAIN = /^\/(?!\/|\\|%2f|%5c)[\w\-.+/@]*(?:\?[\w\-.+/=&%@]*)?$/;
it('writes an address to return to that the login server accepts', () => {
  visit(`/signup?next=${encodeURIComponent("/teh/search?q=a b*(c)'!~#x")}`);
  const path = returnTo('verify', { done: 1 });
  expect(path).toMatch(PLAIN);
  expect(new URL(path, 'https://app.test').searchParams.get('next')).toBe('/teh/search?q=a%20b*(c)%27!~#x');
});

it('listens for changes in the open workspace, and in none without one', async () => {
  visit('/kopi');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(watch).toHaveBeenLastCalledWith('kopi');
  loadSession.mockImplementation(async () => ((S.data = null), 'guest'));
  await start();
  expect(watch).toHaveBeenLastCalledWith(null);
});

/* The server's answer about an invitation, and who is signed in. */
const PREVIEW = { workspace: { name: 'Teh', color: '#5A67D8' }, email: 'ani@mail.com', state: 'open' };
const arrive = (path, session, email, answer = PREVIEW) => {
  visit(path);
  loadSession.mockImplementation(async slug => {
    S.email = email;
    return session === 'ready' ? signedIn(slug) : session;
  });
  api.mockImplementation(async (at, { body }) => {
    expect([body, at.startsWith('/api/invites/')]).toEqual([{ token: 'tok' }, true]);
    if (answer instanceof Error) throw answer;
    return at.endsWith('/accept') ? { slug: 'teh' } : answer;
  });
  return start();
};
it.each([
  ['guest', null],
  ['ready', 'budi@mail.com'],
  ['onboarding', 'ani@mail.com'],
])('shows an invitation at its address when the session is "%s"', async (session, email) => {
  await arrive('/invite/tok', session, email);
  expect(S.ui).toMatchObject({ boot: 'ready', auth: 'invite', invite: { ...PREVIEW, token: 'tok' }, af: { email: 'ani@mail.com' } });
  expect(pages).toEqual(['/invite/tok']);
});
it('opens the workspace when this person already joined', async () => {
  await arrive('/invite/tok', 'ready', 'ani@mail.com', { ...PREVIEW, state: 'joined' });
  expect(S.ui).toMatchObject({ auth: null, route: 'home' });
  expect(pages).toEqual(['/teh']);
});
it('says that an invitation does not work anymore', async () => {
  await arrive('/invite/tok', 'guest', null, new ApiFailure(404, 'INVITE_INVALID', 'Too old'));
  expect(S.ui).toMatchObject({ auth: 'invite', invite: { failed: true } });
});
it('offers to try again when the server could not be reached', async () => {
  await arrive('/invite/tok', 'guest', null, new ApiFailure(0, 'OFFLINE', 'No connection'));
  expect(S.ui.boot).toBe('error');
  expect(pages).toEqual(['/invite/tok']);
});
it('comes back to the invitation after signing in, with the right email filled in before', async () => {
  await arrive('/login?next=%2Finvite%2Ftok', 'guest', null);
  expect(S.ui).toMatchObject({ auth: 'login', af: { email: 'ani@mail.com' } });
  expect(address()).toBe('/login?next=%2Finvite%2Ftok');
  await arrive('/login?next=%2Finvite%2Ftok', 'onboarding', 'ani@mail.com');
  expect(S.ui.auth).toBe('invite');
  expect(address()).toBe('/invite/tok');
});
it('remembers the invitation on the screens that follow', () => {
  visit('/invite/tok');
  setAuth('signup');
  expect(address()).toBe('/signup?next=%2Finvite%2Ftok');
  setAuth('verify');
  expect(address()).toBe('/verify?next=%2Finvite%2Ftok');
});
it('remembers an invitation that seems used, because signing in may show that it is theirs', async () => {
  await arrive('/invite/tok', 'guest', null, new ApiFailure(404, 'INVITE_INVALID', 'Too old'));
  setAuth('login');
  expect(address()).toBe('/login?next=%2Finvite%2Ftok');
});
it('loads an invitation again when someone goes back to it', () => {
  visit('/invite/tok');
  S.ui.boot = 'ready';
  loadSession.mockResolvedValue('stale');
  api.mockResolvedValue(PREVIEW);
  openAddress();
  expect(loadSession).toHaveBeenCalled();
});

it.each(['/kopi/project/WEB/files?file=f1', '/kopi/project/OLD/files?file=f1', '/login?next=%2Fkopi%2Fproject%2FWEB%2Ffiles%3Ffile%3Df1'])(
  'opens the file in the link %s',
  async path => {
    visit(path);
    loadSession.mockImplementation(async slug => signedIn(slug));
    await start();
    expect(S.ui).toMatchObject({ route: 'project', params: { id: 'p9', tab: 'files' }, modals: [{ type: 'filePreview', id: 'f1' }] });
    expect(pages).toEqual(['/kopi/project/WEB/files']);
  },
);
it('shows the project when the file in the link is gone, and says so', async () => {
  visit('/kopi/project/WEB/files?file=f2');
  loadSession.mockImplementation(async slug => signedIn(slug));
  await start();
  expect(S.ui).toMatchObject({ route: 'project', params: { id: 'p9', tab: 'files' }, modals: [] });
  expect(toast).toHaveBeenCalledWith('That file was deleted or you no longer have access to it.', { kind: 'info' });
});
it('remembers the file in the link while someone signs in', async () => {
  visit('/kopi/project/WEB/files?file=f1');
  loadSession.mockResolvedValue('guest');
  await start();
  expect(address()).toBe('/login?next=%2Fkopi%2Fproject%2FWEB%2Ffiles%3Ffile%3Df1');
});

/* ---------- /connect ---------- */
const ASKED = '?client_id=app-1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=s1&sig=x&exp=1';
const AGAIN = '/api/auth/oauth2/authorize?client_id=app-1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=s1';
const PAGE = { boot: 'ready', auth: 'connect', connect: { search: ASKED, name: 'Claude', to: 'claude.ai' } };
/* Opens an address with a request that was kept before, or without one. */
async function connect(path, session, { kept = null, app = { client_name: 'Claude' } } = {}) {
  const items = new Map(kept && [['connect', kept]]);
  vi.stubGlobal('sessionStorage', { getItem: k => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: k => items.delete(k) });
  visit(path);
  location.replace = vi.fn();
  loadSession.mockImplementation(async slug => (session === 'ready' ? signedIn(slug) : session));
  api.mockImplementation(async () => {
    if (app instanceof Error) throw app;
    return app;
  });
  await start();
  return { kept: items.get('connect') ?? null, left: location.replace.mock.calls.flat() };
}
it('keeps the request while someone signs in', async () => {
  expect(await connect(`/connect${ASKED}`, 'guest')).toEqual({ kept: ASKED, left: [] });
  expect(S.ui).toMatchObject({ boot: 'ready', auth: 'login' });
  expect(pages).toEqual(['/login?next=%2Fconnect']);
});
it.each(['ready', 'onboarding'])('asks for permission when the session is "%s"', async session => {
  // The one that was kept is an older one, and nobody is going to answer it anymore.
  expect(await connect(`/connect${ASKED}`, session, { kept: '?client_id=old&redirect_uri=x' })).toEqual({ kept: null, left: [] });
  expect(S.ui).toMatchObject(PAGE);
  expect(pages).toEqual([`/connect${ASKED}`]);
});
it.each(['/connect', '/login?next=%2Fconnect'])('starts the kept request again after signing in, from %s', async path => {
  for (const session of ['ready', 'onboarding']) expect(await connect(path, session, { kept: ASKED })).toEqual({ kept: null, left: [AGAIN] });
});
it.each(['&prompt=login', '&prompt=create', '&max_age=0'])('starts again without %s, which would go on forever', async extra => {
  expect((await connect(`/connect${ASKED}${extra}`, 'ready')).left).toEqual([AGAIN]);
});
it.each([
  ['/connect', 'guest', '/connect'],
  ['/connect', 'ready', '/connect'],
  ['/connect?state=1', 'ready', '/connect?state=1'],
  ['/login?next=%2Fconnect', 'onboarding', '/connect'],
])('explains %s without a request when the session is "%s"', async (path, session, address) => {
  expect((await connect(path, session)).left).toEqual([]);
  expect(S.ui).toMatchObject({ boot: 'ready', auth: 'connect', connect: { expired: true } });
  expect(pages).toEqual([address]);
});
it('lets someone sign in when nothing was kept', async () => {
  await connect('/login?next=%2Fconnect', 'guest');
  expect(S.ui.auth).toBe('login');
});
it.each([
  [`/connect${ASKED}`, null],
  ['/connect', ASKED],
])('says that the request has expired when the app is gone, at %s', async (path, kept) => {
  const after = await connect(path, 'ready', { kept, app: new ApiFailure(404, 'not_found', 'Gone') });
  expect(after).toEqual({ kept: null, left: [] });
  expect(S.ui).toMatchObject({ boot: 'ready', auth: 'connect', connect: { expired: true } });
});
it('offers to try again when the server could not be reached, and still has the request then', async () => {
  const after = await connect('/login?next=%2Fconnect', 'ready', { kept: ASKED, app: new ApiFailure(0, 'OFFLINE', 'No connection') });
  expect(after).toEqual({ kept: ASKED, left: [] });
  expect(S.ui.boot).toBe('error');
});
it('goes on to the sign-in screen when the browser keeps nothing', async () => {
  const refuse = () => {
    throw new Error('Access is denied');
  };
  visit(`/connect${ASKED}`);
  vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
  loadSession.mockResolvedValue('guest');
  await start();
  expect(S.ui).toMatchObject({ boot: 'ready', auth: 'login' });
});
it('loads the request again when someone goes back to it', () => {
  visit('/connect');
  S.ui.boot = 'ready';
  loadSession.mockResolvedValue('stale');
  openAddress();
  expect(loadSession).toHaveBeenCalled();
});
it('comes back to /connect after signing out there', () => {
  visit(`/connect${ASKED}`);
  setAuth('login');
  expect(address()).toBe('/login?next=%2Fconnect');
});
