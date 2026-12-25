import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

async function connect(room) {
  const r = await room.fetch('https://room/', { headers: { upgrade: 'websocket' } });
  expect(r.status).toBe(101);
  const ws = r.webSocket;
  const queue = [];
  const waiting = [];
  ws.addEventListener('message', e => {
    const msg = JSON.parse(e.data);
    if (waiting.length) waiting.shift()(msg);
    else queue.push(msg);
  });
  ws.accept();
  return { ws, next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve => waiting.push(resolve))) };
}

it('tells every connected browser the new sequence number', async () => {
  const room = env.ROOMS.getByName('w1');
  const [a, b] = [await connect(room), await connect(room)];
  expect(await room.notify(42)).toBe(2);
  expect(await a.next()).toEqual({ seq: 42 });
  expect(await b.next()).toEqual({ seq: 42 });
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
