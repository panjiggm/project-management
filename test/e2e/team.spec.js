import { PASSWORD, expect, joined, mailsTo, newestLink, reload, signInThere, test, toast, verifiedAccount, workspaceWith } from './helpers.js';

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

const invite = (owner, email) => owner.command('member.invite', { people: [{ id: crypto.randomUUID(), email }], role: 'member' });
const joinTitle = page => page.getByRole('heading', { name: 'Join Studio' });

test('joins from an invitation', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'undang');
  await invite(owner, 'lina@e2e.test');
  await page.goto('/undang/members');
  await expect(row(page, 'lina@e2e.test')).toContainText('Invited');
  const theirs = await (await browser.newContext()).newPage();
  await theirs.goto(await newestLink(request, 'lina@e2e.test'));
  await expect(joinTitle(theirs)).toBeVisible();
  await theirs.getByRole('button', { name: 'Create account' }).click();
  await expect(theirs.getByLabel('Work email')).toHaveValue('lina@e2e.test');
  await theirs.getByLabel('Full name').fill('Lina Sari');
  await theirs.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await theirs.getByRole('button', { name: 'Create account' }).click();
  await expect(theirs.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await theirs.goto(await newestLink(request, 'lina@e2e.test', 1));
  await expect(theirs.getByLabel('Email')).toHaveValue('lina@e2e.test');
  await signInThere(theirs, 'lina@e2e.test');
  await expect(joinTitle(theirs)).toBeVisible();
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/undang');
  await expect(theirs.getByRole('heading', { name: /, Lina$/ })).toBeVisible();
  await expect(row(page, 'Lina Sari')).toContainText('Active');
});

test('someone with an account joins', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'punya');
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await workspaceWith(theirs, request, 'lama');
  await invite(owner, 'lama@e2e.test');
  const link = await newestLink(request, 'lama@e2e.test');
  await theirs.goto(link);
  // Cancelled while they were looking at it.
  await theirs.route('**/invites/accept', r => r.fulfill({ status: 404, json: { error: { code: 'INVITE_INVALID', message: 'Too late' } } }));
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs.getByText('has expired or was already used')).toBeVisible();
  await theirs.unroute('**/invites/accept');
  await theirs.reload();
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/punya');
  await theirs.goto('/lama');
  await theirs.goto(link);
  await expect(theirs).toHaveURL('/punya');
});

test('explains which account to use', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'tukar');
  await invite(owner, 'mira@e2e.test');
  await verifiedAccount(request, 'mira@e2e.test', 'Mira');
  const theirs = await (await browser.newContext()).newPage();
  await workspaceWith(theirs, request, 'bukan');
  await theirs.goto((await mailsTo(request, 'mira@e2e.test'))[0]);
  await expect(theirs.getByText("This invitation is for mira@e2e.test. You're signed in as bukan@e2e.test.")).toBeVisible();
  await theirs.getByRole('button', { name: 'Switch account' }).click();
  await expect(theirs.getByLabel('Email')).toHaveValue('mira@e2e.test');
  await signInThere(theirs, 'mira@e2e.test');
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/tukar');
});

test('explains an old invitation', async ({ page, request }) => {
  await page.goto('/invite/tidak-ada');
  await expect(page.getByText('This invitation has expired or was already used. Ask for a new one.')).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/login');
  await workspaceWith(page, request, 'basi');
  await page.goto('/invite/tidak-ada');
  await page.getByRole('button', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL('/basi');
});
