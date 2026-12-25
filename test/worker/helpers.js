import { env, exports } from 'cloudflare:workers';

/* Each call comes from its own address, so the rate limit only acts where a test asks for it. */
let calls = 0;
const nextIp = () => `10.0.${(++calls >> 8) & 255}.${calls & 255}`;

/* Calls the Worker the way a browser would. Pass the returned cookie to the next call to stay signed in. */
export async function api(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const h = new Headers({ origin: env.APP_URL, 'cf-connecting-ip': nextIp(), ...headers });
  if (body !== undefined) h.set('content-type', 'application/json');
  if (cookie) h.set('cookie', cookie);
  const r = await exports.default.fetch(
    new Request(env.APP_URL + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }),
  );
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not a JSON response */
  }
  const setCookie = r.headers.getSetCookie();
  return { status: r.status, json, text, headers: r.headers, setCookie, cookie: setCookie.map(c => c.split(';')[0]).join('; ') };
}

export const signUp = (email, extra = {}) =>
  api('/api/auth/sign-up/email', { method: 'POST', body: { name: 'Budi', email, password: 'rahasia-123', ...extra } });

export const count = async table => (await env.DB.prepare(`select count(*) as n from "${table}"`).first()).n;
