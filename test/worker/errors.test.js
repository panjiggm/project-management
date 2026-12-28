import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { onError } from '../../worker/http.js';

it('hides internal errors from the user and keeps query values out of the log', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = new Hono();
  app.onError(onError);
  app.get('/boom', () => {
    throw new Error('Failed query: insert into user params: budi@mail.com', { cause: new Error('D1_ERROR: no such table: user') });
  });
  const r = await app.request('/boom');
  expect(r.status).toBe(500);
  expect(await r.json()).toEqual({ error: { code: 'INTERNAL', message: 'Something went wrong. Try again.' } });
  const logged = log.mock.calls.flat().map(String).join(' ');
  expect(logged).toContain('no such table');
  expect(logged).not.toContain('budi@mail.com');
  log.mockRestore();
});
