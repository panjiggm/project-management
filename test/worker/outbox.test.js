import { env } from 'cloudflare:workers';
import { beforeEach, expect, it } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { api, signUp } from './helpers.js';

beforeEach(() => {
  outbox.length = 0;
});

it.each(['staging', 'production', 'test', undefined])('hides sent emails when APP_ENV is %s', async APP_ENV => {
  await signUp('budi@mail.com');
  const r = await api('/api/dev/outbox', { bindings: { APP_ENV } });
  expect(r.status).toBe(404);
  expect(r.text).not.toContain('budi@mail.com');
});

it('shows sent emails during development', async () => {
  await signUp('budi@mail.com');
  const r = await api('/api/dev/outbox', { bindings: { APP_ENV: 'development' } });
  expect(r.status).toBe(200);
  expect(r.json.at(-1)).toMatchObject({ to: 'budi@mail.com', text: expect.stringContaining(env.APP_URL) });
});
