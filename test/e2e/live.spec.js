import { expect, secondBrowser, test, workspaceWith } from './helpers.js';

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
