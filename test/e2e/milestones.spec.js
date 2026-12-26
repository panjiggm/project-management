import { expect, reload, test, toast, workspaceWith } from './helpers.js';

test('adds, changes and deletes milestones', async ({ page, request }) => {
  await workspaceWith(page, request, 'tonggak');
  await page.goto('/tonggak/project/WR/overview');
  const panel = page.locator('.panel', { has: page.getByRole('heading', { name: 'Milestones', exact: true }) });
  const dialog = page.getByRole('dialog');
  const add = async (name, date) => {
    await panel.getByRole('button', { name: 'Add' }).click();
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Date').fill(date);
    await dialog.getByRole('button', { name: 'Add milestone' }).click();
  };
  await add('', '');
  await expect(dialog).toContainText('Name the milestone');
  await expect(dialog).toContainText('Pick a date');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await add('Launch', '2027-06-20');
  await add('Beta', '2027-06-01');
  await reload(page);
  await expect(panel.locator('[data-a=milestone][data-id]')).toHaveText([/Beta/, /Launch/]);
  await page.goto('/tonggak/project/WR/timeline');
  await expect(page.getByLabel(/^Milestone: .*Launch/)).toHaveCount(1);
  await page.goto('/tonggak/project/WR/overview');

  await panel.getByRole('button', { name: /Beta/ }).click();
  await dialog.getByLabel('Name').fill('Final beta');
  await dialog.getByLabel('Date').fill('2027-07-01');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await reload(page);
  await expect(panel.locator('[data-a=milestone][data-id]')).toHaveText([/Launch/, /Final beta/]);

  await panel.getByRole('button', { name: /Launch/ }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(panel.locator('[data-a=milestone][data-id]')).toHaveText([/Final beta/]);
  await toast(page, 'Deleted “Launch”').getByRole('button', { name: 'Undo' }).click();
  await reload(page);
  await expect(panel.locator('[data-a=milestone][data-id]')).toHaveText([/Launch/, /Final beta/]);
});
