import { beforeEach, expect, it, vi } from 'vitest';
import { fields, reset, settle } from './page.js';

const renew = vi.hoisted(() => vi.fn());
vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/core/theme.js', () => ({ applyPrefs() {}, effectiveDark: () => false }));
vi.mock('../../src/sync/live.js', () => ({ live: { renew, watch() {} }, watchLive() {} }));
vi.mock('../../src/shell/boot.js', () => ({ start: vi.fn(), openAddress() {}, renderBoot: () => '' }));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: vi.fn() }));
const kept = new Map();
vi.stubGlobal('sessionStorage', { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) });
const { ApiFailure, api } = await import('../../src/sync/api.js');
const { S } = await import('../../src/core/store.js');
const { start } = await import('../../src/shell/boot.js');
const { render } = await import('../../src/shell/render.js');
const { A } = await import('../../src/actions/actions.js');
await import('../../src/actions/connect.js');
const { asksToSignIn, destination, keepRequest, loadRequest, restartUrl, takeRequest } = await import('../../src/sync/connections.js');

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const REQUEST = {
  response_type: 'code',
  client_id: 'app-1',
  redirect_uri: CLAUDE,
  scope: 'projects offline_access',
  state: 'a+b/c=&d',
  code_challenge: 'abc',
  code_challenge_method: 'S256',
  nonce: 'n1',
};
const search = (extra = {}) => `?${new URLSearchParams({ ...REQUEST, sig: 'x', exp: '1', ba_iat: '1', ...extra })}`;
const html = () => document.querySelector('#app').innerHTML;
const alertText = () => html().match(/role="alert">.*?<span>(.*?)<\/span>/)?.[1];
let answers;
beforeEach(() => {
  reset(S);
  kept.clear();
  start.mockReset();
  location.replace = vi.fn();
  S.email = 'budi@mail.com';
  Object.assign(S.ui, { boot: 'ready', auth: 'connect', errors: {}, connect: { search: search(), name: 'Claude', to: 'claude.ai' } });
  Object.assign(fields, { '#app': '', '#layer': '' });
  answers = {
    '/api/me': { user: { email: 'budi@mail.com' } },
    '/api/auth/oauth2/consent': { url: `${CLAUDE}?code=c1` },
    '/api/auth/oauth2/public-client': { client_name: 'Claude' },
  };
  api.mockReset().mockImplementation(async path => {
    const answer = answers[path.split('?')[0]];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  render();
});
const consents = () => api.mock.calls.filter(([path]) => path === '/api/auth/oauth2/consent').map(([, options]) => options.body);

it('asks again with only the parts of the request that the app sent', () => {
  const resources = '&resource=https%3A%2F%2Fa.test%2Fmcp&resource=https%3A%2F%2Fb.test';
  const url = new URL(restartUrl(search({ prompt: 'login', max_age: '0', evil: '1' }) + resources), 'https://app.test');
  expect(url.pathname).toBe('/api/auth/oauth2/authorize');
  expect(url.searchParams.getAll('resource')).toEqual(['https://a.test/mcp', 'https://b.test']);
  url.searchParams.delete('resource');
  expect(Object.fromEntries(url.searchParams)).toEqual(REQUEST);
});
it.each([
  ['consent', 'consent'],
  ['login consent', 'consent'],
  ['consent login', 'consent'],
  ['login', null],
  ['create', null],
  ['select_account', null],
  ['none', null],
])('asks again with prompt=%s as prompt=%s', (prompt, kept) => {
  const again = new URL(restartUrl(search({ prompt })), 'https://app.test');
  expect(again.searchParams.get('prompt')).toBe(kept);
  expect(asksToSignIn(again.search)).toBe(false);
});
it.each(['', '?state=1', '?client_id=app-1', `?redirect_uri=${CLAUDE}`])('has nothing to ask again with "%s"', s => expect(restartUrl(s)).toBeNull());

it.each([
  [CLAUDE, 'claude.ai'],
  ['http://localhost:5199/callback', 'an app on this computer'],
  ['http://127.0.0.1/cb', 'an app on this computer'],
  ['http://[::1]:80/cb', 'an app on this computer'],
  // The server refuses these. Until it does, the page must not make them look like the ones above.
  ['https://claude.ai@evil.test/', 'evil.test'],
  ['http://localhost.evil.test/', 'localhost.evil.test'],
])('sends %s to %s', (uri, name) => expect(destination(uri)).toBe(name));

it.each([
  [{}, false],
  [{ prompt: 'consent' }, false],
  [{ prompt: 'login consent' }, true],
  [{ prompt: 'create' }, true],
  [{ max_age: '0' }, true],
])('knows whether %o wants a new sign-in', (extra, answer) => expect(asksToSignIn(search(extra))).toBe(answer));

it('gives a kept request once', () => {
  keepRequest('?a=1');
  expect([takeRequest(), takeRequest()]).toEqual(['?a=1', null]);
});

it('loads what the page shows', async () => {
  expect(await loadRequest(search())).toEqual({ search: search(), name: 'Claude', to: 'claude.ai' });
  expect(api).toHaveBeenCalledWith('/api/auth/oauth2/public-client?client_id=app-1');
  answers['/api/auth/oauth2/public-client'] = {};
  expect((await loadRequest(search())).name).toBe('claude.ai');
});
it('finds nothing to show when the app is gone or the address is broken', async () => {
  answers['/api/auth/oauth2/public-client'] = new ApiFailure(404, 'not_found', 'Gone');
  expect(await loadRequest(search())).toBeNull();
  expect(await loadRequest(search({ redirect_uri: 'nonsense' }))).toBeNull();
  answers['/api/auth/oauth2/public-client'] = new ApiFailure(500, 'INTERNAL', 'Oops');
  await expect(loadRequest(search())).rejects.toThrow('Oops');
});

it('shows the name that the app chose as text, and where the answer goes', () => {
  Object.assign(S.ui.connect, { name: '<img src=x onerror=boom>', to: '<i>claude.ai' });
  render();
  expect(html()).toContain('&lt;img src=x onerror=boom&gt;');
  expect(html()).not.toMatch(/<img|<i>/);
  expect(html()).toContain('budi@mail.com');
});
it('shortens a very long name, so the destination stays in view', () => {
  S.ui.connect.name = 'x'.repeat(500);
  render();
  expect(html()).toContain(`${'x'.repeat(60)}…`);
  expect(html()).not.toContain('x'.repeat(61));
});

it.each([
  ['connectAllow', true],
  ['connectCancel', false],
])('%s sends one answer, however often it is pressed', async (action, accept) => {
  keepRequest(search());
  A[action]();
  A[action]();
  await settle();
  // The browser may take a while to leave.
  A.connectAllow();
  await settle();
  expect(consents()).toEqual([{ accept, oauth_query: search().slice(1) }]);
  expect(location.replace.mock.calls).toEqual([[`${CLAUDE}?code=c1`]]);
  expect(takeRequest()).toBeNull();
});

it('does not allow anything for another account than the one on the page', async () => {
  answers['/api/me'] = { user: { email: 'sari@mail.com' } };
  start.mockImplementation(async () => ((S.email = 'sari@mail.com'), 'ready'));
  await A.connectAllow();
  expect(consents()).toEqual([]);
  expect(location.replace).not.toHaveBeenCalled();
  expect(html()).toContain('sari@mail.com');
  expect(alertText()).toContain('another account');
});

it('asks to sign in again when the session has ended', async () => {
  answers['/api/me'] = new ApiFailure(401, 'UNAUTHORIZED', 'Sign in');
  await A.connectAllow();
  expect(start).toHaveBeenCalledOnce();
  expect(consents()).toEqual([]);
});

it('starts again when the server does not know the request anymore', async () => {
  answers['/api/auth/oauth2/consent'] = new ApiFailure(400, 'invalid_signature', 'Oops');
  await A.connectAllow();
  expect(location.replace.mock.calls).toEqual([[restartUrl(search())]]);
});
it('says that the request has expired when the app is gone by then', async () => {
  answers['/api/auth/oauth2/consent'] = new ApiFailure(400, 'invalid_signature', 'Oops');
  answers['/api/auth/oauth2/public-client'] = new ApiFailure(404, 'not_found', 'Gone');
  await A.connectAllow();
  expect(location.replace).not.toHaveBeenCalled();
  expect(html()).toContain('This request has expired');
});

it.each([
  ['the server does not know the request anymore', new ApiFailure(400, 'invalid_signature', 'Oops')],
  ['the session has ended', new ApiFailure(401, 'UNAUTHORIZED', 'Sign in')],
])('ends the request after Cancel when %s', async (_, failure) => {
  // Starting again could connect the app, if this person allowed it in another tab.
  keepRequest(search());
  location.pathname = '/connect';
  location.search = search();
  answers['/api/auth/oauth2/consent'] = failure;
  await A.connectCancel();
  expect(html()).toContain('This request has expired');
  expect(takeRequest()).toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(location.replace).not.toHaveBeenCalled();
  // Loading the page again must not bring the request back either.
  expect(history.replaceState).toHaveBeenLastCalledWith(null, '', '/connect');
});
it('can be cancelled again after a failure', async () => {
  answers['/api/auth/oauth2/consent'] = new ApiFailure(500, 'INTERNAL', 'Oops');
  await A.connectCancel();
  expect(alertText()).toBe('Oops');
  answers['/api/auth/oauth2/consent'] = { url: `${CLAUDE}?error=access_denied` };
  await A.connectCancel();
  expect(location.replace.mock.calls).toEqual([[`${CLAUDE}?error=access_denied`]]);
});

it('blocks every button while an answer is sent, and frees them when it fails', async () => {
  const signOut = vi.spyOn(A, 'signOut').mockResolvedValue();
  const blocked = () =>
    html()
      .match(/<button[^>]*data-a="connect[^>]*>/g)
      .map(b => b.includes('disabled'));
  answers['/api/auth/oauth2/consent'] = new ApiFailure(0, 'OFFLINE', 'No connection.');
  const sending = A.connectAllow();
  expect(blocked()).toEqual([true, true, true]);
  A.connectOther();
  A.connectCancel();
  await sending;
  expect(signOut).not.toHaveBeenCalled();
  expect(consents()).toHaveLength(1);
  expect(blocked()).toEqual([false, false, false]);
  A.connectOther();
  expect(signOut).toHaveBeenCalledOnce();
  signOut.mockRestore();
});

it('can be pressed again after a failure', async () => {
  answers['/api/auth/oauth2/consent'] = new ApiFailure(0, 'OFFLINE', 'No connection.');
  await A.connectAllow();
  expect(alertText()).toBe('No connection.');
  answers['/api/auth/oauth2/consent'] = { url: CLAUDE };
  await A.connectAllow();
  expect(location.replace.mock.calls).toEqual([[CLAUDE]]);
});
