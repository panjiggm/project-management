import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireMembership } from '../access.js';
import { Command, runCommand } from '../commands/engine.js';
import { ApiError, readBody } from '../http.js';
import { loadBootstrap } from '../read/bootstrap.js';
import { loadChanges } from '../read/changes.js';
import { requireUser } from '../session.js';

/* The contents of one workspace. */
export const data = new Hono();

data.get('/bootstrap', requireUser, requireMembership, async c => c.json(await loadBootstrap(c.env, c.get('membership'))));

data.get('/changes', requireUser, requireMembership, async c => {
  const since = c.req.query('since') ?? '';
  if (!/^\d{1,15}$/.test(since)) throw new ApiError(400, 'INVALID', 'This page is out of date. Reload it and try again.');
  return c.json(await loadChanges(c.env, c.get('membership'), Number(since)));
});

const oneMegabyte = bodyLimit({
  maxSize: 1_000_000,
  onError: () => {
    throw new ApiError(413, 'TOO_LARGE', 'That is too much to save at once.');
  },
});
data.post('/commands', requireUser, requireMembership, oneMegabyte, async c =>
  c.json(await runCommand(c.env, c.get('membership'), await readBody(c, Command))),
);
