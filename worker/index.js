import { Hono } from 'hono';
import { createAuth, socialProviders } from './auth.js';
import { pruneAccounts, pruneChanges, pruneConnections, pruneInviteEmails, pruneNotifications } from './cleanup.js';
import { outbox } from './email/send.js';
import { ApiError, onError, sameOrigin } from './http.js';
import { answerMcp } from './mcp/route.js';
import { purge } from './purge.js';
import { data } from './routes/data.js';
import { files } from './routes/files.js';
import { invites } from './routes/invites.js';
import { me } from './routes/me.js';
import { workspaces } from './routes/workspaces.js';

const app = new Hono();

app.onError(onError);
app.notFound(() => {
  throw new ApiError(404, 'NOT_FOUND', "We couldn't find that.");
});
app.get('/api/health', c => c.json({ ok: true }));
/* Better Auth stores the path of every request to count them, also when it doesn't exist, so a stranger could fill the
   database with long ones. The longest real path has about 50 characters. This measures the path as it is stored, while
   c.req.path is decoded and can be nine times shorter. A query isn't stored, and links in emails have long ones. */
const MAX_AUTH_PATH = 200;
const answerAuth = c => (new URL(c.req.url).pathname.length > MAX_AUTH_PATH ? c.notFound() : createAuth(c.env).handler(c.req.raw));
app.on(['GET', 'POST'], '/api/auth/*', answerAuth);
/* Where an app finds out how to ask for access. Hono answers HEAD with this too. */
app.get('/.well-known/:file{oauth-.+}', answerAuth);
app.all('/api/mcp', answerMcp);
app.use('/api/*', sameOrigin);
app.get('/api/config', c => c.json({ providers: Object.keys(socialProviders(c.env)) }));
/* Emails that would have been sent. Nothing fills this list on staging or production, and there the address doesn't exist. */
app.get('/api/dev/outbox', (c, next) => (c.env.APP_ENV === 'development' ? c.json(outbox) : next()));
app.route('/api/me', me);
app.route('/api/invites', invites);
app.route('/api', workspaces);
app.route('/api/w/:slug', data);
app.route('/api/w/:slug/files', files);

export { WorkspaceRoom } from './room.js';
export default {
  fetch: app.fetch,
  /* Once a day. The time is in cloudflare.config.ts. */
  async scheduled(_, env) {
    // One that fails doesn't stop the others, but still shows up as a failed run.
    const results = await Promise.allSettled([
      pruneChanges(env),
      pruneNotifications(env),
      pruneInviteEmails(env),
      purge(env),
      pruneAccounts(env),
      pruneConnections(env),
    ]);
    const [changes, notifications, , purged] = results;
    console.log('Cleanup: old changes removed:', changes.value, 'old notifications removed:', notifications.value, 'removed for good:', purged.value);
    for (const { reason } of results) if (reason) throw reason;
  },
};
