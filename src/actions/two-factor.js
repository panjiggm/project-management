/* =====================================================================
   ACTIONS: turning two-factor sign-in on and off
   ===================================================================== */
import { APP_NAME } from '../../shared/app-name.js';
import { $ } from '../core/utils.js';
import { S } from '../core/store.js';
import { render } from '../shell/render.js';
import { disableTwoFactor, enableTwoFactor, newRecoveryCodes, verifyCode } from '../sync/account.js';
import { live } from '../sync/live.js';
import { copy, toast } from '../ui/toast.js';
import { A, IN } from './actions.js';
import { sendSignedIn } from './account.js';
import { showErrors } from './auth.js';

/* The next step of what someone is doing on this page, or null for its start. */
function show(tfa) {
  Object.assign(S.ui, { tfa, errors: {} });
  render();
  $('#tfa-pw, #tfa-code')?.focus();
}
A.tfaAsk = el => show({ step: 'password', why: el.dataset.v });
A.tfaCancel = A.tfaDone = () => show(null);

/* The picture is made here, so the key goes nowhere. Without it there is still the key to type over. */
const qrOf = uri =>
  import('uqr').then(
    ({ renderSVG }) => renderSVG(uri),
    () => null,
  );

/* Runs a request that already changed something when its answer comes. "lost" tells someone who left what they missed. */
async function change(buttonId, request, lost) {
  let done = false;
  const here = await sendSignedIn(buttonId, async () => {
    await request();
    done = true;
  });
  if (done && !here && lost) toast(lost, { kind: 'info', ms: 10_000 });
  return here && !S.ui.auth;
}

A.tfaPassword = async () => {
  const password = $('#tfa-pw').value;
  if (!password) return showErrors({ pwCur: 'Enter your password' });
  const { why } = S.ui.tfa;
  let next = null;
  const run = {
    async on() {
      const { totpURI, backupCodes } = await enableTwoFactor(password);
      next = { step: 'scan', key: new URL(totpURI).searchParams.get('secret'), qr: await qrOf(totpURI), codes: backupCodes };
    },
    async codes() {
      next = { step: 'codes', codes: (await newRecoveryCodes(password)).backupCodes };
    },
    async off() {
      await disableTwoFactor(password);
      live.renew();
      S.twoFactor = false;
    },
  }[why];
  const lost = why === 'codes' && 'Your old recovery codes stopped working. Get new ones in the settings.';
  if (!(await change('tfa-go', run, lost))) return;
  show(next);
  if (why === 'off') toast('Two-factor authentication turned off');
};

const digits = () => (S.ui.tfa.code ?? '').replace(/\D/g, '');
/* Sends the code as soon as it is complete, but the same one only once. */
IN.tfaCode = el => {
  S.ui.tfa.code = el.value;
  if (digits().length === 6 && digits() !== S.ui.tfa.tried) A.tfaVerify();
};
A.tfaVerify = async () => {
  const code = digits();
  if (code.length !== 6) return showErrors({ code: 'Enter the 6-digit code from your app' });
  const { codes } = S.ui.tfa;
  S.ui.tfa.tried = code;
  const turnOn = async () => {
    await verifyCode(code);
    live.renew();
    S.twoFactor = true;
  };
  if (await change('tfa-verify', turnOn, 'Two-factor authentication is on. Get your recovery codes in the settings.')) show({ step: 'codes', codes });
  // The next code is typed over the wrong one.
  else $('#tfa-code')?.select?.();
};

A.tfaCopyKey = () => copy(S.ui.tfa.key, 'Key copied');
A.tfaCopyCodes = () => copy(S.ui.tfa.codes.join('\n'), 'Recovery codes copied');
A.tfaSaveCodes = () => {
  const text = `${APP_NAME} recovery codes for ${S.email}\nEach code works once.\n\n${S.ui.tfa.codes.join('\n')}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${APP_NAME.toLowerCase().replaceAll(' ', '-')}-recovery-codes.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
