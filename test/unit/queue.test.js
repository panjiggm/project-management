import { beforeEach, expect, it, vi } from 'vitest';
import { ApiFailure } from '../../src/sync/api.js';
import { createQueue } from '../../src/sync/queue.js';

const make = type => ({ type, payload: { type } });
const [create, updateOfIt, other] = ['create', 'update', 'other'].map(make);
const put = id => ({ entity: 'task', id, op: 'put', data: { id } });
const answer = (seq, ...changes) => ({ seq, changes });
const fail = (status, retryAfter) => new ApiFailure(status, 'X', `failed ${status}`, retryAfter);
const settle = () => new Promise(resolve => setTimeout(resolve));

let send, wait, wake, queue, on;
beforeEach(() => {
  send = vi.fn().mockResolvedValue(answer(1));
  wait = vi.fn(() => new Promise(resolve => (wake = resolve)));
  on = { onIdle: vi.fn(), onState: vi.fn(), onRejected: vi.fn(), onExpired: vi.fn() };
  queue = createQueue({ send, wait, ...on });
});
const sent = () => send.mock.calls.map(([slug, body]) => [slug, body.type]);

it('sends one at a time, in order', async () => {
  let finish;
  send.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
  const all = [queue.push('kopi', create), queue.push('kopi', other)];
  await settle();
  expect(sent()).toEqual([['kopi', 'create']]);
  expect(queue.size).toBe(2);
  finish(answer(1, put('a')));
  expect((await all[0]).changes).toEqual([put('a')]);
  expect((await all[1]).ok).toBe(true);
  expect(sent()).toEqual([
    ['kopi', 'create'],
    ['kopi', 'other'],
  ]);
  expect(queue.size).toBe(0);
});

it('tries again with the same id after 1, 2, 4, 8, 16 and then every 30 seconds', async () => {
  const statuses = [0, 408, 429, 500, 503, 0, 0];
  statuses.forEach(s => send.mockRejectedValueOnce(fail(s)));
  const done = queue.push('kopi', create);
  for (let i = 0; i < statuses.length; i++) {
    await settle();
    wake();
  }
  expect((await done).ok).toBe(true);
  expect(wait.mock.calls.map(([ms]) => ms / 1000)).toEqual([1, 2, 4, 8, 16, 30, 30]);
  expect(new Set(send.mock.calls.map(([, body]) => body.id)).size).toBe(1);
  expect(on.onState.mock.calls.map(([s]) => s)).toEqual(['offline', 'server', 'server', 'server', 'server', 'offline', 'offline', 'ok']);
  expect(on.onRejected).not.toHaveBeenCalled();
});

it('waits as long as the server asks', async () => {
  send.mockRejectedValueOnce(fail(429, 45));
  queue.push('kopi', create);
  await settle();
  expect(wait).toHaveBeenCalledWith(45_000);
});

it('skips the wait when asked to', async () => {
  send.mockRejectedValueOnce(fail(0));
  const done = queue.push('kopi', create);
  await settle();
  queue.retryNow();
  expect((await done).ok).toBe(true);
});

it('holds the changes until nothing is waiting, then hands them over in order', async () => {
  send.mockResolvedValueOnce(answer(1, put('a'))).mockResolvedValueOnce(answer(2, put('b')));
  await Promise.all([queue.push('kopi', create), queue.push('kopi', other)]);
  await settle();
  expect(on.onIdle.mock.calls).toEqual([[{ slug: 'kopi', seq: 2, own: [1, 2], changes: [put('a'), put('b')], reload: false }]]);
});

it('counts only numbers of commands that changed something', async () => {
  send.mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(5, put('b')));
  await Promise.all([queue.push('kopi', create), queue.push('kopi', other)]);
  await settle();
  expect(on.onIdle.mock.calls[0][0]).toMatchObject({ seq: 5, own: [5] });
});

it('says once why it failed, and still sends the rest', async () => {
  send.mockRejectedValueOnce(new ApiFailure(400, 'INVALID', 'Use at most 250 characters'));
  send.mockRejectedValueOnce(new ApiFailure(404, 'NOT_FOUND', 'That task was deleted.'));
  send.mockResolvedValueOnce(answer(5));
  const results = await Promise.all([queue.push('kopi', create), queue.push('kopi', updateOfIt), queue.push('kopi', other)]);
  await settle();
  expect(results.map(r => r.ok)).toEqual([false, false, true]);
  expect(on.onRejected.mock.calls).toEqual([['Use at most 250 characters']]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(on.onIdle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ slug: 'kopi', reload: true }));
  send.mockRejectedValueOnce(fail(403));
  await queue.push('kopi', create);
  expect(on.onRejected).toHaveBeenCalledTimes(2);
});

it('stops at 401, keeps everything and continues with the same id after resume', async () => {
  send.mockRejectedValueOnce(fail(401));
  const all = [queue.push('kopi', create), queue.push('kopi', other)];
  await settle();
  expect(on.onExpired).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledOnce();
  expect(queue.size).toBe(2);
  queue.push('kopi', updateOfIt);
  await settle();
  expect(send).toHaveBeenCalledOnce();
  queue.resume();
  await Promise.all(all);
  expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
});

it('builds a function command right before sending, and only once', async () => {
  let first;
  const late = vi.fn(() => ({ type: 'late', payload: first.changes[0].id }));
  send.mockResolvedValueOnce(answer(1, put('a'))).mockRejectedValueOnce(fail(0));
  queue.push('kopi', create).then(r => (first = r));
  const done = queue.push('kopi', late);
  expect(late).not.toHaveBeenCalled();
  await settle();
  queue.retryNow();
  await done;
  expect(late).toHaveBeenCalledOnce();
  expect(send.mock.lastCall[1]).toMatchObject({ type: 'late', payload: 'a' });
});

it('sends nothing for a function that answers null', async () => {
  expect(await queue.push('kopi', () => null)).toEqual({ ok: true, changes: [] });
  expect(send).not.toHaveBeenCalled();
});

it('keeps the workspace a command was made in', async () => {
  send.mockResolvedValueOnce(answer(1, put('a'))).mockResolvedValueOnce(answer(7, put('b')));
  await Promise.all([queue.push('kopi', create), queue.push('teh', other)]);
  await settle();
  expect(on.onIdle.mock.calls.map(([x]) => [x.slug, x.seq, x.changes])).toEqual([
    ['kopi', 1, [put('a')]],
    ['teh', 7, [put('b')]],
  ]);
});

it('forgets everything when cleared, also an answer that is still coming', async () => {
  let finish;
  send.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
  const all = [queue.push('kopi', create), queue.push('kopi', other)];
  await settle();
  queue.clear();
  expect(queue.size).toBe(0);
  finish(answer(1, put('a')));
  expect((await Promise.all(all)).map(r => r.ok)).toEqual([false, false]);
  await settle();
  expect(on.onIdle).not.toHaveBeenCalled();
  expect((await queue.push('teh', create)).ok).toBe(true);
});
