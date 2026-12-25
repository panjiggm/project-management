import { test as plain } from '@playwright/test';
import { createWorkspace, expect, signInThere, test, verifiedAccount } from './helpers.js';

test('sends the security headers with every page', async ({ request }) => {
  for (const path of ['/', '/login', '/kopi/settings/profile']) {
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
