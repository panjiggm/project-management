/* ---------- loading the signed-in person and their workspace ---------- */
import { DEFAULT_PREFS, S, openViews } from '../core/store.js';
import { loadProviders } from './account.js';
import { api } from './api.js';
import { workspaceData } from './data.js';
import { trackPrefs } from './prefs.js';
import { opened as openedAt, takeOver } from './save.js';
import { takeUploads } from './uploads.js';

function setPerson(me) {
  S.data = null;
  S.email = me?.user.email ?? null;
  S.twoFactor = me?.user.twoFactor ?? false;
  S.prefs = { ...DEFAULT_PREFS, ...me?.prefs, name: me?.user.name ?? '' };
  trackPrefs(me ? S.prefs : null);
  openViews(null);
}

export const createWorkspace = body => api('/api/workspaces', { method: 'POST', body });

let newest = 0;

/* Forgets everything about the person who was signed in. */
export function clearSession() {
  newest++;
  takeOver(null);
  takeUploads(null);
  setPerson(null);
}

/* Fills S for whoever is signed in. Without a slug their first workspace is used.
   When calls overlap only the last one counts. The others answer "stale" and change nothing. */
export async function loadSession(slug) {
  const call = ++newest;
  try {
    const me = await api('/api/me');
    const chosen = slug ? me.workspaces.find(w => w.slug === slug) : me.workspaces[0];
    const opened = chosen && (await api(`/api/w/${chosen.slug}/bootstrap`));
    if (call !== newest) return 'stale';
    setPerson(me);
    if (slug && !opened) return 'missing';
    if (!opened) return 'onboarding';
    S.data = workspaceData({ ...opened, workspaces: me.workspaces, notifPrefs: me.notifPrefs });
    openedAt(opened.seq);
    S.prefs.title = S.data.members.find(m => m.id === S.data.me)?.title ?? '';
    openViews(`${me.user.id}:${chosen.id}`);
    takeOver(me.user.id);
    takeUploads(me.user.id);
    return 'ready';
  } catch (err) {
    if (call !== newest) return 'stale';
    if (err.status !== 401) return 'error';
    setPerson(null);
    const providers = await loadProviders();
    if (call !== newest) return 'stale';
    S.ui.providers = providers;
    return 'guest';
  }
}
