import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { session } from '../../worker/db/auth-schema.ts';
import { outbox } from '../../worker/email/send.js';
import { aTask, cmd, withProject, withTask, workspaceFor } from './data-helpers.js';
import { keyIn, totp } from '../totp.js';
import { api, linkIn } from './helpers.js';
import { listen } from './live-helpers.js';

const BUDI = 'budi@mail.com';
beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => vi.restoreAllMocks());

const ask = ({ slug, cookie }, headers) =>
  exports.default.fetch(
    new Request(`${env.APP_URL}/api/w/${slug}/live`, { headers: { upgrade: 'websocket', origin: env.APP_URL, ...(cookie && { cookie }), ...headers } }),
  );
const live = async (ws, headers) => listen(await ask(ws, headers));
const post = (path, body, cookie) => api(path, { method: 'POST', body, cookie });
const signInAgain = async () => (await post('/api/auth/sign-in/email', { email: BUDI, password: 'rahasia-123' })).cookie;
const code = async (ws, headers) => {
  const r = await ask(ws, headers);
  return [r.status, (await r.json()).error.code];
};

it('tells the other browser when something was saved', async () => {
  const { ws, project } = await withProject();
  const other = await live({ ...ws, cookie: await signInAgain() });
  const r = await cmd(ws, 'task.create', aTask(project));
  expect(await other.next('seq')).toBe(r.json.seq);
  expect(await other.next('online')).toEqual([ws.memberId]);
});

it('stays quiet when a command changed nothing', async () => {
  const { ws, project, task } = await withTask();
  const other = await live(ws);
  expect((await cmd(ws, 'task.move', { id: task, project })).json.changes).toEqual([]); // it is already there
  const { json } = await cmd(ws, 'task.update', { id: task, patch: { title: 'New' } });
  expect(await other.next('seq')).toBe(json.seq);
  expect(other.all('seq')).toHaveLength(1);
});

it('refuses another site, strangers, and a plain request', async () => {
  const ws = await workspaceFor(BUDI);
  const sari = await workspaceFor('sari@mail.com');
  expect(await code(ws, { origin: 'https://evil.test' })).toEqual([403, 'BAD_ORIGIN']);
  expect(await code({ slug: ws.slug })).toEqual([401, 'UNAUTHENTICATED']);
  expect(await code({ ...sari, slug: ws.slug })).toEqual([404, 'NOT_FOUND']);
  expect((await api(`/api/w/${ws.slug}/live`, { cookie: ws.cookie })).status).toBe(426);
});

it('ignores an identity sent by the browser', async () => {
  const ws = await workspaceFor(BUDI);
  const a = await live(ws, { 'x-member-id': 'the-boss', 'x-session-id': 'x' });
  expect(await a.next('online')).toEqual([ws.memberId]);
});

it('does not extend a session it cannot send a cookie for', async () => {
  const ws = await workspaceFor(BUDI);
  const db = getDb(env);
  const old = new Date(Math.floor(Date.now() / 1000) * 1000 + 27 * 24 * 60 * 60 * 1000);
  await db.update(session).set({ expiresAt: old });
  const expires = async () => (await db.select().from(session))[0].expiresAt.getTime();
  await live(ws);
  expect(await expires()).toBe(old.getTime());
  const r = await api('/api/me', { cookie: ws.cookie });
  expect(r.setCookie).not.toEqual([]);
  expect(await expires()).toBeGreaterThan(old.getTime());
});

it.each([
  ['signing out', (_, there) => post('/api/auth/sign-out', {}, there)],
  [
    'ending that session',
    async here => {
      const { sessions } = (await api('/api/me/sessions', { cookie: here })).json;
      return post(`/api/me/sessions/${sessions.find(s => !s.current).id}/revoke`, {}, here);
    },
  ],
  [
    'turning on two-factor there',
    async (_, there) => {
      const { json } = await post('/api/auth/two-factor/enable', { password: 'rahasia-123' }, there);
      return post('/api/auth/two-factor/verify-totp', { code: await totp(keyIn(json.totpURI)) }, there);
    },
  ],
  ['signing out everywhere else', here => post('/api/auth/revoke-other-sessions', {}, here)],
])('closes the connection after %s, and no other', async (_, act) => {
  const ws = await workspaceFor(BUDI);
  const there = await signInAgain();
  const [a, b] = [await live(ws), await live({ ...ws, cookie: there })];
  expect((await act(ws.cookie, there)).status).toBe(200);
  expect((await b.closed).code).toBe(4401);
  await env.ROOMS.getByName(ws.id).notify(7);
  expect(await a.next('seq')).toBe(7);
});

it('closes every connection after a new password was set by email', async () => {
  const ws = await workspaceFor(BUDI);
  const a = await live(ws);
  outbox.length = 0;
  await post('/api/auth/request-password-reset', { email: BUDI, redirectTo: '/reset' });
  const token = linkIn(outbox.pop()).match(/reset-password\/([^?]+)/)[1];
  expect((await post('/api/auth/reset-password', { token, newPassword: 'rahasia-456' })).status).toBe(200);
  expect((await a.closed).code).toBe(4401);
});

it('saves, and signs out, even when the room fails', async () => {
  const { ws, project } = await withProject();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const down = () => Promise.reject(new Error('Room is down'));
  const bindings = { ROOMS: { getByName: () => ({ notify: down, disconnect: down }) } };
  const body = { id: crypto.randomUUID(), type: 'task.create', payload: aTask(project) };
  expect((await api(`/api/w/${ws.slug}/commands`, { method: 'POST', cookie: ws.cookie, body, bindings })).status).toBe(200);
  expect((await api('/api/auth/sign-out', { method: 'POST', cookie: ws.cookie, body: {}, bindings })).status).toBe(200);
  await expect.poll(() => error.mock.calls.length).toBe(2);
});
