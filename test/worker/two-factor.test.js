import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import guide from '../../docs/deploy.md?raw';
import { outbox } from '../../worker/email/send.js';
import { keyIn, totp } from '../totp.js';
import { api, count, linkIn, signedIn } from './helpers.js';

const EMAIL = 'budi@mail.com';
const PASSWORD = 'rahasia-123';
const MINUTE = 60_000;

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const post = (path, body, cookie) => api(`/api/auth${path}`, { method: 'POST', body, cookie });
const signIn = (more = {}) => post('/sign-in/email', { email: EMAIL, password: PASSWORD, ...more });
const verify = (cookie, code, more = {}) => post('/two-factor/verify-totp', { code, ...more }, cookie);
const recover = (cookie, code, more = {}) => post('/two-factor/verify-backup-code', { code, ...more }, cookie);
const me = cookie => api('/api/me', { cookie });
const sessionCookie = r => r.setCookie.find(c => c.includes('session_token=') && !c.includes('Max-Age=0'));
const wrong = async key => String((Number(await totp(key)) + 1) % 1_000_000).padStart(6, '0');

/* Someone with two-factor on. key: what is in their app. codes: for recovery. cookie: of the session where they turned it on. */
async function turnOn() {
  const before = await signedIn(EMAIL);
  const setup = await post('/two-factor/enable', { password: PASSWORD }, before);
  expect(setup.status).toBe(200);
  const key = keyIn(setup.json.totpURI);
  const on = await verify(before, await totp(key));
  expect(on.status).toBe(200);
  return { key, codes: setup.json.backupCodes, uri: setup.json.totpURI, cookie: on.cookie };
}

it('gives no session until the code is right', async () => {
  const { key, cookie, uri } = await turnOn();
  expect(uri).toContain('otpauth://totp/Assist%20Projects:budi');
  expect((await me(cookie)).json.user).toMatchObject({ email: EMAIL, twoFactor: true });
  const before = await count('session');
  const first = await signIn();
  expect([first.status, first.json]).toEqual([200, { twoFactorRedirect: true, twoFactorMethods: ['totp'] }]);
  expect([sessionCookie(first), await count('session'), (await me(first.cookie)).status]).toEqual([undefined, before, 401]);
  const no = await verify(first.cookie, await wrong(key));
  expect([no.status, no.json.code, sessionCookie(no)]).toEqual([401, 'INVALID_CODE', undefined]);
  const yes = await verify(first.cookie, await totp(key));
  expect(yes.status).toBe(200);
  expect(sessionCookie(yes)).toContain('Max-Age=2592000');
  expect((await me(yes.cookie)).status).toBe(200);
  // Once.
  expect((await verify(first.cookie, await totp(key))).status).toBe(401);
});
it('still forgets someone when the browser closes', async () => {
  const { key } = await turnOn();
  const r = await verify((await signIn({ rememberMe: false })).cookie, await totp(key));
  expect((await me(r.cookie)).status).toBe(200);
  expect(sessionCookie(r)).not.toMatch(/Max-Age|Expires/i);
});
it('needs a password first, and not too long ago', async () => {
  const { key } = await turnOn();
  expect((await verify(undefined, await totp(key))).json.code).toBe('INVALID_TWO_FACTOR_COOKIE');
  expect((await signIn({ password: 'salah-salah-1' })).status).toBe(401);
  const { cookie } = await signIn();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * MINUTE });
  expect((await verify(cookie, await totp(key))).json.code).toBe('INVALID_TWO_FACTOR_COOKIE');
});

it('accepts each recovery code once', async () => {
  const { codes } = await turnOn();
  expect(new Set(codes).size).toBe(10);
  const r = await recover((await signIn()).cookie, codes[3]);
  expect((await me(r.cookie)).status).toBe(200);
  const again = await recover((await signIn()).cookie, codes[3]);
  expect([again.status, again.json.code]).toEqual([401, 'INVALID_BACKUP_CODE']);
  expect((await recover((await signIn()).cookie, codes[4])).status).toBe(200);
});

it('locks after ten wrong codes, also when they are spread over sign-ins', async () => {
  const { key, codes } = await turnOn();
  const bad = await wrong(key);
  for (const attempt of [verify, recover]) {
    const { cookie } = await signIn();
    for (let i = 0; i < 5; i++) expect((await attempt(cookie, bad)).status).toBe(401);
    if (attempt === verify) expect((await verify(cookie, await totp(key))).json.code).toBe('TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE');
  }
  const { cookie } = await signIn();
  for (const r of [await verify(cookie, await totp(key)), await recover(cookie, codes[0])])
    expect([r.status, r.json.code]).toEqual([429, 'ACCOUNT_TEMPORARILY_LOCKED']);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * MINUTE });
  expect((await verify((await signIn()).cookie, await totp(key))).status).toBe(200);
});

