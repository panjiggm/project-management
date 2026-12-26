import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { member, workspace } from '../../worker/db/schema.js';
import { listen } from './live-helpers.js';

const connect = async (room, { member = 'a', session = 's1', role = 'member' } = {}) =>
  listen(await room.fetch('https://room/', { headers: { upgrade: 'websocket', 'x-member-id': member, 'x-session-id': session, 'x-role': role } }));

it('tells every connected browser the new sequence number', async () => {
  const room = env.ROOMS.getByName('w1');
  const [a, b] = [await connect(room), await connect(room)];
  expect(await room.notify(42)).toBe(2);
  expect(await a.next('seq')).toBe(42);
  expect(await b.next('seq')).toBe(42);
});

it('keeps workspaces apart', async () => {
  await connect(env.ROOMS.getByName('w2'));
  expect(await env.ROOMS.getByName('w3').notify(1)).toBe(0);
});

it('stops counting a browser that left', async () => {
  const room = env.ROOMS.getByName('w4');
  const a = await connect(room);
  a.ws.close(1000);
  await expect.poll(() => room.notify(1)).toBe(0);
});

it('refuses a request that is not a WebSocket', async () => {
  const r = await env.ROOMS.getByName('w5').fetch('https://room/');
  expect(r.status).toBe(426);
});

it('says who is online', async () => {
  const room = env.ROOMS.getByName('w6');
  const b = await connect(room, { member: 'b' });
  expect(await b.next('online')).toEqual(['b']);
  const a = await connect(room, { member: 'a' });
  expect(await a.next('online')).toEqual(['a', 'b']);
  expect(await b.next('online')).toEqual(['a', 'b']);
});

it('counts someone with two tabs once', async () => {
  const room = env.ROOMS.getByName('w7');
  const a = await connect(room, { member: 'a' });
  const b1 = await connect(room, { member: 'b' });
  const b2 = await connect(room, { member: 'b' });
  expect(await b2.next('online')).toEqual(['a', 'b']);
  b1.ws.close(1000);
  await expect.poll(() => room.notify(1)).toBe(2);
  expect(await a.next('seq')).toBeGreaterThan(0);
  expect(a.all('online')).toEqual([['a'], ['a', 'b']]);
});

it('says when someone leaves, and remembers when', async () => {
  const db = getDb(env);
  await db.insert(workspace).values({ id: 'w8', name: 'Kopi', slug: 'kopi', color: '#5A67D8' });
  const row = { workspaceId: 'w8', name: 'X', role: 'member', status: 'active' };
  await db.insert(member).values([
    { ...row, id: 'a', email: 'a@mail.com' },
    { ...row, id: 'b', email: 'b@mail.com' },
  ]);
  const room = env.ROOMS.getByName('w8');
  const a = await connect(room, { member: 'a' });
  const b = await connect(room, { member: 'b' });
  const before = Date.now();
  b.ws.close(1000);
  await expect.poll(() => a.all('online')).toEqual([['a'], ['a', 'b'], ['a']]);
  await expect.poll(async () => (await db.select().from(member)).map(m => m.lastSeenAt >= before)).toEqual([false, true]);
});

it('closes only the connections of one session', async () => {
  const room = env.ROOMS.getByName('w9');
  const phone = await connect(room, { session: 'phone' });
  const laptop = await connect(room, { session: 'laptop' });
  expect(await room.disconnect('phone')).toBe(1);
  expect((await phone.closed).code).toBe(4401);
  expect(await room.notify(3)).toBe(1);
  expect(await laptop.next('seq')).toBe(3);
});

it('answers a ping', async () => {
  const a = await connect(env.ROOMS.getByName('w10'));
  a.ws.send('ping');
  await expect.poll(() => a.pongs).toBe(1);
});

it('a guest sees only their own connection', async () => {
  const room = env.ROOMS.getByName('w11');
  const a = await connect(room, { member: 'a' });
  const guest = await connect(room, { member: 'g', role: 'guest' });
  expect(await guest.next('online')).toEqual(['g']);
  await expect.poll(() => a.all('online')).toEqual([['a'], ['a', 'g']]);
  const b = await connect(room, { member: 'b' });
  expect(await b.next('online')).toEqual(['a', 'b', 'g']);
  b.ws.close(1000);
  await expect.poll(() => a.all('online').at(-1)).toEqual(['a', 'g']);
  await room.notify(7);
  expect(await guest.next('seq')).toBe(7);
  expect(guest.all('online')).toEqual([['g']]);
});

it('closes only the connections of one member', async () => {
  const room = env.ROOMS.getByName('w12');
  const a = await connect(room, { member: 'a' });
  const phone = await connect(room, { member: 'b', session: 's2' });
  const laptop = await connect(room, { member: 'b', session: 's3' });
  expect(await room.disconnectMember('b', 4000)).toBe(2);
  expect([(await phone.closed).code, (await laptop.closed).code]).toEqual([4000, 4000]);
  expect(await room.notify(3)).toBe(1);
  await expect.poll(() => a.all('online').at(-1)).toEqual(['a']);
});
