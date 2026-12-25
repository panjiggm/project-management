import { PASSWORD, createWorkspace, expect, signInThere, test, verifiedAccount } from './helpers.js';

const NEW_PASSWORD = 'baru-sekali-1';

/* Signs in and opens a settings page of a fresh workspace. */
async function openSettings(page, request, email, slug, sec) {
  await verifiedAccount(request, email);
  await page.goto('/login');
  await signInThere(page, email);
  await expect(page).toHaveURL('/onboarding');
  await createWorkspace(page, slug, slug);
  await page.goto(`/${slug}/settings/${sec}`);
}
/* The same person in a second browser. */
async function elsewhere(browser, email, slug) {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:5183' })).newPage();
  await page.goto('/login');
  await signInThere(page, email);
  await expect(page).toHaveURL(`/${slug}`);
  return page;
}
async function changePassword(page, current, next, again = next) {
  await page.getByLabel('Current password').fill(current);
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Confirm new password').fill(again);
  await page.getByRole('button', { name: 'Update password' }).click();
}

test('changes the name everywhere', async ({ page, request }) => {
  await openSettings(page, request, 'nama@e2e.test', 'nama', 'profile');
  await page.getByLabel('Full name').fill('  ');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Enter your name')).toBeVisible();
  await page.getByLabel('Full name').fill('Sari Dewi');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile updated')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toContainText('Sari Dewi');
  await expect(page.getByLabel('Full name')).toHaveValue('Sari Dewi');
  await expect(page.getByLabel('Title')).toHaveCount(0);
});

test('changes the password and signs out the other browser', async ({ page, request, browser }) => {
  await openSettings(page, request, 'sandi@e2e.test', 'sandi', 'password');
  const other = await elsewhere(browser, 'sandi@e2e.test', 'sandi');

  await changePassword(page, 'bukan-ini-1', NEW_PASSWORD);
  await expect(page.getByText('Your current password is incorrect.')).toBeVisible();
  await expect(page.getByLabel('Confirm new password')).toHaveValue(NEW_PASSWORD);
  await changePassword(page, PASSWORD, NEW_PASSWORD, 'lain-lagi-1');
  await expect(page.getByText("Passwords don't match")).toBeVisible();
  await changePassword(page, PASSWORD, NEW_PASSWORD);
  await expect(page.getByText('Password updated. Other sessions were signed out.')).toBeVisible();
  await expect(page.getByLabel('Current password')).toHaveValue('');

  await other.reload();
  await expect(other).toHaveURL('/login?next=%2Fsandi');
  await signInThere(other, 'sandi@e2e.test', NEW_PASSWORD);
  await expect(other).toHaveURL('/sandi');
  await page.reload();
  await expect(page).toHaveURL('/sandi/settings/password');
  await other.context().close();
});

test('shows every session and ends the others', async ({ page, request, browser }) => {
  await openSettings(page, request, 'sesi@e2e.test', 'sesi', 'sessions');
  const all = page.getByRole('button', { name: 'Sign out of all other sessions' });
  await expect(page.getByText('This device')).toBeVisible();
  await expect(all).toBeDisabled();

  const other = await elsewhere(browser, 'sesi@e2e.test', 'sesi');
  await page.reload();
  await expect(page.getByText('Chrome')).toHaveCount(2);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByText('Chrome')).toHaveCount(1);
  await other.reload();
  await expect(other).toHaveURL('/login?next=%2Fsesi');

  await signInThere(other, 'sesi@e2e.test');
  await expect(other).toHaveURL('/sesi');
  await page.reload();
  await all.click();
  await page.getByRole('button', { name: 'Sign out others' }).click();
  await expect(page.getByText('Chrome')).toHaveCount(1);
  await other.reload();
  await expect(other).toHaveURL('/login?next=%2Fsesi');
  await other.context().close();
});

test('offers another try when the sessions do not load', async ({ page, request }) => {
  await openSettings(page, request, 'muat@e2e.test', 'coba', 'profile');
  await page.route('**/api/me/sessions', r => r.abort());
  await page.getByRole('button', { name: 'Sessions' }).click();
  await expect(page.getByText("We couldn't load your sessions.")).toBeVisible();
  await page.unroute('**/api/me/sessions');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('This device')).toBeVisible();
});

test('never reports a change the server refused', async ({ page, request }) => {
  await openSettings(page, request, 'tolak@e2e.test', 'tolak', 'password');
  await page.route('**/api/auth/change-password', r => r.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }));
  const reloaded = page.waitForResponse('**/api/me');
  await changePassword(page, PASSWORD, NEW_PASSWORD);
  await reloaded;
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Password updated')).toHaveCount(0);
});
