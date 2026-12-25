import { test as base, expect } from '@playwright/test';

export { expect };
export const PASSWORD = 'rahasia-123';

/* Every test has its own address, so the sign-in limit of one doesn't stop another. Script errors fail the test,
   and so does anything the security policy in public/_headers blocks. */
let n = 0;
export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the braces
  extraHTTPHeaders: async ({}, use, info) => use({ 'cf-connecting-ip': `10.${info.workerIndex}.0.${++n}` }),
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.exposeFunction('reportBlocked', what => errors.push(what));
    await page.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', e => window.reportBlocked(`${e.effectiveDirective} blocked ${e.blockedURI}`)),
    );
    await use(page);
    expect(errors).toEqual([]);
  },
});

/* The link in the newest email to someone. "after" skips the ones that were already there. */
export async function mailsTo(request, email) {
  const mails = await (await request.get('/api/dev/outbox')).json();
  return mails.filter(m => m.to === email).map(m => m.text.match(/http:\S+/)[0]);
}
export async function newestLink(request, email, after = 0) {
  await expect.poll(async () => (await mailsTo(request, email)).length).toBeGreaterThan(after);
  return (await mailsTo(request, email)).at(-1);
}

const post = (request, path, data) => request.post(path, { data, headers: { origin: 'http://localhost:5183' } });

/* An account that is verified but not signed in, made without the screens. */
export async function verifiedAccount(request, email, name = 'Budi Santoso') {
  expect((await post(request, '/api/auth/sign-up/email', { name, email, password: PASSWORD })).status()).toBe(200);
  await request.get(await newestLink(request, email));
}
export async function createWorkspace(page, name, slug) {
  expect((await post(page.request, '/api/workspaces', { name, slug, color: '#5A67D8' })).status()).toBe(201);
}
export async function signInThere(page, email, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
