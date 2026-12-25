import { APIError } from 'better-auth/api';
import { and, eq, gt } from 'drizzle-orm';
import { getDb } from './db/index.js';
import { member } from './db/schema.js';

export const normalizeEmail = email =>
  String(email ?? '')
    .trim()
    .toLowerCase();

/* Anything other than SIGNUP_MODE "open" keeps sign-up closed, so a typo can't open it. */
export async function isSignupAllowed(env, rawEmail) {
  if (env.SIGNUP_MODE === 'open') return true;
  const email = normalizeEmail(rawEmail);
  if (!email) return false;
  if ((env.SIGNUP_ALLOWLIST ?? '').split(',').map(normalizeEmail).includes(email)) return true;
  const invites = await getDb(env)
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.email, email), eq(member.status, 'invited'), gt(member.inviteExpiresAt, Date.now())))
    .limit(1);
  return invites.length > 0;
}

export async function assertSignupAllowed(env, email) {
  if (await isSignupAllowed(env, email)) return;
  throw new APIError('FORBIDDEN', {
    code: 'SIGNUP_NOT_ALLOWED',
    message: "This email hasn't been invited yet. Ask your workspace admin for an invitation.",
  });
}
