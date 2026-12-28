import { NOT_INVITED } from '../shared/signup.js';
import { APIError } from 'better-auth/api';
import { and, eq, gt, isNull, ne, notInArray } from 'drizzle-orm';
import { account, user } from './db/auth-schema.ts';
import { getDb } from './db/index.js';
import { member, workspace } from './db/schema.js';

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
    .innerJoin(workspace, eq(workspace.id, member.workspaceId))
    .where(and(eq(member.email, email), eq(member.status, 'invited'), gt(member.inviteExpiresAt, Date.now()), isNull(workspace.deletedAt)))
    .limit(1);
  return invites.length > 0;
}

export async function assertSignupAllowed(env, email) {
  if (await isSignupAllowed(env, email)) return;
  throw new APIError('FORBIDDEN', {
    code: 'SIGNUP_NOT_ALLOWED',
    message: NOT_INVITED,
  });
}

/* Signing up again before verifying starts over. Otherwise someone could register another person's email first,
   and that person's click on the link would activate the stranger's password. Accounts from Google are left alone. */
export async function dropPendingSignup(env, rawEmail) {
  const db = getDb(env);
  const linkedElsewhere = db.select({ id: account.userId }).from(account).where(ne(account.providerId, 'credential'));
  await db.delete(user).where(and(eq(user.email, normalizeEmail(rawEmail)), eq(user.emailVerified, false), notInArray(user.id, linkedElsewhere)));
}
