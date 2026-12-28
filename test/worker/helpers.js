import { env, exports } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import worker from '../../worker/index.js';

/* Each call comes from its own address, so the rate limit only acts where a test asks for it. */
let calls = 0;
const nextIp = () => `10.0.${(++calls >> 8) & 255}.${calls & 255}`;

/* Calls the Worker the way a browser would. Pass the returned cookie to the next call to stay signed in.
   Bindings replace values in env for this call only. */
export async function api(path, { method = 'GET', body, cookie, headers = {}, bindings, rawBody } = {}) {
  const h = new Headers({ origin: env.APP_URL, 'cf-connecting-ip': nextIp(), ...headers });
  if (body !== undefined) h.set('content-type', 'application/json');
  if (cookie) h.set('cookie', cookie);
  const request = new Request(env.APP_URL + path, {
    method,
    headers: h,
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    redirect: 'manual',
  });
  const r = await (bindings ? worker.fetch(request, { ...env, ...bindings }) : exports.default.fetch(request));
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not a JSON response */
  }
  const setCookie = r.headers.getSetCookie();
  return { status: r.status, json, text, bytes, headers: r.headers, setCookie, cookie: setCookie.map(c => c.split(';')[0]).join('; ') };
}

export const signUp = (email, extra = {}) =>
  api('/api/auth/sign-up/email', { method: 'POST', body: { name: 'Budi', email, password: 'rahasia-123', ...extra } });

export const count = async table => (await env.DB.prepare(`select count(*) as n from "${table}"`).first()).n;

/* The link in an email, as a path that api() accepts. */
export const linkIn = mail => {
  const url = new URL(mail.text.match(/https:\S+/)[0]);
  return url.pathname + url.search;
};

/* Signs up, verifies and signs in. Returns the cookie. Only works for emails on the test allow list. */
export async function signedIn(email, extra) {
  await signUp(email, extra);
  await api(linkIn(outbox.findLast(m => m.to === email)));
  return (await api('/api/auth/sign-in/email', { method: 'POST', body: { email, password: 'rahasia-123' } })).cookie;
}

/* Google itself is replaced; everything on our side of the redirect is real. */
const GOOGLE = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' };
export const startGoogle = (bindings, body) =>
  api('/api/auth/sign-in/social', {
    method: 'POST',
    body: { provider: 'google', callbackURL: '/home', errorCallbackURL: '/login', ...body },
    bindings: { ...GOOGLE, ...bindings },
  });

export async function googleSignIn(profile) {
  const start = await startGoogle();
  expect(start.status).toBe(200);
  const part = value => btoa(JSON.stringify(value)).replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'client-id',
    sub: 'g-1',
    name: 'Budi',
    email_verified: true,
    iat: now,
    exp: now + 3600,
    ...profile,
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    expect(String(input.url ?? input)).toBe('https://oauth2.googleapis.com/token');
    return Response.json({ access_token: 'token', token_type: 'Bearer', expires_in: 3600, id_token: `${part({ alg: 'RS256' })}.${part(claims)}.c2ln` });
  });
  const state = new URL(start.json.url).searchParams.get('state');
  const r = await api(`/api/auth/callback/google?code=abc&state=${state}`, { cookie: start.cookie, bindings: GOOGLE });
  expect(r.status).toBe(302);
  return { ...r, target: new URL(r.headers.get('location'), env.APP_URL) };
}
