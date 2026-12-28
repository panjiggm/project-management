import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAuth } from '../../worker/auth.js';
import { outbox } from '../../worker/email/send.js';
import worker from '../../worker/index.js';
import { api, count, linkIn, signedIn, signUp } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => vi.restoreAllMocks());

const signIn = (password, extra) => api('/api/auth/sign-in/email', { method: 'POST', body: { email: 'budi@mail.com', password }, ...extra });
const post = (path, body, bindings) =>
  worker.fetch(
    new Request(env.APP_URL + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: env.APP_URL, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify(body),
    }),
    { ...env, ...bindings },
  );
const captureLogs = () => {
  const spies = ['log', 'info', 'warn', 'error'].map(level => vi.spyOn(console, level).mockImplementation(() => {}));
  return () =>
    spies
      .flatMap(s => s.mock.calls.flat())
      .map(v => (v instanceof Error ? `${v.stack} ${v.cause}` : typeof v === 'string' ? v : JSON.stringify(v)))
      .join('\n');
};

it('keeps tokens and emails out of the log when a query fails', async () => {
  await signUp('budi@mail.com');
  const DB = { prepare: sql => env.DB.prepare(sql.replaceAll('"verification"', '"missing"')), batch: s => env.DB.batch(s) };
  const logs = captureLogs();
  const r = await post('/api/auth/request-password-reset', { email: 'budi@mail.com' }, { DB });
  expect(r.status).toBe(500);
  expect((await r.json()).error.code).toBe('INTERNAL');
  expect(logs()).toContain('no such table');
  expect(logs()).not.toMatch(/reset-password:|budi@mail\.com|params/);
});

it('explains when the verification email cannot be resent', async () => {
  await signUp('budi@mail.com');
  captureLogs();
  const EMAIL = { send: () => Promise.reject(Object.assign(new Error('no'), { code: 'E_DOWN' })) };
  const r = await post('/api/auth/send-verification-email', { email: 'budi@mail.com' }, { APP_ENV: 'staging', EMAIL });
  expect(r.status).toBe(502);
  expect((await r.json()).error.code).toBe('EMAIL_FAILED');
});

it('lets the latest sign-up win while the email is unverified', async () => {
  await signUp('budi@mail.com', { password: 'milik-orang-1' });
  const oldLink = linkIn(outbox[0]);
  await signUp('budi@mail.com', { password: 'milik-budi-1' });
  expect(outbox).toHaveLength(2);
  expect(await count('user')).toBe(1);

  await api(oldLink);
  expect((await env.DB.prepare('select email_verified as v from user').first()).v).toBe(0);
  await api(linkIn(outbox[1]));
  expect((await signIn('milik-orang-1')).status).toBe(401);
  expect((await signIn('milik-budi-1')).status).toBe(200);
});

it('never replaces a verified account', async () => {
  await signUp('budi@mail.com');
  await api(linkIn(outbox[0]));
  await signUp('budi@mail.com', { password: 'milik-orang-1' });
  expect((await signIn('milik-orang-1')).status).toBe(401);
  expect((await signIn('rahasia-123')).status).toBe(200);
});

it('keeps the pending account when the new sign-up is invalid', async () => {
  await signUp('budi@mail.com');
  expect((await signUp('budi@mail.com', { password: 'pendek' })).status).toBe(400);
  expect(await count('user')).toBe(1);
});

/* Someone who only knows an address that may sign up can send this. */
it.each([
  ['a name that is too long', { name: 'x'.repeat(81) }, 'NAME_TOO_LONG'],
  ['a large picture', { image: 'x'.repeat(4000) }, 'TOO_LARGE'],
])('refuses to sign up with %s and keeps nothing', async (_, extra, code) => {
  const r = await signUp('budi@mail.com', extra);
  expect([await count('user'), outbox.length, r.status, r.json.code]).toEqual([0, 0, 400, code]);
});

it('signs up with a name as long as a profile allows', async () => {
  expect((await signUp('budi@mail.com', { name: 'x'.repeat(80) })).status).toBe(200);
  expect(await count('user')).toBe(1);
});

/* The app joins Google by email when someone signs in. */
it('has no route to add another sign-in to an account', async () => {
  const cookie = await signedIn('budi@mail.com');
  const before = await count('verification');
  const r = await api('/api/auth/link-social', {
    method: 'POST',
    cookie,
    body: { provider: 'google', callbackURL: '/home' },
    bindings: { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' },
  });
  expect([r.status, await count('verification')]).toEqual([404, before]);
});

/* The app changes a profile through /api/me, which checks the name and the photo. */
it('has no second route to change a profile', async () => {
  const cookie = await signedIn('budi@mail.com');
  const name = () => env.DB.prepare('SELECT name FROM user').first('name');
  const before = await name();
  const r = await api('/api/auth/update-user', { method: 'POST', cookie, body: { name: 'x'.repeat(81) } });
  expect([r.status, await name()]).toEqual([404, before]);
});

it.each([undefined, '', 'short'])('refuses to start with the secret %s', secret => {
  expect(() => createAuth({ ...env, BETTER_AUTH_SECRET: secret })).toThrow('BETTER_AUTH_SECRET');
});

/* Better Auth counts requests per path, also for a path that doesn't exist. */
const longPath = (start, length, part = 'x') => start + part.repeat(Math.ceil((length - start.length) / part.length));

it.each([
  ['/api/auth/', 'x'],
  ['/.well-known/oauth-', 'x'],
  // Counted as it is stored. Decoded, these have fewer than 50 characters.
  ['/api/auth/', '%E5%90%8D'],
  ['/.well-known/oauth-', '%E5%90%8D'],
  // Also when the start is written in another way.
  ['/%61pi/auth/', 'x'],
])('answers 404 to a path that is too long and keeps nothing: %s%s…', async (start, part) => {
  const path = longPath(start, 201, part);
  const r = await api(path);
  const body = { error: { code: 'NOT_FOUND', message: "We couldn't find that." } };
  expect([await count('rate_limit'), r.status, r.json]).toEqual([0, 404, body]);
  for (const method of ['HEAD', 'POST']) expect((await api(path, { method })).status).toBe(404);
  expect(await count('rate_limit')).toBe(0);
});

it('passes on a path up to the limit', async () => {
  expect((await api(longPath('/api/auth/', 200))).status).toBe(404);
  expect(await count('rate_limit')).toBe(1);
});

it('does not count what comes after the path', async () => {
  const query = `?x=${'x'.repeat(5000)}`;
  const r = await api(`/api/auth/get-session${query}`);
  expect([r.status, r.json]).toEqual([200, null]);
  expect((await api(`/.well-known/oauth-protected-resource/api/mcp${query}`)).status).toBe(200);
  expect(await count('rate_limit')).toBe(2);
});

it('opens the link of a password reset, also with a long address to return to', async () => {
  await signUp('budi@mail.com');
  await api(linkIn(outbox.pop()));
  await post('/api/auth/request-password-reset', { email: 'budi@mail.com', redirectTo: `/reset?x=${'x'.repeat(1000)}` });
  const r = await api(linkIn(outbox.pop()));
  expect(r.status).toBe(302);
  const { pathname, searchParams } = new URL(r.headers.get('location'), env.APP_URL);
  expect([pathname, searchParams.get('token')]).toEqual(['/reset', expect.stringMatching(/^\w{24}$/)]);
});
