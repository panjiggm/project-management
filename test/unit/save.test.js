import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { D, S } from '../../src/core/store.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
vi.mock('../../src/shell/render.js', () => ({ render: vi.fn() }));
const { render } = await import('../../src/shell/render.js');
const { mutate } = await import('../../src/ui/toast.js');
const { clearSession, loadSession } = await import('../../src/sync/session.js');
const { catchUp, flushAll, heard, onSaving, retryNow, sendQuietly, unsaved } = await import('../../src/sync/save.js');

const workspace = (id, slug) => ({ id, name: slug, slug, color: '#5A67D8', memberId: `m-${id}`, role: 'owner' });
const member = id => ({ id, name: 'Budi', email: 'budi@mail.com', role: 'owner', title: null, color: null, tz: null, status: 'active' });
const task = (title, id = 't1') => ({ id, project: 'p1', title });
const rename = title => [() => (D().tasks[0].title = title), { type: 'task.update', payload: { id: 't1', patch: { title } } }];

const { typed } = await import('../../src/sync/text.js');

let user, titles, seq, answers, commands, page, log, asked;
const json = (status, body) => Response.json(body, { status });
/* A server that really renames the task, unless "answers" holds something else for the next command. */
async function server(path, options) {
  if (path === '/api/me')
    return user ? json(200, { user: { id: user, name: 'Budi' }, workspaces: [workspace('w1', 'kopi'), workspace('w2', 'teh')] }) : json(401, {});
  if (path === '/api/config') return json(200, {});
  const slug = path.split('/')[3];
  if (path.includes('/changes')) {
    asked.push(Number(path.split('=')[1]));
    const now = { seq, changes: log.filter(([n]) => n > asked.at(-1)).map(([, change]) => change) };
    const answer = answers.shift();
    return (await answer?.(now)) ?? json(200, now);
  }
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
  [seq, answers, commands, log, asked] = [0, [], [], [], []];
  vi.spyOn(globalThis, 'fetch').mockImplementation(server);
  page = { show: vi.fn(), complain: vi.fn(), expired: vi.fn(), changed: vi.fn() };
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

/* ---------- changes from somewhere else ---------- */
const put = (id, values) => ({ entity: 'task', id, op: 'put', by: 'm9', data: { id, project: 'p1', ...values } });
const elsewhere = change => {
  log.push([++seq, change]);
  return seq;
};
const shown = () => D().tasks.map(t => t.title);

it('shows a change from somewhere else', async () => {
  const change = put('t1', { title: 'Theirs' });
  D().tasks[0].desc = 'Old text';
  heard(elsewhere(change));
  await settle();
  expect([shown(), asked]).toEqual([['Theirs'], [0]]);
  expect(page.show).toHaveBeenCalledOnce();
  expect(page.changed).toHaveBeenCalledExactlyOnceWith([change], expect.any(Map));
  const [, before] = page.changed.mock.calls[0];
  expect([before.get('t1'), before.has('p1')]).toEqual(['Old text', true]);
  heard(1);
  await settle();
  expect(asked).toEqual([0]);
});

it('does not skip a change that came between two of ours', async () => {
  elsewhere(put('t2', { title: 'Theirs' }));
  await mutate(...rename('Ours')).done;
  await settle();
  expect([shown(), asked]).toEqual([['Ours', 'Theirs'], [0]]);
});

it('asks nothing for its own change', async () => {
  let release;
  answers = [() => new Promise(resolve => (release = () => resolve(json(200, { seq: (seq = 1), changes: [put('t1', { title: 'Ours' })] }))))];
  const { done } = mutate(...rename('Ours'));
  await settle();
  heard(1);
  release();
  await done;
  await settle();
  heard(1);
  await settle();
  expect([shown(), asked]).toEqual([['Ours'], []]);
});

it('waits with changes from elsewhere until its own are saved', async () => {
  answers = [() => json(500, {})];
  const { done } = mutate(...rename('Ours'));
  await settle();
  heard(elsewhere(put('t2', { title: 'Theirs' })));
  await settle();
  expect([shown(), asked]).toEqual([['Ours'], []]);
  retryNow();
  await done;
  await settle();
  expect(shown()).toEqual(['Ours', 'Theirs']);
});

it('throws away an answer from before its own change', async () => {
  let release;
  answers = [now => new Promise(resolve => (release = () => resolve(json(200, now))))];
  heard(elsewhere(put('t1', { title: 'Before ours' })));
  await settle();
  const { done } = mutate(...rename('Ours'));
  log.length = 0;
  await done;
  release();
  const titlesSeen = [];
  page.show.mockImplementation(() => titlesSeen.push(shown()[0]));
  await settle();
  expect(titlesSeen).not.toContain('Before ours');
  expect(shown()).toEqual(['Ours']);
  expect(asked).toEqual([0, 0]);
});

it('asks once for many messages', async () => {
  let release;
  answers = [now => new Promise(resolve => (release = () => resolve(json(200, now))))];
  heard(elsewhere(put('t1', { title: 'One' })));
  await settle();
  for (let i = 0; i < 20; i++) heard(elsewhere(put('t1', { title: `Two ${i}` })));
  release();
  await settle();
  expect([shown(), asked]).toEqual([['Two 19'], [0, 1]]);
});

it('keeps text that is being typed when something arrives', async () => {
  typed('task', 't1', 'Mine');
  heard(elsewhere(put('t1', { title: 'Theirs', desc: 'Theirs' })));
  await settle();
  expect(D().tasks[0]).toMatchObject({ title: 'Theirs', desc: 'Mine' });
  await flushAll();
});

it('loads everything again after a long absence', async () => {
  titles.kopi = 'Much later';
  answers = [() => json(200, { seq: (seq = 90), changes: [{ op: 'resync' }] })];
  await catchUp();
  expect([shown(), asked]).toEqual([['Much later'], [0]]);
  expect(page.changed).toHaveBeenCalledWith([], expect.any(Map));
  heard(90);
  await settle();
  expect(asked).toHaveLength(1);
});

it('checks without a message, and draws nothing when nothing is new', async () => {
  await catchUp();
  expect(asked).toEqual([0]);
  expect(page.show).not.toHaveBeenCalled();
});

it.each([401, 403, 404])('stops when the server answers %i', async status => {
  answers = [() => json(status, {})];
  heard(1);
  await settle();
  expect(page.expired).toHaveBeenCalledOnce();
  expect(asked).toHaveLength(1);
});

it('leaves it at that when a check fails and nothing is known to be missing', async () => {
  answers = [() => json(500, {})];
  await catchUp();
  expect(asked).toHaveLength(1);
  expect(page.expired).not.toHaveBeenCalled();
});

it('ignores an answer for a workspace that was closed in the meantime', async () => {
  let release;
  answers = [now => new Promise(resolve => (release = () => resolve(json(200, now))))];
  heard(elsewhere(put('t1', { title: 'Coffee' })));
  await settle();
  await loadSession('teh');
  release();
  await settle();
  expect(shown()).toEqual(['Tea']);
});
