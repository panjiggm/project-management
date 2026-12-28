import { ApiError } from '../http.js';

/* Messages that would have been sent, for development and tests only. */
export const outbox = [];

export async function sendEmail(env, { to, subject, html, text }) {
  if (env.APP_ENV === 'development' || env.APP_ENV === 'test') {
    outbox.push({ to, subject, html, text });
    if (env.APP_ENV === 'development') console.log(`Email to ${to}: ${subject}\n${text}`);
    return;
  }
  try {
    await env.EMAIL.send({ from: env.EMAIL_FROM, to, subject, html, text });
  } catch (err) {
    // The message can contain the recipient, so only the code is logged.
    console.error('Email failed', err.code ?? 'UNKNOWN');
    throw new ApiError(502, 'EMAIL_FAILED', "We couldn't send the email. Try again in a minute.");
  }
}
