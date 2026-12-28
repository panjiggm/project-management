import { APP_NAME } from '../../shared/app-name.js';
const esc = s =>
  String(s)
    .replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
    .replaceAll('&#38;', '&amp;');

const layout = ({ name, intro, action, url, note }) => ({
  text: `Hi ${name},\n\n${intro}\n\n${url}\n\n${note}\n`,
  html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:32px 16px;background:#f6f6f7;font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1c1c1f">
    <div style="max-width:480px;margin:0 auto;padding:32px;background:#fff;border-radius:12px">
      <p style="margin:0 0 16px">Hi ${esc(name)},</p>
      <p style="margin:0 0 24px">${esc(intro)}</p>
      <p style="margin:0 0 24px"><a href="${esc(url)}" style="display:inline-block;padding:10px 18px;background:#1c1c1f;color:#fff;border-radius:8px;text-decoration:none">${esc(action)}</a></p>
      <p style="margin:0;color:#6b6b73;font-size:13px">${esc(note)}</p>
    </div>
  </body>
</html>`,
});

export const verifyEmail = ({ name, url }) => ({
  subject: `Verify your email for ${APP_NAME}`,
  ...layout({
    name,
    url,
    intro: 'Confirm this email address to finish creating your account.',
    action: 'Verify email',
    note: "This link works for 24 hours. If you didn't sign up, you can ignore this email.",
  }),
});

export const resetEmail = ({ name, url }) => ({
  subject: `Reset your ${APP_NAME} password`,
  ...layout({
    name,
    url,
    intro: 'Use this link to choose a new password.',
    action: 'Reset password',
    note: "This link works for 1 hour. If you didn't ask for it, you can ignore this email. Your password stays the same.",
  }),
});

/* The names come from other people, and a subject has to stay on one line. */
const oneLine = s => String(s).replace(/\s+/g, ' ');
export const inviteEmail = ({ name, inviter, workspace, url }) => ({
  subject: oneLine(`${inviter} invited you to ${workspace} on ${APP_NAME}`),
  ...layout({
    name,
    url,
    intro: oneLine(`${inviter} invited you to work together in ${workspace} on ${APP_NAME}.`),
    action: 'Join workspace',
    note: "This link works for 7 days, and only for this email address. If you don't know who sent it, you can ignore this email.",
  }),
});
