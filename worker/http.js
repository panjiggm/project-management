/* An error the user may see. Anything else thrown in the Worker becomes a generic 500. */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const errorBody = (code, message) => ({ error: { code, message } });

/* What someone reads about an error that isn't an ApiError. */
export const UNEXPECTED = 'Something went wrong. Try again.';
export function logUnexpected(err, ...where) {
  // A failed query puts its values in the message, so log the underlying cause instead.
  const reason = err.cause?.message ?? (err.message?.startsWith('Failed query') ? 'Failed query' : err.message);
  console.error('Unhandled error', ...where, err.name, reason);
}

export function onError(err, c) {
  if (err instanceof ApiError) return c.json(errorBody(err.code, err.message), err.status);
  logUnexpected(err, c.req.method, c.req.path);
  return c.json(errorBody('INTERNAL', UNEXPECTED), 500);
}

const isRead = method => method === 'GET' || method === 'HEAD';

export function requireOwnOrigin(c) {
  if (c.req.header('origin') !== c.env.APP_URL) throw new ApiError(403, 'BAD_ORIGIN', 'This request came from another site.');
}

/* Stops other sites from making changes with someone's cookie. Better Auth has its own check for /api/auth. */
export async function sameOrigin(c, next) {
  if (!isRead(c.req.method)) {
    requireOwnOrigin(c);
    // Only files are sent with PUT. Browsers ask first before another site may do that, so the type doesn't matter there.
    if (c.req.method !== 'PUT' && !/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? ''))
      throw new ApiError(415, 'NOT_JSON', 'Send the request as JSON.');
  }
  await next();
}

/* The request body checked against a Zod schema. The message is the first problem, so schemas write theirs for people. */
export const readBody = async (c, zodSchema) => parse(zodSchema, await c.req.json().catch(() => undefined));
export function parse(zodSchema, value) {
  const result = zodSchema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'INVALID', result.error.issues[0].message);
  return result.data;
}
