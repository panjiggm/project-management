import { expect, it } from 'vitest';
import { ApiFailure } from '../../src/sync/api.js';
import { explain, googleProblem } from '../../src/sync/account.js';

const NOT_INVITED = "This email hasn't been invited yet. Ask your workspace admin for an invitation.";
const failure = (status, code, message = 'From the server', retryAfter = null) => new ApiFailure(status, code, message, retryAfter);

it.each([
  ['a wrong password', failure(401, 'INVALID_EMAIL_OR_PASSWORD'), { form: 'Incorrect email or password.' }],
  ['an unverified email', failure(403, 'EMAIL_NOT_VERIFIED'), { form: "Your email isn't verified yet. Check your inbox." }],
  ['an uninvited email', failure(403, 'SIGNUP_NOT_ALLOWED'), { email: NOT_INVITED }],
  ['an email the server refuses', failure(400, 'INVALID_EMAIL'), { email: 'Enter a valid email, like name@company.com' }],
  ['a weak password', failure(400, 'WEAK_PASSWORD', 'Use more'), { pw: 'Use more' }],
  ['a very long password', failure(400, 'PASSWORD_TOO_LONG'), { pw: 'Use at most 128 characters' }],
  ['a wrong current password', failure(400, 'INVALID_PASSWORD'), { pwCur: 'Your current password is incorrect.' }],
  [
    'an account that only uses Google',
    failure(400, 'CREDENTIAL_ACCOUNT_NOT_FOUND'),
    { form: 'You sign in with Google and have no password yet. Sign out and choose “Forgot password?” to set one.' },
  ],
  ['a workspace address in use', failure(409, 'SLUG_TAKEN', 'Taken'), { url: 'Taken' }],
  ['too many attempts', failure(429, 'UNKNOWN', 'Slow', 42), { form: 'Too many attempts. Try again in 42 seconds.' }],
  ['one second left', failure(429, 'UNKNOWN', 'Slow', 1), { form: 'Too many attempts. Try again in 1 second.' }],
  ['too many attempts without a time', failure(429, 'UNKNOWN'), { form: 'Too many attempts. Try again in a minute.' }],
  ['a wrong code', failure(401, 'INVALID_CODE'), { code: "That code isn't right. Try the newest one in your app." }],
  ['a wrong recovery code', failure(401, 'INVALID_BACKUP_CODE'), { code: "That recovery code isn't right, or it was already used." }],
  ['too many wrong codes', failure(429, 'ACCOUNT_TEMPORARILY_LOCKED'), { form: 'Too many wrong codes. Try again in 15 minutes.' }],
  ['a code that came too late', failure(401, 'INVALID_TWO_FACTOR_COOKIE'), { form: 'This took too long. Sign in again.' }],
  ['five wrong codes in a row', failure(400, 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE'), { form: 'Too many wrong codes. Sign in again.' }],
  ['two-factor that is on already', failure(400, 'TOTP_ALREADY_ENABLED'), { form: 'Two-factor authentication is already on. Reload this page to see it.' }],
  ['two-factor that is off already', failure(400, 'TWO_FACTOR_NOT_ENABLED'), { form: 'Two-factor authentication is off. Reload this page to see it.' }],
  ['anything else', failure(502, 'EMAIL_FAILED', "We couldn't send the email."), { form: "We couldn't send the email." }],
])('explains %s', (_, err, errors) => expect(explain(err)).toEqual(errors));

it('does not hide a mistake in the app itself', () => {
  expect(() => explain(new TypeError('x is undefined'))).toThrow(TypeError);
});

it.each([
  ['SIGNUP_NOT_ALLOWED', NOT_INVITED],
  ['EMAIL_NOT_VERIFIED', "Google hasn't verified this email yet. Verify it with Google, then try again."],
  ['account_not_linked', "This email already has an account that isn't verified yet. Sign in with your password to get a new link."],
  ['access_denied', "Signing in with Google didn't work. Try again."],
  ['constructor', "Signing in with Google didn't work. Try again."],
])('explains the Google answer %s', (code, message) => expect(googleProblem(code)).toBe(message));
