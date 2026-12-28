/* =====================================================================
   ACTIONS: answering an app that asks for access
   ===================================================================== */
import { S } from '../core/store.js';
import { replaceAddress } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { render } from '../shell/render.js';
import { ApiFailure } from '../sync/api.js';
import { answerRequest, keepRequest, loadRequest, restartUrl, signedInEmail, takeRequest } from '../sync/connections.js';
import { A } from './actions.js';
import { sendSignedIn } from './account.js';
import { send } from './auth.js';

/* The server signs a request for ten minutes. After that it has to start again, and the page comes back to be answered. */
async function allow(search) {
  // The server allows it for whoever is signed in now, and that has to be the person on the page.
  if ((await signedInEmail()) !== S.email) {
    await start();
    throw new ApiFailure(409, 'OTHER_ACCOUNT', "You're signed in to another account now. Check which one before you allow this.");
  }
  try {
    return await answerRequest(true, search);
  } catch (err) {
    if (err.code !== 'invalid_signature') throw err;
    return (await loadRequest(search)) && restartUrl(search);
  }
}
/* This never starts the request again and never asks for a sign-in. Both can end in a connection, when this person allowed
   the same app before. */
async function cancel(search) {
  try {
    return await answerRequest(false, search);
  } catch (err) {
    if (err.code !== 'invalid_signature' && err.status !== 401) throw err;
    return null;
  }
}

/* "run" gives the address to go to, or null when nobody can answer the request anymore. */
async function answer(buttonId, sendWith, run) {
  const request = S.ui.connect;
  if (request.busy) return;
  // Stays on after an answer, because the browser may take a while to leave.
  request.busy = true;
  S.ui.errors = {};
  render();
  let url;
  const sent = await sendWith(buttonId, async () => {
    try {
      url = await run(request.search);
    } catch (err) {
      request.busy = false;
      throw err;
    }
  });
  // A blocked button loses the focus. Not for another account, or a second Enter would allow it there unread.
  if (!sent) return S.ui.connect === request && document.getElementById(buttonId)?.focus();
  takeRequest();
  // Not in the history, because going back to an answered request makes no sense.
  if (url) return location.replace(url);
  S.ui.connect = { expired: true };
  replaceAddress('/connect');
  render();
  // So a screen reader says what happened.
  document.getElementById('connect-expired')?.focus();
}
A.connectAllow = () => answer('connectAllow', sendSignedIn, allow);
A.connectCancel = () => answer('connectCancel', send, cancel);
A.connectOther = () => {
  if (S.ui.connect.busy) return;
  keepRequest(S.ui.connect.search);
  return A.signOut();
};
