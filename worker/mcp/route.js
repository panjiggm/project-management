import { requireMcpAuth } from '@better-auth/mcp';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createAuth } from '../auth.js';
import { isConnected, mcpUrl, SCOPE } from '../oauth.js';
import { makeServer } from './server.js';

/* A refusal in the format of the protocol, like the ones from requireMcpAuth and the SDK. */
const refuse = (status, message, headers) => Response.json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }, { status, headers });

/* The answer that requireMcpAuth gives to a wrong token. It makes Claude offer to connect again. */
function askToConnect(env) {
  const metadata = `${env.APP_URL}/.well-known/oauth-protected-resource/api/mcp`;
  return refuse(401, 'invalid access token', {
    'WWW-Authenticate': `Bearer error="invalid_token", error_description="invalid access token", resource_metadata="${metadata}", scope="${SCOPE}"`,
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
  });
}

/* Where Claude talks to the app. Only the token counts here, never a cookie, so it doesn't matter which site a request is from. */
export function answerMcp({ env, req }) {
  if (req.method !== 'POST') return refuse(405, 'Method not allowed.', { Allow: 'POST' });
  const answer = async (request, { sub: userId, azp: clientId, iat: issuedAt }) => {
    if (!(await isConnected(env, { userId, clientId, issuedAt }))) return askToConnect(env);
    if (!(await env.MCP_LIMIT.limit({ key: userId })).success) return refuse(429, 'Too many requests. Try again in a minute.', { 'Retry-After': '60' });
    // Errors of the SDK itself aren't logged, because their messages can quote the request.
    return createMcpHandler(() => makeServer({ env, userId }), { legacy: 'stateless', maxRequestBodySize: 1_000_000 }).fetch(request);
  };
  return requireMcpAuth(createAuth(env), answer, { resource: mcpUrl(env), requiredScopes: [SCOPE] })(req.raw);
}
