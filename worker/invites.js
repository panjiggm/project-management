import { and, eq, gt, sql } from 'drizzle-orm';
import { inviteEmail as template } from './email/templates.js';
import { sendEmail } from './email/send.js';
import { inviteEmail, member } from './db/schema.js';

const DAY = 24 * 60 * 60 * 1000;
export const INVITE_LASTS = 7 * DAY;
const PER_DAY = 50;

/* When the last email for an invitation was sent. */
export const sentAt = m => (m.inviteExpiresAt ?? 0) - INVITE_LASTS;

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_' })[c] ?? '');
export const hashToken = async token => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

/* The token only goes into the link. The database keeps a hash, which can't be turned back into it. */
export async function newInvite(now = Date.now()) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: await hashToken(token), expiresAt: now + INVITE_LASTS };
}
export const inviteUrl = (env, token) => `${env.APP_URL}/invite/${token}`;

/* Gives an invited person a new link. The one from before stops working. */
export async function renewInvite(ctx, id) {
  const { token, hash, expiresAt } = await newInvite(ctx.now);
  ctx.write(ctx.db.update(member).set({ inviteTokenHash: hash, inviteExpiresAt: expiresAt }).where(eq(member.id, id)));
  ctx.changed('people', ctx.membership.id);
  return token;
}

/* Whether this many more emails still fit in what a workspace, and a person in all their workspaces, may send in a day. */
export async function mayEmail({ db, membership, now }, more) {
  const sent = where =>
    db
      .select({ n: sql`count(*)` })
      .from(inviteEmail)
      .where(and(where, gt(inviteEmail.createdAt, now - DAY)));
  const counts = await db.batch([sent(eq(inviteEmail.workspaceId, membership.id)), sent(eq(inviteEmail.userId, membership.userId))]);
  return counts.every(([{ n }]) => n + more <= PER_DAY);
}

/* Emails the link once everything is saved. Addresses that fail go back to the browser, which can offer to copy the link. */
export function mailInvite(ctx, { name, email, inviter, token }) {
  const { id: workspaceId, userId } = ctx.membership;
  ctx.write(ctx.db.insert(inviteEmail).values({ id: crypto.randomUUID(), workspaceId, userId, createdAt: ctx.now }));
  ctx.after(async () => {
    const mail = template({ name, inviter, workspace: ctx.membership.name, url: inviteUrl(ctx.env, token) });
    try {
      // Counted again now that these are in it, because the same person may be sending from another workspace right now.
      ctx.fits ??= mayEmail(ctx, 0);
      if (!(await ctx.fits)) throw new Error('Too many invitations in a day');
      await sendEmail(ctx.env, { to: email, ...mail });
    } catch (err) {
      ctx.unsent = [...(ctx.unsent ?? []), email];
      ctx.reply({ unsent: ctx.unsent });
      throw err;
    }
  });
}
