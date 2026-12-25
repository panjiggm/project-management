import { drizzle } from 'drizzle-orm/d1';
import * as authSchema from './auth-schema.ts';
import * as appSchema from './schema.js';

export const schema = { ...authSchema, ...appSchema };
export const getDb = env => drizzle(env.DB, { schema });
