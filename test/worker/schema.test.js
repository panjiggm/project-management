import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { member, workspace } from '../../worker/db/schema.js';

const ws = { id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8' };

it('fills the workspace defaults', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  const [row] = await db.select().from(workspace);
  expect(row).toMatchObject({ seq: 0, permCreate: true, permGuests: true, deletedAt: null });
  expect(row.createdAt).toBeGreaterThan(Date.now() - 60_000);
});

it('refuses a second workspace with the same slug', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  await expect(db.insert(workspace).values({ ...ws, id: 'w2' })).rejects.toThrow();
});

it('allows an email only once per workspace, and before it has an account', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  const m = { workspaceId: 'w1', email: 'sari@mail.com', name: 'Sari', role: 'member', status: 'invited' };
  await db.insert(member).values({ id: 'm1', ...m });
  await expect(db.insert(member).values({ id: 'm2', ...m })).rejects.toThrow();
});
