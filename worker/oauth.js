import { mcp } from '@better-auth/mcp';
import { jwt } from 'better-auth/plugins/jwt';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from './db/index.js';

/* Lets apps such as Claude act for someone, after that person has signed in here and allowed it. */
export const SCOPE = 'projects';
export const mcpUrl = env => `${env.APP_URL}/api/mcp`;

export const oauthPlugins = env => [
  jwt({ disableSettingJwtHeader: true }),
  mcp({
    loginPage: '/connect',
    consentPage: '/connect',
    resource: mcpUrl(env),
    scopes: [SCOPE, 'offline_access'],
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationDefaultApplicationType: 'infer',
    // createAuth runs for every request, and without this each of them would ask D1 for the resource first.
    resourceSeedScope: 'process',
    // Everyone who uses Claude on the web arrives from the same few addresses.
    rateLimit: { register: { window: 60, max: 30 }, token: { window: 60, max: 120 } },
  }),
];

/* Nothing in the app needs these. Creating or updating a client there would also skip the check on where it sends people. */
export const UNUSED_PATHS = [
  '/token',
  '/oauth2/create-client',
  '/oauth2/get-client',
  '/oauth2/get-clients',
  '/oauth2/update-client',
  '/oauth2/delete-client',
  '/oauth2/client/rotate-secret',
  '/oauth2/client/rotate-keys',
  '/oauth2/public-client-prelogin',
  '/oauth2/get-consent',
  '/oauth2/get-consents',
  '/oauth2/update-consent',
  '/oauth2/delete-consent',
  '/oauth2/introspect',
  '/oauth2/userinfo',
  '/oauth2/end-session',
  '/oauth2/end-session/confirm',
];

/* Codes only go to Claude, or to an app on the person's own computer, which may pick any port. Anyone can register, so
   without this a stranger's site could ask for access under a trusted name. */
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const THIS_COMPUTER = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/;
export const allowedRedirect = uri => typeof uri === 'string' && (uri === CLAUDE || THIS_COMPUTER.test(uri));

/* The server would send a request to these: one when someone signs out, the other to fetch the app's keys. Anyone can
   register, so a stranger would decide what it calls. */
const CALLED = ['backchannel_logout_uri', 'jwks_uri'];
export const namesAddressToCall = body => CALLED.some(field => field in body);

/* Whether this person still allows this app. A token stays valid for an hour, so without asking this an app that was
   disconnected could go on until then. Callers also pass "issuedAt", in seconds, which nothing here uses yet. */
export async function isConnected(env, { userId, clientId }) {
  const { oauthConsent } = schema;
  const found = await getDb(env)
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)))
    .limit(1);
  return found.length > 0;
}
