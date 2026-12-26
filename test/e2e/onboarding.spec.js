import { createWorkspace, expect, signInThere, test, verifiedAccount } from './helpers.js';

const next = page => page.getByRole('button', { name: 'Continue' });
const create = page => page.getByRole('button', { name: 'Create workspace' });
const workspaces = async page => (await (await page.request.get('/api/me')).json()).workspaces.map(w => w.slug);

async function arrive(page, request, email) {
  await verifiedAccount(request, email);
  await page.goto('/login');
  await signInThere(page, email);
  await expect(page.getByRole('heading', { name: 'What are you working on?' })).toBeVisible();
}

test('creates the first workspace and stays in it', async ({ page, request }) => {
  await arrive(page, request, 'baru@e2e.test');
  await expect(page.getByText('Step 1 of 4')).toBeVisible();
  await next(page).click();
  await page.getByLabel('Workspace name').fill('Kopi Susu');
  await expect(page.getByLabel('Workspace URL')).toHaveValue('kopi-susu');
  await next(page).click();
  await page.getByRole('radio', { name: /^Lists/ }).click();
  await create(page).click();
  await expect(page.getByRole('heading', { name: 'Your workspace is ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL('/kopi-susu');
  await expect(page.getByRole('heading', { name: /, Budi$/ })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL('/kopi-susu');
  await expect(page.getByRole('button', { name: 'Switch workspace' })).toContainText('Kopi Susu');
  expect((await (await page.request.get('/api/me')).json()).prefs.defaultTab).toBe('list');
});

test('asks for a URL when the name has no Latin letters', async ({ page, request }) => {
  await arrive(page, request, 'jepang@e2e.test');
  await next(page).click();
  await page.getByLabel('Workspace name').fill('株式会社');
  await expect(page.getByLabel('Workspace URL')).toHaveValue('');
  await next(page).click();
  await expect(page.locator('#url-err')).toHaveText('Choose a URL, like acme-studio');
  await page.getByLabel('Workspace URL').fill('kabushiki');
  await next(page).click();
  await expect(page.getByRole('heading', { name: 'How does your team work?' })).toBeVisible();
});

test('says a URL is taken and keeps the rest', async ({ page, request, browser }) => {
  const owner = await browser.newContext({ baseURL: 'http://localhost:5183' });
  const theirs = await owner.newPage();
  await arrive(theirs, request, 'pemilik@e2e.test');
  await createWorkspace(theirs, 'Asli', 'nama-asli');
  await owner.close();

  await arrive(page, request, 'kembar@e2e.test');
  await next(page).click();
  await page.getByLabel('Workspace name').fill('Nama Asli');
  await next(page).click();
  await create(page).click();
  await expect(page.locator('#url-err')).toHaveText('That URL is taken. Try another.');
  await expect(page.getByLabel('Workspace name')).toHaveValue('Nama Asli');
  await page.getByLabel('Workspace URL').fill('nama-lain');
  await next(page).click();
  await create(page).click();
  await expect(page.getByRole('heading', { name: 'Your workspace is ready' })).toBeVisible();
  expect(await workspaces(page)).toEqual(['nama-lain']);
});

test('creates one workspace on a double click, then another one from the menu', async ({ page, request }) => {
  await arrive(page, request, 'ganda@e2e.test');
  let calls = 0;
  await page.route('**/api/workspaces', async route => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 300));
    await route.continue();
  });
  await next(page).click();
  await page.getByLabel('Workspace name').fill('Satu Saja');
  await next(page).click();
  await create(page).dblclick();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL('/satu-saja');
  expect(calls).toBe(1);

  await page.getByRole('button', { name: 'Switch workspace' }).click();
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByLabel('Workspace name')).toHaveValue('');
  await page.getByLabel('Workspace name').fill('Dua');
  await expect(page.getByLabel('Workspace URL')).toHaveValue('dua');
  await next(page).click();
  await create(page).click();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL('/dua');
  expect((await workspaces(page)).sort()).toEqual(['dua', 'satu-saja']);
});

test('hides the pages that are not ready', async ({ page, request }) => {
  await arrive(page, request, 'sembunyi@e2e.test');
  await createWorkspace(page, 'Sepi', 'sepi');
  await page.goto('/sepi');
  const side = page.getByRole('navigation', { name: 'Main' });
  await expect(side.getByRole('button', { name: 'Home' })).toBeVisible();
  await expect(side.getByRole('button')).toHaveText([
    ...[/Sepi/, '', 'Home', 'My Tasks', 'Favorites', 'Overview', 'Projects', 'Tasks', 'Calendar', 'Timeline', 'Activity'],
    ...['', 'Archive', 'Help & resources', 'Settings', /Budi Santoso/],
  ]);
  await expect(page.locator('.content').getByRole('button')).toHaveText(['Create project']);

  for (const key of ['i', 'n', 'm']) {
    await page.keyboard.press('g');
    await page.keyboard.press(key);
  }
  await expect(page).toHaveURL('/sepi');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('go to');
  await expect(page.getByRole('option')).toHaveText([
    /^Go to Home/,
    /^Go to My Tasks/,
    /^Go to Projects/,
    /^Go to Calendar/,
    /^Go to Timeline/,
    /^View all results/,
  ]);
  await page.keyboard.press('Escape');

  for (const path of ['/sepi/inbox', '/sepi/settings/plan', '/sepi/members', '/sepi/teams']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  }
  await page.goto('/sepi/settings');
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('button')).toHaveText([
    'Appearance',
    'Language',
    'Date & time',
    'Projects',
    'Profile',
    'Preferences',
    'Keyboard shortcuts',
    'Password',
    'Sessions',
  ]);
});
