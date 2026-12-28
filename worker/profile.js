import { eq } from 'drizzle-orm';
import { saveChange } from './commands/engine.js';
import { getDb } from './db/index.js';
import { user } from './db/auth-schema.ts';
import { member } from './db/schema.js';
import { membershipsOf } from './memberships.js';

/* Every workspace shows a person's name and photo to other people, so each one gets it as a change of its own.
   values: what to save on their place in the workspace. */
export const tellWorkspaces = async (env, userId, values) =>
  Promise.all(
    (await membershipsOf(env, userId)).map(({ id: workspaceId, memberId }) =>
      saveChange(env, { workspaceId, memberId }, async ctx => {
        if (values) ctx.write(ctx.db.update(member).set(values).where(eq(member.id, memberId)));
        ctx.changed('people', workspaceId);
      }),
    ),
  );

/* The one place where Google keeps photos. public/_headers allows pictures from there and nowhere else. */
const PHOTOS = 'https://lh3.googleusercontent.com/';
export const googlePhoto = picture => (typeof picture === 'string' && picture.startsWith(PHOTOS) ? picture : null);

/* Someone without a photo at Google has null, which also takes away an older one. */
export async function savePhoto(env, userId, image) {
  const db = getDb(env);
  const [now] = await db.select({ image: user.image }).from(user).where(eq(user.id, userId));
  if (!now || now.image === image) return;
  await db.update(user).set({ image }).where(eq(user.id, userId));
  await tellWorkspaces(env, userId);
}
