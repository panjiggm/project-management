import { env } from 'cloudflare:workers';
import { getDb } from '../../worker/db/index.js';
import { project, projectMember, task } from '../../worker/db/schema.js';
import { api, signedIn } from './helpers.js';

/* Someone with an empty workspace of their own: { cookie, slug, id, memberId }. */
export async function workspaceFor(email) {
  const cookie = await signedIn(email);
  const slug = email.split('@')[0] + '-studio';
  const { json } = await api('/api/workspaces', { method: 'POST', body: { name: 'Studio', slug, color: '#5A67D8' }, cookie });
  return { cookie, ...json.workspace };
}
export const bootstrap = (ws, slug = ws.slug) => api(`/api/w/${slug}/bootstrap`, { cookie: ws.cookie });

/* Rows put straight into the database, for tests about reading. */
let n = 0;
export async function insertProject(ws, values = {}) {
  const id = crypto.randomUUID();
  const row = {
    id,
    workspaceId: ws.id,
    key: `P${++n}`,
    name: 'Website',
    icon: 'globe',
    color: 'blue',
    leadId: ws.memberId,
    start: '2026-12-01',
    due: '2026-12-31',
  };
  const db = getDb(env);
  await db.insert(project).values({ ...row, ...values });
  await db.insert(projectMember).values({ projectId: id, memberId: ws.memberId, workspaceId: ws.id, perm: 'full' });
  return id;
}
export async function insertTask(ws, projectId, values = {}) {
  const id = crypto.randomUUID();
  await getDb(env)
    .insert(task)
    .values({ id, workspaceId: ws.id, projectId, key: `T-${++n}`, title: 'A task', position: n, createdBy: ws.memberId, ...values });
  return id;
}
