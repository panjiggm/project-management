import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { api, count, googleSignIn, linkIn, signedIn } from './helpers.js';
import { answer, authorize, call, CLAUDE, connect, redeem, refresh, register } from './oauth-helpers.js';

const EMAIL = 'budi@mail.com';
const PASSWORD = 'rahasia-123';
const NEW_PASSWORD = 'baru-sekali-1';

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const post = (path, body, cookie, options) => api(`/api/auth${path}`, { method: 'POST', body, cookie, ...options });
const list = async cookie => (await api('/api/me/connections', { cookie })).json.connections;
const revoke = (cookie, id) => api(`/api/me/connections/${id}/revoke`, { method: 'POST', body: {}, cookie });
const status = async ({ accessToken }) => (await call(accessToken, 'list_workspaces')).status;
const later = ms => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
const SECONDS = 1000;

/* What is left of a connection: whether its token still opens something, and what a refresh answers. */
async function access(connection) {
  const r = await refresh(connection);
  return [await status(connection), r.json.error ?? r.status];
}
const ON = [200, 200];
const OFF = [401, 'invalid_grant'];

/* The database, with every query passed through "change" first. */
const dbWith = change => new Proxy(env.DB, { get: (db, name) => (name === 'prepare' ? sql => db.prepare(change(sql)) : db[name].bind(db)) });
/* These queries fail, and really in D1. */
const failing = (...queries) => dbWith(sql => (queries.some(q => sql.startsWith(q)) ? 'select * from gone' : sql));
const watchErrors = () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => spy.mock.calls.flat().join(' ');
};

/* An app that was just allowed and still holds its code. */
async function allowed(cookie, clientId) {
  clientId ??= (await register()).json.client_id;
  const { location, verifier } = await authorize(cookie, clientId);
  const back = location.pathname === '/connect' ? await answer(cookie, location, true) : location;
  return { clientId, redeem: () => redeem(clientId, back, verifier) };
}

const change = (cookie, body, options) =>
  post('/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, revokeOtherSessions: true, ...body }, cookie, options);
async function reset(_, options) {
  await post('/request-password-reset', { email: EMAIL, redirectTo: '/reset' });
  const token = linkIn(outbox.pop()).match(/reset-password\/([^?]+)/)[1];
  return post('/reset-password', { token, newPassword: NEW_PASSWORD }, undefined, options);
}
const NEW_PASSWORDS = [
  ['changing', (cookie, options) => change(cookie, {}, options)],
  ['resetting', reset],
];

it('stops at once after disconnecting', async () => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  expect(await status(connection)).toBe(200);
  const [{ id }] = await list(cookie);
  const r = await revoke(cookie, id);
  expect([r.status, r.json]).toEqual([200, { ok: true }]);
  expect(await access(connection)).toEqual(OFF);
  expect(await list(cookie)).toEqual([]);
});

it('does not bring an old token back', async () => {
  const cookie = await signedIn(EMAIL);
  const old = await connect(cookie);
  await revoke(cookie, (await list(cookie))[0].id);
  later(2 * SECONDS);
  const connection = await connect(cookie, { clientId: old.clientId });
  expect(await access(old)).toEqual(OFF);
  expect(await access(connection)).toEqual(ON);
});

it('keeps a token working when the same app is allowed again', async () => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  later(2 * SECONDS);
  const { location } = await authorize(cookie, connection.clientId, { prompt: 'consent' });
  expect(location.pathname).toBe('/connect');
  expect((await answer(cookie, location, true)).searchParams.has('code')).toBe(true);
  expect(await count('oauth_consent')).toBe(1);
  expect(await access(connection)).toEqual(ON);
});

it('gives nothing for a code from before disconnecting', async () => {
  const cookie = await signedIn(EMAIL);
  const app = await allowed(cookie);
  const other = await allowed(cookie);
  await revoke(cookie, (await list(cookie)).at(-1).id);
  const left = (await env.DB.prepare('select client_id as id from oauth_consent').all()).results.map(r => r.id);
  const [gone, kept] = left[0] === app.clientId ? [other, app] : [app, other];
  // Connected again, so the missing consent can't be the reason.
  later(2 * SECONDS);
  await connect(cookie, { clientId: gone.clientId });
  expect((await gone.redeem()).json.error).toBe('invalid_grant');
  expect((await kept.redeem()).status).toBe(200);
});

it('leaves the connections of others alone', async () => {
  const budi = await signedIn(EMAIL);
  const sari = await signedIn('sari@mail.com');
  const mine = await connect(budi);
  // The same app for someone else, and another app for the same person.
  const others = [await connect(sari, { clientId: mine.clientId }), await connect(budi)];
  const [theirs] = await list(sari);
  for (const id of [theirs.id, 'gone']) {
    const r = await revoke(budi, id);
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
  }
  expect(await status(others[0])).toBe(200);
  expect(await list(budi)).toHaveLength(2);
  const { id } = await env.DB.prepare('select id from oauth_consent where client_id = ? and id <> ?').bind(mine.clientId, theirs.id).first();
  await revoke(budi, id);
  expect(await access(mine)).toEqual(OFF);
  for (const other of others) expect(await access(other)).toEqual(ON);
});

it.each(NEW_PASSWORDS)('ends every connection with a new password: %s', async (_, setPassword) => {
  const cookie = await signedIn(EMAIL);
  const connections = [await connect(cookie), await connect(cookie)];
  const others = await connect(await signedIn('sari@mail.com'));
  let times = 0;
  const DB = dbWith(sql => ((times += sql.startsWith('delete from "oauth_consent"')), sql));
  expect((await setPassword(cookie, { bindings: { DB } })).status).toBe(200);
  expect(times).toBe(1);
  for (const connection of connections) expect(await access(connection)).toEqual(OFF);
  expect(await access(others)).toEqual(ON);
});

