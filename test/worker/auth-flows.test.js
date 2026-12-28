import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { bootstrap, heard, threePeople, workspaceFor } from './data-helpers.js';
import { api, count, googleSignIn, linkIn, signUp, startGoogle } from './helpers.js';
import { authorize, register } from './oauth-helpers.js';

const EMAIL = 'budi@mail.com';
const PASSWORD = 'rahasia-123';
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const post = (path, body, extra) => api(`/api/auth${path}`, { method: 'POST', body, ...extra });
const signIn = (extra = {}, options) => post('/sign-in/email', { email: EMAIL, password: PASSWORD, ...extra }, options);
const sessionOf = async cookie => (await api('/api/auth/get-session', { cookie })).json;
const sessionCookie = r => r.setCookie.find(c => c.includes('session_token'));
const isVerified = async () => (await env.DB.prepare('select email_verified as v from user').first()).v === 1;
const waitUntil = ms => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });

async function verifiedUser() {
  await signUp(EMAIL);
  await api(linkIn(outbox.pop()));
}
async function resetToken() {
  await post('/request-password-reset', { email: EMAIL, redirectTo: '/reset' });
  return linkIn(outbox.pop()).match(/reset-password\/([^?]+)/)[1];
}

it('sends a new verification email when someone signs in too early', async () => {
  await signUp(EMAIL);
  const r = await signIn();
  expect(r.status).toBe(403);
  expect(r.json.code).toBe('EMAIL_NOT_VERIFIED');
  expect(outbox).toHaveLength(2);
  await api(linkIn(outbox[1]));
  expect(await isVerified()).toBe(true);
});

it('asks for the password after the email is verified', async () => {
  await signUp(EMAIL);
  const r = await api(linkIn(outbox[0]));
  expect(await isVerified()).toBe(true);
  expect(sessionCookie(r)).toBeUndefined();
  expect(await count('session')).toBe(0);
});

it('signs in with a protected cookie', async () => {
  await verifiedUser();
  const r = await signIn();
  expect(r.status).toBe(200);
  expect(sessionCookie(r)).toMatch(/; HttpOnly/i);
  expect(sessionCookie(r)).toMatch(/; Secure/i);
  expect(sessionCookie(r)).toMatch(/; SameSite=Lax/i);
  expect((await sessionOf(r.cookie)).user.email).toBe(EMAIL);
});

it('remembers someone for 30 days', async () => {
  await verifiedUser();
  expect(sessionCookie(await signIn({ rememberMe: true }))).toContain('Max-Age=2592000');
});

it('forgets someone when the browser closes', async () => {
  await verifiedUser();
  const r = await signIn({ rememberMe: false });
  expect(r.status).toBe(200);
  expect(sessionCookie(r)).not.toMatch(/Max-Age|Expires/i);
});

it('gives the same answer for a wrong password and an unknown email', async () => {
  await verifiedUser();
  const wrong = await signIn({ password: 'salah-salah-1' });
  const unknown = await signIn({ email: 'sari@mail.com' });
  expect(wrong.status).toBe(401);
  expect([unknown.status, unknown.text]).toEqual([wrong.status, wrong.text]);
});

it('refuses a weak password at sign-up', async () => {
  const r = await signUp(EMAIL, { password: 'aaaaaaaaaaaa' });
  expect([r.status, r.json.code]).toEqual([400, 'WEAK_PASSWORD']);
  expect(r.json.message).toBe('Use at least 10 characters, including a number or symbol');
  expect(await count('user')).toBe(0);
});

it('refuses a weak password at reset and keeps the link usable', async () => {
  await verifiedUser();
  const token = await resetToken();
  const r = await post('/reset-password', { token, newPassword: 'aaaaaaaaaaaa' });
  expect([r.status, r.json.code]).toEqual([400, 'WEAK_PASSWORD']);
  expect((await post('/reset-password', { token, newPassword: 'baru-sekali-1' })).status).toBe(200);
});

it('refuses a weak password when changing it', async () => {
  await verifiedUser();
  const { cookie } = await signIn();
  const r = await post('/change-password', { currentPassword: PASSWORD, newPassword: 'aaaaaaaaaaaa' }, { cookie });
  expect([r.status, r.json.code]).toEqual([400, 'WEAK_PASSWORD']);
  expect((await signIn()).status).toBe(200);
});

