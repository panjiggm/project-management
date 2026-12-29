/* =====================================================================
   SETTINGS · AUTH · ONBOARDING · DESIGN SYSTEM · SYSTEM STATES
   ===================================================================== */
import { LIMITS } from '../../shared/limits.js';
import { ago, dOff, esc, fmtDate } from '../core/utils.js';
import { deviceName } from '../core/device.js';
import { ic, wsLogo } from '../core/icons.js';
import { D, S, isAdmin, may, me, offered } from '../core/store.js';
import { av, pIcon } from '../ui/helpers.js';
import { inviteBtn, newTeamBtn, permsTable, roleHtml, statusHtml, teamsGrid } from './members.js';
import { ferr, formError, icls } from './auth.js';
import { page404 } from './errors.js';
import { twoFactorHtml } from './two-factor.js';
import { skRows } from '../shell/skeletons.js';
import { routeReady, settingReady } from '../core/features.js';
import { readyShortcuts } from '../overlays/modals.js';

export const SET_NAV = [
  [
    'General',
    [
      ['workspace', 'Workspace', 'building-2'],
      ['appearance', 'Appearance', 'palette'],
      ['language', 'Language', 'languages'],
      ['datetime', 'Date & time', 'clock'],
    ],
  ],
  [
    'Workspace',
    [
      ['members', 'Members', 'users'],
      ['teams', 'Teams', 'users-round'],
      ['projects', 'Projects', 'folder-kanban'],
      ['permissions', 'Permissions', 'shield'],
    ],
  ],
  [
    'Personal',
    [
      ['profile', 'Profile', 'user'],
      ['preferences', 'Preferences', 'sliders-horizontal'],
      ['notifications', 'Notifications', 'bell'],
      ['shortcuts', 'Keyboard shortcuts', 'keyboard'],
    ],
  ],
  [
    'Security',
    [
      ['password', 'Password', 'key-round'],
      ['sessions', 'Sessions', 'monitor-smartphone'],
      ['2fa', 'Two-factor authentication', 'shield-check'],
      ['apps', 'Connected apps', 'plug'],
    ],
  ],
  [
    'Billing',
    [
      ['plan', 'Plan', 'gem'],
      ['payment', 'Payment', 'credit-card'],
      ['invoices', 'Invoices', 'receipt'],
    ],
  ],
];
export function srow(t, d, ctl) {
  return `<div class="srow"><div><div class="t">${t}</div>${d ? `<div class="d">${d}</div>` : ''}</div><div class="row">${ctl}</div></div>`;
}
export const tog = (k, on, src = 'pref') =>
  `<input type="checkbox" class="toggle" data-in="${src}Toggle" data-k="${k}" ${on ? 'checked' : ''} aria-label="${k}">`;
export const sel = (k, opts, v) =>
  `<select class="select" style="width:auto;min-width:180px" data-in="prefSel" data-k="${k}" aria-label="${k}">${opts
    .map(o => {
      const [val, n] = Array.isArray(o) ? o : [o, o];
      return `<option value="${val}" ${String(v) === String(val) ? 'selected' : ''}>${n}</option>`;
    })
    .join('')}</select>`;
const WS_COLORS = ['#2F2E2A', '#5A67D8', '#3B82C4', '#23918A', '#C54B78', '#C48A1E'];
const colorPicker = (act, colors, now) =>
  `<div class="swatches">${colors.map(c => `<button type="button" class="sw ${now === c ? 'on' : ''}" style="--c:${c};width:22px;height:22px" data-a="${act}" data-v="${c}" aria-label="Color ${c}" aria-pressed="${now === c}"></button>`).join('')}</div>`;
