import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { api, signedIn } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => vi.useRealTimers());

const signInAgain = async (email, headers) =>
  (await api('/api/auth/sign-in/email', { method: 'POST', body: { email, password: 'rahasia-123' }, headers })).cookie;
const list = async cookie => (await api('/api/me/sessions', { cookie })).json.sessions;
const revoke = (cookie, id) => api(`/api/me/sessions/${id}/revoke`, { method: 'POST', body: {}, cookie });

it('lists the sessions of one person, without their tokens', async () => {
  const first = await signedIn('budi@mail.com');
  await signedIn('sari@mail.com');
  const phone = await signInAgain('budi@mail.com', { 'user-agent': 'My phone', 'cf-connecting-ip': '192.0.2.7' });
  const r = await api('/api/me/sessions', { cookie: phone });
  expect(r.status).toBe(200);
  expect(r.json.sessions).toHaveLength(2);
  const current = r.json.sessions.find(s => s.current);
  expect(current).toEqual({ id: expect.any(String), userAgent: 'My phone', ip: '192.0.2.7', signedInAt: expect.any(Number), current: true });
  expect(r.json.sessions.filter(s => s.current)).toHaveLength(1);
  for (const cookie of [first, phone]) expect(r.text).not.toContain(cookie.split('=')[1].split('.')[0]);
});

it('still works days after signing in, and leaves out sessions that ended', async () => {
  const cookie = await signedIn('budi@mail.com');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 20 * 24 * 60 * 60 * 1000 });
  expect(await list(cookie)).toHaveLength(1);
  vi.setSystemTime(Date.now() + 15 * 24 * 60 * 60 * 1000);
  const later = await signInAgain('budi@mail.com');
  vi.setSystemTime(Date.now() + 20 * 24 * 60 * 60 * 1000);
  expect(await list(later)).toHaveLength(1);
});

it('ends one session and leaves the other', async () => {
  const here = await signedIn('budi@mail.com');
  const there = await signInAgain('budi@mail.com');
  const other = (await list(here)).find(s => !s.current);
  expect((await revoke(here, other.id)).status).toBe(200);
  expect((await api('/api/me', { cookie: there })).status).toBe(401);
  expect((await api('/api/me', { cookie: here })).status).toBe(200);
});

it("cannot end someone else's session", async () => {
  const budi = await signedIn('budi@mail.com');
  const sari = await signedIn('sari@mail.com');
  const [target] = await list(sari);
  expect((await revoke(budi, target.id)).status).toBe(200);
  expect((await api('/api/me', { cookie: sari })).status).toBe(200);
});

it('needs a signed-in person', async () => {
  expect((await api('/api/me/sessions')).status).toBe(401);
  expect((await revoke(undefined, 'x')).status).toBe(401);
});
