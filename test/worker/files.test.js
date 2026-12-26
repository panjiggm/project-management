import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { cleanName, copyName, previewType } from '../../shared/files.js';
import { LIMITS } from '../../shared/limits.js';
import { getDb } from '../../worker/db/index.js';
import { file } from '../../worker/db/schema.js';
import { aProject, aTask, cmd, insertProject, insertTask, letIn, threePeople, withTask, workspaceFor } from './data-helpers.js';
import { bytes, download, fileRow, stored, upload } from './file-helpers.js';
import { api, count } from './helpers.js';

const fileCount = () => count('file');

it('keeps a file and gives it back', async () => {
  const { ws, project, task } = await withTask();
  const content = Uint8Array.from({ length: 5000 }, (_, i) => i % 256);
  const name = "Rencana Q1 (final) — 計画 it's.png";
  const r = await upload(ws, { project, task, name, content });
  expect([r.status, r.json]).toEqual([200, { seq: expect.any(Number) }]);
  expect(await fileRow(r.id)).toMatchObject({ project_id: project, task_id: task, name, size_bytes: 5000, status: 'ready', uploaded_by: ws.memberId });
  const got = await download(ws, r.id);
  expect(got.status).toBe(200);
  expect(got.bytes).toEqual(content);
  expect(got.headers.get('content-type')).toBe('image/png');
  expect(got.headers.get('content-length')).toBe('5000');
  const [kind, encoded] = got.headers.get('content-disposition').split("; filename*=UTF-8''");
  expect(kind).toBe('inline');
  expect(encoded).toMatch(/^[\w.%~-]+$/);
  expect(decodeURIComponent(encoded)).toBe(name);
  expect((await download(ws, r.id, { query: '?download' })).headers.get('content-disposition')).toMatch(/^attachment;/);
  const { results } = await env.DB.prepare("select verb, extra, task_id from activity where verb = 'uploaded'").all();
  expect(results).toEqual([{ verb: 'uploaded', extra: name, task_id: task }]);
});

it('keeps an empty file too', async () => {
  const { ws, project } = await withTask();
  const { status, id } = await upload(ws, { project, name: 'empty.txt', content: '' });
  expect(status).toBe(200);
  expect((await download(ws, id)).bytes).toHaveLength(0);
});

it('asks for edit to add a file and view to read it', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  const { id } = await upload(ws, { project, task });
  const access = async who => [(await upload(who, { project })).status, (await download(who, id)).status];
  expect(await access(ws)).toEqual([200, 200]);
  expect(await access(sari)).toEqual([403, 200]); // a member may comment
  expect(await access(ani)).toEqual([404, 404]); // a guest who isn't in it
  await letIn(ani, project, 'edit');
  expect(await access(ani)).toEqual([403, 200]); // a guest comments at most
  await letIn(sari, project, 'edit');
  expect(await access(sari)).toEqual([200, 200]);

  const secret = await insertProject(ws, { access: 'private' });
  const hidden = await upload(ws, { project: secret });
  expect(hidden.status).toBe(200);
  const [a, b] = [await download(sari, hidden.id), await download(sari, crypto.randomUUID())];
  expect([a.status, a.json]).toEqual([404, b.json]);
});

it('refuses ids from somewhere else', async () => {
  const { ws, project, task } = await withTask();
  const other = await workspaceFor('sari@mail.com');
  const theirs = await insertProject(other);
  const theirTask = await insertTask(other, theirs);
  const { id } = await upload(ws, { project, task });
  expect((await upload(ws, { project: theirs })).status).toBe(404);
  expect((await upload(ws, { project, task: theirTask })).status).toBe(404);
  expect((await download(other, id)).status).toBe(404);
  expect((await upload(ws, { project: 'x' })).status).toBe(400);
  expect((await upload(ws, { project, id: 'x' })).status).toBe(400);
  expect((await upload(ws, { project, name: '  ' })).status).toBe(400);
  expect(await fileCount()).toBe(1);
});

it('sends the same file twice without making two', async () => {
  const { ws, sari, project } = await threePeople();
  await letIn(sari, project, 'edit');
  const first = await upload(ws, { project, content: 'one' });
  const again = await upload(ws, { project, content: 'one', id: first.id });
  expect([again.status, again.json]).toEqual([200, first.json]);
  expect((await upload(sari, { project, content: 'two', id: first.id })).status).toBe(409);
  const other = await workspaceFor('dedi@mail.com');
  expect((await upload(other, { project: await insertProject(other), id: first.id })).status).toBe(409);
  expect(await fileCount()).toBe(1);
  expect((await download(ws, first.id)).text).toBe('one');
});

