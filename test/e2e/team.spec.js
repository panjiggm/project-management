import { expect, joined, mailsTo, reload, test, toast, workspaceWith } from './helpers.js';

const row = (page, who) => page.locator('tr[data-ctx=member]', { hasText: who });
const menuOf = async (page, who, action) => {
  await row(page, who).getByRole('button', { name: 'Member options' }).click();
  await page.locator(`.pop.floating [data-a=${action}]`).click();
};

test('manages members', async ({ page, request }) => {
  await workspaceWith(page, request, 'anggota');
  await page.goto('/anggota/members');
  await page.getByRole('button', { name: 'Invite member' }).click();
  await page.getByLabel('Email addresses').fill('rina@e2e.test, joko');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(page.getByText("joko isn't a valid email address")).toBeVisible();
  await page.getByLabel('Email addresses').fill('rina@e2e.test, joko@e2e.test');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(toast(page, '2 invitations sent')).toBeVisible();
  await expect(row(page, 'rina@e2e.test')).toContainText('Invited');
  expect(await mailsTo(request, 'joko@e2e.test')).toHaveLength(1);
  await row(page, 'rina@e2e.test').getByRole('button', { name: 'Member', exact: true }).click();
  await page.locator('.pop.floating').getByRole('button', { name: 'Guest' }).click();
  await expect(toast(page, 'rina is now a Guest')).toBeVisible();
  await menuOf(page, 'joko@e2e.test', 'removeMember');
  await page.locator('.modal').getByRole('button', { name: 'Cancel invitation' }).click();
  await expect(row(page, 'joko@e2e.test')).toHaveCount(0);
  await reload(page);
  await expect(page.locator('tr[data-ctx=member]')).toHaveCount(2);
  await expect(row(page, 'rina@e2e.test')).toContainText('Guest');
});

test('a removed person leaves at once', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'pamit', { tasks: [{ title: 'Buy beans' }] });
  const other = await joined(browser, request, owner, { email: 'tono@e2e.test', name: 'Tono Hadi', project: owner.projects[0], perm: 'edit' });
  await owner.command('task.update', { id: owner.tasks[0], patch: { assignee: other.me } });
  await other.page.goto('/pamit/project/WR/list');
  await expect(other.page.locator('.trow')).toContainText('Tono Hadi');
  await page.goto('/pamit/project/WR/list');
  await expect(page.locator('.trow')).toContainText('Tono Hadi');
  await page.goto('/pamit/members');
  await expect(row(page, 'Tono Hadi')).toContainText('Online');
  await menuOf(page, 'Tono Hadi', 'removeMember');
  await expect(page.locator('.modal')).toContainText('1 open task');
  await page.locator('.modal').getByRole('button', { name: 'Remove member' }).click();
  await expect(other.page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(row(page, 'Tono Hadi')).toHaveCount(0);
  await page.goto('/pamit/project/WR/list');
  await expect(page.locator('.trow')).toContainText('Unassigned');
  other.check();
});

test("a member can't change roles or settings", async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'aturan');
  const other = await joined(browser, request, owner, { email: 'wati@e2e.test', name: 'Wati Lestari' });
  await other.page.goto('/aturan/members');
  await expect(row(other.page, 'Budi Santoso')).toContainText('Owner');
  await expect(other.page.getByRole('button', { name: 'Invite member' })).toHaveCount(0);
  await expect(other.page.locator('[data-pop=role]')).toHaveCount(0);
  await other.page.goto('/aturan/settings/workspace');
  await expect(other.page.getByText('/aturan')).toBeVisible();
  await expect(other.page.locator('.set-body button, .set-body input:enabled')).toHaveCount(0);
  await other.page.goto('/aturan/settings/permissions');
  await expect(other.page.getByLabel('Members can create projects')).toBeDisabled();
  // The other person sees a new role at once, with what comes with it.
  await page.goto('/aturan/members');
  await row(page, 'Wati').getByRole('button', { name: 'Member', exact: true }).click();
  await page.locator('.pop.floating').getByRole('button', { name: 'Admin' }).click();
  await expect(other.page.getByLabel('Members can create projects')).toBeEnabled();
  await other.page.getByLabel('Members can create projects').click();
  await other.page.goto('/aturan/settings/profile');
  await other.page.getByLabel('Job title').fill('Barista');
  await other.page.getByRole('button', { name: 'Save profile' }).click();
  await expect(toast(other.page, 'Profile updated')).toBeVisible();
  await page.goto('/aturan/settings/permissions');
  await expect(page.getByLabel('Members can create projects')).not.toBeChecked();
  await page.goto('/aturan/members');
  await row(page, 'Wati').locator('[data-a=go]').click();
  await expect(page.locator('.page')).toContainText('Barista');
  other.check();
});
