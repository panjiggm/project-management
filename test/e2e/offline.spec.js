import { expect, PASSWORD, reload, signInThere, test, toast, workspaceWith } from './helpers.js';

/* Whatever goes wrong between the browser and the server: no change is lost, doubled or invented. */
const TASKS = ['One', 'Two', 'Three'].map(title => ({ title }));
const row = (page, title) => page.locator('.trow', { hasText: title });
const complete = (page, title) =>
  row(page, title)
    .locator('[data-a=ctxBtn]')
    .click()
    .then(() => page.locator('.pop.floating').getByText('Mark complete').click());
const bar = page => page.locator('.offline-bar');
const COMMANDS = '**/commands';

test('saves what was changed offline once the connection is back', async ({ page, request, context }) => {
  await workspaceWith(page, request, 'putus', { tasks: TASKS });
  await page.goto('/putus/project/WR/list');
  await expect(page.locator('.trow')).toHaveCount(3);
  await context.setOffline(true);
  for (const { title } of TASKS) await complete(page, title);
  await expect(page.locator('.trow.done')).toHaveCount(3);
  await expect(bar(page)).toContainText("You're offline");
  await context.setOffline(false);
  await expect(bar(page)).toHaveCount(0);
  await reload(page);
  await expect(page.locator('.trow.done')).toHaveCount(3);
});

test('makes one task when the answer got lost', async ({ page, request }) => {
  await workspaceWith(page, request, 'hilang');
  const ids = [];
  await page.route(COMMANDS, async route => {
    ids.push(route.request().postDataJSON().id);
    if (ids.length > 1) return route.continue();
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  });
  await page.goto('/hilang/project/WR/board');
  await page.getByRole('button', { name: 'New task' }).first().click();
  await page.getByRole('textbox', { name: 'Task name' }).fill('Only once');
  await page.getByRole('button', { name: 'Create task' }).click();
  await expect(bar(page)).toBeVisible();
  await expect(page.locator('.kcard .key')).toHaveText(['WR-1']);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  await reload(page);
  await expect(page.locator('.kcard')).toHaveCount(1);
});

test('explains a refused change and shows what the server has', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'ditolak', { tasks: TASKS });
  await page.routeWebSocket('**/live', () => {}); // or the row would be gone before anyone could click it
  await page.goto('/ditolak/project/WR/list');
  await expect(page.locator('.trow')).toHaveCount(3);
  await command('task.delete', { ids: [tasks[1]] });
  await complete(page, 'Two');
  await expect(toast(page, 'That task was deleted or you no longer have access to it.')).toBeVisible();
  await expect(page.locator('.trow .tt')).toHaveText(['One', 'Three']);
  await complete(page, 'Three');
  await reload(page);
  await expect(page.locator('.trow.done')).toHaveCount(1);
});

test('keeps a change while someone has to sign in again', async ({ page, request }) => {
  await workspaceWith(page, request, 'cabut', { tasks: TASKS });
  // Once it is connected it asks for news. After that, the click is the first to find out.
  const connected = page.waitForResponse('**/changes?*');
  await page.goto('/cabut/project/WR/list');
  await expect(page.locator('.trow')).toHaveCount(3);
  await connected;
  await page.request.post('/api/auth/sign-out', { data: {}, headers: { origin: 'http://localhost:5183' } });
  await complete(page, 'Two');
  await expect(page).toHaveURL(/\/login\?next=/);
  await signInThere(page, 'cabut@e2e.test', PASSWORD);
  await expect(page).toHaveURL('/cabut/project/WR/list');
  await reload(page);
  await expect(page.locator('.trow.done')).toHaveText(/Two/);
});

test('warns before the tab closes with unsaved changes', async ({ page, request }) => {
  await workspaceWith(page, request, 'tutup', { tasks: TASKS });
  await page.goto('/tutup/project/WR/list');
  await page.route(COMMANDS, () => {}); // never answers
  await complete(page, 'One');
  const dialog = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  expect((await dialog).type()).toBe('beforeunload');
  await (await dialog).dismiss();
  await expect(row(page, 'One')).toBeVisible();
});

test('leaves no names of projects or tasks in the browser', async ({ page, request, context }) => {
  await workspaceWith(page, request, 'jejak', { projects: [{ name: 'Secret Launch' }], tasks: [{ title: 'Hidden plan' }] });
  await page.goto('/jejak/project/SL/list');
  await expect(page.locator('.trow')).toHaveCount(1);
  await context.setOffline(true);
  await complete(page, 'Hidden plan');
  await expect(bar(page)).toBeVisible();
  const kept = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(await kept()).not.toMatch(/Secret Launch|Hidden plan/);
  await context.setOffline(false);
  await reload(page);
  await page.locator('.trow .ttl').click();
  await expect(page.locator('.drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect.poll(kept).toContain('projects.v3'); // view settings are written a moment later
  expect(await kept()).not.toMatch(/Secret Launch|Hidden plan/);
});

test('mentions a description that was replaced after being offline', async ({ page, request }) => {
  const { tasks } = await workspaceWith(page, request, 'timpa', { tasks: [{ title: 'Essay' }] });
  await page.route(COMMANDS, async route => {
    const response = await route.fetch();
    const json = await response.json();
    if (!route.request().postDataJSON().payload.base) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...json, reply: { replaced: { id: tasks[0], by: 'someone', desc: '<p>Theirs</p>' } } } });
  });
  await page.goto('/timpa/task/WR-1');
  await page.locator('#d-desc').fill('Mine');
  await expect(toast(page, 'Someone changed this description while you were away. Your version replaced theirs.')).toBeVisible();
  await page.getByRole('button', { name: 'Use theirs' }).click();
  await expect(page.locator('#d-desc')).toHaveText('Theirs');
  await reload(page);
  await expect(page.locator('#d-desc')).toHaveText('Theirs');
});
