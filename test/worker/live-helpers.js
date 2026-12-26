import { expect } from 'vitest';

/* A browser's side of a live connection. next('seq') and next('online') wait for the next message of that kind;
   all() lists the ones that have arrived. */
export function listen(response) {
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  const got = { seq: [], online: [] };
  const read = { seq: 0, online: 0 };
  const live = {
    ws,
    pongs: 0,
    closed: new Promise(resolve => ws.addEventListener('close', resolve)),
    all: kind => got[kind],
    async next(kind) {
      await expect.poll(() => got[kind].length, { interval: 5 }).toBeGreaterThan(read[kind]);
      return got[kind][read[kind]++];
    },
  };
  ws.addEventListener('message', e => {
    if (e.data === 'pong') return void live.pongs++;
    for (const [kind, value] of Object.entries(JSON.parse(e.data))) got[kind].push(value);
  });
  ws.accept();
  return live;
}
