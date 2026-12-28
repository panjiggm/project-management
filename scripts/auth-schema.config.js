/* Only for "npm run db:generate": lets the Better Auth CLI read the options without a Worker running. */
import { createAuth } from '../worker/auth.js';

export const auth = createAuth({ APP_URL: 'http://localhost:5173', BETTER_AUTH_SECRET: 'not-used-when-generating-the-schema', DB: {} });
