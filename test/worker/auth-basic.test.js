import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { api, count, signUp } from './helpers.js';

it('stores a new account in D1', async () => {
  const r = await signUp('budi@mail.com');
  expect(r.status).toBe(200);
  const row = await env.DB.prepare('select email, email_verified from user').first();
  expect(row).toEqual({ email: 'budi@mail.com', email_verified: 0 });
});

it('never stores the password as plain text', async () => {
  await signUp('budi@mail.com');
  const { password } = await env.DB.prepare('select password from account').first();
  expect(password).not.toContain('rahasia-123');
});

it('refuses a password shorter than 10 characters', async () => {
  const r = await signUp('budi@mail.com', { password: 'pendek-12' });
  expect(r.status).toBe(400);
  expect(await count('user')).toBe(0);
});

it('does not sign in before the email is verified', async () => {
  await signUp('budi@mail.com');
  const r = await api('/api/auth/sign-in/email', { method: 'POST', body: { email: 'budi@mail.com', password: 'rahasia-123' } });
  expect(r.status).toBe(403);
  expect(await count('session')).toBe(0);
});
