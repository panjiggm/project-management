/* =====================================================================
   ACTIONS: answering an invitation
   ===================================================================== */
import { S } from '../core/store.js';
import { pushAddress, replaceAddress } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { render } from '../shell/render.js';
import { acceptInvite } from '../sync/account.js';
import { toast } from '../ui/toast.js';
import { A } from './actions.js';
import { send } from './auth.js';

A.joinWorkspace = async () => {
  const { token, workspace } = S.ui.invite;
  let slug;
  const joined = await send('join-btn', async () => {
    try {
      ({ slug } = await acceptInvite(token));
    } catch (err) {
      if (err.code !== 'INVITE_INVALID') throw err;
      S.ui.invite = { token, failed: true };
      render();
    }
  });
  if (!joined || !slug) return;
  replaceAddress(`/${slug}`);
  if ((await start()) === 'ready') toast(`Welcome to ${workspace.name}`);
};
A.leaveInvite = () => {
  pushAddress('/');
  start();
};
