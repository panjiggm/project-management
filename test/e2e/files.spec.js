import { readFile } from 'node:fs/promises';
import { expect, joined, secondBrowser, signInThere, test, toast, workspaceWith } from './helpers.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const png = (name = 'photo.png') => ({ name, mimeType: 'image/png', buffer: PNG });
const text = (name, contents) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(contents) });
const attachments = page => page.locator('.dsec', { has: page.getByRole('heading', { name: 'Attachments' }) });
const card = (page, name) => page.locator('.fcard', { hasText: name });
const bootstrap = async (page, slug) => (await page.request.get(`/api/w/${slug}/bootstrap`)).json();
async function downloaded(page, click) {
  const [file] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: file.suggestedFilename(), contents: await readFile(await file.path()) };
}

test('shares a file', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'berkas', { tasks: [{ title: 'Trip' }] });
  const { page: theirs, check } = await joined(browser, request, owner, { email: 'berkas-tamu@e2e.test' });
  for (const p of [page, theirs]) await p.goto('/berkas/task/WR-1');
  await attachments(page).locator('input[type=file]').first().setInputFiles(png('Foto “pantai”.png'));
  for (const p of [page, theirs]) await expect(attachments(p).locator('.attc')).toHaveText(/Foto “pantai”\.png/);
  await expect(attachments(page).locator('.upl')).toHaveCount(0);
  await expect
    .poll(() =>
      attachments(theirs)
        .locator('img')
        .evaluate(img => img.naturalWidth),
    )
    .toBe(1);

  await attachments(theirs).locator('.attc').click();
  const dialog = theirs.getByRole('dialog', { name: 'Foto “pantai”.png' });
  const got = await downloaded(theirs, () => dialog.getByRole('link', { name: 'Download' }).click());
  expect(got).toEqual({ name: 'Foto “pantai”.png', contents: PNG });
  // Deleted while they are looking at it.
  await page.goto('/berkas/project/WR/files');
  await card(page, 'pantai').click({ button: 'right' });
  await page.locator('[data-a=delFile]').click();
  await page.getByRole('button', { name: 'Delete file' }).click();
  await expect(toast(theirs, 'That file was deleted or you no longer have access to it.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await toast(page, 'Deleted Foto').getByRole('button', { name: 'Undo' }).click();
  await expect(attachments(theirs).locator('.attc')).toHaveCount(1);
  check();
});

test('adds files to a new task', async ({ page, request }) => {
  await workspaceWith(page, request, 'lampir');
  await page.goto('/lampir/project/WR/board');
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  await page.locator('#f-title').fill('Trip');
  await page.locator('.modal input[type=file]').setInputFiles([text('a.txt', 'one'), text('b.txt', 'two')]);
  await page.locator('.modal').getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('.kcard', { hasText: 'Trip' }).getByLabel('2 attachments')).toBeVisible();
  const { files, tasks } = await bootstrap(page, 'lampir');
  expect(files.map(f => [f.name, f.task]).sort()).toEqual(['a.txt', 'b.txt'].map(name => [name, tasks[0].id]));
});

test('tries again after a failed upload', async ({ page, request }) => {
  await workspaceWith(page, request, 'unggah');
  await page.goto('/unggah/project/WR/files');
  // Refused, so that it isn't sent again by itself.
  await page.route('**/content?**', r => r.fulfill({ status: 413, json: { error: { code: 'FULL', message: 'This workspace is full.' } } }));
  await page.locator('.dropzone input[type=file]').setInputFiles(text('notes.txt', 'hello'));
  await expect(page.locator('.upl')).toContainText('This workspace is full.');
  await page.unroute('**/content?**');
  // Cut off after everything arrived: the server has it, but nobody here knows.
  let cut = 0;
  await page.route('**/content?**', async r => {
    if (cut++) return r.continue();
    await r.fetch();
    await r.abort();
  });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(card(page, 'notes.txt')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.upl')).toHaveCount(0);
  await expect.poll(async () => (await bootstrap(page, 'unggah')).files.length).toBe(1);
  await page.reload();
  await expect(page.locator('.fcard')).toHaveCount(1);
  // Next to each other, not in one narrow column.
  expect((await page.locator('.fgrid').boundingBox()).width).toBeGreaterThan(600);
  expect(cut).toBeGreaterThan(0);
});

test('keeps an html file from running', async ({ page, request }) => {
  await workspaceWith(page, request, 'halaman');
  await page.goto('/halaman/project/WR/files');
  const html = '<script>document.title = "ran"</script>';
  await page.locator('.dropzone input[type=file]').setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: Buffer.from(html) });
  await expect(card(page, 'page.html')).toBeVisible();
  const [{ id }] = (await bootstrap(page, 'halaman')).files;
  const got = await downloaded(page, () => page.goto(`/api/w/halaman/files/${id}/content`).catch(() => {}));
  expect([got.name, got.contents.toString()]).toEqual(['page.html', html]);
  await expect(page).not.toHaveTitle('ran');
});

test('opens a link to a file', async ({ page, request, browser }) => {
  await workspaceWith(page, request, 'alamat');
  await page.goto('/alamat/project/WR/files');
  await page.locator('.dropzone input[type=file]').setInputFiles(png());
  await expect(card(page, 'photo.png')).toBeVisible();
  const [{ id }] = (await bootstrap(page, 'alamat')).files;
  const link = `/alamat/project/WR/files?file=${id}`;
  const { other, check } = await secondBrowser(browser, page);
  await other.goto(link);
  await expect(other.getByRole('dialog', { name: 'photo.png' })).toBeVisible();
  check();
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(link);
  await signInThere(stranger, 'alamat@e2e.test');
  await expect(stranger.getByRole('dialog', { name: 'photo.png' })).toBeVisible();
  await expect.poll(() => stranger.locator('.modal img').evaluate(img => img.naturalWidth)).toBe(1);
});

test('does not load the same picture again on every redraw', async ({ page, request }) => {
  await workspaceWith(page, request, 'gambar', { tasks: [{ title: 'Trip' }] });
  await page.goto('/gambar/task/WR-1');
  await attachments(page).locator('input[type=file]').first().setInputFiles(png());
  const picture = attachments(page).locator('img');
  await expect.poll(() => picture.evaluate(img => img.naturalWidth)).toBe(1);
  let loads = 0;
  page.on('request', r => r.method() === 'GET' && r.url().includes('/content') && loads++);
  await picture.evaluate(img => (img.dataset.old = 1));
  await page.locator('#d-title').fill('Long trip');
  await page.locator('#d-title').press('Enter');
  await expect(page.locator('.kcard')).toContainText('Long trip');
  await expect(attachments(page).locator('img[data-old]')).toHaveCount(0);
  await expect.poll(() => picture.evaluate(img => img.naturalWidth)).toBe(1);
  expect(loads).toBe(0);
});