it('finishes a file that broke off', async () => {
  const { ws, project } = await withTask();
  const broken = await upload(ws, { project, content: 'hel', size: 5 });
  expect(broken.status).toBeGreaterThanOrEqual(400);
  expect(await fileRow(broken.id)).toMatchObject({ status: 'pending' });
  expect(await stored(ws, broken.id)).toBe(false);
  expect((await download(ws, broken.id)).status).toBe(404);
  expect((await upload(ws, { project, content: 'hello', id: broken.id })).status).toBe(200);
  expect((await download(ws, broken.id)).text).toBe('hello');
  expect(await fileCount()).toBe(1);
});

it('keeps nothing when access ended during the upload', async () => {
  const { ws, sari, project } = await threePeople();
  await letIn(sari, project, 'edit');
  let step = 0;
  const body = new ReadableStream({
    async pull(c) {
      if (step++ === 0) return c.enqueue(bytes('hel'));
      await cmd(ws, 'project.setPerm', { id: project, member: sari.memberId, perm: 'view' });
      c.enqueue(bytes('lo'));
      c.close();
    },
  });
  const r = await upload(sari, { project, body, size: 5 });
  expect([r.status, r.json.error.code]).toEqual([403, 'FORBIDDEN']);
  expect(await fileRow(r.id)).toBe(null);
  expect(await stored(ws, r.id)).toBe(false);
});

it('refuses a file that is too big, has no size, or does not fit', async () => {
  const { ws, project } = await withTask();
  const big = await upload(ws, { project, size: LIMITS.file + 1 });
  expect([big.status, big.json.error.message]).toEqual([413, 'Files can be up to 50 MB.']);
  expect((await upload(ws, { project, size: 'x' })).status).toBe(411);
  const row = { workspaceId: ws.id, projectId: project, name: 'x', uploadedBy: ws.memberId };
  // Deleted and unfinished files still take space.
  await getDb(env)
    .insert(file)
    .values([
      { ...row, id: crypto.randomUUID(), sizeBytes: LIMITS.workspaceFiles - 10, status: 'ready', deletedAt: 1 },
      { ...row, id: crypto.randomUUID(), sizeBytes: 5, status: 'pending' },
    ]);
  const full = await upload(ws, { project, content: '123456' });
  expect([full.status, full.json.error.message]).toEqual([
    400,
    'This workspace is out of space for files. Deleted files free up space after 7 days, unfinished uploads after a day.',
  ]);
  expect(await fileRow(full.id)).toBe(null);
  expect((await upload(ws, { project, content: '12345' })).status).toBe(200);
});

