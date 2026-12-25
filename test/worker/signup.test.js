import { env } from 'cloudflare:workers';
import { beforeEach, expect, it } from 'vitest';
import { createAuth } from '../../worker/auth.js';
import { getDb } from '../../worker/db/index.js';
import { member, workspace } from '../../worker/db/schema.js';
import { outbox } from '../../worker/email/send.js';
import { isSignupAllowed } from '../../worker/signup.js';
import { count, signUp } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});

async function addInvite(email, { expiresAt, status = 'invited' }) {
  const db = getDb(env);
  await db.insert(workspace).values({ id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8' });
  await db.insert(member).values({ id: 'm1', workspaceId: 'w1', email, name: 'Tamu', role: 'member', status, inviteExpiresAt: expiresAt });
}
const soon = () => Date.now() + 60_000;

it.each([
  ['budi@mail.com', true],
  [' Budi@MAIL.com ', true],
  ['sari@mail.com', true],
  ['orang@asing.com', false],
  ['', false],
])('%s allowed: %s', async (email, ok) => expect(await isSignupAllowed(env, email)).toBe(ok));

it('allows an email with a live invitation', async () => {
  await addInvite('tamu@mail.com', { expiresAt: soon() });
  expect(await isSignupAllowed(env, 'Tamu@mail.com')).toBe(true);
});

it('refuses an expired invitation', async () => {
  await addInvite('tamu@mail.com', { expiresAt: Date.now() - 1 });
  expect(await isSignupAllowed(env, 'tamu@mail.com')).toBe(false);
});

it('refuses a withdrawn invitation', async () => {
  await addInvite('tamu@mail.com', { expiresAt: soon(), status: 'removed' });
  expect(await isSignupAllowed(env, 'tamu@mail.com')).toBe(false);
});

it('refuses the sign-up request itself and creates nothing', async () => {
  const r = await signUp('orang@asing.com');
  expect(r.status).toBe(403);
  expect(r.json.code).toBe('SIGNUP_NOT_ALLOWED');
  expect(r.json.message).toBe("This email hasn't been invited yet. Ask your workspace admin for an invitation.");
  expect(await count('user')).toBe(0);
  expect(outbox).toHaveLength(0);
});

it('refuses an account created any other way, such as Google', async () => {
  const { internalAdapter } = await createAuth(env).$context;
  const google = email => internalAdapter.createUser({ email, name: 'Orang', emailVerified: true });
  await expect(google('orang@asing.com')).rejects.toMatchObject({ body: { code: 'SIGNUP_NOT_ALLOWED' } });
  expect(await count('user')).toBe(0);
  await google('budi@mail.com');
  expect(await count('user')).toBe(1);
});

it('lets anyone in when SIGNUP_MODE is open', async () => {
  expect(await isSignupAllowed({ ...env, SIGNUP_MODE: 'open' }, 'orang@asing.com')).toBe(true);
});

it.each([
  ['a misspelled mode', { SIGNUP_MODE: 'opne' }],
  ['no mode', { SIGNUP_MODE: undefined }],
  ['no list', { SIGNUP_ALLOWLIST: undefined }],
])('stays closed with %s', async (_, extra) => expect(await isSignupAllowed({ ...env, ...extra }, 'orang@asing.com')).toBe(false));
