import { exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';

const get = path => exports.default.fetch(new Request('https://app.test' + path));

it('answers the health check', async () => {
  const r = await get('/api/health');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});

it('returns JSON for an unknown API path', async () => {
  const r = await get('/api/nope');
  expect(r.status).toBe(404);
  expect((await r.json()).error.code).toBe('NOT_FOUND');
});
