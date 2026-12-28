/* =====================================================================
   ACTIONS: answering an app that asks for access
   ===================================================================== */
import { S } from '../core/store.js';
import { start } from '../shell/boot.js';
import { render } from '../shell/render.js';
import { ApiFailure } from '../sync/api.js';
import { answerRequest, keepRequest, loadRequest, restartUrl, signedInEmail, takeRequest } from '../sync/connections.js';
import { A } from './actions.js';
import { sendSignedIn } from './account.js';

/* The server signs a request for ten minutes. After that it has to start again, and the page comes back to be answered. */
async function nextAddress(accept, search) {
  try {
    return await answerRequest(accept, search);
  } catch (err) {
    if (err.code !== 'invalid_signature') throw err;
    return (await loadRequest(search)) && restartUrl(search);
  }
}

async function answer(buttonId, accept) {
  const request = S.ui.connect;
  if (request.answered) return;
  let url;
  const sent = await sendSignedIn(buttonId, async () => {
    // The server allows it for whoever is signed in now, and that has to be the person on the page.
    if (accept && (await signedInEmail()) !== S.email) {
      await start();
      throw new ApiFailure(409, 'OTHER_ACCOUNT', "You're signed in to another account now. Check which one before you allow this.");
    }
    url = await nextAddress(accept, request.search);
    // The browser may take a while to leave, and a second answer must not go out until then.
    request.answered = true;
  });
  if (!sent) return;
  takeRequest();
  if (!url) S.ui.connect = { expired: true };
  S.ui.errors = {};
  render();
  // Not in the history, because going back to an answered request makes no sense.
  if (url) location.replace(url);
}
A.connectAllow = () => answer('connectAllow', true);
A.connectCancel = () => answer('connectCancel', false);
A.connectOther = () => {
  keepRequest(S.ui.connect.search);
  return A.signOut();
};
