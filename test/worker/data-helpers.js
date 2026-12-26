import { env } from 'cloudflare:workers';
import { getDb } from '../../worker/db/index.js';
import { comment, member, notification, project, projectMember, task } from '../../worker/db/schema.js';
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

/* Sends a command the way the browser does. Also returns the payload, so a test can send the same one again. */
export async function cmd(ws, type, payload, id = crypto.randomUUID()) {
  const { status, json } = await api(`/api/w/${ws.slug}/commands`, { method: 'POST', cookie: ws.cookie, body: { id, type, payload } });
  return { status, json, payload };
}
export const aProject = (ws, values = {}) => ({
  id: crypto.randomUUID(),
  name: 'Website Redesign',
  desc: '',
  icon: 'globe',
  color: 'blue',
  lead: ws.memberId,
  start: '2026-12-26',
  due: '2027-01-25',
  template: 'blank',
  ...values,
});
/* Every row of every app table, to prove that nothing changed. */
export async function everything() {
  const { results } = await env.DB.prepare(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_cf_%' and name not in ('d1_migrations', 'session', 'rate_limit', 'verification')",
  ).all();
  const rows = await env.DB.batch(results.map(t => env.DB.prepare(`select * from "${t.name}"`)));
  return Object.fromEntries(results.map((t, i) => [t.name, rows[i].results]));
}

export const aTask = (project, values = {}) => ({ id: crypto.randomUUID(), project, title: 'A task', ...values });
/* A workspace with one project (WR), and then one with a task in it (WR-1). */
export async function withProject() {
  const ws = await workspaceFor('budi@mail.com');
  const p = aProject(ws);
  await cmd(ws, 'project.create', p);
  return { ws, project: p.id };
}
export async function withTask(values) {
  const { ws, project } = await withProject();
  const t = aTask(project, values);
  const r = await cmd(ws, 'task.create', t);
  if (r.status !== 200) throw new Error(JSON.stringify(r.json));
  return { ws, project, task: t.id };
}
export const readTask = async (ws, id) => (await bootstrap(ws)).json.tasks.find(t => t.id === id);
/* Someone else in the same workspace, put straight into the database. The result works like the one of workspaceFor(). */
export async function memberOf(ws, email, role = 'member', name = 'Sari Dewi') {
  const cookie = await signedIn(email);
  const memberId = crypto.randomUUID();
  const { user } = (await api('/api/me', { cookie })).json;
  await getDb(env).insert(member).values({ id: memberId, workspaceId: ws.id, userId: user.id, email, name, role, status: 'active' });
  return { ...ws, cookie, memberId, email, role };
}
/* Gives someone a permission in a project, straight in the database. */
export const letIn = (who, projectId, perm) => getDb(env).insert(projectMember).values({ projectId, memberId: who.memberId, workspaceId: who.id, perm });
/* A comment and a notification, put straight into the database. */
export async function insertComment(who, taskId, values = {}) {
  const id = crypto.randomUUID();
  await getDb(env)
    .insert(comment)
    .values({ id, workspaceId: who.id, taskId, authorId: who.memberId, body: 'Looks good', createdAt: ++n, ...values });
  return id;
}
export async function insertNotification(who, values = {}) {
  const id = crypto.randomUUID();
  await getDb(env)
    .insert(notification)
    .values({ id, workspaceId: who.id, memberId: who.memberId, type: 'comment', text: 'commented on', createdAt: ++n, ...values });
  return id;
}
/* Budi owns the workspace. Sari is a member and Ani a guest. The project (WR) is open to the workspace and has one task. */
export async function threePeople() {
  const { ws, project: p, task: t } = await withTask();
  const sari = await memberOf(ws, 'sari@mail.com', 'member', 'Sari');
  const ani = await memberOf(ws, 'ani@mail.com', 'guest', 'Ani');
  return { ws, sari, ani, project: p, task: t };
}
export const projectOf = async (who, id) => (await bootstrap(who)).json.projects.find(p => p.id === id);
/* [status, message], for a command that is refused. */
export const refused = async (...args) => {
  const r = await cmd(...args);
  return [r.status, r.json.error?.message];
};
/* What someone hears about after a number. */
export const heard = async (who, since) => (await api(`/api/w/${who.slug}/changes?since=${since}`, { cookie: who.cookie })).json;