it('still asks for a code after a password reset', async () => {
  const { key } = await turnOn();
  await post('/request-password-reset', { email: EMAIL, redirectTo: '/reset' });
  const token = linkIn(outbox.pop()).match(/reset-password\/([^?]+)/)[1];
  expect((await post('/reset-password', { newPassword: 'rahasia-456', token })).status).toBe(200);
  const r = await signIn({ password: 'rahasia-456' });
  expect([r.json.twoFactorRedirect, sessionCookie(r)]).toEqual([true, undefined]);
  expect((await verify(r.cookie, await totp(key))).status).toBe(200);
});

it('needs the password to turn it on, off, or to get new recovery codes', async () => {
  const start = await signedIn(EMAIL);
  const tries = [{}, { password: 'salah-salah-1' }];
  for (const body of tries) expect((await post('/two-factor/enable', body, start)).status).toBe(400);
  expect(await count('two_factor')).toBe(0);
  const setup = await post('/two-factor/enable', { password: PASSWORD }, start);
  const { cookie } = await verify(start, await totp(keyIn(setup.json.totpURI)));
  for (const path of ['/two-factor/disable', '/two-factor/generate-backup-codes'])
    for (const body of tries) expect((await post(path, body, cookie)).status, path).toBe(400);
  const fresh = await post('/two-factor/generate-backup-codes', { password: PASSWORD }, cookie);
  expect((await recover((await signIn()).cookie, setup.json.backupCodes[0])).status).toBe(401);
  expect((await recover((await signIn()).cookie, fresh.json.backupCodes[0])).status).toBe(200);
  const off = await post('/two-factor/disable', { password: PASSWORD }, cookie);
  expect((await me(off.cookie)).json.user.twoFactor).toBe(false);
  expect((await me((await signIn()).cookie)).status).toBe(200);
  expect(await count('two_factor')).toBe(0);
});
it('never shows the key again, sends codes by email, or trusts a device', async () => {
  const { key, codes, cookie } = await turnOn();
  for (const path of ['get-totp-uri', 'send-otp', 'verify-otp'])
    expect((await post(`/two-factor/${path}`, { password: PASSWORD, code: '123456' }, cookie)).status, path).toBe(404);
  const { cookie: asked } = await signIn();
  for (const r of [await verify(asked, await totp(key), { trustDevice: true }), await recover(asked, codes[0], { trustDevice: true })])
    expect([r.status, r.setCookie]).toEqual([400, []]);
  expect((await verify(asked, await totp(key))).status).toBe(200);
});

it('keeps secrets and codes encrypted', async () => {
  const lines = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) vi.spyOn(console, level).mockImplementation((...a) => lines.push(JSON.stringify(a)));
  const { key, codes } = await turnOn();
  const { cookie } = await signIn();
  await verify(cookie, await wrong(key));
  await recover(cookie, codes[0]);
  const row = await env.DB.prepare('select * from two_factor').first();
  const plain = fromBase32(key);
  for (const secret of [key, plain, codes[0], codes[1]]) {
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(lines.join()).not.toContain(secret);
  }
  expect(plain).toHaveLength(32);
});
const fromBase32 = key =>
  [...key]
    .map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('')
    .match(/.{8}/g)
    .map(b => String.fromCharCode(parseInt(b, 2)))
    .join('');

it('is not on until the first code was right', async () => {
  const cookie = await signedIn(EMAIL);
  const setup = await post('/two-factor/enable', { password: PASSWORD }, cookie);
  expect((await verify(cookie, await wrong(keyIn(setup.json.totpURI)))).status).toBe(401);
  // They closed the page there.
  const again = await signIn();
  expect((await me(again.cookie)).json.user.twoFactor).toBe(false);
  // And start over later, with a new key.
  const second = await post('/two-factor/enable', { password: PASSWORD }, again.cookie);
  expect(keyIn(second.json.totpURI)).not.toBe(keyIn(setup.json.totpURI));
  expect((await verify(again.cookie, await totp(keyIn(second.json.totpURI)))).status).toBe(200);
});
it('ends the old session when it is turned on, and keeps the others', async () => {
  const other = await signedIn(EMAIL);
  const mine = (await signIn()).cookie;
  const setup = await post('/two-factor/enable', { password: PASSWORD }, mine);
  const { cookie } = await verify(mine, await totp(keyIn(setup.json.totpURI)));
  expect([(await me(mine)).status, (await me(cookie)).status, (await me(other)).status]).toEqual([401, 200, 200]);
});

it('explains it to someone who only signs in with Google', async () => {
  const cookie = await signedIn(EMAIL);
  await env.DB.prepare("update account set provider_id = 'google', password = null").run();
  const r = await post('/two-factor/enable', { password: PASSWORD }, cookie);
  expect([r.status, r.json.code]).toEqual([400, 'CREDENTIAL_ACCOUNT_NOT_FOUND']);
  expect(await count('two_factor')).toBe(0);
});

it('opens a locked-out account with the command in docs/deploy.md', async () => {
  await turnOn();
  expect(sessionCookie(await signIn())).toBeUndefined();
  const [, sql] = guide.match(/--sql "(delete from two_factor[^"]+)"/);
  for (const statement of sql.replaceAll('EMAIL', EMAIL).split(';')) await env.DB.prepare(statement).run();
  expect(sessionCookie(await signIn())).toBeDefined();
  expect(await count('two_factor')).toBe(0);
});
