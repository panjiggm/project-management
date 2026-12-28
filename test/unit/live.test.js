import { beforeEach, expect, it, vi } from 'vitest';
import { createLive } from '../../src/sync/live.js';

let sockets, waits, on, live, time;
const settle = () => new Promise(resolve => setTimeout(resolve));
/* Lets the newest wait of this many milliseconds end. */
async function pass(ms) {
  const at = waits.findLastIndex(w => w.ms === ms);
  expect(at, `a wait of ${ms}`).toBeGreaterThanOrEqual(0);
  time += ms;
  waits.splice(at, 1)[0].end();
  await settle();
}
const last = () => sockets.at(-1);
const connected = () => last().onopen();
const drop = (socket = last()) => socket.onclose({ code: 1006 });
const say = (data, socket = last()) => socket.onmessage({ data: typeof data === 'string' ? data : JSON.stringify(data) });

beforeEach(() => {
  [sockets, waits, time] = [[], [], 0];
  on = { onSeq: vi.fn(), onOnline: vi.fn(), onCheck: vi.fn() };
  live = createLive({
    open(slug) {
      const socket = { slug, send: vi.fn(), close: vi.fn() };
      sockets.push(socket);
      return socket;
    },
    wait: ms => new Promise(end => waits.push({ ms, end })),
    now: () => time,
    random: () => 1,
    ...on,
  });
  live.watch('kopi');
});

it('passes on numbers and who is online', () => {
  connected();
  say({ seq: 7 });
  say({ online: ['m1'] });
  expect(last().slug).toBe('kopi');
  expect(on.onSeq).toHaveBeenCalledExactlyOnceWith(7);
  expect(on.onOnline).toHaveBeenLastCalledWith(['m1']);
});

it('connects with the new session at once, and forgets the old connection', async () => {
  connected();
  const old = last();
  live.renew();
  expect([sockets.length, old.close.mock.calls.length]).toEqual([2, 1]);
  drop(old);
  await settle();
  expect([sockets.length, waits.length]).toEqual([2, 0]);
  live.watch(null);
  live.renew();
  expect(sockets).toHaveLength(2);
});

it('ignores a message it does not understand', () => {
  connected();
  on.onOnline.mockClear();
  for (const data of ['pong', '{', 'null', '7', { seq: '7' }, { online: 'm1' }, { other: 1 }]) say(data);
  expect(on.onSeq).not.toHaveBeenCalled();
  expect(on.onOnline).not.toHaveBeenCalled();
});

it('checks for changes when it connects', () => {
  expect(on.onCheck).not.toHaveBeenCalled();
  connected();
  expect(on.onCheck).toHaveBeenCalledOnce();
});

it('connects again, waiting longer each time', async () => {
  for (const seconds of [1, 2, 4, 8, 16, 30, 30]) {
    drop();
    await pass(seconds * 1000);
  }
  expect(sockets).toHaveLength(8);
  // The browser doesn't say why it failed. Asking finds out whether the session has ended.
  expect(on.onCheck).toHaveBeenCalledTimes(7);
  connected();
  time += 10_000;
  drop();
  expect(waits.at(-1).ms).toBe(1000);
  expect(on.onOnline).toHaveBeenLastCalledWith([]);
});

it('keeps waiting longer when connections break right away', async () => {
  connected();
  drop();
  await pass(1000);
  connected();
  drop();
  expect(waits.at(-1).ms).toBe(2000);
});

it('does not ask right after a working connection ends, because a new cookie may be on its way', () => {
  connected();
  on.onCheck.mockClear();
  drop();
  expect(on.onCheck).not.toHaveBeenCalled();
});

it('does not wait when the tab comes back', async () => {
  drop();
  on.onCheck.mockClear();
  live.check();
  expect(sockets).toHaveLength(2);
  expect(on.onCheck).toHaveBeenCalledOnce();
  await pass(1000);
  expect(sockets).toHaveLength(2);
});

it('replaces a connection that no longer answers', async () => {
  connected();
  live.check();
  expect(last().send).toHaveBeenCalledExactlyOnceWith('ping');
  say('pong');
  await pass(10_000);
  expect(sockets).toHaveLength(1);
  live.tick(false);
  await pass(10_000);
  expect(sockets[0].close).toHaveBeenCalled();
  await pass(1000);
  expect(sockets).toHaveLength(2);
});

it('checks every minute, but only while someone can see it', () => {
  connected();
  on.onCheck.mockClear();
  live.tick(false);
  expect(on.onCheck).not.toHaveBeenCalled();
  live.tick(true);
  expect(on.onCheck).toHaveBeenCalledOnce();
});

it('counts as disconnected as soon as the browser is offline', () => {
  connected();
  say({ online: ['m1'] });
  live.offline();
  expect(on.onOnline).toHaveBeenLastCalledWith([]);
  expect(sockets[0].close).toHaveBeenCalled();
});

it('closes the old connection when another workspace opens', () => {
  connected();
  live.watch('teh');
  expect(on.onOnline).toHaveBeenLastCalledWith([]);
  expect(sockets[0].close).toHaveBeenCalled();
  expect(last().slug).toBe('teh');
  say({ seq: 9 }, sockets[0]);
  drop(sockets[0]);
  expect(on.onSeq).not.toHaveBeenCalled();
  expect(waits).toEqual([]);
  live.watch('teh');
  expect(sockets).toHaveLength(2);
});

it('stays closed after signing out', async () => {
  drop();
  live.watch(null);
  live.check();
  live.tick(true);
  live.offline();
  await pass(1000);
  expect(sockets).toHaveLength(1);
});

it('tries again when the browser refuses to open one', async () => {
  const broken = createLive({
    open: vi.fn(() => {
      throw new Error('blocked');
    }),
    wait: ms => new Promise(end => waits.push({ ms, end })),
    random: () => 1,
    ...on,
  });
  broken.watch('kopi');
  expect(waits.map(w => w.ms)).toEqual([1000]);
});
