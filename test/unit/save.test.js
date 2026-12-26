import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { D, S } from '../../src/core/store.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
vi.mock('../../src/shell/render.js', () => ({ render: vi.fn() }));
const { render } = await import('../../src/shell/render.js');
const { mutate } = await import('../../src/ui/toast.js');
const { clearSession, loadSession } = await import('../../src/sync/session.js');
const { flushAll, onSaving, retryNow, sendQuietly, unsaved } = await import('../../src/sync/save.js');

const workspace = (id, slug) => ({ id, name: slug, slug, color: '#5A67D8', memberId: `m-${id}`, role: 'owner' });
const member = id => ({ id, name: 'Budi', email: 'budi@mail.com', role: 'owner', title: null, color: null, tz: null, status: 'active' });
const task = (title, id = 't1') => ({ id, project: 'p1', title });
const rename = title => [() => (D().tasks[0].title = title), { type: 'task.update', payload: { id: 't1', patch: { title } } }];

let user, titles, seq, answers, commands, page;
const json = (status, body) => Response.json(body, { status });
/* A server that really renames the task, unless "answers" holds something else for the next command. */
async function server(path, options) {
  if (path === '/api/me')
    return user ? json(200, { user: { id: user, name: 'Budi' }, workspaces: [workspace('w1', 'kopi'), workspace('w2', 'teh')] }) : json(401, {});
  if (path === '/api/config') return json(200, {});
  const slug = path.split('/')[3];
  if (path.endsWith('/bootstrap')) {
    const ws = workspace(slug === 'kopi' ? 'w1' : 'w2', slug);
    return json(200, {
      workspace: ws,
      members: [member(ws.memberId)],
      projects: [{ id: 'p1' }],
      tasks: [task(titles[slug])],
      savedViews: [],
      activity: [],
      projOrder: ['p1'],
      seq,
    });
  }
  const body = JSON.parse(options.body);
  commands.push([slug, body.type, body.id]);
  const answer = answers.shift();
  if (answer) return answer();
  titles[slug] = body.payload.patch.title;
  return json(200, { seq: ++seq, changes: [{ entity: 'task', id: 't1', op: 'put', data: { ...task(titles[slug]), key: 'WR-1' } }] });
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

beforeEach(async () => {
  localStorage.clear();
  user = 'u1';
  titles = { kopi: 'Old', teh: 'Tea' };
  [seq, answers, commands] = [0, [], []];
  vi.spyOn(globalThis, 'fetch').mockImplementation(server);
  page = { show: vi.fn(), complain: vi.fn(), expired: vi.fn() };
  onSaving(page);
  clearSession();
  await loadSession('kopi');
  render.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it('shows the change before the server answers', async () => {
  const { done } = mutate(...rename('New'));
  expect(D().tasks[0].title).toBe('New');
  expect(render).toHaveBeenCalledOnce();
  expect(unsaved()).toBe(true);
  expect(await done).toMatchObject({ ok: true, changes: [{ id: 't1' }] });
  await settle();
  expect(unsaved()).toBe(false);
  expect(D().tasks[0].key).toBe('WR-1');
  expect(page.show).toHaveBeenCalled();
});

it('sends several commands for one change, and answers once', async () => {
  const [change, command] = rename('New');
  const { ok, changes } = await mutate(change, [command, command]).done;
  expect([ok, changes.length, commands.length]).toEqual([true, 2, 2]);
});

it('saves quietly without drawing the page', async () => {
  await sendQuietly(rename('New')[1]);
  expect(render).not.toHaveBeenCalled();
  expect(titles.kopi).toBe('New');
});

it('loads the workspace again after a rejection', async () => {
  answers = [() => json(404, { error: { code: 'NOT_FOUND', message: 'That task was deleted.' } })];
  const { done } = mutate(...rename('New'));
  expect((await done).ok).toBe(false);
  await settle();
  expect(page.complain).toHaveBeenCalledExactlyOnceWith('That task was deleted.');
  expect(D().tasks[0].title).toBe('Old');
});

it('loads the workspace again when the server asks for it', async () => {
  answers = [() => ((titles.kopi = 'Copied'), json(200, { seq: ++seq, changes: [{ op: 'resync' }] }))];
  await mutate(() => {}, rename('x')[1]).done;
  await settle();
  expect(D().tasks[0].title).toBe('Copied');
});

it('keeps a change that was made while the workspace was loading again', async () => {
  answers = [() => json(404, { error: { code: 'NOT_FOUND', message: 'Gone.' } })];
  let release;
  fetch.mockImplementation(async (path, options) => {
    const answer = await server(path, options);
    if (path.endsWith('/bootstrap') && !release) await new Promise(resolve => (release = resolve));
    return answer;
  });
  await mutate(...rename('Refused')).done;
  await settle();
  await mutate(...rename('Later')).done;
  release();
  await settle();
  await settle();
  expect(D().tasks[0].title).toBe('Later');
});

it('goes on with waiting changes when the same person signs in again', async () => {
  answers = [() => json(401, {})];
  mutate(...rename('New'));
  await settle();
  expect(page.expired).toHaveBeenCalledOnce();
  user = null;
  expect(await loadSession('kopi')).toBe('guest');
  expect(unsaved()).toBe(true);
  user = 'u1';
  await loadSession('kopi');
  await settle();
  expect(D().tasks[0].title).toBe('New');
  expect(commands[1]).toEqual(commands[0]);
});

it('drops waiting changes when someone else signs in', async () => {
  answers = [() => json(401, {})];
  mutate(...rename('New'));
  await settle();
  user = 'u2';
  await loadSession('kopi');
  await settle();
  expect(commands).toHaveLength(1);
  expect(unsaved()).toBe(false);
});

it('ignores an answer for a workspace that is no longer open', async () => {
  let release;
  answers = [() => new Promise(resolve => (release = () => resolve(json(200, { seq: 1, changes: [{ entity: 'task', id: 't1', op: 'delete' }] }))))];
  mutate(...rename('New'));
  await settle();
  await loadSession('teh');
  release();
  await settle();
  expect(D().tasks[0].title).toBe('Tea');
});

it('says when saving stops and starts again', async () => {
  answers = [() => json(500, {})];
  const { done } = mutate(...rename('New'));
  await settle();
  expect(S.ui.saving).toBe('server');
  retryNow();
  await done;
  expect(S.ui.saving).toBe('ok');
});

it('waits for everything to be saved, but not forever', async () => {
  mutate(...rename('New'));
  expect(await flushAll()).toBe(true);
  answers = Array.from({ length: 5 }, () => () => json(500, {}));
  mutate(...rename('Newer'));
  await settle();
  expect(await flushAll(30)).toBe(false);
});
