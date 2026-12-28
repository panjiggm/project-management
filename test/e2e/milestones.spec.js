import { expect, reload, saved, test, toast, workspaceWith } from './helpers.js';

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

test('keeps what was typed in a dialog when an answer arrives', async ({ page, request }) => {
  await workspaceWith(page, request, 'lambat');
  const answers = [];
  await page.route('**/commands', async route => {
    await new Promise(resolve => answers.push(resolve));
    await route.continue();
  });
  await page.goto('/lambat/project/WR/overview');
  const dialog = page.getByRole('dialog');
  const add = page.locator('.panel', { has: page.getByRole('heading', { name: 'Milestones', exact: true }) }).getByRole('button', { name: 'Add' });
  await add.click();
  await dialog.getByLabel('Name').fill('Launch');
  await dialog.getByLabel('Date').fill('2027-06-20');
  await dialog.getByRole('button', { name: 'Add milestone' }).click();
  await add.click();
  await dialog.getByLabel('Name').fill('Beta');
  await expect.poll(() => answers.length).toBe(1);
  answers[0]();
  await saved(page);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(100); // the page draws itself again after the focus has moved
  await expect(dialog.getByLabel('Name')).toHaveValue('Beta');
  await dialog.getByLabel('Date').fill('2027-06-01');
  await dialog.getByRole('button', { name: 'Add milestone' }).click();
  await expect.poll(() => answers.length).toBe(2);
});
