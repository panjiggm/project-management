/* ---------- saving preferences to the account ---------- */
import { PREF_KEYS } from '../../shared/prefs.js';
import { api } from './api.js';

let stored = null; // what the server has, or null while nobody is signed in
let latest = null;
let timer = 0;
let sending = false;
let failed = () => {};

export const onPrefsFailed = fn => {
  failed = fn;
};
export function trackPrefs(prefs) {
  clearTimeout(timer);
  stored = prefs && { ...prefs };
  latest = null;
}
export function syncPrefs(prefs) {
  if (!stored) return;
  latest = prefs;
  clearTimeout(timer);
  timer = setTimeout(flushPrefs, 500);
}
export async function flushPrefs() {
  clearTimeout(timer);
  if (sending || !stored || !latest) return;
  const target = stored;
  const changed = Object.fromEntries(PREF_KEYS.filter(k => latest[k] !== undefined && latest[k] !== target[k]).map(k => [k, latest[k]]));
  if (!Object.keys(changed).length) return;
  sending = true;
  try {
    // keepalive lets the request finish when the page is being closed.
    await api('/api/me/prefs', { method: 'PATCH', body: changed, keepalive: true });
    Object.assign(target, changed);
  } catch (err) {
    failed(err);
    return;
  } finally {
    sending = false;
  }
  flushPrefs(); // anything that changed in the meantime
}
