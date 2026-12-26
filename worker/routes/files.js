import { Hono } from 'hono';
import { z } from 'zod';
import { previewType } from '../../shared/files.js';
import { findFile, missing, requireMembership } from '../access.js';
import { id } from '../commands/fields.js';
import { fileName } from '../commands/files.js';
import { getDb } from '../db/index.js';
import { cancelFile, copyFile, readObject, storeFile } from '../files.js';
import { ApiError, parse, readBody } from '../http.js';
import { requireUser } from '../session.js';

/* The contents of files. Everything about them that isn't contents goes through the commands. */
export const files = new Hono();

const Upload = z.object({ id, project: id, task: id.optional(), name: fileName });

files.put('/:id/content', requireUser, requireMembership, async c => {
  const length = c.req.header('content-length') ?? '';
  if (!/^\d{1,15}$/.test(length)) throw new ApiError(411, 'NO_LENGTH', 'Send the size of the file.');
  const about = parse(Upload, { ...c.req.query(), id: c.req.param('id') });
  return c.json(await storeFile(c.env, c.get('membership'), { ...about, size: Number(length) }, c.req.raw.body));
});

/* Gives the space of an unfinished upload back at once. The daily job does it for whoever closed the browser. */
files.delete('/:id/content', requireUser, requireMembership, async c => {
  await cancelFile(c.env, c.get('membership'), parse(id, c.req.param('id')));
  return c.json({ ok: true });
});

files.post('/:id/copy', requireUser, requireMembership, async c => {
  const { id: newId } = await readBody(c, z.strictObject({ id }));
  return c.json(await copyFile(c.env, c.get('membership'), c.req.param('id'), newId));
});

/* encodeURIComponent leaves a few characters that have a meaning in this header. */
const encoded = name => encodeURIComponent(name).replace(/['()*!]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());

/* The type comes from the name and never from whoever uploaded it. The contents behind an id never change, so the id and
   the type are enough for a browser to know that its copy is still good, but it has to ask every time. */
files.get('/:id/content', requireUser, requireMembership, async c => {
  const found = await findFile({ db: getDb(c.env), membership: c.get('membership') }, c.req.param('id'), 'view');
  const type = previewType(found.name);
  const shown = type && c.req.query('download') === undefined;
  const headers = {
    'Cache-Control': 'private, no-cache',
    'Content-Disposition': `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded(found.name)}`,
    // Browsers draw a PDF with a page of their own, which a stricter rule would leave empty.
    'Content-Security-Policy': type === 'application/pdf' ? "frame-ancestors 'none'" : "default-src 'none'; frame-ancestors 'none'",
    ETag: `"${found.id}-${type ?? 'file'}"`,
    'X-Content-Type-Options': 'nosniff',
  };
  if (c.req.header('if-none-match')?.includes(headers.ETag)) return c.body(null, 304, headers);
  const object = await readObject(c.env, found);
  if (!object) throw missing('file');
  return c.body(object.body, 200, { ...headers, 'Content-Type': type ?? 'application/octet-stream', 'Content-Length': String(object.size) });
});
