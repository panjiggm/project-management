import { totp } from '../totp.js';
import { PASSWORD, expect, signInThere, test, twoFactorOn, verifiedAccount, workspaceWith } from './helpers.js';

const ORIGIN = 'http://localhost:5183';
const CALLBACK = 'http://localhost:5199/callback';
const post = (request, path, data) => request.post(path, { data, headers: { origin: ORIGIN } });

/* An app on this computer that wants access. Answers with the address it opens in the browser. */
async function appAsks(page, request) {
  await page.route(`${CALLBACK}**`, r => r.fulfill({ contentType: 'text/html', body: '<h1>Back in the app</h1>' }));
  const app = await post(request, '/api/auth/oauth2/register', {
    client_name: 'Claude',
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  });
  const { client_id } = await app.json();
  return `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    scope: 'projects offline_access',
    state: 'keadaan+1/2=',
    resource: `${ORIGIN}/api/mcp`,
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
  })}`;
}
const title = page => page.getByRole('heading', { name: 'Connect Claude to Assist Projects?' });
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
/* What the app hears. */
async function answered(page) {
  await expect(page.getByRole('heading', { name: 'Back in the app' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.origin + url.pathname).toBe(CALLBACK);
  expect(url.searchParams.get('state')).toBe('keadaan+1/2=');
  return url.searchParams;
}
const allowed = async page => expect((await answered(page)).get('code')).toBeTruthy();
const signIn = async (page, email) => expect((await post(page.request, '/api/auth/sign-in/email', { email, password: PASSWORD })).status()).toBe(200);
/* The same address, as if it had been open for too long. */
const tooOld = url => url.replace(/([?&]exp=)\d+/, '$11');

test('allows an app when already signed in', async ({ page, request }) => {
  await workspaceWith(page, request, 'izin');
  // Taken literally, this asks for a new sign-in without end.
  await page.goto(`${await appAsks(page, request)}&prompt=login&max_age=0`);
  await expect(title(page)).toBeVisible();
  await expect(page.getByText('izin@e2e.test')).toBeVisible();
  await expect(page.getByText("You'll be sent to an app on this computer")).toBeVisible();
  await press(page, 'Allow');
  await allowed(page);
});

/* This person has no workspace yet, and isn't asked to make one first. */
test('signs in first and comes back', async ({ page, request }) => {
  await verifiedAccount(request, 'izin-masuk@e2e.test');
  await page.goto(await appAsks(page, request));
  await expect(page).toHaveURL('/login?next=%2Fconnect');
  await signInThere(page, 'izin-masuk@e2e.test');
  await expect(title(page)).toBeVisible();
  await press(page, 'Allow');
  await allowed(page);
});

test('signs in with a code first and comes back', async ({ page, request }) => {
  await workspaceWith(page, request, 'izin-kode');
  const { key } = await twoFactorOn(page);
  await page.context().clearCookies();
  await page.goto(await appAsks(page, request));
  await signInThere(page, 'izin-kode@e2e.test');
  await expect(page.getByLabel('6-digit code')).toBeFocused();
  await page.keyboard.type(await totp(key));
  await expect(title(page)).toBeVisible();
  await press(page, 'Allow');
  await allowed(page);
});

test('starts again when signing in took too long', async ({ page, request }) => {
  await verifiedAccount(request, 'izin-lama@e2e.test');
  const ask = await appAsks(page, request);
  // The login screen takes the request out of the address, so keep the one that it arrived with.
  const arrived = page.waitForRequest(r => r.url().includes('/connect?'));
  await page.goto(ask);
  const old = tooOld((await arrived).url());
  expect(old).toContain('exp=1&');
  await page.goto(old);
  await signInThere(page, 'izin-lama@e2e.test');
  await expect(title(page)).toBeVisible();

  // Now it gets old while the page is open. The first answer comes too late, and the page asks again.
  await page.goto(tooOld(page.url()));
  await expect(title(page)).toBeVisible();
  await press(page, 'Allow');
  await expect(page).not.toHaveURL(/[?&]exp=1&/);
  await expect(title(page)).toBeVisible();
  await press(page, 'Allow');
  await allowed(page);
});

test('asks again after signing in when the app wants that', async ({ page, request }) => {
  await verifiedAccount(request, 'izin-ulang@e2e.test');
  await signIn(page, 'izin-ulang@e2e.test');
  const ask = await appAsks(page, request);
  await page.goto(ask);
  await press(page, 'Allow');
  await allowed(page);
  // Without the prompt, someone who allowed the app before isn't asked again.
  const straight = await page.request.get(ask, { maxRedirects: 0 });
  expect(straight.headers().location).toContain(`${CALLBACK}?code=`);

  for (const prompt of ['consent', 'login consent']) {
    await page.context().clearCookies();
    await page.goto(`${ask}&prompt=${encodeURIComponent(prompt)}`);
    await signInThere(page, 'izin-ulang@e2e.test');
    await expect(title(page)).toBeVisible();
    await press(page, 'Allow');
    await allowed(page);
  }
});

test('never connects after Cancel, also when the request is too old', async ({ page, request }) => {
  await verifiedAccount(request, 'izin-batal@e2e.test');
  await signIn(page, 'izin-batal@e2e.test');
  const ask = await appAsks(page, request);
  await page.goto(ask);
  await expect(title(page)).toBeVisible();
  const old = tooOld(page.url());
  await press(page, 'Allow');
  await allowed(page);

  await page.goto(old);
  await press(page, 'Cancel');
  const expired = page.getByRole('heading', { name: 'This request has expired' });
  await expect(expired).toBeFocused();
  await page.reload();
  await expect(expired).toBeVisible();
  await expect(page).toHaveURL('/connect');
});

test('says no', async ({ page, request }) => {
  await verifiedAccount(request, 'izin-tolak@e2e.test');
  await page.goto(await appAsks(page, request));
  await signInThere(page, 'izin-tolak@e2e.test');
  await expect(title(page)).toBeVisible();
  await press(page, 'Cancel');
  const back = await answered(page);
  expect([back.get('error'), back.has('code')]).toEqual(['access_denied', false]);
  // The request is gone with the answer.
  await page.goto('/connect');
  await expect(page.getByRole('heading', { name: 'This request has expired' })).toBeVisible();
});

test('switches to another account', async ({ page, request }) => {
  await workspaceWith(page, request, 'izin-tukar');
  await verifiedAccount(request, 'izin-lain@e2e.test');
  await page.goto(await appAsks(page, request));
  await expect(page.getByText('izin-tukar@e2e.test')).toBeVisible();
  await press(page, 'Use another');
  await expect(page).toHaveURL('/login?next=%2Fconnect');
  await signInThere(page, 'izin-lain@e2e.test');
  await expect(title(page)).toBeVisible();
  await expect(page.getByText('izin-lain@e2e.test')).toBeVisible();

  // Someone signs in as the first person in another tab. Allow must not count for them unseen.
  await signIn(page, 'izin-tukar@e2e.test');
  await press(page, 'Allow');
  await expect(page.getByRole('alert')).toContainText('another account');
  await expect(page.getByText('izin-tukar@e2e.test')).toBeVisible();
  await press(page, 'Allow');
  await allowed(page);
});

test('explains an address without a request', async ({ page }) => {
  await page.goto('/connect');
  await expect(page.getByRole('heading', { name: 'This request has expired' })).toBeVisible();
  await expect(page.getByText('Go back to Claude and connect again.')).toBeVisible();
});