export function pageSettings() {
  const sec = S.ui.params.sec || S.ui.settings || 'appearance';
  const title = SET_NAV.flatMap(g => g[1]).find(x => x[0] === sec) || ['appearance', 'Appearance'];
  return `<div class="set">
    <nav class="set-nav" aria-label="Settings">${SET_NAV.map(([g, items]) => [g, items.filter(([k]) => settingReady(k) && offered(k))])
      .filter(([, items]) => items.length)
      .map(
        ([g, items]) =>
          `<div class="gh">${g}</div>${items.map(([k, n, i]) => `<button class="sitem ${sec === k ? 'on' : ''}" data-a="go" data-r="settings" data-sec="${k}">${ic(i, 15)}<span>${n}</span></button>`).join('')}`,
      )
      .join('')}</nav>
    <div class="set-body" data-keep="set:${sec}"><div class="set-in">${settingsBody(sec, title[1])}</div></div>
  </div>`;
}
export function settingsBody(sec, title) {
  if (!settingReady(sec)) return page404();
  const P = S.prefs;
  const d = D();
  const H = lead => `<h1>${title}</h1><p class="lead">${lead}</p>`;
  switch (sec) {
    case 'workspace': {
      const admin = isAdmin();
      return (
        H(admin ? 'The name and color of your workspace.' : 'Only admins can change these.') +
        `<form data-submit="saveWorkspace" novalidate>${formError()}
      <div class="row" style="gap:14px;margin-bottom:18px">${wsLogo(d.ws, 52)}${admin ? `<div><div class="label" style="margin-bottom:6px">Color</div>${colorPicker('wsColor', WS_COLORS, d.ws.c)}</div>` : ''}</div>
      <div class="col" style="gap:14px;max-width:440px"><div class="field"><label class="label" for="ws-name">Workspace name</label><input class="input ${icls('ws')}" id="ws-name" value="${esc(d.ws.name)}" maxlength="60" ${admin ? '' : 'disabled'}>${ferr('ws')}</div>
      <div class="field"><span class="label">Address</span><span class="muted" style="user-select:all;overflow-wrap:anywhere">${location.host}/${esc(d.ws.url)}</span><span class="hint">The address can't be changed, so links to it keep working.</span></div>
      ${admin ? '<div><button class="btn btn-primary" data-a="saveWorkspace" id="ws-save">Save changes</button></div>' : ''}</div></form>
      ${me().role === 'Owner' ? `<div class="sblock"><h2 style="color:var(--red)">Danger zone</h2>${srow('Delete workspace', "Deletes its projects, tasks and comments for everyone. This can't be undone.", `<button class="btn btn-danger-ghost" style="border:1px solid color-mix(in srgb,var(--red) 35%,transparent)" data-a="delWorkspace">Delete workspace</button>`)}</div>` : ''}`
      );
    }
    case 'appearance':
      return (
        H('Customize how the app looks on this device.') +
        `
      <div class="sblock" style="margin-top:0"><h2>Theme</h2><div class="themecards" style="margin-top:12px" role="radiogroup" aria-label="Theme">${[
        ['light', 'Light'],
        ['dark', 'Dark'],
        ['system', 'System'],
      ]
        .map(([k, n]) => {
          const L = { bg: '#FBFAF8', s: '#F2F1EE', t: '#1D1C1A', b: '#E3E1DC', a: '#4B5BD6' },
            Dk = { bg: '#1D1D1C', s: '#151514', t: '#ECEAE5', b: '#333230', a: '#8E9AF3' };
          const pv = c =>
            `<div class="s" style="background:${c.s}"><i style="background:${c.b};width:70%"></i><i style="background:${c.a};width:55%"></i><i style="background:${c.b};width:80%"></i><i style="background:${c.b};width:60%"></i></div><div class="m" style="background:${c.bg}"><i style="background:${c.t};width:45%;height:7px"></i><i style="background:${c.b}"></i><i style="background:${c.b};width:80%"></i><i style="background:${c.a};width:30%;height:10px;margin-top:4px"></i></div>`;
          return `<button class="tcard ${P.theme === k ? 'on' : ''}" role="radio" aria-checked="${P.theme === k}" data-a="setTheme" data-v="${k}"><div class="tprev" style="${k === 'system' ? 'grid-template-columns:1fr 1fr;display:grid' : ''}">${k === 'system' ? `<div style="display:grid;grid-template-columns:30% 1fr">${pv(L)}</div><div style="display:grid;grid-template-columns:30% 1fr">${pv(Dk)}</div>` : pv(k === 'light' ? L : Dk)}</div><span class="row" style="font-weight:500;font-size:13px;gap:6px">${ic(k === 'light' ? 'sun' : k === 'dark' ? 'moon' : 'monitor', 14)}${n}${P.theme === k ? `<span class="sp"></span><span style="color:var(--accent)">${ic('circle-check', 15)}</span>` : ''}</span></button>`;
        })
        .join('')}</div></div>
      <div class="sblock"><h2>Accent color</h2>${srow(
        'Accent',
        'Used for primary buttons, focus rings, and selection.',
        `<div class="swatches" role="radiogroup" aria-label="Accent color">${[
          ['indigo', '#4B5BD6'],
          ['blue', '#2F6CD4'],
          ['violet', '#7348CC'],
          ['teal', '#1A7F7A'],
          ['rose', '#B93D68'],
          ['graphite', '#34332F'],
        ]
          .map(
            ([k, c]) =>
              `<button class="sw ${P.accent === k ? 'on' : ''}" style="--c:${c}" role="radio" aria-checked="${P.accent === k}" data-a="setPref" data-k="accent" data-v="${k}" aria-label="${k}" data-tip="${k[0].toUpperCase() + k.slice(1)}">${P.accent === k ? ic('check', 13) : ''}</button>`,
          )
          .join('')}</div>`,
      )}</div>
      <div class="sblock"><h2>Density</h2>
        ${srow('Sidebar density', 'Compact fits more projects on screen.', `<div class="seg">${['comfortable', 'compact'].map(k => `<button class="${P.side === k ? 'on' : ''}" data-a="setPref" data-k="side" data-v="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`)}
        ${srow('Task display', 'Row height in lists and card padding on boards.', `<div class="seg">${['comfortable', 'compact'].map(k => `<button class="${P.density === k ? 'on' : ''}" data-a="setPref" data-k="density" data-v="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`)}
        ${srow(
          'Motion',
          'Reduce animations for drawers, modals, and transitions.',
          sel(
            'motion',
            [
              ['system', 'Follow system'],
              ['reduce', 'Reduce motion'],
            ],
            P.motion,
          ),
        )}
      </div>`
      );
    case 'language':
      return (
        H('Language and regional formats.') +
        srow(
          'Language',
          'The language used throughout the interface.',
          sel('lang', ['English (US)', 'English (UK)', 'Deutsch', 'Español', 'Français', '日本語'], P.lang),
        ) +
        srow('Spellcheck', 'Check spelling in descriptions and comments.', tog('spell', P.spell !== false))
      );
    case 'datetime':
      return (
        H('How dates and times appear across the workspace.') +
        srow(
          'Time zone',
          'Used for due dates and reminders.',
          sel('tz', ['(GMT-08:00) Pacific Time', '(GMT-05:00) Eastern Time', '(GMT+00:00) London', '(GMT+01:00) Berlin', '(GMT+08:00) Singapore'], P.tz),
        ) +
        srow(
          'Date format',
          `Preview: <b>${fmtDate(dOff(8))}</b>`,
          sel(
            'dateFmt',
            [
              ['MMM d', 'Oct 1'],
              ['d/M', '1/10'],
              ['M/d', '10/1'],
              ['yyyy-MM-dd', '2026-10-01'],
            ],
            P.dateFmt,
          ),
        ) +
        srow(
          'Start week on',
          'Affects calendars and the timeline.',
          sel(
            'weekStart',
            [
              ['1', 'Monday'],
              ['0', 'Sunday'],
              ['6', 'Saturday'],
            ],
            P.weekStart,
          ),
        ) +
        srow(
          'Time format',
          '',
          sel(
            'timeFmt',
            [
              ['12', '12-hour (2:30 PM)'],
              ['24', '24-hour (14:30)'],
            ],
            P.timeFmt || '12',
          ),
        )
      );
    case 'members':
      return (
        H(`${d.members.length} ${d.members.length === 1 ? 'person' : 'people'} in ${me().role === 'Guest' ? 'your projects' : esc(d.ws.name)}.`) +
        `<div class="row" style="margin-bottom:12px">${inviteBtn('Invite member')}<button class="btn btn-secondary" data-a="go" data-r="members">Open member directory</button></div>
      <div class="panel" style="overflow:hidden">${d.members.map(m => `<div class="mini" style="min-height:52px;cursor:default" data-ctx="member" data-id="${m.id}">${av(m.id, 'md', false)}<div class="grow" style="min-width:0"><div class="trunc" style="font-weight:500">${esc(m.name)}</div><div class="faint trunc" style="font-size:12px">${esc(m.email)}</div></div>${m.status === 'invited' ? statusHtml(m) : ''}${roleHtml(m)}<button class="ibtn ibtn-sm" data-a="ctxBtn" data-ctx="member" data-id="${m.id}" aria-label="Options">${ic('ellipsis', 14)}</button></div>`).join('')}</div>`
      );
    case 'teams':
      return (
        H('Teams group people and projects.') +
        (d.teams.length && isAdmin() ? `<div class="row" style="margin-bottom:12px">${newTeamBtn('btn-primary')}</div>` : '') +
        teamsGrid()
      );
    case 'projects': {
      const arch = d.projects.filter(p => p.archived);
      return (
        H('Defaults for new projects and archived work.') +
        srow(
          'Default project view',
          'The tab that opens when you open a project.',
          sel(
            'defaultTab',
            [
              ['board', 'Board'],
              ['list', 'List'],
              ['table', 'Table'],
              ['overview', 'Overview'],
              ['timeline', 'Timeline'],
            ],
            P.defaultTab || 'board',
          ),
        ) +
        srow('Show completed tasks on boards', '', tog('showDoneBoard', P.showDoneBoard !== false)) +
        `<div class="sblock"><h2>Archived projects</h2>${arch.length ? arch.map(p => `<div class="srow"><div class="row">${pIcon(p, '', 14)}<b style="font-weight:500">${esc(p.name)}</b></div>${may(p, 'full') ? `<div class="row"><button class="btn btn-secondary btn-sm" data-a="restoreProject" data-id="${p.id}">Restore</button><button class="btn btn-danger-ghost btn-sm" data-a="delProject" data-id="${p.id}">Delete</button></div>` : ''}</div>`).join('') : `<p class="faint" style="padding:12px 0">No archived projects. Archived projects are hidden from the sidebar but keep all their tasks.</p>`}<div style="margin-top:12px"><button class="btn btn-secondary btn-sm" data-a="go" data-r="archive">${ic('archive', 13)}Open archive</button></div></div>`
      );
    }
    case 'permissions': {
      const rule = (k, name, text) =>
        srow(
          name,
          text,
          `<input type="checkbox" class="toggle" ${isAdmin() ? `data-in="wsToggle" data-k="${k}"` : 'disabled'} ${d.ws[k] ? 'checked' : ''} aria-label="${name}">`,
        );
      return (
        H(isAdmin() ? 'Control what each role can do.' : 'What each role can do. Only admins can change this.') +
        rule('permCreate', 'Members can create projects', '') +
        rule('permGuests', 'Members can invite guests', 'Only to a project they manage. Guests only see projects they are added to.') +
        `<div class="sblock"><h2>Role permissions</h2><div style="margin-top:12px">${permsTable()}</div></div>`
      );
    }
    case 'notifications': {
      const kind = (k, title, desc) =>
        srow(
          title,
          desc,
          `<input type="checkbox" class="toggle" data-in="npToggle" data-k="${k}" ${d.notifPrefs[k] === false ? '' : 'checked'} aria-label="${title}">`,
        );
      return (
        H('What shows up in your Inbox and Notifications, in every workspace.') +
        kind('mention', 'Mentions', 'Someone mentions you in a comment.') +
        kind('assign', 'Assignments', 'Someone assigns you a task.') +
        kind('comment', 'Comments', 'On tasks you created or are assigned.') +
        kind('status', 'Status changes', 'Someone moves a task that is assigned to you.')
      );
    }
    case 'profile':
      return (
        H('How you appear to others in the workspace.') +
        `<form data-submit="saveProfile" class="col" style="gap:16px;max-width:440px" novalidate>${formError()}
      <div class="row" style="gap:14px">${av(d.me, 'xl', false)}<div><div class="label" style="margin-bottom:6px">Color</div>${colorPicker('myColor', WS_COLORS, me().c)}${me().photo ? '<div class="hint" style="margin-top:6px">Your photo comes from Google. Without it, people see your initials in this color.</div>' : ''}</div></div>
      <div class="field"><label class="label" for="pf-name">Full name</label><input class="input ${icls('name')}" id="pf-name" value="${esc(P.name)}" maxlength="80" autocomplete="name">${ferr('name')}</div>
      <div class="field"><label class="label" for="pf-title">Job title</label><input class="input" id="pf-title" value="${esc(me().title)}" maxlength="${LIMITS.name}" autocomplete="organization-title" placeholder="e.g. Product designer"></div>
      <div class="field"><label class="label" for="pf-email">Email</label><input class="input" id="pf-email" value="${esc(me().email)}" disabled><span class="hint">You can't change your sign-in email yet.</span></div>
      <div><button class="btn btn-primary" data-a="saveProfile" id="pf-save">Save profile</button></div></form>`
      );
    case 'preferences':
      return (
        H('Personal defaults for how you work.') +
        srow(
          'Open on launch',
          'The page you see when the app opens.',
          sel(
            'home',
            [
              ['home', 'Home'],
              ['mytasks', 'My Tasks'],
              ['inbox', 'Inbox'],
            ].filter(([page]) => routeReady(page)),
            P.home,
          ),
        ) +
        srow(
          'Open tasks in',
          'Side panel keeps your place in the list.',
          sel(
            'openTasks',
            [
              ['drawer', 'Side panel'],
              ['full', 'Full page'],
            ],
            P.openTasks,
          ),
        ) +
        srow('Confirm before deleting tasks', '', tog('confirmDel', P.confirmDel !== false))
      );
    case 'shortcuts':
      return (
        H('Move faster with the keyboard.') +
        readyShortcuts()
          .map(
            ([g, list]) =>
              `<div class="sblock" style="margin-top:18px"><h2>${g}</h2>${list.map(([n, k]) => `<div class="srow" style="padding:9px 0"><span>${n}</span><span class="row" style="gap:4px">${k.map((x, i) => `${i && k[0] === 'G' ? '<span class="faint" style="font-size:11px">then</span>' : ''}<kbd>${x}</kbd>`).join('')}</span></div>`).join('')}</div>`,
          )
          .join('')
      );
    case 'password': {
      const pw = S.ui.pwNew || '';
      const field = (id, key, label, extra = '', below = '') =>
        `<div class="field"><label class="label" for="${id}">${label}</label><input type="password" class="input ${icls(key)}" id="${id}" ${extra}>${below}</div>`;
      return (
        H("Use a long password you don't use anywhere else.") +
        `${S.ui.pwDone ? `<div class="alert ok" role="status" style="margin-bottom:14px">${ic('circle-check', 15)}<span>Password updated. Other sessions were signed out.</span></div>` : ''}<form data-submit="savePassword" class="col" style="gap:14px;max-width:400px" novalidate>${formError()}
      ${field('pw-cur', 'pwCur', 'Current password', 'autocomplete="current-password"', ferr('pwCur'))}
      ${field('pw-new', 'pw', 'New password', `data-in="pwStrength" value="${esc(pw)}" autocomplete="new-password"`, strengthMeter(pw) + (ferr('pw') || '<span class="hint">At least 10 characters with a number or symbol.</span>'))}
      ${field('pw-conf', 'pwConf', 'Confirm new password', 'autocomplete="new-password"', ferr('pwConf'))}
      <div><button class="btn btn-primary" data-a="savePassword" id="pw-save">Update password</button></div></form>`
      );
    }
    case 'sessions': {
      const list = S.ui.devices;
      const lead =
        H(
          'Devices currently signed in to your account. <button class="link" data-a="go" data-r="settings" data-sec="apps">Connected apps</button> stay connected when you sign out.',
        ) + formError();
      if (list === 'error')
        return `${lead}<div class="alert danger" role="alert">${ic('circle-alert', 15)}<span class="grow">We couldn't load your sessions.</span><button class="btn btn-secondary btn-sm" data-a="retryDevices">Try again</button></div>`;
      if (!list) return lead + skRows(2);
      return (
        lead +
        list
          .map(s => {
            const name = deviceName(s.userAgent);
            return srow(
              `<span class="row" style="gap:8px">${ic(/iPhone|Android/.test(name) ? 'smartphone' : 'monitor', 15)}${name}${s.current ? '<span class="badge green">This device</span>' : ''}</span>`,
              [s.ip && esc(s.ip), `Signed in ${ago(s.signedInAt)}`].filter(Boolean).join(' · '),
              s.current
                ? ''
                : `<button class="btn btn-secondary btn-sm" data-a="revokeSession" data-id="${esc(s.id)}" id="revoke-${esc(s.id)}">Sign out</button>`,
            );
          })
          .join('') +
        `<div style="margin-top:16px"><button class="btn btn-danger-ghost" data-a="revokeAll" id="revoke-all" ${list.length > 1 ? '' : 'disabled'}>Sign out of all other sessions</button></div>`
      );
    }
    case 'apps': {
      const list = S.ui.apps;
      const lead = H('Apps that can act for you, such as Claude or Grok Bot.') + formError();
      if (list === 'error')
        return `${lead}<div class="alert danger" role="alert">${ic('circle-alert', 15)}<span class="grow">We couldn't load your connected apps.</span><button class="btn btn-secondary btn-sm" data-a="retryApps">Try again</button></div>`;
      if (!list) return lead + skRows(2);
      // The app chose its name itself, and either text can be long.
      const wrap = text => `<span style="overflow-wrap:anywhere">${text}</span>`;
      if (!list.length) {
        const address = esc(`${location.origin}/api/mcp`);
        return (
          lead +
          srow(
            'No apps are connected.',
            wrap(`<span style="user-select:all">${address}</span>`),
            `<button class="btn btn-secondary btn-sm" data-a="copyText" data-text="${address}">${ic('copy', 13)}Copy address</button>`,
          )
        );
      }
      return (
        lead +
        list
          .map(app =>
            srow(
              wrap(esc(app.name)),
              wrap(`${esc(app.host)} · Connected ${ago(app.connectedAt)}`),
              `<button class="btn btn-secondary btn-sm" data-a="disconnectApp" data-id="${esc(app.id)}" id="disconnect-${esc(app.id)}">Disconnect</button>`,
            ),
          )
          .join('')
      );
    }
    case '2fa':
      return H('Add a second step when signing in.') + twoFactorHtml();
    case 'plan':
      return (
        H('Your subscription and usage.') +
        `<div class="panel" style="padding:18px;margin-bottom:18px"><div class="row" style="flex-wrap:wrap"><div><div class="eyebrow">Current plan</div><div style="font-size:20px;font-weight:600;letter-spacing:-.015em;margin-top:4px">${esc(d.plan || 'Team')} <span class="muted" style="font-size:14px;font-weight:400">· $12 per member / month</span></div><div class="muted" style="font-size:13px">Renews ${fmtDate(dOff(7), true)} · Billed monthly</div></div><span class="sp"></span><button class="btn btn-secondary" data-a="go" data-r="settings" data-sec="invoices">View invoices</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:18px;margin-top:18px">${[
        ['Members', d.members.length, 10, ''],
        ['Storage', 12.4, 100, ' GB'],
        ['Projects', d.projects.length, 50, ''],
      ]
        .map(
          ([n, v, m, u]) =>
            `<div><div class="row" style="font-size:12.5px;margin-bottom:6px"><span class="muted">${n}</span><span class="sp"></span><span class="num">${v}${u} of ${m}${u}</span></div><div class="meter"><i style="width:${(v / m) * 100}%;${v / m > 0.75 ? 'background:var(--amber)' : ''}"></i></div></div>`,
        )
        .join('')}</div></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">${[
        ['Free', '$0', ['Up to 3 members', 'Unlimited tasks', '5 GB storage']],
        ['Team', '$12', ['Up to 50 members', 'Timelines & custom views', '100 GB storage', 'Guest access']],
        ['Business', '$24', ['Unlimited members', 'Advanced permissions', 'SAML SSO', '1 TB storage']],
      ]
        .map(([n, pr, fs]) => {
          const cur = (d.plan || 'Team') === n;
          return `<div class="plan ${cur ? 'cur' : ''}"><div class="row"><b>${n}</b>${cur ? '<span class="badge accent">Current</span>' : ''}</div><div class="pr">${pr}<span class="muted" style="font-size:12.5px;font-weight:400"> /member/mo</span></div><ul>${fs.map(f => `<li>${ic('check', 13)}${f}</li>`).join('')}</ul><div style="margin-top:8px">${cur ? `<button class="btn btn-secondary btn-block" disabled>Current plan</button>` : `<button class="btn ${n === 'Business' ? 'btn-primary' : 'btn-secondary'} btn-block" data-a="changePlan" data-v="${n}">${n === 'Free' ? 'Downgrade' : 'Upgrade'}</button>`}</div></div>`;
        })
        .join('')}</div>`
      );
    case 'payment':
      return (
        H('Payment method and billing details.') +
        srow(
          `<span class="row" style="gap:10px"><span class="ftype" style="--c:var(--blue)">${ic('credit-card', 15)}</span>Visa ending in 4242</span>`,
          'Expires 08/2028 · Default',
          `<button class="btn btn-secondary btn-sm" data-a="toastInfo" data-msg="Card updates open in a secure payment window">Update</button>`,
        ) +
        srow('Billing email', 'Invoices and receipts are sent here.', `<span class="muted" style="user-select:all">hello@example.com</span>`) +
        srow(
          'Billing address',
          '2150 Mission St, San Francisco, CA 94110',
          `<button class="btn btn-secondary btn-sm" data-a="toastInfo" data-msg="Address editing opens in the billing portal">Edit</button>`,
        ) +
        srow('Tax ID', 'Shown on invoices', `<span class="muted">US EIN ••-•••4410</span>`)
      );
    case 'invoices':
      return (
        H('Past invoices for this workspace.') +
        `<div class="panel" style="overflow-x:auto"><table class="perm-t" style="min-width:480px"><thead><tr><th style="padding-left:14px">Invoice</th><th style="text-align:left">Date</th><th style="text-align:left">Amount</th><th style="text-align:left">Status</th></tr></thead><tbody>${d.invoices.map(i => `<tr><td style="padding-left:14px" class="mono">${i.id}</td><td style="text-align:left" class="num">${fmtDate(i.date, true)}</td><td style="text-align:left" class="num">${i.amt}</td><td style="text-align:left"><span class="badge green">${ic('check', 11)}${i.st}</span></td></tr>`).join('')}</tbody></table></div>`
      );
  }
  return page404();
}
export function strengthMeter(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[0-9]/.test(pw) && /[a-zA-Z]/.test(pw)) s++;
  if (/[^a-zA-Z0-9]/.test(pw)) s++;
  const c = ['var(--red)', 'var(--red)', 'var(--amber)', 'var(--green)', 'var(--green)'][s];
  const n = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][s];
  return pw
    ? `<div class="row" style="gap:8px"><div class="strength grow" aria-hidden="true">${[0, 1, 2, 3].map(i => `<i class="${i < s ? 'on' : ''}" style="--c:${c}"></i>`).join('')}</div><span style="font-size:11.5px;color:${c};width:60px;text-align:right">${n}</span></div>`
    : '';
}
