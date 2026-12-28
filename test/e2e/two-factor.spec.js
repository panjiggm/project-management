import { totp } from '../totp.js';
import { PASSWORD, expect, newestLink, reload, signInThere, test, toast, twoFactorOn, workspaceWith } from './helpers.js';

const WRONG = "That code isn't right. Try the newest one in your app.";
const wrong = async key => String((Number(await totp(key)) + 1) % 1_000_000).padStart(6, '0');
const signOut = page => page.request.post('/api/auth/sign-out', { data: {}, headers: { origin: 'http://localhost:5183' } });

test('turns two-factor on and off', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await workspaceWith(page, request, 'kunci');
  let connections = 0;
  page.on('websocket', ws => ws.url().endsWith('/live') && connections++);
  await page.goto('/kunci/settings/2fa');
  await page.getByRole('button', { name: 'Set up two-factor authentication' }).click();
  await page.getByLabel('Password').fill('salah-salah-1');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Your current password is incorrect.')).toBeVisible();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.keyboard.press('Enter');

  await expect(page.getByRole('img', { name: 'QR code' }).locator('svg')).toBeVisible();
  await page.getByRole('button', { name: 'Copy key' }).click();
  const key = await page.evaluate(() => navigator.clipboard.readText());
  const code = page.getByLabel('Enter the 6-digit code');
  await code.fill(await wrong(key));
  await expect(page.getByText(WRONG)).toBeVisible();
  expect(connections).toBe(1);
  // What someone types next replaces the wrong code.
  await page.keyboard.type(await totp(key));
  const codes = page.locator('.codes span');
  await expect(codes).toHaveCount(10);
  const first = await codes.first().innerText();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')).toHaveLength(10);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('assist-projects-recovery-codes.txt');
  await page.getByRole('button', { name: 'I saved these codes' }).click();
  await expect(page.getByText('Two-factor authentication is on')).toBeVisible();

  // The session was replaced, and this tab is connected with the new one.
  await expect.poll(() => connections).toBe(2);
  await expect(page.locator('.side [data-presence]').first()).toHaveAccessibleName('Budi Santoso, online');
  await reload(page);
  await expect(page.getByText('Two-factor authentication is on')).toBeVisible();

  await page.getByRole('button', { name: 'Get new recovery codes' }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(codes).toHaveCount(10);
  expect(await codes.allInnerTexts()).not.toContain(first);
  await page.getByRole('button', { name: 'I saved these codes' }).click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(toast(page, 'Two-factor authentication turned off')).toBeVisible();

  await signOut(page);
  await page.goto('/login');
  await signInThere(page, 'kunci@e2e.test');
  await expect(page).toHaveURL('/kunci');
});

const title = page => page.getByRole('heading', { name: 'Enter your code' });
const field = page => page.getByLabel('6-digit code');

test('asks for a code when signing in', async ({ page, request }) => {
  await workspaceWith(page, request, 'kode');
  const { key } = await twoFactorOn(page);
  await signOut(page);
  await page.goto('/kode/settings/2fa');
  await signInThere(page, 'kode@e2e.test');
  await expect(title(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute('autocomplete', 'one-time-code');
  await page.keyboard.type(await wrong(key));
  await expect(page.getByText(WRONG)).toBeVisible();
  await expect(field(page)).toHaveValue(await wrong(key));
  // This screen has no address of its own.
  await page.reload();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await signInThere(page, 'kode@e2e.test');
  await expect(title(page)).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByLabel('Email')).toHaveValue('kode@e2e.test');
  await signInThere(page, 'kode@e2e.test');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(await totp(key));
  await expect(page).toHaveURL('/kode/settings/2fa');
  await expect(page.getByText('Two-factor authentication is on')).toBeVisible();
});

test('signs in with a recovery code', async ({ page, request }) => {
  await workspaceWith(page, request, 'cadang');
  const { codes } = await twoFactorOn(page);
  const recover = async code => {
    await signOut(page);
    await page.goto('/login');
    await signInThere(page, 'cadang@e2e.test');
    await page.getByRole('button', { name: 'Use a recovery code' }).click();
    await page.getByLabel('Recovery code').fill(code);
    await page.keyboard.press('Enter');
  };
  await recover(codes[0]);
  await expect(page).toHaveURL('/cadang');
  await recover(codes[0]);
  await expect(page.getByText("That recovery code isn't right, or it was already used.")).toBeVisible();
  await page.getByLabel('Recovery code').fill(codes[1]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL('/cadang');
});

test('continues to the invitation after the code', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'penjaga');
  const theirs = await (await browser.newContext()).newPage();
  await workspaceWith(theirs, request, 'tunda');
  const { key } = await twoFactorOn(theirs);
  await signOut(theirs);
  await owner.command('member.invite', { people: [{ id: crypto.randomUUID(), email: 'tunda@e2e.test' }], role: 'member' });
  await theirs.goto(await newestLink(request, 'tunda@e2e.test', 1));
  await theirs.getByRole('button', { name: 'Sign in' }).click();
  await signInThere(theirs, 'tunda@e2e.test');
  await expect(field(theirs)).toBeFocused();
  await theirs.keyboard.type(await totp(key));
  await expect(theirs.getByRole('heading', { name: 'Join Studio' })).toBeVisible();
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/penjaga');
});

test('saves what was waiting after signing in again with a code', async ({ page, request }) => {
  await workspaceWith(page, request, 'habis', { tasks: [{ title: 'One' }, { title: 'Two' }] });
  const { key } = await twoFactorOn(page);
  const connected = page.waitForResponse('**/changes?*');
  await page.goto('/habis/project/WR/list');
  await expect(page.locator('.trow')).toHaveCount(2);
  await connected;
  await signOut(page);
  await page.locator('.trow', { hasText: 'Two' }).locator('[data-a=ctxBtn]').click();
  await page.locator('.pop.floating').getByText('Mark complete').click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await signInThere(page, 'habis@e2e.test');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(await totp(key));
  await expect(page).toHaveURL('/habis/project/WR/list');
  await reload(page);
  await expect(page.locator('.trow.done')).toHaveText(/Two/);
});
