import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAuth } from '../../worker/auth.js';
import { outbox } from '../../worker/email/send.js';
import app from '../../worker/index.js';
import { api, count, signUp } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => vi.restoreAllMocks());

const signIn = (password, extra) => api('/api/auth/sign-in/email', { method: 'POST', body: { email: 'budi@mail.com', password }, ...extra });
const linkIn = mail => {
  const url = new URL(mail.text.match(/https:\S+/)[0]);
  return url.pathname + url.search;
};
const post = (path, body, bindings) =>
  app.request(
    env.APP_URL + path,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: env.APP_URL, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify(body),
    },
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

it('slows down repeated sign-in attempts from one address', async () => {
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await signIn('salah-salah-1', { headers: { 'cf-connecting-ip': '192.0.2.50' } })).status);
  expect(statuses.at(-1)).toBe(429);
});

it.each([undefined, '', 'short'])('refuses to start with the secret %s', secret => {
  expect(() => createAuth({ ...env, BETTER_AUTH_SECRET: secret })).toThrow('BETTER_AUTH_SECRET');
});
