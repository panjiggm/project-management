import { mcp } from '@better-auth/mcp';
import { jwt } from 'better-auth/plugins/jwt';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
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

/* Codes only go to Claude, to Grok Bot, or to an app on the person's own computer, which may pick any port. Anyone can
   register, so without this a stranger's site could ask for access under a trusted name. */
const ON_THE_WEB = [
  'https://claude.ai/api/mcp/auth_callback',
  // Grok Bot, which may register several at once: https://cursor.com/oauth/mcp-client.json
  'https://www.cursor.com/agents/mcp/oauth/callback',
  'https://www.cursor.com/bot/mcp/oauth/callback',
  'https://grok.com/connectors-oauth-exchange-code/',
];
const THIS_COMPUTER = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/;
export const allowedRedirect = uri => typeof uri === 'string' && (ON_THE_WEB.includes(uri) || THIS_COMPUTER.test(uri));

/* The server would send a request to these: one when someone signs out, the other to fetch the app's keys. Anyone can
   register, so a stranger would decide what it calls. */
const CALLED = ['backchannel_logout_uri', 'jwks_uri'];
export const namesAddressToCall = body => CALLED.some(field => field in body);

/* Anyone can register an app, sign up or start to sign in with Google, and what they send is stored. The database has a hard
   maximum, and once it is full nobody can save anything. In bytes, because that is what fills it. Claude and our own
   sign-in page need a few hundred at most. */
const MAX_BODY = 4000;
export const isTooLarge = body => new TextEncoder().encode(JSON.stringify(body)).length > MAX_BODY;

/* Whether this person still allows this app. A token stays valid for an hour, so without asking this an app that was
   disconnected could go on until then. A token from before the permission belongs to an earlier connection, and connecting
   again must not bring it back. "issuedAt" is in whole seconds. */
export async function isConnected(env, { userId, clientId, issuedAt }) {
  const { oauthConsent } = schema;
  const found = await getDb(env)
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId), lt(oauthConsent.createdAt, new Date((issuedAt + 1) * 1000))))
    .limit(1);
  return found.length > 0;
}

/* The apps that someone allowed, newest first. The app chose its own name. "host" is an address it registered, and
   allowedRedirect limits those. One on the person's own computer goes first: otherwise a program there could also register
   Claude's address and look like Claude on the web. */
export async function connectionsOf(env, userId) {
  const { oauthClient, oauthConsent } = schema;
  const rows = await getDb(env)
    .select({ id: oauthConsent.id, name: oauthClient.name, redirectUris: oauthClient.redirectUris, createdAt: oauthConsent.createdAt })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt));
  return rows.map(({ id, name, redirectUris, createdAt }) => {
    // Better Auth stores the list as text inside the JSON column.
    const uris = JSON.parse(redirectUris);
    const { host } = new URL(uris.find(uri => THIS_COMPUTER.test(uri)) ?? uris[0]);
    return { id, name: name ?? host, host, connectedAt: createdAt.getTime() };
  });
}

/* Ends one connection, or all of them without consentId. Codes that weren't used yet go too: one of those would still give
   a refresh token, and that would work again as soon as the person connects the same app. */
export async function disconnect(env, userId, consentId) {
  const { oauthAccessToken, oauthConsent, oauthRefreshToken, verification } = schema;
  const db = getDb(env);
  const clients = db
    .select({ id: oauthConsent.clientId })
    .from(oauthConsent)
    .where(and(eq(oauthConsent.id, consentId), eq(oauthConsent.userId, userId)));
  const ended = (owner, client) => and(eq(owner, userId), consentId === undefined ? undefined : inArray(client, clients));
  // This table also holds values that aren't JSON.
  const inCode = path => sql`case when json_valid(${verification.value}) then json_extract(${verification.value}, ${path}) end`;
  await db.batch([
    db.delete(oauthAccessToken).where(ended(oauthAccessToken.userId, oauthAccessToken.clientId)),
    db.delete(oauthRefreshToken).where(ended(oauthRefreshToken.userId, oauthRefreshToken.clientId)),
    db.delete(verification).where(and(eq(inCode('$.type'), 'authorization_code'), ended(inCode('$.userId'), inCode('$.query.client_id')))),
    // Last, because the others look up the app here.
    db.delete(oauthConsent).where(ended(oauthConsent.userId, oauthConsent.clientId)),
  ]);
}
