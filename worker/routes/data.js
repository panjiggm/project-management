import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireMembership } from '../access.js';
import { Command, runCommand } from '../commands/engine.js';
import { ApiError, readBody } from '../http.js';
import { loadBootstrap } from '../read/bootstrap.js';
import { requireUser } from '../session.js';

/* The contents of one workspace. */
export const data = new Hono();

data.get('/bootstrap', requireUser, requireMembership, async c => c.json(await loadBootstrap(c.env, c.get('membership'))));

const oneMegabyte = bodyLimit({
  maxSize: 1_000_000,
  onError: () => {
    throw new ApiError(413, 'TOO_LARGE', 'That is too much to save at once.');
  },
});
data.post('/commands', requireUser, requireMembership, oneMegabyte, async c =>
  c.json(await runCommand(c.env, c.get('membership'), await readBody(c, Command))),
);
