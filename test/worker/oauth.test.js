import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { UNUSED_PATHS } from '../../worker/oauth.js';
import { keyIn, totp } from '../totp.js';
import { api, count, googleSignIn, signedIn } from './helpers.js';
import { answer, authorize, CLAUDE, connect, open, redeem, refresh, register } from './oauth-helpers.js';

const EMAIL = 'budi@mail.com';
const PASSWORD = 'rahasia-123';

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

const post = (path, body, cookie) => api(`/api/auth${path}`, { method: 'POST', body, cookie });
const signIn = () => post('/sign-in/email', { email: EMAIL, password: PASSWORD });
const newClient = async () => (await register()).json.client_id;
const claims = jwt => JSON.parse(atob(jwt.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));

it('tells a client where to sign in', async () => {
  const resource = await api('/.well-known/oauth-protected-resource/api/mcp');
  expect(resource.json).toMatchObject({
    resource: 'https://app.test/api/mcp',
    authorization_servers: ['https://app.test/api/auth'],
    scopes_supported: ['projects'],
  });
  const server = await api('/.well-known/oauth-authorization-server/api/auth');
  expect(server.json).toMatchObject({
    registration_endpoint: 'https://app.test/api/auth/oauth2/register',
    code_challenge_methods_supported: ['S256'],
  });
  expect(server.json.scopes_supported).toEqual(['projects', 'offline_access']);
  expect(server.json.token_endpoint_auth_methods_supported).toContain('none');
  const head = await api('/.well-known/oauth-protected-resource/api/mcp', { method: 'HEAD' });
  expect([head.status, head.text]).toEqual([200, '']);
});

it.each([
  ['https://claude.ai/api/mcp/auth_callback', 201],
  ['https://www.cursor.com/agents/mcp/oauth/callback', 201],
  ['https://www.cursor.com/bot/mcp/oauth/callback', 201],
  ['https://grok.com/connectors-oauth-exchange-code/', 201],
  ['http://localhost:3118/callback', 201],
  ['http://127.0.0.1/cb', 201],
  ['http://[::1]:9/cb', 201],
  ['https://claude.ai/other', 400],
  ['https://claude.ai.evil.test/api/mcp/auth_callback', 400],
  ['https://www.cursor.com/agents/mcp/oauth/callback/other', 400],
  ['https://www.cursor.com/', 400],
  ['https://grok.com.evil.test/connectors-oauth-exchange-code/', 400],
  ['http://localhost.evil.test/cb', 400],
  ['http://localhost:1@evil.test/cb', 400],
  ['https://localhost/cb', 400],
  ['myapp://callback', 400],
])('registering %s answers %i', async (uri, status) => {
  expect((await register({ redirect_uris: [uri] })).status).toBe(status);
});

it('refuses a list with one bad address', async () => {
  const r = await register({ redirect_uris: [CLAUDE, 'https://evil.test/cb'] });
  expect([r.status, r.json.error]).toEqual([400, 'invalid_redirect_uri']);
  for (const redirect_uris of [undefined, [], CLAUDE, [[CLAUDE]]]) expect((await register({ redirect_uris })).status).toBe(400);
  expect(await count('oauth_client')).toBe(0);
});

/* On our own address, because the plugin itself already refuses keys from most others. */
it.each(['backchannel_logout_uri', 'jwks_uri'])('refuses an app that names an address for the server to call: %s', async field => {
  const r = await register({ [field]: `${env.APP_URL}/called` });
  expect([r.status, r.json.error]).toEqual([400, 'invalid_client_metadata']);
  expect(await count('oauth_client')).toBe(0);
});

it('accepts addresses that are only kept', async () => {
  expect((await register({ logo_uri: 'https://claude.ai/logo.png', client_uri: 'https://claude.ai' })).status).toBe(201);
});

/* The limit is on the whole registration, so it doesn't matter which field is large. */
it.each([
  ['a long name', { client_name: 'x'.repeat(4000) }],
  ['many addresses', { redirect_uris: Array.from({ length: 200 }, (_, i) => `http://localhost:${i + 1}/callback`) }],
  ['a large field that is otherwise ignored', { something_else: { deep: ['x'.repeat(4000)] } }],
  // 1,500 characters, but three bytes each.
  ['a name that is only too large in bytes', { client_name: '名'.repeat(1500) }],
])('refuses a registration with %s', async (_, body) => {
  const r = await register(body);
  expect([r.status, r.json.error]).toEqual([400, 'invalid_client_metadata']);
  expect(await count('oauth_client')).toBe(0);
});

it('accepts a registration up to the limit', async () => {
  const size = body => new TextEncoder().encode(JSON.stringify(body)).length;
  // What register() sends besides the name.
  const rest = {
    redirect_uris: [CLAUDE],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  };
  const room = 4000 - size({ client_name: '', ...rest });
  expect((await register({ client_name: 'x'.repeat(room + 1) })).status).toBe(400);
  expect(await count('oauth_client')).toBe(0);
  expect((await register({ client_name: 'x'.repeat(room) })).status).toBe(201);
  expect((await register()).status).toBe(201);
  expect(await count('oauth_client')).toBe(2);
});

