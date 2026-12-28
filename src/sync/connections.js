/* ---------- apps that ask for access, such as Claude ----------
   The login server sends someone to /connect with the request of the app in the address, signed for ten minutes.
   "search" is that part of the address.
   S.ui.apps lists those that have access. It is null until they are loaded, and 'error' when that failed. */
import { S } from '../core/store.js';
import { render } from '../shell/render.js';
import { api } from './api.js';

const KEY = 'connect';
/* What the app sent, without the signature. "max_age" and most of "prompt" stay out too: this person just signed in, and
   the server would ask for that again and again. Only "consent" stays, because it ends with the answer on our page. Without
   it, someone who allowed the app before would be sent straight back. */
const PARTS = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method', 'nonce', 'resource'];

const promptsOf = query => (query.get('prompt') ?? '').split(' ');

/* The address that starts a request again, or null when it isn't one. */
export function restartUrl(search) {
  const from = new URLSearchParams(search);
  if (!from.get('client_id') || !from.get('redirect_uri')) return null;
  const query = new URLSearchParams(PARTS.flatMap(name => from.getAll(name).map(value => [name, value])));
  if (promptsOf(from).includes('consent')) query.set('prompt', 'consent');
  return `/api/auth/oauth2/authorize?${query}`;
}

/* Whether the app wants a new sign-in. The server would send people back here for that, also after they allowed it. */
export function asksToSignIn(search) {
  const query = new URLSearchParams(search);
  const prompts = promptsOf(query);
  return query.has('max_age') || prompts.includes('login') || prompts.includes('create');
}

/* The request waits in this tab while someone signs in. A browser that keeps nothing doesn't keep them signed in either,
   and the sign-in screen explains that. */
const stored = run => {
  try {
    return run(sessionStorage);
  } catch {
    return null;
  }
};
export const keepRequest = search => void stored(s => s.setItem(KEY, search));
export const keptRequest = () => stored(s => s.getItem(KEY));
export function takeRequest() {
  const search = keptRequest();
  stored(s => s.removeItem(KEY));
  return search;
}

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
/* Where the answer goes, in words. An app chooses its own name, so this is what tells people who is really asking. */
export function destination(redirectUri) {
  const { hostname, host } = new URL(redirectUri);
  return LOCAL.includes(hostname) ? 'an app on this computer' : host;
}

/* What the page shows about a request, or null when nobody can answer it anymore. */
export async function loadRequest(search) {
  const query = new URLSearchParams(search);
  if (!URL.canParse(query.get('redirect_uri'))) return null;
  const to = destination(query.get('redirect_uri'));
  try {
    const app = await api(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(query.get('client_id'))}`);
    return { search, name: app.client_name || to, to };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/* Who the server would act for right now. Another tab may have signed in as someone else. */
export const signedInEmail = async () => (await api('/api/me')).user.email;

/* Answers with the address to go to next. */
export async function answerRequest(accept, search) {
  const { url } = await api('/api/auth/oauth2/consent', { method: 'POST', body: { accept, oauth_query: search.replace(/^\?/, '') } });
  return url;
}

let loading = null;
export async function loadConnections() {
  const data = S.data;
  if (S.ui.apps || loading === data) return;
  loading = data;
  const apps = await api('/api/me/connections').then(
    r => r.connections,
    () => 'error',
  );
  if (loading === data) loading = null;
  // Someone else may have signed in, or another workspace may have opened. That page loads its own list.
  if (S.data !== data) return;
  S.ui.apps = apps;
  render();
}
export const revokeConnection = id => api(`/api/me/connections/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: {} });
