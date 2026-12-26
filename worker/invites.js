import { eq } from 'drizzle-orm';
import { inviteEmail } from './email/templates.js';
import { sendEmail } from './email/send.js';
import { member } from './db/schema.js';

const DAY = 24 * 60 * 60 * 1000;
export const INVITE_LASTS = 7 * DAY;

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

/* Emails the link once everything is saved. Addresses that fail go back to the browser, which can offer to copy the link. */
export function mailInvite(ctx, { name, email, inviter, token }) {
  ctx.after(async () => {
    const mail = inviteEmail({ name, inviter, workspace: ctx.membership.name, url: inviteUrl(ctx.env, token) });
    try {
      await sendEmail(ctx.env, { to: email, ...mail });
    } catch (err) {
      ctx.unsent = [...(ctx.unsent ?? []), email];
      ctx.reply({ unsent: ctx.unsent });
      throw err;
    }
  });
}
