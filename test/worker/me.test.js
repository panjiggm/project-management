import { env } from 'cloudflare:workers';
import { afterEach, expect, it, vi } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { member, workspace } from '../../worker/db/schema.js';
import { PREF_KEYS } from '../../shared/prefs.js';
import { api, count, signedIn } from './helpers.js';

const EMAIL = 'budi@mail.com';
afterEach(() => vi.useRealTimers());

const me = async cookie => (await api('/api/me', { cookie })).json;
const patch = (path, body, extra) => api(path, { method: 'PATCH', body, ...extra });
const userId = async email => (await env.DB.prepare('select id from user where email = ?').bind(email).first()).id;

async function addWorkspace(id, email, { deletedAt = null, status = 'active', role = 'owner' } = {}) {
  const db = getDb(env);
  await db.insert(workspace).values({ id, name: `Tim ${id}`, slug: `tim-${id}`, color: '#5A67D8', deletedAt });
  await db.insert(member).values({ id: `m-${id}`, workspaceId: id, userId: await userId(email), email, name: 'Budi', role, status });
}

it.each([
  ['GET', '/api/me'],
  ['PATCH', '/api/me/prefs'],
  ['PATCH', '/api/me/profile'],
])('asks for a session on %s %s', async (method, path) => {
  const r = await api(path, { method, body: method === 'GET' ? undefined : {} });
  expect(r.status).toBe(401);
  expect(r.json.error.code).toBe('UNAUTHENTICATED');
});

it('describes a new user and nothing more', async () => {
  const cookie = await signedIn(EMAIL);
  expect(await me(cookie)).toEqual({
    user: { id: await userId(EMAIL), name: 'Budi', email: EMAIL, twoFactor: false },
    prefs: {},
    notifPrefs: {},
    workspaces: [],
  });
});

it('lists only workspaces the person is active in', async () => {
  const cookie = await signedIn(EMAIL);
  await signedIn('sari@mail.com');
  await addWorkspace('a', EMAIL, { role: 'admin' });
  await addWorkspace('b', 'sari@mail.com');
  await addWorkspace('c', EMAIL, { status: 'removed' });
  await addWorkspace('d', EMAIL, { deletedAt: 1 });
  expect((await me(cookie)).workspaces).toEqual([{ id: 'a', name: 'Tim a', slug: 'tim-a', color: '#5A67D8', memberId: 'm-a', role: 'admin' }]);
});

it('keeps an active person signed in past 30 days', async () => {
  const cookie = await signedIn(EMAIL);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 24 * 60 * 60 * 1000 });
  const r = await api('/api/me', { cookie });
  expect(r.setCookie.find(c => c.includes('session_token'))).toContain('Max-Age=2592000');
});

it('merges preferences', async () => {
  const cookie = await signedIn(EMAIL);
  expect((await patch('/api/me/prefs', { theme: 'dark' }, { cookie })).json).toEqual({ prefs: { theme: 'dark' } });
  expect((await patch('/api/me/prefs', { accent: 'teal' }, { cookie })).json).toEqual({ prefs: { theme: 'dark', accent: 'teal' } });
  expect((await me(cookie)).prefs).toEqual({ theme: 'dark', accent: 'teal' });
});

it('keeps both preferences when they arrive together', async () => {
  const cookie = await signedIn(EMAIL);
  await Promise.all([patch('/api/me/prefs', { theme: 'dark' }, { cookie }), patch('/api/me/prefs', { weekStart: 0 }, { cookie })]);
  expect((await me(cookie)).prefs).toEqual({ theme: 'dark', weekStart: 0 });
});

it('accepts every preference the settings pages can save', async () => {
  const cookie = await signedIn(EMAIL);
  const prefs = {
    theme: 'system',
    accent: 'graphite',
    side: 'compact',
    density: 'comfortable',
    weekStart: 6,
    dateFmt: 'd/M',
    timeFmt: '24',
    lang: '日本語',
    tz: '(GMT+08:00) Singapore',
    motion: 'reduce',
    home: 'mytasks',
    openTasks: 'full',
    defaultTab: 'overview',
    confirmDel: false,
    showDoneBoard: true,
    spell: false,
  };
  expect((await patch('/api/me/prefs', prefs, { cookie })).json).toEqual({ prefs });
  expect(Object.keys(prefs).sort()).toEqual([...PREF_KEYS].sort());
});

it.each([[{ isAdmin: true }], [{ theme: 'pink' }], [{ theme: null }], [{ tz: 'x'.repeat(61) }], [['theme']], ['dark']])(
  'refuses the preferences %j',
  async body => {
    const cookie = await signedIn(EMAIL);
    const r = await patch('/api/me/prefs', body, { cookie });
    expect([r.status, r.json.error.code]).toEqual([400, 'INVALID']);
    expect(await count('user_pref')).toBe(0);
  },
);

it('renames the person everywhere, and nobody else', async () => {
  const cookie = await signedIn(EMAIL);
  const other = await signedIn('sari@mail.com', { name: 'Sari' });
  await addWorkspace('a', EMAIL);
  await addWorkspace('b', 'sari@mail.com');
  const r = await patch('/api/me/profile', { name: '  Budi Santoso ' }, { cookie });
  expect(r.json).toEqual({ user: { id: await userId(EMAIL), name: 'Budi Santoso', email: EMAIL } });
  expect((await me(cookie)).user.name).toBe('Budi Santoso');
  expect((await me(other)).user.name).toBe('Sari');
  const { results } = await env.DB.prepare('select name from member order by id').all();
  expect(results.map(m => m.name)).toEqual(['Budi Santoso', 'Budi']);
});

it.each([[{ name: '   ' }], [{ name: 'x'.repeat(81) }], [{}], [{ name: 'Budi', email: 'lain@mail.com' }]])('refuses the profile %j', async body => {
  const r = await patch('/api/me/profile', body, { cookie: await signedIn(EMAIL) });
  expect([r.status, r.json.error.code]).toEqual([400, 'INVALID']);
});

it.each(['https://evil.test', 'null', ''])('refuses changes from the origin "%s"', async origin => {
  const r = await patch('/api/me/prefs', { theme: 'dark' }, { cookie: await signedIn(EMAIL), headers: { origin } });
  expect([r.status, r.json.error.code]).toEqual([403, 'BAD_ORIGIN']);
});

it('only accepts JSON', async () => {
  const cookie = await signedIn(EMAIL);
  const send = (type, body) =>
    api('/api/me/prefs', { method: 'PATCH', cookie, headers: { 'content-type': type }, rawBody: body }).then(r => [r.status, r.json.error.code]);
  expect(await send('text/plain', '{"theme":"dark"}')).toEqual([415, 'NOT_JSON']);
  expect(await send('application/json', '{"theme":')).toEqual([400, 'INVALID']);
});

it('says which sign-in providers are on, without a session', async () => {
  expect((await api('/api/config')).json).toEqual({ providers: [] });
  const bindings = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' };
  expect((await api('/api/config', { bindings })).json).toEqual({ providers: ['google'] });
});