it('gives nothing for a code from before a new password', async () => {
  const cookie = await signedIn(EMAIL);
  const app = await allowed(cookie);
  // A reset link is kept in the same table as the codes, but not as JSON.
  await post('/request-password-reset', { email: EMAIL });
  // This session stays, so its end can't be the reason.
  expect((await change(cookie, { revokeOtherSessions: false })).status).toBe(200);
  expect((await app.redeem()).json.error).toBe('invalid_grant');
});

it('keeps connections when the password stays the same', async () => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  expect((await change(cookie, { currentPassword: 'bukan-ini-1' })).status).toBe(400);
  expect((await change(cookie, { newPassword: 'aaaaaaaaaaaa' })).status).toBe(400);
  expect((await change(cookie, { newPassword: undefined })).status).toBe(400);
  expect((await change(undefined)).status).toBe(401);
  expect((await post('/reset-password', { token: 'wrong', newPassword: NEW_PASSWORD })).status).toBe(400);
  expect(await access(connection)).toEqual(ON);
});

it.each(NEW_PASSWORDS)('says so when connections could not be ended: %s', async (way, setPassword) => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  const logged = watchErrors();
  const r = await setPassword(cookie, { bindings: { DB: failing('delete from "oauth_consent"') } });
  expect([r.status, r.json]).toEqual([
    500,
    { code: 'STILL_CONNECTED', message: 'Your password is changed, but connected apps still have access. Disconnect them in Settings.' },
  ]);
  expect(logged()).toContain('connections not ended');
  expect((await post('/sign-in/email', { email: EMAIL, password: NEW_PASSWORD })).status).toBe(200);
  // All or nothing, so what Settings shows is true.
  expect(await access(connection)).toEqual(ON);
  if (way === 'resetting') return;
  // The new session came along with the refusal, so the person can go to Settings.
  expect(r.cookie).toContain('session_token');
  expect(await list(r.cookie)).toHaveLength(1);
});

/* D1 can't undo the password when a later step fails. */
it('ends every connection when the password is saved but the rest fails', async () => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  watchErrors();
  expect((await change(cookie, {}, { bindings: { DB: failing('insert into "session"') } })).status).toBe(500);
  expect((await post('/sign-in/email', { email: EMAIL, password: NEW_PASSWORD })).status).toBe(200);
  expect(await access(connection)).toEqual(OFF);
});

it('logs that connections were not ended when the rest fails too', async () => {
  const cookie = await signedIn(EMAIL);
  await connect(cookie);
  const logged = watchErrors();
  expect((await change(cookie, {}, { bindings: { DB: failing('insert into "session"', 'delete from "oauth_consent"') } })).status).toBe(500);
  expect(logged()).toContain('connections not ended');
});

it('keeps connections when someone signs in with Google again', async () => {
  const connection = await connect(await signedIn(EMAIL));
  await googleSignIn({ email: EMAIL });
  expect(await count('account')).toBe(2);
  // From now on Better Auth updates that account at every sign-in.
  await googleSignIn({ email: EMAIL });
  expect(await access(connection)).toEqual(ON);
});

it.each(['/sign-out', '/revoke-other-sessions'])('survives signing out: %s', async path => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  const other = (await post('/sign-in/email', { email: EMAIL, password: PASSWORD })).cookie;
  expect((await post(path, {}, path === '/sign-out' ? cookie : other)).status).toBe(200);
  expect((await api('/api/me', { cookie })).status).toBe(401);
  expect(await access(connection)).toEqual(ON);
});

it('lists name, address and date', async () => {
  const cookie = await signedIn(EMAIL);
  expect(await list(cookie)).toEqual([]);
  const start = Date.now();
  await connect(cookie);
  later(5 * SECONDS);
  const uris = ['http://localhost:3118/callback', CLAUDE];
  const { client_id: clientId } = (await register({ client_name: 'Claude Code', redirect_uris: uris })).json;
  await connect(cookie, { clientId, redirect: uris[0] });
  await connect(await signedIn('sari@mail.com'));
  const r = await api('/api/me/connections', { cookie });
  expect(r.status).toBe(200);
  expect(r.json).toEqual({
    connections: [
      { id: expect.any(String), name: 'Claude Code', host: 'localhost:3118', connectedAt: expect.any(Number) },
      { id: expect.any(String), name: 'Claude', host: 'claude.ai', connectedAt: expect.any(Number) },
    ],
  });
  // Better Auth keeps whole seconds.
  const ago = r.json.connections[1].connectedAt - start;
  expect(ago).toBeGreaterThan(-SECONDS);
  expect(ago).toBeLessThan(5 * SECONDS);
});

/* Otherwise a program on someone's own computer could look like Claude on the web. */
it('shows the address on this computer when an app registered both', async () => {
  const cookie = await signedIn(EMAIL);
  const uris = [CLAUDE, 'http://localhost:1/x', 'http://127.0.0.1:2/x'];
  const { client_id: clientId } = (await register({ redirect_uris: uris })).json;
  await connect(cookie, { clientId, redirect: uris[1] });
  expect(await list(cookie)).toMatchObject([{ name: 'Claude', host: 'localhost:1' }]);
});

it('lists an app without a name by its address', async () => {
  const cookie = await signedIn(EMAIL);
  const { client_id: clientId } = (await register({ client_name: undefined })).json;
  await connect(cookie, { clientId });
  expect(await list(cookie)).toMatchObject([{ name: 'claude.ai', host: 'claude.ai' }]);
});

it('needs a signed-in person', async () => {
  expect((await api('/api/me/connections')).status).toBe(401);
  expect((await revoke(undefined, 'x')).status).toBe(401);
});
