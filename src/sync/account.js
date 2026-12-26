/* ---------- signing up, in and out ---------- */
import { NOT_INVITED } from '../../shared/signup.js';
import { ApiFailure, api } from './api.js';

/* In every "back" the server puts the address its email or Google returns to. */
const post = (path, body = {}) => api(`/api/auth/${path}`, { method: 'POST', body });
export const signUp = ({ name, email, password, back }) => post('sign-up/email', { name, email, password, callbackURL: back });
export const signIn = ({ email, password, rememberMe, back }) => post('sign-in/email', { email, password, rememberMe, callbackURL: back });
/* The invitation of a link: which workspace, for whom, and whether this person already accepted it. */
export const previewInvite = token => api('/api/invites/preview', { method: 'POST', body: { token } });
export const acceptInvite = token => api('/api/invites/accept', { method: 'POST', body: { token } });

export const signOut = () => post('sign-out');
export const sendVerification = ({ email, back }) => post('send-verification-email', { email, callbackURL: back });
export const requestReset = ({ email, back }) => post('request-password-reset', { email, redirectTo: back });
export const resetPassword = ({ token, password }) => post('reset-password', { token, newPassword: password });
export const saveName = name => api('/api/me/profile', { method: 'PATCH', body: { name } });
export const changePassword = ({ currentPassword, newPassword }) => post('change-password', { currentPassword, newPassword, revokeOtherSessions: true });
export const revokeSession = id => api(`/api/me/sessions/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: {} });
export const revokeOthers = () => post('revoke-other-sessions');
/* The address of the provider's own sign-in page. */
export const socialUrl = async ({ provider, back }) => (await post('sign-in/social', { provider, callbackURL: back, errorCallbackURL: back })).url;
/* Without an answer no buttons show. Signing in with a password still works. */
export const loadProviders = () =>
  api('/api/config').then(
    c => c.providers ?? [],
    () => [],
  );

const wait = s => (s ? `${s} second${s === 1 ? '' : 's'}` : 'a minute');
/* Which message belongs under which field. "form" shows above the fields. */
export function explain(err) {
  if (!(err instanceof ApiFailure)) throw err;
  if (err.status === 429) return { form: `Too many attempts. Try again in ${wait(err.retryAfter)}.` };
  switch (err.code) {
    case 'INVALID_EMAIL_OR_PASSWORD':
      return { form: 'Incorrect email or password.' };
    case 'EMAIL_NOT_VERIFIED':
      return { form: "Your email isn't verified yet. Check your inbox." };
    case 'SIGNUP_NOT_ALLOWED':
      return { email: NOT_INVITED };
    case 'INVALID_EMAIL':
      return { email: 'Enter a valid email, like name@company.com' };
    case 'WEAK_PASSWORD':
      return { pw: err.message };
    case 'INVALID_PASSWORD':
      return { pwCur: 'Your current password is incorrect.' };
    case 'CREDENTIAL_ACCOUNT_NOT_FOUND':
      return { form: 'You sign in with Google and have no password yet. Sign out and choose “Forgot password?” to set one.' };
    case 'SLUG_TAKEN':
      return { url: err.message };
    case 'PASSWORD_TOO_LONG':
      return { pw: 'Use at most 128 characters' };
  }
  return { form: err.message };
}

const GOOGLE_PROBLEMS = new Map([
  ['SIGNUP_NOT_ALLOWED', NOT_INVITED],
  ['EMAIL_NOT_VERIFIED', "Google hasn't verified this email yet. Verify it with Google, then try again."],
  ['account_not_linked', "This email already has an account that isn't verified yet. Sign in with your password to get a new link."],
]);
/* The code comes from the address, so it is never shown itself. */
export const googleProblem = code => GOOGLE_PROBLEMS.get(code) ?? "Signing in with Google didn't work. Try again.";