it('does not reveal whether an email has an account when resetting', async () => {
  await verifiedUser();
  const unknown = await post('/request-password-reset', { email: 'sari@mail.com' });
  expect(unknown.status).toBe(200);
  expect(outbox).toHaveLength(0);
  const known = await post('/request-password-reset', { email: EMAIL });
  expect(known.text).toBe(unknown.text);
  expect(outbox).toHaveLength(1);
});

it('replaces the password and ends every session after a reset', async () => {
  await verifiedUser();
  const old = [await signIn(), await signIn()];
  const token = await resetToken();
  expect((await post('/reset-password', { token, newPassword: 'baru-sekali-1' })).status).toBe(200);
  for (const { cookie } of old) expect(await sessionOf(cookie)).toBeNull();
  expect((await signIn()).status).toBe(401);
  expect((await signIn({ password: 'baru-sekali-1' })).status).toBe(200);
  expect((await post('/reset-password', { token, newPassword: 'lagi-lagi-22' })).status).toBe(400);
});

it.each([
  [24 * HOUR - 5000, true],
  [24 * HOUR + 1000, false],
])('verification link after %i ms works: %s', async (age, works) => {
  await signUp(EMAIL);
  waitUntil(age);
  await api(linkIn(outbox[0]));
  expect(await isVerified()).toBe(works);
});

it.each([
  [HOUR - 5000, 200],
  [HOUR + 1000, 400],
])('reset link after %i ms answers %i', async (age, status) => {
  await verifiedUser();
  const token = await resetToken();
  waitUntil(age);
  expect((await post('/reset-password', { token, newPassword: 'baru-sekali-1' })).status).toBe(status);
});

it('stops the sixth sign-in attempt within a minute from one address', async () => {
  const headers = { 'cf-connecting-ip': '192.0.2.50' };
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await signIn({}, { headers })).status);
  expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  expect((await signIn()).status).toBe(401);
  waitUntil(61_000);
  expect((await signIn({}, { headers })).status).toBe(401);
});

it('counts attempts in D1, also when they arrive together', async () => {
  const headers = { 'cf-connecting-ip': '192.0.2.51' };
  const statuses = (await Promise.all(Array.from({ length: 8 }, () => signIn({}, { headers })))).map(r => r.status);
  expect(statuses.filter(s => s === 429)).toHaveLength(3);
  expect(await count('rate_limit')).toBe(1);
});

it('signs in with Google when the email is allowed', async () => {
  const r = await googleSignIn({ email: EMAIL });
  expect(r.target.pathname + r.target.search).toBe('/home');
  expect((await sessionOf(r.cookie)).user).toMatchObject({ email: EMAIL, emailVerified: true });
});

const PHOTO = 'https://lh3.googleusercontent.com/a/budi=s96-c';

it('keeps the photo of a new Google account', async () => {
  const r = await googleSignIn({ email: EMAIL, picture: PHOTO });
  expect((await sessionOf(r.cookie)).user.image).toBe(PHOTO);
});

it('takes the photo, and only that, when someone with a password signs in with Google', async () => {
  const ws = await workspaceFor(EMAIL);
  const photo = async () => (await bootstrap(ws)).json.members[0].photo;
  expect(await photo()).toBe(null);
  await googleSignIn({ email: EMAIL, name: 'Another Name', picture: PHOTO });
  expect((await bootstrap(ws)).json.members[0]).toMatchObject({ name: 'Budi', email: EMAIL, photo: PHOTO });
  // The first time links the account, and later times take another way through Better Auth.
  await googleSignIn({ email: EMAIL, name: 'Another Name', picture: `${PHOTO}2` });
  expect((await bootstrap(ws)).json.members[0]).toMatchObject({ name: 'Budi', photo: `${PHOTO}2` });
  await googleSignIn({ email: EMAIL });
  expect(await photo()).toBe(null);
});

