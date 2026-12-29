import { APP_NAME } from '../shared/app-name.js';
import { LIMITS } from '../shared/limits.js';
import { passwordProblem } from '../shared/password.js';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { getDb, schema } from './db/index.js';
import { sendEmail } from './email/send.js';
import { disconnectSession } from './live.js';
import { resetEmail, verifyEmail } from './email/templates.js';
import { allowedRedirect, disconnect, isTooLarge, namesAddressToCall, oauthPlugins, UNUSED_PATHS } from './oauth.js';
import { googlePhoto, savePhoto } from './profile.js';
import { assertSignupAllowed, dropPendingSignup } from './signup.js';

const PASSWORD = { min: 10, max: 128 };
const DAY = 24 * 60 * 60;
/* The routes that set a password, with the field that holds it. */
const NEW_PASSWORD = { '/sign-up/email': 'password', '/reset-password': 'newPassword', '/change-password': 'newPassword' };

/* Better Auth passes whole errors as extra arguments, and a failed query carries tokens and emails. Log the message only. */
const log = (level, message) => (console[level] ?? console.log)(`Auth: ${String(message).split('\nparams:')[0]}`);

/* Google stays off until both credentials are set. */
export const socialProviders = ({ GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret }) =>
  clientId && clientSecret ? { google: { clientId, clientSecret } } : {};

