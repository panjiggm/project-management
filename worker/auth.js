import { APP_NAME } from '../shared/app-name.js';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { getDb, schema } from './db/index.js';
import { sendEmail } from './email/send.js';
import { resetEmail, verifyEmail } from './email/templates.js';
import { assertSignupAllowed, dropPendingSignup } from './signup.js';

const PASSWORD = { min: 10, max: 128 };

/* Better Auth passes whole errors as extra arguments, and a failed query carries tokens and emails. Log the message only. */
const log = (level, message) => (console[level] ?? console.log)(`Auth: ${String(message).split('\nparams:')[0]}`);

/* Built per request, because bindings and secrets only exist inside one. */
export function createAuth(env) {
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
      sendResetPassword: ({ user, url }) => sendEmail(env, { to: user.email, ...resetEmail({ name: user.name, url }) }),
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: ({ user, url }) => sendEmail(env, { to: user.email, ...verifyEmail({ name: user.name, url }) }),
    },
    // Covers every way an account can appear, including Google.
    databaseHooks: { user: { create: { before: user => assertSignupAllowed(env, user.email) } } },
    // Better Auth turns a refusal from the hook above into a fake success on this route, so check here too.
    hooks: {
      before: createAuthMiddleware(async ctx => {
        if (ctx.path !== '/sign-up/email') return;
        const { email, name, password } = ctx.body ?? {};
        await assertSignupAllowed(env, email);
        const valid = typeof name === 'string' && password?.length >= PASSWORD.min && password.length <= PASSWORD.max;
        if (valid) await dropPendingSignup(env, email);
      }),
    },
    // Better Auth only turns this on by itself when NODE_ENV is "production", which Workers don't set.
    rateLimit: { enabled: true },
    // Unexpected errors go to onError in http.js, which hides details from both the person and the log.
    onAPIError: { throw: true },
    logger: { log },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
  });
}
