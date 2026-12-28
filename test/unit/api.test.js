import { afterEach, expect, it, vi } from 'vitest';
import { ApiFailure, api } from '../../src/sync/api.js';

afterEach(() => vi.restoreAllMocks());
const reply = (status, body) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

it('returns the JSON of a successful call', async () => {
  const fetch = reply(200, { ok: true });
  expect(await api('/api/me')).toEqual({ ok: true });
  expect(fetch.mock.calls[0][0]).toBe('/api/me');
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', body: undefined });
});

it('sends a body as JSON', async () => {
  const fetch = reply(200, {});
  await api('/api/me/prefs', { method: 'PATCH', body: { theme: 'dark' } });
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'PATCH', body: '{"theme":"dark"}', headers: { 'content-type': 'application/json' } });
});

it.each([
  ['the app', 409, { error: { code: 'SLUG_TAKEN', message: 'That URL is taken.' } }, 'SLUG_TAKEN', 'That URL is taken.'],
  ['Better Auth', 401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }, 'INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password'],
  ['the OAuth part of Better Auth', 400, { error: 'invalid_signature' }, 'invalid_signature', 'Something went wrong. Try again.'],
  ['the rate limit', 429, { message: 'Too many requests.' }, 'UNKNOWN', 'Too many requests.'],
  ['something that is not JSON', 502, '<h1>Bad gateway</h1>', 'UNKNOWN', 'Something went wrong. Try again.'],
])('reads an error from %s', async (_, status, body, code, message) => {
  reply(status, body);
  const failure = await api('/api/me').catch(e => e);
  expect(failure).toBeInstanceOf(ApiFailure);
  expect(failure).toMatchObject({ status, code, message });
});

it('reads how long to wait after too many attempts', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"message":"Slow down"}', { status: 429, headers: { 'x-retry-after': '42' } }));
  await expect(api('/api/auth/sign-in/email')).rejects.toMatchObject({ status: 429, retryAfter: 42 });
});

it('treats a page instead of JSON as a failure', async () => {
  reply(200, '<!doctype html>');
  await expect(api('/api/me')).rejects.toMatchObject({ code: 'UNKNOWN' });
});

it('says so when the network is down', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
  await expect(api('/api/me')).rejects.toMatchObject({ status: 0, code: 'OFFLINE' });
});
