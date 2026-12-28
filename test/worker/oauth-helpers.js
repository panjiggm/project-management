import { env } from 'cloudflare:workers';
import { api } from './helpers.js';

export const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = `${env.APP_URL}/api/mcp`;

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_' })[c] ?? '');

/* Introduces an app to the server, the way Claude does before the first sign-in. */
export const register = body =>
  api('/api/auth/oauth2/register', {
    method: 'POST',
    body: {
      client_name: 'Claude',
      redirect_uris: [CLAUDE],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...body,
    },
  });

/* Opens the address where someone is asked for access. Returns where the browser is sent next. */
export async function open(cookie, params) {
  const r = await api(`/api/auth/oauth2/authorize?${new URLSearchParams(params)}`, { cookie });
  return new URL(r.headers.get('location'), env.APP_URL);
}

/* The same for a new request. The verifier is what the app needs later to use the code. */
export async function authorize(cookie, clientId, extra = {}) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const location = await open(cookie, {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CLAUDE,
    scope: 'projects offline_access',
    state: 'state-1',
    resource: RESOURCE,
    code_challenge: base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))),
    code_challenge_method: 'S256',
    ...extra,
  });
  return { location, verifier };
}

/* Presses Allow or Cancel on /connect. Returns where the browser is sent next. */
export async function answer(cookie, location, accept) {
  const r = await api('/api/auth/oauth2/consent', { method: 'POST', cookie, body: { accept, oauth_query: location.search.slice(1) } });
  return new URL(r.json.url);
}

const token = form =>
  api('/api/auth/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    rawBody: new URLSearchParams({ resource: RESOURCE, ...form }).toString(),
  });
export const redeem = (clientId, back, verifier) =>
  token({
    grant_type: 'authorization_code',
    client_id: clientId,
    code: back.searchParams.get('code'),
    redirect_uri: back.origin + back.pathname,
    code_verifier: verifier,
  });
export const refresh = ({ clientId, refreshToken }) => token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken });

/* Everything from introducing the app to its first tokens. With clientId it is an app that the server already knows. */
export async function connect(cookie, { redirect = CLAUDE, clientId } = {}) {
  clientId ??= (await register({ redirect_uris: [redirect] })).json.client_id;
  const { location, verifier } = await authorize(cookie, clientId, { redirect_uri: redirect });
  // Someone who already allowed this app isn't asked again.
  const back = location.pathname === '/connect' ? await answer(cookie, location, true) : location;
  const { json } = await redeem(clientId, back, verifier);
  return { clientId, accessToken: json.access_token, refreshToken: json.refresh_token };
}

/* Sends one message to /api/mcp the way Claude does, from an address that isn't ours. The answer is JSON or a stream with one event. */
export async function send(token, method, params = {}, options = {}) {
  const r = await api('/api/mcp', {
    method: 'POST',
    headers: { origin: 'https://claude.ai', accept: 'application/json, text/event-stream', ...(token && { authorization: `Bearer ${token}` }) },
    body: { jsonrpc: '2.0', id: 1, method, params },
    ...options,
  });
  const event = r.text.split('\n').find(line => line.startsWith('data: {'));
  return { status: r.status, headers: r.headers, message: r.json ?? (event ? JSON.parse(event.slice(6)) : null) };
}

/* Uses a tool. "data" is what it answers, or the message when "error" is true. Options go to api(), such as bindings. */
export async function call(token, tool, args = {}, options) {
  const { status, message } = await send(token, 'tools/call', { name: tool, arguments: args }, options);
  const result = message?.result;
  const text = result?.content[0].text;
  const error = !result || result.isError === true;
  return { status, error, data: error ? (text ?? message?.error?.message) : JSON.parse(text) };
}

/* Someone with Claude connected. ask() uses a tool in the workspace of "who" and expects an answer, no() a refusal. */
export async function withClaude(who) {
  const { accessToken } = await connect(who.cookie);
  const use = (tool, args) => call(accessToken, tool, { workspace: who.slug, ...args });
  const ask = async (tool, args) => {
    const { error, data } = await use(tool, args);
    if (error) throw new Error(`${tool}: ${data}`);
    return data;
  };
  const no = async (tool, args) => {
    const { error, data } = await use(tool, args);
    if (!error) throw new Error(`${tool} answered: ${JSON.stringify(data)}`);
    return data;
  };
  const find = async args => (await ask('search_tasks', args)).tasks.map(t => t.key).sort();
  return { ...who, accessToken, ask, no, find };
}
