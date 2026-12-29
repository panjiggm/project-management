import { totp } from '../totp.js';
import { PASSWORD, expect, signInThere, test, toast, twoFactorOn, verifiedAccount, workspaceWith } from './helpers.js';

const ORIGIN = 'http://localhost:5183';
const CALLBACK = 'http://localhost:5199/callback';
const post = (request, path, data) => request.post(path, { data, headers: { origin: ORIGIN } });

/* An app on this computer that wants access. Answers with the address it opens in the browser. */
async function appAsks(page, request, name = 'Claude') {
  await page.route(`${CALLBACK}**`, r => r.fulfill({ contentType: 'text/html', body: '<h1>Back in the app</h1>' }));
  const app = await post(request, '/api/auth/oauth2/register', {
    client_name: name,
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
  await expect(page.getByText('Go back to the app and connect again.')).toBeVisible();
});

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'; // belongs to the code_challenge above
/* The app trades the code for a token. */
async function tokenFor(request, ask, code) {
  const r = await request.post('/api/auth/oauth2/token', {
    headers: { origin: ORIGIN },
    form: {
      grant_type: 'authorization_code',
      client_id: new URL(ask, ORIGIN).searchParams.get('client_id'),
      code,
      redirect_uri: CALLBACK,
      code_verifier: VERIFIER,
      resource: `${ORIGIN}/api/mcp`,
    },
  });
  return (await r.json()).access_token;
}
/* The status that the app gets when it uses its token. */
const useToken = async (request, token) =>
  (
    await request.post('/api/mcp', {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    })
  ).status();

test('shows and disconnects an app', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await workspaceWith(page, request, 'izin-putus');
  await page.goto('/izin-putus/settings/apps');
  const none = page.getByText('No apps are connected.');
  await expect(none).toBeVisible();
  await expect(page.getByText(`${ORIGIN}/api/mcp`)).toBeVisible();
  await press(page, 'Copy address');
  await expect(toast(page, 'Copied to clipboard')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${ORIGIN}/api/mcp`);

  // An app chooses its own name, so it must show as plain text, and a long one must not break anything.
  const connectApp = async name => {
    const ask = await appAsks(page, request, name);
    await page.goto(ask);
    await press(page, 'Allow');
    const token = await tokenFor(request, ask, (await answered(page)).get('code'));
    expect(await useToken(request, token)).toBe(200);
    return token;
  };
  const token = await connectApp('<b>Claude</b>');
  const longName = 'x'.repeat(119);
  const longToken = await connectApp(longName);

  // The list of sessions says that signing out doesn't end this, and leads here.
  await page.goto('/izin-putus/settings/sessions');
  await expect(page.getByText('Connected apps stay connected when you sign out.')).toBeVisible();
  await page.locator('.set-body').getByRole('button', { name: 'Connected apps' }).click();
  await expect(page).toHaveURL('/izin-putus/settings/apps');
  await expect(page.getByText('<b>Claude</b>', { exact: true })).toBeVisible();
  await expect(page.getByText('localhost:5199 · Connected just now')).toHaveCount(2);

  const button = name => page.locator('.srow', { hasText: name }).getByRole('button', { name: 'Disconnect', exact: true });
  const dialog = page.getByRole('dialog');
  const confirm = () => dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  const disconnect = async name => {
    await button(name).click();
    await expect(dialog).toContainText('It will lose access right away. You can connect it again later.');
    await confirm();
  };

  await page.setViewportSize({ width: 375, height: 812 });
  await button(longName).click();
  const heading = dialog.getByRole('heading');
  await expect(heading).toBeVisible();
  expect(await heading.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // When it doesn't work, the app still has access and stays in the list.
  await page.route('**/api/me/connections/*/revoke', r => r.abort());
  await disconnect('<b>Claude</b>');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('<b>Claude</b>', { exact: true })).toBeVisible();
  expect(await useToken(request, token)).toBe(200);
  await page.unroute('**/api/me/connections/*/revoke');

  // While one is on its way, another one can't be asked for, and the page says so.
  let release;
  const held = new Promise(resolve => (release = resolve));
  await page.route('**/api/me/connections/*/revoke', async r => {
    await held;
    await r.continue();
  });
  await disconnect('<b>Claude</b>');
  await button(longName).click();
  await expect(toast(page, 'Still disconnecting the other app. Try again in a moment.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await button('<b>Claude</b>').focus();
  release();
  await expect(toast(page, 'App disconnected')).toBeVisible();
  await page.unroute('**/api/me/connections/*/revoke');

  // Only that one is gone.
  await expect(page.getByText('<b>Claude</b>', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(longName, { exact: true })).toBeVisible();
  expect(await useToken(request, token)).toBe(401);
  expect(await useToken(request, longToken)).toBe(200);
  await expect(button(longName)).toBeFocused();

  await disconnect(longName);
  await expect(none).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy address' })).toBeFocused();
  expect(await useToken(request, longToken)).toBe(401);
});

test("offers to try again when the list can't be loaded", async ({ page, request }) => {
  await workspaceWith(page, request, 'izin-muat');
  await page.route('**/api/me/connections', r => r.abort());
  await page.goto('/izin-muat/settings/apps');
  await expect(page.getByText("We couldn't load your connected apps.")).toBeVisible();
  await expect(page.getByText('No apps are connected.')).toHaveCount(0);
  await page.unroute('**/api/me/connections');
  await press(page, 'Try again');
  await expect(page.getByText('No apps are connected.')).toBeVisible();
});
