import { env } from 'cloudflare:workers';
import { beforeEach, expect, it, vi } from 'vitest';
import { outbox, sendEmail } from '../../worker/email/send.js';
import { resetEmail, verifyEmail } from '../../worker/email/templates.js';
import { api, signUp } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});

const mail = { to: 'budi@mail.com', subject: 'Hi', html: '<p>secret-link</p>', text: 'secret-link' };

it('sends a verification link on sign-up', async () => {
  await signUp('budi@mail.com');
  expect(outbox).toHaveLength(1);
  expect(outbox[0].to).toBe('budi@mail.com');
  expect(outbox[0].subject).toBe('Verify your email for Assist Projects');
  expect(outbox[0].text).toContain('https://app.test/api/auth/verify-email?token=');
});

it('sends a link that verifies the email', async () => {
  await signUp('budi@mail.com');
  const link = new URL(outbox[0].text.match(/https:\S+/)[0]);
  await api(link.pathname + link.search);
  const { email_verified } = await env.DB.prepare('select email_verified from user').first();
  expect(email_verified).toBe(1);
});

it('sends a reset link on request', async () => {
  await signUp('budi@mail.com');
  outbox.length = 0;
  const r = await api('/api/auth/request-password-reset', { method: 'POST', body: { email: 'budi@mail.com', redirectTo: '/reset' } });
  expect(r.status).toBe(200);
  expect(outbox).toHaveLength(1);
  expect(outbox[0].subject).toBe('Reset your Assist Projects password');
  expect(outbox[0].text).toContain('https://app.test/api/auth/reset-password/');
});

it.each([verifyEmail, resetEmail])('escapes the name and link in the HTML body', template => {
  const { html } = template({ name: '<img src=x>', url: 'https://app.test/v?a=1&b="><script>' });
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<script>');
  expect(html).toContain('a=1&amp;b=');
});

it('uses the email service outside development and tests', async () => {
  const send = vi.fn().mockResolvedValue({ messageId: '1' });
  await sendEmail({ APP_ENV: 'staging', EMAIL_FROM: 'noreply@x.test', EMAIL: { send } }, mail);
  expect(send).toHaveBeenCalledWith({ from: 'noreply@x.test', ...mail });
  expect(outbox).toHaveLength(0);
});

it('reports a failed send without logging the recipient or the content', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const send = vi.fn().mockRejectedValue(Object.assign(new Error('rejected budi@mail.com'), { code: 'E_RATE_LIMIT_EXCEEDED' }));
  await expect(sendEmail({ APP_ENV: 'production', EMAIL_FROM: 'noreply@x.test', EMAIL: { send } }, mail)).rejects.toMatchObject({
    status: 502,
    code: 'EMAIL_FAILED',
    message: "We couldn't send the email. Try again in a minute.",
  });
  const logged = log.mock.calls.flat().map(String).join(' ');
  log.mockRestore();
  expect(logged).toContain('E_RATE_LIMIT_EXCEEDED');
  expect(logged).not.toMatch(/budi@mail\.com|secret-link/);
});
