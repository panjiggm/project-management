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
