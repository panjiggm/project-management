import { createAuth } from './auth.js';
import { ApiError } from './http.js';

async function signedIn(c, query) {
  const { response, headers } = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers, query, returnHeaders: true });
  if (!response) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  c.set('user', response.user);
  c.set('session', response.session);
  return headers;
}

/* The signed-in person, or null. For pages that also work without an account. */
export async function currentUser(c) {
  const found = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers, query: { disableRefresh: true } });
  return found?.user ?? null;
}

/* Puts the signed-in person in c.get('user'), and the session they use in c.get('session'). */
export async function requireUser(c, next) {
  const headers = await signedIn(c);
  await next();
  // Better Auth extends the session of an active person once a day. Without this their browser would drop the cookie anyway.
  for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true });
}
/* The same for an answer that can't carry a cookie, such as a WebSocket. The session is left as it is. */
export async function requireUserQuietly(c, next) {
  await signedIn(c, { disableRefresh: true });
  await next();
}
