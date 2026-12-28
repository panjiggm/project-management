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
const NO_ANSWER = "We couldn't reach the server. Check your connection and try again.";
const STALLED = 60_000;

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
    throw new ApiFailure(0, 'OFFLINE', NO_ANSWER);
  }
  return answerOf(r.status, text, r.headers.get('x-retry-after'));
}

function answerOf(status, text, retryAfter) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiFailure(status, 'UNKNOWN', FALLBACK);
  }
  if (status >= 200 && status < 300) return data;
  // The app wraps its errors in "error". Better Auth doesn't, and its OAuth part puts only a code there.
  const { code = 'UNKNOWN', message = FALLBACK } = typeof data?.error === 'string' ? { code: data.error } : (data?.error ?? data ?? {});
  throw new ApiFailure(status, code, message, Number(retryAfter) || null);
}

/* Sends a file. fetch() can't tell how much was sent, so this uses the older way. Gives up when nothing moves for a minute. */
export async function upload(path, file, { onProgress, signal }) {
  const r = new XMLHttpRequest();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => r.abort(), STALLED);
  };
  const stop = () => r.abort();
  try {
    await new Promise((resolve, reject) => {
      if (signal.aborted) return reject();
      signal.addEventListener('abort', stop);
      r.upload.onprogress = e => {
        alive();
        onProgress(e.loaded);
      };
      r.onload = resolve;
      r.onerror = r.onabort = reject;
      r.open('PUT', path);
      r.send(file);
      alive();
    });
  } catch {
    throw new ApiFailure(0, 'OFFLINE', NO_ANSWER);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
  return answerOf(r.status, r.responseText, r.getResponseHeader('x-retry-after'));
}
