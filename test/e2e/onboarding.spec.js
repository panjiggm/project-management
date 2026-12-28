import { createWorkspace, expect, mailsTo, signInThere, test, verifiedAccount } from './helpers.js';

const next = page => page.getByRole('button', { name: 'Continue' });
const create = page => page.getByRole('button', { name: 'Create workspace' });
const skip = page => page.getByRole('button', { name: 'Skip for now' });
const skipInviting = async page => {
  await expect(page.getByRole('heading', { name: 'Invite your team' })).toBeVisible();
  await skip(page).click();
};
/* Without a first project, and without inviting anyone. */
const skipBoth = async page => {
  await expect(firstProject(page)).toBeVisible();
  await skip(page).click();
  await skipInviting(page);
};
const firstProject = page => page.getByRole('heading', { name: "What's your first project?" });
const workspaces = async page => (await (await page.request.get('/api/me')).json()).workspaces.map(w => w.slug);

async function arrive(page, request, email) {
  await verifiedAccount(request, email);
  await page.goto('/login');
  await signInThere(page, email);
  await expect(page.getByRole('heading', { name: 'What are you working on?' })).toBeVisible();
}

test('creates the first workspace and stays in it', async ({ page, request }) => {
  await arrive(page, request, 'baru@e2e.test');
  await expect(page.getByText('Step 1 of 6')).toBeVisible();
  await next(page).click();
  await page.getByLabel('Workspace name').fill('Kopi Susu');
  await expect(page.getByLabel('Workspace URL')).toHaveValue('kopi-susu');
  await next(page).click();
  await page.getByRole('radio', { name: /^Lists/ }).click();
  await create(page).click();
  await expect(page.getByText('Step 4 of 6')).toBeVisible();
  await skipBoth(page);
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
  await expect(page.getByText('Step 4 of 6')).toBeVisible();
  await skipBoth(page);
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
  await skipBoth(page);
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
  await skipBoth(page);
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
    ...[/Sepi/, '', 'Home', 'Inbox', 'My Tasks', 'Favorites', 'Notifications', 'Overview', 'Projects', 'Tasks', 'Calendar', 'Timeline', 'Members', 'Activity'],
    ...['', 'Archive', '', 'Help & resources', 'Settings', /Budi Santoso/],
  ]);
  await expect(page.locator('.content').getByRole('button')).toHaveText(['Create project']);

  for (const [key, path] of [
    ['i', '/sepi/inbox'],
    ['n', '/sepi/notifications'],
    ['h', '/sepi'],
  ]) {
    await page.keyboard.press('g');
    await page.keyboard.press(key);
    await expect(page).toHaveURL(path);
  }

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('go to');
  await expect(page.getByRole('option')).toHaveText([
    /^Go to Home/,
    /^Go to Inbox/,
    /^Go to My Tasks/,
    /^Go to Projects/,
    /^Go to Calendar/,
    /^View all results/,
  ]);
  await page.keyboard.press('Escape');

  for (const path of ['/sepi/settings/plan', '/sepi/settings/invoices']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  }
  await page.goto('/sepi/settings');
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('button')).toHaveText([
    'Workspace',
    'Appearance',
    'Language',
    'Date & time',
    'Members',
    'Teams',
    'Projects',
    'Permissions',
    'Profile',
    'Preferences',
    'Notifications',
    'Keyboard shortcuts',
    'Password',
    'Sessions',
    'Two-factor authentication',
    'Connected apps',
  ]);
});

/* Answers the first three questions. */
async function setUp(page, name, use) {
  if (use) await page.getByRole('radio', { name: use }).click();
  await next(page).click();
  await page.getByLabel('Workspace name').fill(name);
  await next(page).click();
  await create(page).click();
  await expect(firstProject(page)).toBeVisible();
}
const createProject = page => page.getByRole('button', { name: 'Create project' });

test('creates the first project with a template that fits', async ({ page, request }) => {
  await arrive(page, request, 'pertama@e2e.test');
  await setUp(page, 'Studio Pertama', /^Marketing/);
  await expect(page.getByRole('radio', { name: /^Marketing Campaign/ })).toBeChecked();
  await createProject(page).click();
  await expect(page.getByText('Give the project a name')).toBeVisible();
  await page.getByLabel('Project name').fill('Ramadan Sale');
  await createProject(page).click();
  await skipInviting(page);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL('/studio-pertama');
  await expect(page.locator('.content')).toContainText('Ramadan Sale');
  await page.goto('/studio-pertama/project/RS/list');
  await expect(page.locator('.trow').first()).toBeVisible();
});

test('makes one project, also when the first answer got lost', async ({ page, request }) => {
  await arrive(page, request, 'ulangi@e2e.test');
  await setUp(page, 'Studio Ulang');
  let lost = 0;
  await page.route('**/commands', async route => {
    if (lost++) return route.continue();
    await route.fetch(); // the server did it, but the answer never arrives
    await route.abort();
  });
  await page.getByLabel('Project name').fill('Satu Saja');
  await createProject(page).click();
  await expect(page.getByRole('alert')).toContainText("We couldn't reach the server");
  await expect(page.getByLabel('Project name')).toHaveValue('Satu Saja');
  await createProject(page).click();
  await skipInviting(page);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.locator('#side-projects .sproj')).toHaveText([/Satu Saja/]);
});

test('invites people while setting up', async ({ page, request }) => {
  await arrive(page, request, 'ajak@e2e.test');
  await setUp(page, 'Studio Ajak');
  await skip(page).click();
  await page.getByLabel('Email addresses').fill('salah');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(page.getByText("salah isn't a valid email address")).toBeVisible();
  await page.getByLabel('Email addresses').fill('ajak@e2e.test');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(page.getByRole('alert')).toContainText('already in this workspace');
  await page.getByLabel('Email addresses').fill('ajakan-1@e2e.test ajakan-2@e2e.test');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await page.goto('/studio-ajak/members');
  await expect(page.locator('tr[data-ctx=member]')).toHaveCount(3);
  expect(await mailsTo(request, 'ajakan-2@e2e.test')).toHaveLength(1);
});

test('an answer that comes late takes nobody back', async ({ page, request }) => {
  await arrive(page, request, 'telat@e2e.test');
  await setUp(page, 'Studio Telat');
  let answer;
  await page.route('**/commands', async route => {
    await new Promise(resolve => (answer = resolve));
    await route.continue();
  });
  await page.getByLabel('Project name').fill('Satu Saja');
  await createProject(page).click();
  await expect.poll(() => Boolean(answer)).toBe(true);
  await skip(page).click();
  await skipInviting(page);
  const done = page.waitForResponse('**/commands');
  answer();
  await done;
  await page.waitForTimeout(200);
  await expect(page.getByRole('heading', { name: 'Your workspace is ready' })).toBeVisible();
});
