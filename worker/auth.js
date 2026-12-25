import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getDb, schema } from './db/index.js';
import { sendEmail } from './email/send.js';
import { resetEmail, verifyEmail } from './email/templates.js';

/* Built per request, because bindings and secrets only exist inside one. */
export const createAuth = env =>
  betterAuth({
    appName: 'Gr8r Studio',
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env), { provider: 'sqlite', schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: ({ user, url }) => sendEmail(env, { to: user.email, ...resetEmail({ name: user.name, url }) }),
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: ({ user, url }) => sendEmail(env, { to: user.email, ...verifyEmail({ name: user.name, url }) }),
    },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
  });