it('connects someone who is signed in', async () => {
  const cookie = await signedIn(EMAIL);
  const { location } = await authorize(cookie, await newClient());
  expect([location.origin, location.pathname]).toEqual([env.APP_URL, '/connect']);
  const { accessToken, refreshToken } = await connect(cookie);
  expect(refreshToken).toEqual(expect.any(String));
  const { iss, aud, scope, iat, exp } = claims(accessToken);
  expect({ iss, aud, scope, seconds: exp - iat }).toEqual({
    iss: 'https://app.test/api/auth',
    aud: 'https://app.test/api/mcp',
    scope: 'projects offline_access',
    seconds: 60 * 60,
  });
  const { days } = await env.DB.prepare('select (expires_at - created_at) / 86400000.0 as days from oauth_refresh_token').first();
  expect(days).toBe(30);
  expect(await count('oauth_consent')).toBe(1);
});

/* Grok Bot may register addresses on the web and on the person's computer together, and one that we don't know refuses
   them all. This is the list in https://cursor.com/oauth/mcp-client.json. */
it('connects Grok Bot', async () => {
  const redirect_uris = [
    'https://www.cursor.com/agents/mcp/oauth/callback',
    'https://www.cursor.com/bot/mcp/oauth/callback',
    'https://grok.com/connectors-oauth-exchange-code/',
    'http://localhost:8787/callback',
    'http://127.0.0.1:8787/callback',
  ];
  const r = await register({ client_name: 'Cursor', redirect_uris });
  expect([r.status, r.json.redirect_uris]).toEqual([201, redirect_uris]);
  const cookie = await signedIn(EMAIL);
  for (const redirect of redirect_uris) {
    const tokens = await connect(cookie, { redirect, clientId: r.json.client_id });
    expect(tokens).toMatchObject({ accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect((await refresh(tokens)).status).toBe(200);
  }
});

it('accepts another port on localhost', async () => {
  const cookie = await signedIn(EMAIL);
  const clientId = (await register({ redirect_uris: ['http://localhost:3118/callback'] })).json.client_id;
  const redirect_uri = 'http://localhost:4000/callback';
  const { location, verifier } = await authorize(cookie, clientId, { redirect_uri });
  const back = await answer(cookie, location, true);
  expect(back.origin + back.pathname).toBe(redirect_uri);
  expect((await redeem(clientId, back, verifier)).json).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String) });
  // Only the port may differ.
  const other = await authorize(cookie, clientId, { redirect_uri: 'http://localhost:4000/other' });
  expect([other.location.origin, other.location.searchParams.get('error')]).toEqual([env.APP_URL, 'invalid_redirect']);
});

it('sends someone who is not signed in to /connect', async () => {
  const { location } = await authorize(undefined, await newClient());
  expect([location.origin, location.pathname]).toEqual([env.APP_URL, '/connect']);
});

it('keeps working after the browser session has ended', async () => {
  const connection = await connect(await signedIn(EMAIL));
  await env.DB.prepare('delete from session').run();
  const r = await refresh(connection);
  expect(r.status).toBe(200);
  expect(r.json.refresh_token).toEqual(expect.any(String));
  expect(r.json.refresh_token).not.toBe(connection.refreshToken);
});

it('keeps working after signing out', async () => {
  const cookie = await signedIn(EMAIL);
  const connection = await connect(cookie);
  expect((await post('/sign-out', {}, cookie)).status).toBe(200);
  expect(await count('session')).toBe(0);
  expect((await refresh(connection)).status).toBe(200);
});

/* What /connect does after the sign-in: it asks again, with the request that is in its own address. */
const REQUEST = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'resource', 'code_challenge', 'code_challenge_method'];
async function startsAgainAfter(signInAgain) {
  const clientId = await newClient();
  const { location, verifier } = await authorize(undefined, clientId);
  const cookie = await signInAgain();
  const again = await open(
    cookie,
    REQUEST.map(name => [name, location.searchParams.get(name)]),
  );
  expect(again.pathname).toBe('/connect');
  const r = await redeem(clientId, await answer(cookie, again, true), verifier);
  expect(r.status).toBe(200);
  expect(r.json).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String) });
}

it('starts again after signing in with a password', async () => {
  await signedIn(EMAIL);
  await startsAgainAfter(async () => (await signIn()).cookie);
});

it('starts again after signing in with a code', async () => {
  const before = await signedIn(EMAIL);
  const key = keyIn((await post('/two-factor/enable', { password: PASSWORD }, before)).json.totpURI);
  expect((await post('/two-factor/verify-totp', { code: await totp(key) }, before)).status).toBe(200);
  await startsAgainAfter(async () => {
    const asked = await signIn();
    expect(asked.json.twoFactorRedirect).toBe(true);
    return (await post('/two-factor/verify-totp', { code: await totp(key) }, asked.cookie)).cookie;
  });
});

it('starts again after signing in with Google', async () => {
  await startsAgainAfter(async () => (await googleSignIn({ email: EMAIL })).cookie);
});

it('returns access_denied when someone says no', async () => {
  const cookie = await signedIn(EMAIL);
  const { location } = await authorize(cookie, await newClient());
  const back = await answer(cookie, location, false);
  expect(back.origin + back.pathname).toBe(CLAUDE);
  expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: 'access_denied', state: 'state-1' });
  expect(back.searchParams.has('code')).toBe(false);
  expect(await count('oauth_consent')).toBe(0);
});

it('has no way around the registration rules', async () => {
  const cookie = await signedIn(EMAIL);
  for (const path of UNUSED_PATHS) {
    expect((await api(`/api/auth${path}`, { cookie })).status, `GET ${path}`).toBe(404);
    expect((await post(path, {}, cookie)).status, `POST ${path}`).toBe(404);
  }
});
