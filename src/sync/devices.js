/* ---------- the places where someone is signed in ----------
   S.ui.devices is null until they are loaded, and 'error' when that failed. */
import { S } from '../core/store.js';
import { render } from '../shell/render.js';
import { api } from './api.js';

let loading = null;
export async function loadDevices() {
  const data = S.data;
  if (S.ui.devices || loading === data) return;
  loading = data;
  const devices = await api('/api/me/sessions').then(
    r => r.sessions,
    () => 'error',
  );
  if (loading === data) loading = null;
  // Someone else may have signed in, or another workspace may have opened. That page loads its own list.
  if (S.data !== data) return;
  S.ui.devices = devices;
  render();
}
