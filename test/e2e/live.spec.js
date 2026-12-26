import { expect, reload, saved, secondBrowser, test, toast, workspaceWith } from './helpers.js';

/* Without a live connection a change would only show after a minute, so seeing it within 5 seconds proves the connection. */
const column = (page, name) => page.getByRole('region', { name, exact: true });
const card = (page, title) => page.locator('.kcard', { hasText: title });

test('shows a change in the other browser', async ({ page, request, browser }) => {
  await workspaceWith(page, request, 'langsung', { tasks: [{ title: 'Buy beans' }] });
  const { other, check } = await secondBrowser(browser, page);
  for (const p of [page, other]) {
    await p.setViewportSize({ width: 1900, height: 900 });
    await p.goto('/langsung/project/WR/board');
    await expect(card(p, 'Buy beans')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Add task to To Do' }).click();
  await page.getByLabel('New task name').fill('Roast them');
  await page.keyboard.press('Enter');
  await expect(card(other, 'Roast them').locator('.key')).toHaveText('WR-2');
  await page.keyboard.press('Escape');
  await card(page, 'Buy beans').dragTo(column(page, 'Done').locator('[data-col-body]'));
  await expect(column(other, 'Done').getByText('Buy beans')).toBeVisible();
  await card(other, 'Roast them').click({ button: 'right' });
  await other.locator('.menu, .pop').locator('[data-a=delTask]').click();
  await other.locator('.modal').getByRole('button', { name: 'Delete' }).click();
  await expect(card(other, 'Roast them')).toHaveCount(0);
  await expect(card(page, 'Roast them')).toHaveCount(0);
  check();
});

test('leaves typing alone, and says that the description changed', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'sunting', { tasks: [{ title: 'Essay' }] });
  await page.goto('/sunting/task/WR-1');
  const editor = page.locator('#d-desc');
  await editor.click();
  await page.keyboard.type('abc');
  await page.keyboard.press('ArrowLeft');
  await saved(page);
  await command('task.update', { id: tasks[0], patch: { title: 'Novel', desc: 'Theirs' } });
  await expect(toast(page, 'This description was changed in another tab or device. Yours replaces it if you keep typing.')).toBeVisible();
  await page.keyboard.type('X');
  await expect(editor).toHaveText('abXc');
  await saved(page);
  await editor.blur();
  await expect(page.locator('.kcard')).toContainText('Novel');
  await reload(page);
  await expect(editor).toHaveText('abXc');
});

test('closes a task that is deleted while someone types in it', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'lenyap', { tasks: [{ title: 'Essay' }] });
  await page.goto('/lenyap/task/WR-1');
  await page.locator('#d-desc').click();
  await page.keyboard.type('abc');
  await saved(page);
  await command('task.delete', { ids: [tasks[0]] });
  await expect(toast(page, 'That task was deleted or you no longer have access to it.')).toHaveCount(1);
  await expect(page.locator('.drawer')).toHaveCount(0);
});

test('survives a card that is deleted while it is dragged', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'tarik', { tasks: [{ title: 'Drag me' }, { title: 'Stay' }] });
  await page.setViewportSize({ width: 1900, height: 900 });
  await page.goto('/tarik/project/WR/board');
  await card(page, 'Drag me').hover();
  await page.mouse.down();
  await column(page, 'Done').hover();
  await column(page, 'Done').hover();
  const told = page.waitForResponse(r => r.url().includes('/changes') && r.ok());
  await command('task.delete', { ids: [tasks[0]] });
  await told;
  await expect(card(page, 'Drag me')).toHaveCount(1);
  await page.mouse.up();
  await expect(card(page, 'Drag me')).toHaveCount(0);
  await expect(card(page, 'Stay')).toBeVisible();
});

test('keeps the rest of a selection', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'sisa', { tasks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }] });
  await page.goto('/sisa/project/WR/list');
  for (const title of ['One', 'Two']) await page.getByRole('checkbox', { name: `Select ${title}` }).click();
  await expect(page.getByText('2 selected')).toBeVisible();
  await command('task.delete', { ids: [tasks[0]] });
  await expect(page.getByText('1 selected')).toBeVisible();
  await page.locator('[data-a=bulkDelete]').click();
  await page.locator('.modal').getByRole('button', { name: 'Delete 1 task' }).click();
  await expect(page.locator('.trow')).toHaveCount(1);
  await reload(page);
  await expect(page.locator('.trow')).toHaveText([/Three/]);
});

test('closes a menu of a task that is deleted, and keeps what changed elsewhere when a dialog is saved', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'dialog', { tasks: [{ title: 'One' }, { title: 'Two' }] });
  await page.goto('/dialog/task/WR-1');
  await page.locator('.drawer [data-pop=deps]').first().click();
  await expect(page.locator('.pop.floating')).toBeVisible();
  await command('task.delete', { ids: [tasks[0]] });
  await expect(page.locator('.pop.floating, .drawer')).toHaveCount(0);

  await page.goto('/dialog/project/WR/list');
  const two = page.locator('.trow', { hasText: 'Two' });
  await two.locator('[data-a=ctxBtn]').click();
  await page.locator('.pop.floating [data-a=editTask]').click();
  await page.locator('#f-title').fill('Two again');
  const told = page.waitForResponse(r => r.url().includes('/changes') && r.ok());
  await command('task.update', { id: tasks[1], patch: { status: 'done', desc: '<p>Theirs</p>' } });
  await told;
  await page.locator('[data-a=submitTask]').click();
  await reload(page);
  await expect(page.locator('.trow.done')).toHaveText(/Two again/);
});

test('shows whether this browser is connected', async ({ page, request, context }) => {
  await workspaceWith(page, request, 'sambung');
  await page.goto('/sambung');
  const me = page.locator('.side-bot [data-presence]');
  await expect(me).toHaveAccessibleName('Budi Santoso, online');
  await expect(me).not.toHaveClass(/off/);
  await context.setOffline(true);
  await expect(me).toHaveClass(/off/);
  await context.setOffline(false);
  await expect(me).not.toHaveClass(/off/);
});

test('keeps a dropdown open while something changes elsewhere', async ({ page, request }) => {
  const { command, tasks } = await workspaceWith(page, request, 'menu', { tasks: [{ title: 'Essay' }] });
  await page.goto('/menu/project/WR/list');
  await expect(page.locator('.trow')).toContainText('Essay'); // Before that, no key does anything.
  await page.keyboard.press('p');
  await page.locator('.modal .select-btn').first().click();
  const menu = page.locator('.select-menu');
  await expect(menu).toBeVisible();
  const heard = page.waitForResponse('**/changes?*');
  await command('task.update', { id: tasks[0], patch: { title: 'Novel' } });
  await heard;
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();
  // The browser reports scrolling a moment later, so it can still come in when the menu is already open.
  const body = page.locator('.modal-b');
  await body.evaluate(el => el.dispatchEvent(new Event('scroll')));
  await expect(menu).toBeVisible({ timeout: 500 });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('.trow')).toContainText('Novel');
  await page.locator('.modal .select-btn').first().click();
  await expect(menu).toBeVisible();
  await body.evaluate(el => (el.scrollTop = el.scrollTop ? 0 : 40));
  await expect(menu).toHaveCount(0);
});
