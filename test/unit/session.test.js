import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { D, S, me, save, teamsList } from '../../src/core/store.js';
import { workspaceData } from '../../src/sync/data.js';
import { loadSession } from '../../src/sync/session.js';
import { seed } from '../fixtures/seed.js';

const user = { id: 'u1', name: 'Budi Santoso', email: 'budi@mail.com' };
const kopi = { id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8', memberId: 'm-budi', role: 'owner' };
const teh = { id: 'w2', name: 'Teh', slug: 'teh', color: '#23918A', memberId: 'm-budi-2', role: 'guest' };
const budi = { id: 'm-budi', name: 'Budi Santoso', email: 'budi@mail.com', role: 'owner', title: null, color: null, tz: null, status: 'active' };

const contents = {
  projects: [{ id: 'p1', key: 'WR' }],
  tasks: [{ id: 't1', key: 'WR-1', project: 'p1' }],
  savedViews: [{ id: 'v1', project: 'p1' }],
  activity: [{ id: 'a1', at: 1 }],
  projOrder: ['p1'],
  seq: 3,
};

let server;
beforeEach(() => {
  localStorage.clear();
  server = {
    '/api/me': [200, { user, prefs: { theme: 'dark' }, notifPrefs: { email_digest: false }, workspaces: [kopi, teh] }],
    '/api/w/kopi/bootstrap': [200, { workspace: kopi, members: [budi], ...contents }],
    '/api/w/teh/bootstrap': [200, { workspace: teh, members: [{ ...budi, id: 'm-budi-2', role: 'guest' }], ...contents }],
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async path => {
    if (!server[path]) throw new TypeError('Failed to fetch');
    return Response.json(server[path][1], { status: server[path][0] });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const signedOut = [401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } }];

it('has every key the prototype had, and starts without any content', () => {
  const data = workspaceData({ user, workspace: kopi, members: [budi], workspaces: [kopi] });
  expect(Object.keys(data).sort()).toEqual([...Object.keys(seed()), 'teams', 'people'].sort());
  for (const key of ['projects', 'tasks', 'comments', 'activity', 'notifs', 'files', 'events', 'projOrder', 'savedViews', 'teams', 'invoices'])
    expect(data[key], key).toEqual([]);
  for (const key of Object.keys(seed().members[0])) expect(data.members[0], key).toHaveProperty(key);
});

it('opens the first workspace', async () => {
  expect(await loadSession()).toBe('ready');
  expect(D().me).toBe('m-budi');
  expect(me()).toMatchObject({ name: 'Budi Santoso', role: 'Owner' });
  expect(D().ws).toMatchObject({ id: 'w1', name: 'Kopi', url: 'kopi', c: '#5A67D8' });
  expect(D().workspaces.map(w => w.name)).toEqual(['Kopi', 'Teh']);
  expect(S.prefs).toMatchObject({ theme: 'dark', accent: 'indigo', name: 'Budi Santoso' });
  expect(D().notifPrefs).toMatchObject({ email_digest: false, email_mention: true });
  expect(teamsList()).toEqual([]);
});

it('fills projects, tasks, views and activity from the server', async () => {
  await loadSession();
  const { projects, tasks, savedViews, activity, projOrder } = contents;
  expect(D()).toMatchObject({ projects, tasks, savedViews, activity, projOrder });
});

it('opens the workspace that was asked for', async () => {
  expect(await loadSession('teh')).toBe('ready');
  expect(D().ws.name).toBe('Teh');
  expect(me().role).toBe('Guest');
});

it('leaves out people who were removed', async () => {
  server['/api/w/kopi/bootstrap'][1].members.push({ ...budi, id: 'm2', name: 'Sari', status: 'removed' });
  await loadSession();
  expect(D().members.map(m => m.id)).toEqual(['m-budi']);
});

it('asks a new person to create a workspace', async () => {
  server['/api/me'][1].workspaces = [];
  expect(await loadSession()).toBe('onboarding');
  expect(D()).toBeNull();
  expect(S.prefs.name).toBe('Budi Santoso');
});

it('forgets the previous person when the session has ended', async () => {
  await loadSession();
  server['/api/me'] = signedOut;
  expect(await loadSession()).toBe('guest');
  expect(D()).toBeNull();
  expect(S.prefs).toMatchObject({ theme: 'system', name: '' });
});

it('treats a session that ends halfway as signed out', async () => {
  server['/api/w/kopi/bootstrap'] = signedOut;
  expect(await loadSession()).toBe('guest');
});

it.each([
  ['the network is down', undefined],
  ['the server fails', [500, { error: { code: 'INTERNAL', message: 'x' } }]],
])('reports an error when %s', async (_, answer) => {
  server['/api/me'] = answer;
  expect(await loadSession()).toBe('error');
});

it('keeps view settings per person and workspace, and no workspace data', async () => {
  vi.useFakeTimers();
  await loadSession();
  S.views['p:x'] = { group: 'status' };
  S.ui.collapsed = true;
  S.recent = ['homepage'];
  save();
  vi.advanceTimersByTime(200);
  expect(JSON.parse(localStorage.getItem('projects.v3:u1:w1'))).toEqual({ views: { 'p:x': { group: 'status' } }, collapsed: true, recent: ['homepage'] });

  await loadSession('teh');
  expect(S.views).toEqual({});
  expect(S.recent).toEqual([]);
  expect(S.ui.collapsed).toBe(false);
  await loadSession('kopi');
  expect(S.views).toEqual({ 'p:x': { group: 'status' } });
  expect(S.ui.collapsed).toBe(true);
});

it('survives view settings it cannot read', async () => {
  localStorage.setItem('projects.v3:u1:w1', '{broken');
  expect(await loadSession()).toBe('ready');
  expect(S.views).toEqual({});
});

it.each([
  ['they do not belong to', [kopi]],
  ['when they have none', []],
])('does not open a workspace %s', async (_, workspaces) => {
  server['/api/me'][1].workspaces = workspaces;
  expect(await loadSession('rahasia')).toBe('missing');
  expect(D()).toBeNull();
  expect(S.prefs.name).toBe('Budi Santoso');
});

it('ignores an answer that arrives after a newer request', async () => {
  let answer;
  const real = fetch.getMockImplementation();
  fetch.mockImplementationOnce(async path => {
    await new Promise(resolve => (answer = resolve));
    return real(path);
  });
  const older = loadSession('kopi');
  expect(await loadSession('teh')).toBe('ready');
  answer();
  expect(await older).toBe('stale');
  expect(D().ws.name).toBe('Teh');
});
