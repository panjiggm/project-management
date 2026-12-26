import { totp } from '../totp.js';
import { PASSWORD, expect, reload, signInThere, test, toast, workspaceWith } from './helpers.js';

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
