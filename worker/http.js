/* An error the user may see. Anything else thrown in the Worker becomes a generic 500. */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const errorBody = (code, message) => ({ error: { code, message } });

export function onError(err, c) {
  if (err instanceof ApiError) return c.json(errorBody(err.code, err.message), err.status);
  // A failed query puts its values in the message, so log the underlying cause instead.
  const reason = err.cause?.message ?? (err.message?.startsWith('Failed query') ? 'Failed query' : err.message);
  console.error('Unhandled error', c.req.method, c.req.path, err.name, reason);
  return c.json(errorBody('INTERNAL', 'Something went wrong. Try again.'), 500);
}

const isRead = method => method === 'GET' || method === 'HEAD';

export function requireOwnOrigin(c) {
  if (c.req.header('origin') !== c.env.APP_URL) throw new ApiError(403, 'BAD_ORIGIN', 'This request came from another site.');
}

/* Stops other sites from making changes with someone's cookie. Better Auth has its own check for /api/auth. */
export async function sameOrigin(c, next) {
  if (!isRead(c.req.method)) {
    requireOwnOrigin(c);
    if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? '')) throw new ApiError(415, 'NOT_JSON', 'Send the request as JSON.');
  }
  await next();
}

/* The request body checked against a Zod schema. The message is the first problem, so schemas write theirs for people. */
export async function readBody(c, zodSchema) {
  const result = zodSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!result.success) throw new ApiError(400, 'INVALID', result.error.issues[0].message);
  return result.data;
}
