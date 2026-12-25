/* ---------- calls to the server ---------- */
export class ApiFailure extends Error {
  constructor(status, code, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter; // seconds, after too many attempts
  }
}
const FALLBACK = 'Something went wrong. Try again.';

/* Resolves with the JSON answer. Rejects with an ApiFailure whose message can be shown as it is. */
export async function api(path, { method = 'GET', body, keepalive } = {}) {
  let r, text;
  try {
    r = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive,
      signal: AbortSignal.timeout(20_000),
    });
    text = await r.text();
  } catch {
    throw new ApiFailure(0, 'OFFLINE', "We couldn't reach the server. Check your connection and try again.");
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiFailure(r.status, 'UNKNOWN', FALLBACK);
  }
  if (r.ok) return data;
  // The app wraps its errors in "error". Better Auth doesn't.
  const { code = 'UNKNOWN', message = FALLBACK } = data?.error ?? data ?? {};
  throw new ApiFailure(r.status, code, message, Number(r.headers.get('x-retry-after')) || null);
}
