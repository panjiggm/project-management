import { test as plain } from '@playwright/test';
import { createWorkspace, expect, signInThere, test, verifiedAccount, workspaceWith } from './helpers.js';

test('sends the security headers with every page', async ({ request }) => {
  for (const path of ['/', '/login', '/connect?client_id=x', '/kopi/settings/profile']) {
    const headers = (await request.get(path, { headers: { accept: 'text/html' } })).headers();
    const policy = headers['content-security-policy'];
    expect(policy, path).toContain("default-src 'self'");
    expect(policy, path).toContain("script-src 'self';");
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
  }
});

/* helpers.js fails every test in which the browser blocks something. This one visits the main pages in a row. */
test('blocks nothing the app needs', async ({ page, request }) => {
  await verifiedAccount(request, 'aman@e2e.test');
  await page.goto('/login');
  await signInThere(page, 'aman@e2e.test');
  await expect(page).toHaveURL('/onboarding');
  await createWorkspace(page, 'Aman', 'aman');
  await page.goto('/aman');
  await expect(page.getByText('No projects yet')).toBeVisible();
  for (const sec of ['profile', 'appearance', 'language', 'datetime', 'preferences', 'shortcuts', 'password', 'sessions']) {
    await page.goto(`/aman/settings/${sec}`);
    await expect(page.locator('.set-body h1, .set-body h2').first()).toBeVisible();
  }
});

/* Only the pictures are made up here. helpers.js fails the test when the policy blocks them. */
test('shows photos from Google, and the initials when one does not load', async ({ page, request }) => {
  const { slug } = await workspaceWith(page, request, 'potret');
  const photo = 'https://lh3.googleusercontent.com/a/potret=s96-c';
  await page.route('**/bootstrap', async r => {
    const answer = await r.fetch();
    const json = await answer.json();
    await r.fulfill({ response: answer, json: { ...json, members: json.members.map(m => ({ ...m, photo })) } });
  });
  let works = true;
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="teal"/></svg>';
  await page.route(photo, r => (works ? r.fulfill({ contentType: 'image/svg+xml', body: picture }) : r.abort()));
  const mine = page.locator('.set-body .av.xl');
  const width = () => mine.locator('img').evaluate(img => (img.complete ? img.naturalWidth : -1));
  await page.goto(`/${slug}/settings/profile`);
  await expect.poll(width).toBe(96);
  await expect(page.getByText('Your photo comes from Google.')).toBeVisible();
  works = false;
  await page.reload();
  await expect.poll(width).toBe(0);
  await expect(mine).toHaveText('BS');
});

/* The plain test, because Google's font server refuses the address header that helpers.js adds. */
plain('loads the font', async ({ page }) => {
  await page.goto('/login');
  await expect.poll(() => page.evaluate(() => [...document.fonts].some(f => f.family.includes('Geist') && f.status === 'loaded'))).toBe(true);
});

/* The plain test, because here something is meant to be blocked. */
plain('blocks a script that was slipped into the page', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.slipped = true';
    document.body.append(script);
    return window.slipped === true;
  });
  expect(ran).toBe(false);
});
