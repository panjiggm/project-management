import { test as base, expect } from '@playwright/test';
import { keyIn, totp } from '../totp.js';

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

/* Someone who is signed in to a workspace of their own, filled through the API.
   projects: [{ name, … }], tasks: [{ title, project: which one, … }]. Answers with { slug, me, projects: ids, tasks: ids, command }. */
export async function workspaceWith(page, request, slug, { projects = [{ name: 'Web Redesign' }], tasks = [] } = {}) {
  const email = `${slug}@e2e.test`;
  await verifiedAccount(request, email);
  expect((await post(page.request, '/api/auth/sign-in/email', { email, password: PASSWORD })).status()).toBe(200);
  await createWorkspace(page, 'Studio', slug);
  const me = (await (await page.request.get('/api/me')).json()).workspaces[0].memberId;
  const command = async (type, payload) => {
    const r = await post(page.request, `/api/w/${slug}/commands`, { id: crypto.randomUUID(), type, payload });
    expect(r.status(), await r.text()).toBe(200);
  };
  const ids = { projects: [], tasks: [] };
  for (const p of projects) {
    const id = crypto.randomUUID();
    await command('project.create', { id, desc: '', icon: 'globe', color: 'blue', lead: me, start: '2026-12-01', due: '2027-12-31', template: 'blank', ...p });
    ids.projects.push(id);
  }
  for (const { project = 0, ...t } of tasks) {
    const id = crypto.randomUUID();
    await command('task.create', { id, project: ids.projects[project], ...t });
    ids.tasks.push(id);
  }
  return { slug, me, ...ids, command };
}
/* The same person in a second browser. Its errors fail the test too, when check() is called at the end. */
export async function secondBrowser(browser, page) {
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const other = await context.newPage();
  const errors = [];
  other.on('pageerror', e => errors.push(e.message));
  return { other, context, check: () => expect(errors).toEqual([]) };
}
/* Opens a page again, once everything on it has been saved. */
export async function saved(page) {
  await expect.poll(() => page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
}
export async function reload(page) {
  await saved(page);
  await page.reload();
}
export const toast = (page, text) => page.locator('.toast', { hasText: text });

/* Someone who was invited to the workspace of "owner" (see workspaceWith), and joined, in a browser of their own.
   Their address isn't in the list of people who may sign up. Call check() at the end, like with secondBrowser. */
export async function joined(browser, request, owner, { email, role = 'member', name = 'Sari Dewi', project, perm }) {
  await owner.command('member.invite', { people: [{ id: crypto.randomUUID(), email }], role, project, perm });
  const token = (await newestLink(request, email)).split('/').at(-1);
  await verifiedAccount(request, email, name);
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  expect((await post(page.request, '/api/auth/sign-in/email', { email, password: PASSWORD })).status()).toBe(200);
  expect((await post(page.request, '/api/invites/accept', { token })).status()).toBe(200);
  const { workspaces } = await (await page.request.get('/api/me')).json();
  return { page, context, me: workspaces.find(w => w.slug === owner.slug).memberId, check: () => expect(errors).toEqual([]) };
}

/* Turns two-factor on for whoever is signed in on this page, without the screens. key: what is in their app now. */
export async function twoFactorOn(page) {
  const setup = await (await post(page.request, '/api/auth/two-factor/enable', { password: PASSWORD })).json();
  const key = keyIn(setup.totpURI);
  expect((await post(page.request, '/api/auth/two-factor/verify-totp', { code: await totp(key) })).status()).toBe(200);
  return { key, codes: setup.backupCodes };
}
