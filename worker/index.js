import { Hono } from 'hono';
import { createAuth, socialProviders } from './auth.js';
import { ApiError, onError, sameOrigin } from './http.js';
import { me } from './routes/me.js';

const app = new Hono();

app.onError(onError);
app.notFound(() => {
  throw new ApiError(404, 'NOT_FOUND', "We couldn't find that.");
});
app.get('/api/health', c => c.json({ ok: true }));
app.on(['GET', 'POST'], '/api/auth/*', c => createAuth(c.env).handler(c.req.raw));
app.use('/api/*', sameOrigin);
app.get('/api/config', c => c.json({ providers: Object.keys(socialProviders(c.env)) }));
app.route('/api/me', me);

export { WorkspaceRoom } from './room.js';
export default app;