it('tells the workspace about a new photo, and says nothing when it is the same', async () => {
  const { ws, sari } = await threePeople();
  const { seq } = (await bootstrap(sari)).json;
  await googleSignIn({ email: EMAIL, picture: PHOTO });
  const news = await heard(sari, seq);
  expect(news.changes.find(c => c.entity === 'people').data.find(m => m.id === ws.memberId).photo).toBe(PHOTO);
  await googleSignIn({ email: EMAIL, picture: PHOTO });
  expect((await bootstrap(sari)).json.seq).toBe(news.seq);
});

it.each(['https://evil.test/a.png', 'http://lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com.evil.test/a', 'javascript:alert(1)', 7])(
  'keeps no photo from another place: %s',
  async picture => {
    const r = await googleSignIn({ email: EMAIL, picture });
    expect((await sessionOf(r.cookie)).user.image ?? null).toBe(null);
  },
);

it('keeps the photo when someone signs in with their password', async () => {
  await verifiedUser();
  await googleSignIn({ email: EMAIL, picture: PHOTO });
  expect((await sessionOf((await signIn()).cookie)).user.image).toBe(PHOTO);
});

it('sends an uninvited Google account back with the reason', async () => {
  const r = await googleSignIn({ email: 'orang@asing.com' });
  expect(r.target.pathname).toBe('/login');
  expect(r.target.searchParams.get('error')).toBe('SIGNUP_NOT_ALLOWED');
  expect(await count('user')).toBe(0);
  expect(await count('session')).toBe(0);
});

it('refuses a Google account that has not proven its email', async () => {
  const r = await googleSignIn({ email: EMAIL, email_verified: false });
  expect(r.target.pathname).toBe('/login');
  expect(r.target.searchParams.get('error')).toBe('EMAIL_NOT_VERIFIED');
  expect(await count('user')).toBe(0);
  expect(await count('session')).toBe(0);
});

it('does not join Google to an account whose email is still unverified', async () => {
  await signUp(EMAIL, { password: 'milik-orang-1' });
  const r = await googleSignIn({ email: EMAIL });
  expect(r.target.searchParams.get('error')).toBe('account_not_linked');
  expect(await isVerified()).toBe(false);
  expect(await count('session')).toBe(0);
});

it.each([{ GOOGLE_CLIENT_ID: undefined }, { GOOGLE_CLIENT_SECRET: '' }])('leaves Google off without both credentials: %o', async missing => {
  expect((await startGoogle(missing)).status).toBe(404);
});

/* A sign-in that starts is kept in "verification", and nobody has to be signed in for that. */
it.each([
  ['extra data', { additionalData: { note: 'x'.repeat(4000) } }],
  ['a long address to return to', { callbackURL: `/home?x=${'x'.repeat(4000)}` }],
  ['a long address for errors', { errorCallbackURL: `/login?x=${'x'.repeat(4000)}` }],
  ['a long address for new people', { newUserCallbackURL: `/home?x=${'x'.repeat(4000)}` }],
  // 1,500 characters, but three bytes each.
  ['data that is only too large in bytes', { additionalData: { note: '名'.repeat(1500) } }],
])('refuses to start with Google with %s', async (_, body) => {
  const r = await startGoogle({}, body);
  const refusal = { code: 'TOO_LARGE', message: 'This request is too large.' };
  expect([await count('verification'), r.status, r.json]).toEqual([0, 400, refusal]);
});

/* The server signs any request of an app that registered, and Better Auth keeps a signed one too. */
it('refuses to start with Google with a long request of an app', async () => {
  const clientId = (await register()).json.client_id;
  const signed = async state => (await authorize(undefined, clientId, { state })).location.search.slice(1);
  expect((await startGoogle({}, { oauth_query: await signed('state-1') })).status).toBe(200);
  expect(await count('verification')).toBe(1);
  expect((await startGoogle({}, { oauth_query: await signed('x'.repeat(4000)) })).status).toBe(400);
  expect(await count('verification')).toBe(1);
});

it('still starts with Google as the app does', async () => {
  const r = await startGoogle();
  expect(r.status).toBe(200);
  expect(new URL(r.json.url).host).toBe('accounts.google.com');
  expect(await count('verification')).toBe(1);
});
