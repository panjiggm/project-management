import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getDb, schema } from './db/index.js';

/* Built per request, because bindings and secrets only exist inside one. */
export const createAuth = env =>
  betterAuth({
    appName: 'Gr8r Studio',
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(env), { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true, requireEmailVerification: true, minPasswordLength: 10 },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
  });
