import { beforeEach, expect, it, vi } from 'vitest';
import { LIMITS } from '../../shared/limits.js';
import { ApiFailure } from '../../src/sync/api.js';
import { createUploads } from '../../src/sync/uploads.js';

const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const file = name => new File(['hello'], name);
const fail = (status, message = `failed ${status}`) => new ApiFailure(status, 'X', message);
const place = { slug: 'kopi', project: 'p1', task: 't1' };

let calls, on, uploads, wake;
beforeEach(() => {
  calls = [];
  on = {
    ready: vi.fn().mockResolvedValue(),
    wait: vi.fn(() => new Promise(resolve => (wake = resolve))),
    onChange: vi.fn(),
    onProgress: vi.fn(),
    onDone: vi.fn(),
    onExpired: vi.fn(),
    release: vi.fn(),
  };
  const send = (item, progress, signal) => new Promise((resolve, reject) => calls.push({ item, progress, signal, resolve, reject }));
  uploads = createUploads({ send, ...on });
});
const states = () => uploads.list().map(u => [u.name, u.state]);

it('sends three at a time, in order', async () => {
  uploads.add(
    ['a', 'b', 'c', 'd'].map(n => file(n)),
    place,
  );
  await settle();
  expect(calls.map(c => c.item.name)).toEqual(['a', 'b', 'c']);
  expect(states()[3]).toEqual(['d', 'waiting']);
  expect(calls[0].item).toMatchObject({ ...place, size: 5, id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  calls[1].resolve({ seq: 7 });
  await settle();
  expect(calls.map(c => c.item.name)).toEqual(['a', 'b', 'c', 'd']);
  expect(on.onDone).toHaveBeenCalledWith(expect.objectContaining({ name: 'b', state: 'done', seq: 7 }));
});

it('reports what was really sent', async () => {
  uploads.add([file('a')], place);
  await settle();
  calls[0].progress(3);
  expect(on.onProgress).toHaveBeenCalledWith(expect.objectContaining({ name: 'a', sent: 3 }));
  expect(uploads.list()[0].sent).toBe(3);
});

it('keeps a finished one until its file is in the page', async () => {
  uploads.add([file('a')], place);
  await settle();
  calls[0].resolve({ seq: 7 });
  await settle();
  expect(uploads.busy).toBe(false);
  uploads.dropArrived(({ seq }) => seq < 7);
  expect(states()).toEqual([['a', 'done']]);
  uploads.dropArrived(({ seq }) => seq <= 7);
  expect(states()).toEqual([]);
});

it('tries the same file again after a lost connection', async () => {
  uploads.add([file('a')], place);
  await settle();
  const { id } = calls[0].item;
  for (const [i, seconds] of [2, 8, 30].entries()) {
    calls[i].reject(fail(i ? 0 : 503));
    await settle();
    expect(on.wait).toHaveBeenLastCalledWith(seconds * 1000);
    expect([uploads.busy, states()]).toEqual([true, [['a', 'waiting']]]);
    wake();
    await settle();
    expect(calls).toHaveLength(i + 2);
    expect(calls[i + 1].item.id).toBe(id);
  }
  // Enough: from here on it takes a click, or a connection that comes back.
  calls[3].reject(fail(0));
  await settle();
  expect(uploads.list()[0]).toMatchObject({ state: 'failed', error: 'failed 0' });
  uploads.online();
  await settle();
  expect(calls).toHaveLength(5);
  calls[4].reject(fail(0));
  await settle();
  uploads.online(); // doesn't wait for the pause
  await settle();
  expect(calls).toHaveLength(6);
});

it('does not repeat what the server refused', async () => {
  uploads.add([file('a')], place);
  await settle();
  calls[0].reject(fail(404, 'That task was deleted.'));
  await settle();
  uploads.online();
  await settle();
  expect(calls).toHaveLength(1);
  expect(uploads.list()[0]).toMatchObject({ state: 'failed', error: 'That task was deleted.', final: false });
  uploads.retry(uploads.list()[0].id);
  await settle();
  expect(calls).toHaveLength(2);
  expect(uploads.list()[0]).toMatchObject({ state: 'sending', error: null });
});

it('says at once what can never work, and sends nothing', async () => {
  const big = file('big');
  Object.defineProperty(big, 'size', { value: LIMITS.file + 1 });
  const folder = file('folder');
  folder.slice = () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadableError')) });
  uploads.add([big, folder], place);
  await settle();
  expect(calls).toEqual([]);
  expect(uploads.list().map(u => [u.error, u.final])).toEqual([
    ['Files can be up to 50 MB.', true],
    ["We couldn't read this file.", true],
  ]);
});

it('waits for a new task to be saved', async () => {
  let saved;
  on.ready.mockImplementation(() => new Promise(resolve => (saved = resolve)));
  uploads.add([file('a')], place);
  await settle();
  expect(calls).toEqual([]);
  saved();
  await settle();
  expect(calls).toHaveLength(1);
});

it('stops when asked, and goes on with the next one', async () => {
  uploads.add(
    ['a', 'b', 'c', 'd'].map(n => file(n)),
    place,
  );
  await settle();
  uploads.cancel(calls[0].item.id);
  expect(calls[0].signal.aborted).toBe(true);
  calls[0].reject(fail(0));
  await settle();
  expect(states().map(([name]) => name)).toEqual(['b', 'c', 'd']);
  expect(calls).toHaveLength(4);
});

it('goes on after signing in again', async () => {
  uploads.add([file('a'), file('b')], place);
  await settle();
  calls[0].reject(fail(401));
  calls[1].reject(fail(401));
  await settle();
  expect(on.onExpired).toHaveBeenCalled();
  uploads.online();
  await settle();
  expect(calls).toHaveLength(2);
  uploads.resume();
  await settle();
  expect(calls).toHaveLength(4);
});

it('forgets everything after signing out', async () => {
  uploads.add(
    ['a', 'b', 'c', 'd'].map(n => file(n)),
    place,
  );
  await settle();
  uploads.clear();
  expect(calls.every(c => c.signal.aborted)).toBe(true);
  calls[0].resolve({ seq: 1 });
  await settle();
  expect([uploads.list(), uploads.busy, on.onDone.mock.calls]).toEqual([[], false, []]);
  expect(calls).toHaveLength(3);
});

it('tells the server about one that will not come any more', async () => {
  const big = file('big');
  Object.defineProperty(big, 'size', { value: LIMITS.file + 1 });
  uploads.add([file('a'), file('b'), file('c'), file('d'), big], place);
  await settle();
  const [a, b, , d, e] = uploads.list().map(u => u.id);
  calls[1].reject(fail(404));
  await settle();
  // Being sent, failed, never sent, and never allowed.
  for (const id of [a, b, e]) uploads.cancel(id);
  expect(on.release.mock.calls.map(([item]) => item.id)).toEqual([a, b]);
  expect(calls.map(c => c.item.id)).toContain(d);
});

it('does not bother the server about one that never started', async () => {
  uploads.add(
    ['a', 'b', 'c', 'd'].map(n => file(n)),
    place,
  );
  await settle();
  uploads.cancel(uploads.list()[3].id);
  expect(on.release).not.toHaveBeenCalled();
});
