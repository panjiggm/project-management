import { Hono } from 'hono';
import { requireMembership } from '../access.js';
import { loadBootstrap } from '../read/bootstrap.js';
import { requireUser } from '../session.js';

/* The contents of one workspace. */
export const data = new Hono();

data.get('/bootstrap', requireUser, requireMembership, async c => c.json(await loadBootstrap(c.env, c.get('membership'))));
