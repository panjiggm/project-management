import { Hono } from 'hono';
import { createAuth } from './auth.js';
import { ApiError, onError } from './http.js';

const app = new Hono();

app.onError(onError);
app.notFound(() => {
  throw new ApiError(404, 'NOT_FOUND', "We couldn't find that.");
});
app.get('/api/health', c => c.json({ ok: true }));
app.on(['GET', 'POST'], '/api/auth/*', c => createAuth(c.env).handler(c.req.raw));

export { WorkspaceRoom } from './room.js';
export default app;
