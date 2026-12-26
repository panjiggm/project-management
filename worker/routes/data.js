import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireMembership } from '../access.js';
import { Command, runCommand, saveChange } from '../commands/engine.js';
import { findInvite } from '../commands/members.js';
import { ApiError, readBody, requireOwnOrigin } from '../http.js';
import { inviteUrl, renewInvite } from '../invites.js';
import { connectLive } from '../live.js';
import { loadBootstrap } from '../read/bootstrap.js';
import { loadChanges } from '../read/changes.js';
import { requireUser, requireUserQuietly } from '../session.js';

/* The contents of one workspace. */
export const data = new Hono();

data.get('/bootstrap', requireUser, requireMembership, async c => c.json(await loadBootstrap(c.env, c.get('membership'))));

data.get('/changes', requireUser, requireMembership, async c => {
  const since = c.req.query('since') ?? '';
  if (!/^\d{1,15}$/.test(since)) throw new ApiError(400, 'INVALID', 'This page is out of date. Reload it and try again.');
  return c.json(await loadChanges(c.env, c.get('membership'), Number(since)));
});

/* A WebSocket that says when there is something new. Browsers send the cookie with one from any site, hence the check. */
data.get('/live', requireUserQuietly, requireMembership, c => {
  requireOwnOrigin(c);
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new ApiError(426, 'NOT_A_WEBSOCKET', 'Connect with a WebSocket.');
  return connectLive(c.env, { membership: c.get('membership'), session: c.get('session') });
});

const oneMegabyte = bodyLimit({
  maxSize: 1_000_000,
  onError: () => {
    throw new ApiError(413, 'TOO_LARGE', 'That is too much to save at once.');
  },
});
data.post('/commands', requireUser, requireMembership, oneMegabyte, async c => {
  return c.json(await runCommand(c.env, c.get('membership'), await readBody(c, Command)));
});

/* A new link for an invitation, to send in another way. The link in the email stops working, because there is only one. */
data.post('/invites/:memberId/link', requireUser, requireMembership, async c => {
  const { id: workspaceId, memberId } = c.get('membership');
  let token;
  await saveChange(c.env, { workspaceId, memberId }, async ctx => {
    const { id } = await findInvite(ctx, c.req.param('memberId'));
    token = await renewInvite(ctx, id);
  });
  return c.json({ url: inviteUrl(c.env, token) });
});
