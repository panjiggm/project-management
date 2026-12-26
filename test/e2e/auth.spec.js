import { PASSWORD, createWorkspace, expect, mailsTo, newestLink, signInThere, test, verifiedAccount } from './helpers.js';

const NOT_INVITED = "This email hasn't been invited yet. Ask your workspace admin for an invitation.";

async function signUpThere(page, email) {
  await page.getByLabel('Full name').fill('Budi Santoso');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
}

test('signs up, verifies, signs in and arrives at onboarding', async ({ page, request }) => {
  await page.goto('/signup');
  await signUpThere(page, ' daftar@e2e.test ');
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByText('We sent a verification link to daftar@e2e.test.')).toBeVisible();
  await page.goto(await newestLink(request, 'daftar@e2e.test'));
  await expect(page.getByText('Your email is verified. Sign in to continue.')).toBeVisible();
  await signInThere(page, 'daftar@e2e.test');
  await expect(page).toHaveURL('/onboarding');
});

test('explains that an email is not invited', async ({ page }) => {
  await page.goto('/signup');
  await signUpThere(page, 'orang@asing.test');
  await expect(page.locator('#email-err')).toHaveText(NOT_INVITED);
  await expect(page.getByLabel('Work email')).toHaveValue('orang@asing.test');
  await expect(page.getByLabel('Full name')).toHaveValue('Budi Santoso');
});

test('keeps the email after a wrong password', async ({ page, request }) => {
  await verifiedAccount(request, 'salah@e2e.test');
  await page.goto('/login');
  await signInThere(page, 'salah@e2e.test', 'bukan-ini-1');
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.');
  await expect(page.getByLabel('Email')).toHaveValue('salah@e2e.test');
});

test('says how long to wait after too many attempts', async ({ page }) => {
  await page.goto('/login');
  for (let i = 0; i < 6; i++) {
    const answer = page.waitForResponse('**/api/auth/sign-in/email');
    await signInThere(page, 'siapa@e2e.test', 'bukan-ini-1');
    await answer;
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).not.toHaveAttribute('aria-busy');
  }
  await expect(page.getByRole('alert')).toHaveText(/^Too many attempts\. Try again in \d+ seconds?\.$/);
});

test('a verification link works twice, and a broken one offers a new email', async ({ page, request }) => {
  await page.goto('/signup');
  await signUpThere(page, 'duakali@e2e.test');
  const link = await newestLink(request, 'duakali@e2e.test');

  await page.goto(link.replace(/token=[^&]+/, 'token=rusak'));
  await expect(page.getByRole('heading', { name: "This link doesn't work anymore" })).toBeVisible();
  await page.getByLabel('Email').fill('duakali@e2e.test');
  await page.getByRole('button', { name: 'Resend email' }).click();
  const second = await newestLink(request, 'duakali@e2e.test', 1);

  for (let i = 0; i < 2; i++) {
    await page.goto(second);
    await expect(page.getByText('Your email is verified. Sign in to continue.')).toBeVisible();
  }
});

test('sends a new link when someone signs in before verifying', async ({ page, request }) => {
  await page.goto('/signup');
  await signUpThere(page, 'belum@e2e.test');
  await page.getByRole('button', { name: "I've verified my email" }).click();
  await signInThere(page, 'belum@e2e.test');
  await expect(page.getByRole('alert')).toHaveText("Your email isn't verified yet. Check your inbox.");
  await page.goto(await newestLink(request, 'belum@e2e.test', 1));
  await expect(page.getByText('Your email is verified. Sign in to continue.')).toBeVisible();
});

test('replaces a forgotten password, also while still signed in', async ({ page, request }) => {
  await verifiedAccount(request, 'lupa@e2e.test');
  await page.goto('/login');
  await signInThere(page, 'lupa@e2e.test');
  await expect(page).toHaveURL('/onboarding');

  const before = (await mailsTo(request, 'lupa@e2e.test')).length;
  const other = await page.context().browser().newContext();
  const elsewhere = await other.newPage();
  await elsewhere.goto('/login');
  await elsewhere.getByRole('button', { name: 'Forgot password?' }).click();
  await elsewhere.getByLabel('Email').fill('lupa@e2e.test');
  await elsewhere.getByRole('button', { name: 'Send reset link' }).click();
  await expect(elsewhere.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await other.close();

  const link = await newestLink(request, 'lupa@e2e.test', before);
  await page.goto(link);
  await page.getByLabel('New password').fill('baru-sekali-1');
  await page.getByLabel('Confirm password').fill('baru-sekali-1');
  await page.getByRole('button', { name: 'Reset password' }).click();
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Email')).toBeFocused(); // or the focus moves while the password is being filled in
  await signInThere(page, 'lupa@e2e.test', 'baru-sekali-1');
  await expect(page).toHaveURL('/onboarding');

  await page.goto(link);
  await expect(page.getByRole('heading', { name: "This link doesn't work anymore" })).toBeVisible();
  await page.getByRole('button', { name: 'Get a new link' }).click();
  await expect(page).toHaveURL('/forgot');
});

test('returns to the page that asked for a sign-in', async ({ page, request }) => {
  await verifiedAccount(request, 'lanjut@e2e.test');
  await page.goto('/login');
  await signInThere(page, 'lanjut@e2e.test');
  await expect(page).toHaveURL('/onboarding');
  await createWorkspace(page, 'Kopi', 'kopi');
  await page.context().clearCookies();

  await page.goto('/kopi/settings/password');
  await expect(page).toHaveURL('/login?next=%2Fkopi%2Fsettings%2Fpassword');
  await signInThere(page, 'lanjut@e2e.test');
  await expect(page).toHaveURL('/kopi/settings/password');
});

test('never leaves the app after a sign-in', async ({ page, request }) => {
  await verifiedAccount(request, 'luar@e2e.test');
  await page.goto('/login?next=https://evil.test');
  await signInThere(page, 'luar@e2e.test');
  await expect(page).toHaveURL('/onboarding');
});

test('signs out on the server too', async ({ page, request }) => {
  await verifiedAccount(request, 'keluar@e2e.test');
  await page.goto('/login');
  await signInThere(page, 'keluar@e2e.test');
  await expect(page).toHaveURL('/onboarding');
  await createWorkspace(page, 'Teh', 'teh');
  await page.goto('/teh');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await page.goto('/teh');
  await expect(page).toHaveURL('/login?next=%2Fteh');
});

test('explains why Google sent someone back', async ({ page }) => {
  await page.goto('/login?error=SIGNUP_NOT_ALLOWED');
  await expect(page.getByRole('alert')).toHaveText(NOT_INVITED);
  await page.goto('/login?error=%3Cb%3Eapa%3C%2Fb%3E');
  await expect(page.getByRole('alert')).toHaveText("Signing in with Google didn't work. Try again.");
});

test('offers only the sign-in providers that are set up', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue with/ })).toHaveCount(0);
  await page.route('**/api/config', r => r.fulfill({ json: { providers: ['google'] } }));
  await page.reload();
  await expect(page.getByRole('button', { name: /Continue with/ })).toHaveText(['Continue with Google']);
});