/* Built per request, because bindings and secrets only exist inside one. */
export function createAuth(env) {
  // What Google says about the photo of whoever is signing in with this request. Stays undefined for every other way in.
  let photo;
  // A new password also ends the access of every app. It is already saved by then, so a failure waits here until the answer
  // is ready. Throwing at once would lose the cookie of the new session.
  let stillConnected = false;
  const endConnections = userId =>
    disconnect(env, userId).catch(err => {
      stillConnected = true;
      log('error', `connections not ended: ${err.message}`);
    });
  const { google } = socialProviders(env);
  // Without this, Better Auth would sign with a default secret that anyone can look up.
  if (!(env.BETTER_AUTH_SECRET?.length >= 32)) throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
  return betterAuth({
    appName: APP_NAME,
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env), { provider: 'sqlite', schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD.min,
      maxPasswordLength: PASSWORD.max,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: ({ user }) => endConnections(user.id),
      sendResetPassword: ({ user, url }) => sendEmail(env, { to: user.email, ...resetEmail({ name: user.name, url }) }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      // Someone else may have signed up again with this email, and the link would activate their password.
      // Asking for the password here makes the owner notice at once.
      autoSignInAfterVerification: false,
      expiresIn: DAY,
      sendVerificationEmail: ({ user, url }) => sendEmail(env, { to: user.email, ...verifyEmail({ name: user.name, url }) }),
    },
    session: { expiresIn: 30 * DAY },
    // Codes come from an authenticator app only. The plugin encrypts the keys and locks someone out for 15 minutes after ten wrong codes.
    plugins: [twoFactor({ issuer: APP_NAME }), ...oauthPlugins(env)],
    // Codes by email, showing the key again after setup, adding Google from inside an account and changing a profile here (/api/me does that): the app uses none of them.
    disabledPaths: ['/link-social', '/update-user', '/two-factor/send-otp', '/two-factor/verify-otp', '/two-factor/get-totp-uri', ...UNUSED_PATHS],
    socialProviders: google ? { google: { ...google, mapProfileToUser: ({ picture }) => ({ image: (photo = googlePhoto(picture)) }) } } : {},
    // An unproven address from Google could belong to someone else, such as a person on the allow list.
    user: {
      validateUserInfo: ({ user, source }) => {
        if (source.method === 'oauth' && !user.emailVerified) return { error: 'EMAIL_NOT_VERIFIED', errorDescription: 'Verify your email with Google first.' };
      },
    },
    databaseHooks: {
      // Covers every way an account can appear, including Google.
      user: { create: { before: user => assertSignupAllowed(env, user.email) } },
      // Signing out, here or everywhere else, and a new password. Ending one session goes through routes/me.js.
      session: {
        // Better Auth can take over a changed photo by itself, but then it takes the name too, which people choose here.
        create: {
          after: async ({ userId }) => {
            if (photo !== undefined) await savePhoto(env, userId, photo).catch(err => log('error', `photo not saved: ${err.message}`));
          },
        },
        delete: { after: async ended => disconnectSession(env, ended) },
      },
      // Changing the password also makes a new session. When that fails the password stays, so this can't wait for the answer.
      // Signing in with Google updates an account too, and a reset doesn't say here whose it is.
      account: {
        update: {
          after: async ({ userId }, ctx) => {
            if (ctx?.path === '/change-password') await endConnections(userId);
          },
        },
      },
    },
    // Better Auth turns a refusal from the hook above into a fake success on this route, so check here too.
    hooks: {
      before: createAuthMiddleware(async ctx => {
        const { email, name, trustDevice, [NEW_PASSWORD[ctx.path]]: password } = ctx.body ?? {};
        // It would skip the code on that device for 30 days, and nothing in the app shows or ends that.
        if (trustDevice) throw new APIError('BAD_REQUEST', { code: 'NOT_AVAILABLE', message: 'Every sign-in needs a code.' });
        // Otherwise they'd hear that their password is wrong, while they have none.
        if (ctx.path === '/two-factor/enable') {
          const found = await getSessionFromCtx(ctx);
          if (found && !(await ctx.context.internalAdapter.findCredentialAccount(found.user.id))?.password)
            throw new APIError('BAD_REQUEST', { code: 'CREDENTIAL_ACCOUNT_NOT_FOUND', message: 'This account has no password.' });
        }
        if (ctx.path === '/oauth2/register') {
          const uris = ctx.body?.redirect_uris;
          if (!Array.isArray(uris) || !uris.length || !uris.every(allowedRedirect))
            throw new APIError('BAD_REQUEST', {
              error: 'invalid_redirect_uri',
              error_description: 'This server only connects Claude, Grok Bot and apps on your own computer.',
            });
          if (namesAddressToCall(ctx.body))
            throw new APIError('BAD_REQUEST', {
              error: 'invalid_client_metadata',
              error_description: "This server doesn't call addresses that an app chooses.",
            });
          if (isTooLarge(ctx.body))
            throw new APIError('BAD_REQUEST', {
              error: 'invalid_client_metadata',
              error_description: 'This registration is too large.',
            });
        }
        const signingUp = ctx.path === '/sign-up/email';
        // The whole body, because several of its fields are stored before anyone has signed in.
        if ((signingUp || ctx.path === '/sign-in/social') && isTooLarge(ctx.body))
          throw new APIError('BAD_REQUEST', { code: 'TOO_LARGE', message: 'This request is too large.' });
        // The same as in the profile.
        if (signingUp && name?.length > LIMITS.name)
          throw new APIError('BAD_REQUEST', { code: 'NAME_TOO_LONG', message: `Use at most ${LIMITS.name} characters for your name.` });
        if (signingUp) await assertSignupAllowed(env, email);
        if (typeof password !== 'string') return;
        const problem = passwordProblem(password);
        if (problem) throw new APIError('BAD_REQUEST', { code: 'WEAK_PASSWORD', message: problem });
        if (signingUp && typeof name === 'string' && password.length <= PASSWORD.max) await dropPendingSignup(env, email);
      }),
      after: createAuthMiddleware(async () => {
        if (stillConnected)
          throw new APIError('INTERNAL_SERVER_ERROR', {
            code: 'STILL_CONNECTED',
            message: 'Your password is changed, but connected apps still have access. Disconnect them in Settings.',
          });
      }),
    },
    // Better Auth only turns this on by itself when NODE_ENV is "production", which Workers don't set.
    rateLimit: { enabled: true, storage: 'database', customRules: { '/sign-in/email': { window: 60, max: 5 } } },
    // Unexpected errors go to onError in http.js, which hides details from both the person and the log.
    onAPIError: { throw: true },
    logger: { log },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
  });
}
