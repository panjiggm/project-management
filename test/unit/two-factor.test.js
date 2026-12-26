import { beforeEach, expect, it, vi } from 'vitest';
import { el, fields, reset, said, settle, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: name => `<i class="${name}"></i>`, I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/core/theme.js', () => ({ applyPrefs() {}, effectiveDark: () => false }));
const renew = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/live.js', () => ({ live: { renew, watch() {} }, watchLive() {} }));
vi.mock('../../src/shell/boot.js', () => ({ start: vi.fn(), openAddress() {}, renderBoot: () => '' }));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: vi.fn() }));
const { ApiFailure, api } = await import('../../src/sync/api.js');
const { S } = await import('../../src/core/store.js');
const { start } = await import('../../src/shell/boot.js');
const { showPage } = await import('../../src/shell/render.js');
const { A, IN } = await import('../../src/actions/actions.js');
for (const name of ['auth', 'two-factor']) await import(`../../src/actions/${name}.js`);

const KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = ['aaaaa-11111', 'bbbbb-22222'];
const html = () => document.querySelector('#app').innerHTML;
const open = () => showPage('settings', { sec: '2fa' });
const type = value => IN.tfaCode({ value });
let answers;
beforeEach(() => {
  reset(S);
  toasts.length = 0;
  start.mockReset();
  Object.assign(S, { email: 'budi@mail.com', twoFactor: false });
  Object.assign(S.ui, { boot: 'ready', auth: null, route: 'home', params: {}, tfa: null, errors: {} });
  Object.assign(fields, { '#app': '', '#layer': '', '#tfa-pw': 'rahasia-123' });
  answers = {
    enable: { method: 'totp', totpURI: `otpauth://totp/Assist%20Projects:budi%40mail.com?secret=${KEY}&issuer=Assist+Projects`, backupCodes: CODES },
    'verify-totp': {},
    'verify-backup-code': {},
    'generate-backup-codes': { backupCodes: ['ccccc-33333'] },
    disable: { status: true },
  };
  api.mockReset().mockImplementation(async path => {
    const answer = answers[path.split('/').at(-1)];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  open();
});
async function toScan() {
  A.tfaAsk(el({ v: 'on' }));
  await A.tfaPassword();
}
async function toCodes() {
  await toScan();
  type('123456');
  await settle();
}

it('shows a key, asks for a code, and then shows the recovery codes', async () => {
  expect(html()).toContain('Two-factor authentication is off');
  await toScan();
  expect(html()).toMatch(/<svg[^>]*viewBox/);
  expect(html()).toContain('JBSW Y3DP EHPK 3PXP');
  expect(html()).not.toContain(CODES[0]);
  type('123 45');
  expect(api).toHaveBeenCalledTimes(1);
  type('123 456');
  await settle();
  expect(api).toHaveBeenLastCalledWith('/api/auth/two-factor/verify-totp', { method: 'POST', body: { code: '123456' } });
  expect(S.twoFactor).toBe(true);
  expect(renew).toHaveBeenCalled();
  expect(html()).toContain(CODES[1]);
  expect(html()).not.toContain('JBSW');
  A.tfaDone();
  expect(html()).toContain('Two-factor authentication is on');
  expect(html()).not.toContain(CODES[1]);
});
it('forgets the key and codes when leaving', async () => {
  for (const steps of [toScan, toCodes]) {
    S.twoFactor = false;
    await steps();
    expect(S.ui.tfa).not.toBeNull();
    showPage('settings', { sec: 'password' });
    expect(JSON.stringify(S.ui)).not.toMatch(new RegExp(`${KEY}|${CODES[0]}`));
    open();
    expect(html()).not.toMatch(/JBSW|aaaaa/);
  }
});
it('keeps what was typed after a wrong code', async () => {
  await toScan();
  answers['verify-totp'] = new ApiFailure(401, 'INVALID_CODE', 'Invalid code');
  type('654321');
  await settle();
  expect(html()).toContain('That code isn&#39;t right. Try the newest one in your app.');
  expect(html()).toContain('value="654321"');
  expect(html()).toContain('JBSW');
  expect([S.twoFactor, start.mock.calls.length]).toEqual([false, 0]);
  // Nothing is sent again by itself.
  type('654321');
  await settle();
  expect(api).toHaveBeenCalledTimes(2);
  type('654322');
  await settle();
  expect(api).toHaveBeenCalledTimes(3);
});
it('says so when the codes are lost because someone left too early', async () => {
  await toScan();
  type('123456');
  showPage('home', {});
  await settle();
  expect([S.twoFactor, S.ui.tfa, said()]).toEqual([true, null, 'Two-factor authentication is on. Get your recovery codes in the settings.']);
});

it('asks for the password for new recovery codes and to turn it off', async () => {
  S.twoFactor = true;
  A.tfaAsk(el({ v: 'codes' }));
  answers['generate-backup-codes'] = new ApiFailure(400, 'INVALID_PASSWORD', 'Invalid password');
  await A.tfaPassword();
  expect(html()).toContain('Your current password is incorrect.');
  answers['generate-backup-codes'] = { backupCodes: ['ccccc-33333'] };
  await A.tfaPassword();
  expect(html()).toContain('ccccc-33333');
  A.tfaDone();
  A.tfaAsk(el({ v: 'off' }));
  fields['#tfa-pw'] = '';
  await A.tfaPassword();
  expect(html()).toContain('Enter your password');
  fields['#tfa-pw'] = 'rahasia-123';
  await A.tfaPassword();
  expect([S.twoFactor, said()]).toEqual([false, 'Two-factor authentication turned off']);
  expect(html()).toContain('Two-factor authentication is off');
});
it('asks to sign in again when the session has ended', async () => {
  await toScan();
  answers['verify-totp'] = new ApiFailure(401, 'INVALID_TWO_FACTOR_COOKIE', 'Invalid');
  type('123456');
  await settle();
  expect([start.mock.calls.length, S.twoFactor]).toEqual([1, false]);
});

const signIn = async () => {
  Object.assign(fields, { '#l-email': 'budi@mail.com', '#l-pw': 'rahasia-123', '#l-rem': '' });
  S.ui.auth = 'login';
  answers.email = { twoFactorRedirect: true, twoFactorMethods: ['totp'] };
  await A.doLogin();
};
it('asks for the code after the password, and starts once it is right', async () => {
  await signIn();
  expect([S.ui.auth, start.mock.calls.length]).toEqual(['code', 0]);
  expect(html()).toContain('Enter your code');
  answers['verify-totp'] = new ApiFailure(429, 'ACCOUNT_TEMPORARILY_LOCKED', 'Locked');
  type('111111');
  await settle();
  expect(html()).toContain('Too many wrong codes. Try again in 15 minutes.');
  answers['verify-totp'] = {};
  type('123456');
  await settle();
  expect(start).toHaveBeenCalledOnce();
});
it.each([
  ['INVALID_TWO_FACTOR_COOKIE', 401, 'This took too long. Sign in again.'],
  ['TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 400, 'Too many wrong codes. Sign in again.'],
])('goes back to the password after %s', async (code, status, message) => {
  await signIn();
  answers['verify-totp'] = new ApiFailure(status, code, 'No');
  type('123456');
  await settle();
  expect([S.ui.auth, S.ui.tfa, S.ui.errors]).toEqual(['login', null, { form: message }]);
  expect(html()).toContain('value="budi@mail.com"');
});
it('takes a recovery code the way people type it', async () => {
  await signIn();
  A.tfaOther();
  expect(html()).toContain('Recovery code');
  fields['#tfa-rec'] = '';
  await A.tfaRecover();
  expect(html()).toContain('Enter one of your recovery codes');
  for (const typed of ['aaaaa-11111', ' aaaaa 11111 ', 'aaaaa11111']) {
    fields['#tfa-rec'] = typed;
    await A.tfaRecover();
    expect(api).toHaveBeenLastCalledWith('/api/auth/two-factor/verify-backup-code', { method: 'POST', body: { code: 'aaaaa-11111' } });
  }
  A.tfaOther();
  expect(html()).toContain('6-digit code');
});
