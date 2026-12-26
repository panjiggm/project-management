import { env } from 'cloudflare:workers';
import { api } from './helpers.js';

export const bytes = text => new TextEncoder().encode(text);

/* Uploads a file the way the browser does. "size" and "body" can differ from the content, to imitate a broken connection. */
export async function upload(ws, { id = crypto.randomUUID(), project, task, name = 'plan.pdf', content = 'hello', size, body, headers }) {
  const data = typeof content === 'string' ? bytes(content) : content;
  const query = new URLSearchParams({ project, name, ...(task && { task }) });
  const length = size === undefined ? data.byteLength : size;
  const r = await api(`/api/w/${ws.slug}/files/${id}/content?${query}`, {
    method: 'PUT',
    cookie: ws.cookie,
    rawBody: body ?? data,
    headers: { ...(length !== null && { 'content-length': String(length) }), ...headers },
  });
  return { ...r, id };
}
export const download = (ws, id, { query = '', headers } = {}) => api(`/api/w/${ws.slug}/files/${id}/content${query}`, { cookie: ws.cookie, headers });
export const fileRow = id => env.DB.prepare('select * from file where id = ?').bind(id).first();
export const stored = async (ws, id) => Boolean(await env.FILES.head(`${ws.id}/${id}`));