it('never shows html or svg as a page', async () => {
  const { ws, project } = await withTask();
  const page = '<script>alert(1)</script>';
  for (const name of ['x.html', 'x.svg', 'x.png.htm', 'x', 'x.js']) {
    const { id } = await upload(ws, { project, name, content: page, headers: { 'content-type': 'text/html' } });
    const { headers } = await download(ws, id);
    expect([name, headers.get('content-type'), headers.get('content-disposition').split(';')[0]]).toEqual([name, 'application/octet-stream', 'attachment']);
  }
  const { id } = await upload(ws, { project, name: 'x.PNG', content: page });
  const { headers } = await download(ws, id);
  expect(headers.get('content-type')).toBe('image/png');
  expect(headers.get('x-content-type-options')).toBe('nosniff');
  expect(headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
  const pdf = await upload(ws, { project, name: 'x.pdf' });
  expect((await download(ws, pdf.id)).headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
});

it('checks access again for a cached file', async () => {
  const { ws, sari, project } = await threePeople();
  const { id } = await upload(ws, { project });
  const first = await download(sari, id);
  expect(first.headers.get('cache-control')).toBe('private, no-cache');
  const headers = { 'if-none-match': `W/${first.headers.get('etag')}` };
  const again = await download(sari, id, { headers });
  expect([again.status, again.text]).toEqual([304, '']);
  await cmd(ws, 'project.setAccess', { id: project, access: 'private' });
  expect((await download(sari, id, { headers })).status).toBe(404);
});

it('hides a file together with its task', async () => {
  const { ws, project } = await withTask();
  const t = aTask(project);
  await cmd(ws, 'task.create', t);
  const { id } = await upload(ws, { project, task: t.id });
  await cmd(ws, 'task.delete', { ids: [t.id] });
  const gone = await download(ws, id);
  expect([gone.status, gone.json.error.message]).toEqual([404, 'That file was deleted or you no longer have access to it.']);
  await cmd(ws, 'task.restore', { ids: [t.id] });
  expect((await download(ws, id)).status).toBe(200);
});

it('refuses an upload from another site', async () => {
  const { ws, project } = await withTask();
  expect((await upload(ws, { project, headers: { origin: 'https://evil.test' } })).status).toBe(403);
  expect(await fileCount()).toBe(0);
});

it('knows what may be shown and cleans names', () => {
  expect(['a.JPG', 'a.jpeg', 'a.gif', 'a.webp', 'a.pdf', 'a.svg', 'png', 'a.heic'].map(previewType)).toEqual([
    'image/jpeg',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    null,
    null,
    null,
  ]);
  expect(cleanName(' a/b\\c\u0000\u202e.pdf\n')).toBe('a-b-c.pdf');
  const long = cleanName('x'.repeat(300) + '.docx');
  expect([long.length, long.endsWith('x.docx')]).toEqual([LIMITS.fileName, true]);
  expect(encodeURIComponent(cleanName('😀'.repeat(150) + 'a.pdf'))).toMatch(/\.pdf$/);
  expect(['plan.pdf', 'plan', '.env', 'a.tar.gz'].map(copyName)).toEqual(['plan copy.pdf', 'plan copy', '.env copy', 'a.tar copy.gz']);
  expect(copyName('x'.repeat(196) + '.pdf')).toBe('x'.repeat(191) + ' copy.pdf');
});

it('follows a task that moved to another project between two attempts', async () => {
  const { ws, project, task } = await withTask();
  const other = aProject(ws, { name: 'Other' });
  await cmd(ws, 'project.create', other);
  const about = { project, task, content: 'hello' };
  const broken = await upload(ws, { ...about, content: 'hel', size: 5 });
  await cmd(ws, 'task.move', { id: task, project: other.id });
  // One that was sent before, and one that was still waiting its turn.
  for (const id of [broken.id, crypto.randomUUID()]) {
    expect((await upload(ws, { ...about, id })).status).toBe(200);
    expect(await fileRow(id)).toMatchObject({ status: 'ready', task_id: task, project_id: other.id });
  }
});

it('decides by the project where the task is now', async () => {
  const { ws, sari, project, task } = await threePeople();
  await letIn(sari, project, 'edit');
  const closed = aProject(ws, { name: 'Closed' });
  await cmd(ws, 'project.create', closed);
  expect((await cmd(ws, 'project.setAccess', { id: closed.id, access: 'private' })).status).toBe(200);
  expect((await cmd(ws, 'task.move', { id: task, project: closed.id })).status).toBe(200);
  const r = await upload(sari, { project, task });
  expect([r.status, await fileRow(r.id)]).toEqual([404, null]);
});

it('leaves nothing in the bucket when the person was removed, also with two attempts at once', async () => {
  const { ws, sari, project } = await threePeople();
  await letIn(sari, project, 'edit');
  const id = crypto.randomUUID();
  let go;
  const gate = new Promise(resolve => (go = resolve));
  let step = 0;
  const body = new ReadableStream({
    async pull(c) {
      if (step++ === 0) return c.enqueue(bytes('hel'));
      await gate;
      c.enqueue(bytes('lo'));
      c.close();
    },
  });
  const slow = upload(sari, { id, project, body, size: 5 });
  while (!(await fileRow(id))) await new Promise(resolve => setTimeout(resolve, 5));
  const removing = new ReadableStream({
    async pull(c) {
      expect((await cmd(ws, 'member.remove', { id: sari.memberId })).status).toBe(200);
      c.enqueue(bytes('hello'));
      c.close();
    },
  });
  expect((await upload(sari, { id, project, body: removing, size: 5 })).status).toBe(404);
  go();
  expect((await slow).status).toBe(404);
  expect([await fileRow(id), await stored(ws, id)]).toEqual([null, false]);
});

it('gives the space back when an upload is cancelled', async () => {
  const { ws, sari, project } = await threePeople();
  await letIn(sari, project, 'edit');
  const cancel = (who, id) => api(`/api/w/${ws.slug}/files/${id}/content`, { method: 'DELETE', cookie: who.cookie, body: {} });
  const broken = await upload(sari, { project, content: 'hel', size: 5 });
  const whole = await upload(sari, { project });
  // Only whoever sent it, and never a file that arrived. The answer doesn't tell the difference.
  for (const [who, id] of [
    [ws, broken.id],
    [sari, whole.id],
    [sari, crypto.randomUUID()],
  ])
    expect(await cancel(who, id)).toMatchObject({ status: 200, json: { ok: true } });
  expect(await fileCount()).toBe(2);
  expect((await cancel(sari, broken.id)).status).toBe(200);
  expect([await fileRow(broken.id), await stored(ws, whole.id), await fileCount()]).toEqual([null, true, 1]);
  expect((await cancel(sari, 'x')).status).toBe(400);
});

it('sends the new type after a file is renamed', async () => {
  const { ws, project } = await withTask();
  const { id } = await upload(ws, { project, name: 'scan' });
  const headers = { 'if-none-match': (await download(ws, id)).headers.get('etag') };
  await cmd(ws, 'file.rename', { id, name: 'plan' });
  expect((await download(ws, id, { headers })).status).toBe(304);
  await cmd(ws, 'file.rename', { id, name: 'plan.pdf' });
  const got = await download(ws, id, { headers });
  expect([got.status, got.headers.get('content-type')]).toEqual([200, 'application/pdf']);
});
