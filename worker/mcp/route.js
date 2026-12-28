import { requireMcpAuth } from '@better-auth/mcp';
import { createMcpHandler, readRequestBody } from '@modelcontextprotocol/server';
import { createAuth } from '../auth.js';
import { isConnected, mcpUrl, SCOPE } from '../oauth.js';
import { makeServer } from './server.js';

const MAX_BODY = 1_000_000;
const INVALID_REQUEST = -32600;

/* A refusal in the format of the protocol, like the ones from requireMcpAuth and the SDK. */
const refuse = (status, message, headers, code = -32000) => Response.json({ jsonrpc: '2.0', error: { code, message }, id: null }, { status, headers });

/* The answer that requireMcpAuth gives to a wrong token. It makes Claude offer to connect again. */
function askToConnect(env) {
  const metadata = `${env.APP_URL}/.well-known/oauth-protected-resource/api/mcp`;
  return refuse(401, 'invalid access token', {
    'WWW-Authenticate': `Bearer error="invalid_token", error_description="invalid access token", resource_metadata="${metadata}", scope="${SCOPE}"`,
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
  });
}

/* Whether the body holds a list of messages. Reads a copy, so the SDK still answers a body that is too large or not JSON. */
async function isList(request) {
  try {
    return Array.isArray(JSON.parse((await readRequestBody(request.clone(), MAX_BODY)).text));
  } catch {
    return false;
  }
}

async function serve(env, userId, request) {
  let failure;
  const handler = createMcpHandler(() => makeServer({ env, userId }), {
    legacy: 'stateless',
    maxRequestBodySize: MAX_BODY,
    onerror: err => (failure = err),
  });
  const response = await handler.fetch(request);
  // The SDK also reports ordinary mistakes in a request, so the status decides. The message can quote the request.
  if (response.status >= 500) console.error('MCP request failed', failure?.name);
  return response;
}

/* Where Claude talks to the app. Only the token counts here, never a cookie, so it doesn't matter which site a request is from. */
export function answerMcp({ env, req }) {
  if (req.method !== 'POST') return refuse(405, 'Method not allowed.', { Allow: 'POST' });
  const answer = async (request, { sub: userId, azp: clientId, iat: issuedAt }) => {
    if (!(await isConnected(env, { userId, clientId, issuedAt }))) return askToConnect(env);
    if (!(await env.MCP_LIMIT.limit({ key: userId })).success) return refuse(429, 'Too many requests. Try again in a minute.', { 'Retry-After': '60' });
    // The SDK would run up to 100 messages from a list, and the limit counts requests. The protocol dropped lists in 2025.
    if (await isList(request)) return refuse(400, 'Send one message at a time.', {}, INVALID_REQUEST);
    return serve(env, userId, request);
  };
  return requireMcpAuth(createAuth(env), answer, { resource: mcpUrl(env), requiredScopes: [SCOPE] })(req.raw);
}
