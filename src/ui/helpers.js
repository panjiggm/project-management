/* ---------- small render helpers ---------- */
import { TODAY, ago, diffD, esc, parse, relDate } from '../core/utils.js';
import { previewType } from '../../shared/files.js';
import { ic } from '../core/icons.js';
import { splitAtNames } from '../core/mentions.js';
import { LB, PR, PSTAT, ST } from '../core/constants.js';
import { D, canAddTo, canCreateProject, isOnline, mem, pColor } from '../core/store.js';

export const spokenName = m => m.name + (isOnline(m.id) ? ', online' : '');
export const lastSeen = m => (isOnline(m.id) ? '<span style="color:var(--green)">Online</span>' : m.lastSeen ? ago(m.lastSeen) : 'Never signed in');
/* Stays right without drawing the page again. */
export const lastSeenHtml = m => `<span data-last-seen="${m.id}">${lastSeen(m)}</span>`;
/* With "presence" in cls it shows whether this person is online. src/shell/presence.js keeps that current. */
export function av(id, cls = '', tip = true) {
  const m = mem(id);
  if (!m) return `<span class="av empty ${cls}" ${tip ? 'data-tip="Unassigned"' : ''}>${ic('user', 11)}</span>`;
  const ini = m.name
    .split(' ')
    .map(x => x[0])
    .join('')
    .slice(0, 2);
  const dot = cls.includes('presence');
  // Lies over the initials. One that doesn't load shows nothing, because its alt text is empty.
  const photo = m.photo ? `<img src="${esc(m.photo)}" alt="" referrerpolicy="no-referrer" decoding="sync">` : '';
  return `<span class="av ${cls}${dot && !isOnline(id) ? ' off' : ''}" ${dot ? `data-presence="${id}"` : ''} style="--c:${m.c}" ${tip ? `data-tip="${esc(m.name)}"` : ''} aria-label="${esc(dot ? spokenName(m) : m.name)}">${esc(ini)}${photo}</span>`;
}
export function avStack(ids, max = 4, cls = 'sm') {
  const v = ids.slice(0, max);
  return `<span class="avs">${v.map(i => av(i, `${cls} presence quiet`)).join('')}${ids.length > max ? `<span class="av ${cls} more" style="--c:var(--gray)">+${ids.length - max}</span>` : ''}</span>`;
}
export function stIcon(st, s = 14) {
  const c = `var(--st-${st})`;
  const r = 5.4;
  let inner;
  if (st === 'backlog') inner = `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="1.9 2.1"/>`;
  else if (st === 'todo') inner = `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${c}" stroke-width="1.5"/>`;
  else if (st === 'progress')
    inner = `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M7 3.4A3.6 3.6 0 0 1 7 10.6Z" fill="${c}"/>`;
  else if (st === 'review')
    inner = `<circle cx="7" cy="7" r="${r}" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M7 3.4A3.6 3.6 0 1 1 3.4 7L7 7Z" fill="${c}"/>`;
  else
    inner = `<circle cx="7" cy="7" r="6.2" fill="${c}"/><path d="M4.4 7.2 6.2 9 9.7 5.3" fill="none" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<svg width="${s}" height="${s}" viewBox="0 0 14 14" aria-hidden="true" style="flex-shrink:0">${inner}</svg>`;
}
export function prIcon(p, s = 14) {
  if (p === 'urgent')
    return `<svg width="${s}" height="${s}" viewBox="0 0 14 14" aria-hidden="true" style="flex-shrink:0"><rect x="1" y="1" width="12" height="12" rx="3" fill="var(--red)"/><path d="M7 3.8v4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><circle cx="7" cy="10.1" r=".95" fill="#fff"/></svg>`;
  if (!p || p === 'none')
    return `<svg width="${s}" height="${s}" viewBox="0 0 14 14" aria-hidden="true" style="flex-shrink:0"><path d="M2.5 7h2M6 7h2M9.5 7h2" stroke="var(--text-3)" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  const w = PR[p].w;
  const bar = (x, h, on) => `<rect x="${x}" y="${12 - h}" width="2.6" height="${h}" rx="1" fill="${on ? 'var(--text-2)' : 'var(--border-strong)'}"/>`;
  return `<svg width="${s}" height="${s}" viewBox="0 0 14 14" aria-hidden="true" style="flex-shrink:0">${bar(1.8, 4.5, w >= 1)}${bar(5.7, 7.5, w >= 2)}${bar(9.6, 10.5, w >= 3)}</svg>`;
}
export const stPill = st => `${stIcon(st)}<span>${ST[st].name}</span>`;
export const prPill = p => `${prIcon(p)}<span>${PR[p || 'none'].name}</span>`;
export const lbl = id => (LB[id] ? `<span class="lbl" style="--c:${LB[id].c}"><i></i>${LB[id].name}</span>` : '');
export const pIcon = (p, cls = '', s = 15) => `<span class="picon ${cls}" style="--c:${pColor(p)}">${ic(p.icon, s)}</span>`;
export const pStatus = s => `<span class="pstatus" style="--c:${PSTAT[s].c}"><i></i>${PSTAT[s].name}</span>`;
/* A value with a menu behind it, or the same without the menu for someone who may only look.
   data: what the menu needs, such as { pop: 'status', id }. */
export function picker(can, data, html, { cls = '', style = '', label = '' } = {}) {
  const css = style && ` style="${style}"`;
  if (!can) return `<span class="pillbtn ro ${cls}"${css}>${html}</span>`;
  const attrs = Object.entries(data)
    .map(([k, v]) => ` data-${k}="${v}"`)
    .join('');
  return `<button class="pillbtn ${cls}"${css} data-a="pop"${attrs}${label && ` aria-label="${label}"`}>${html}</button>`;
}
/* A box to tick, or one that only shows whether it is done. */
export const tick = (can, on, act, data, label, cls = '') =>
  `<input type="checkbox" class="check ${cls}" ${on ? 'checked' : ''} ${
    can
      ? `data-a="${act}" ${Object.entries(data)
          .map(([k, v]) => `data-${k}="${v}"`)
          .join(' ')}`
      : 'disabled'
  } aria-label="${label}">`;
/* The buttons at the top of a page, for someone who may use them. */
export const newTaskBtn = (attrs = '') => (canAddTo() ? `<button class="btn btn-primary" data-a="newTask" ${attrs}>${ic('plus', 14)}New task</button>` : '');
export const newProjectBtn = () => (canCreateProject() ? `<button class="btn btn-primary" data-a="newProject">${ic('plus', 14)}New project</button>` : '');
export const noProjects = text =>
  canCreateProject()
    ? empty('folder-kanban', 'No projects yet', text, `<button class="btn btn-primary btn-sm" data-a="newProject">${ic('plus', 14)}Create project</button>`)
    : empty('folder-kanban', 'No projects yet', "Projects that you're added to will show up here.");
/* A blocker in a project that this person can't open: there is nothing more to tell. */
export const privateTask = () => `<span class="depchip">${ic('lock', 11)}Private task</span>`;
export function dueHtml(t, withIcon = true) {
  if (!t.due) return '';
  const n = diffD(parse(t.due), TODAY);
  const cls = t.status === 'done' ? '' : n < 0 ? 'over' : n <= 1 ? 'soon' : '';
  return `<span class="due ${cls}">${withIcon ? ic('calendar', 12) : ''}${relDate(t.due)}</span>`;
}
export function progBar(v, cls = '') {
  return `<span class="prog ${cls}" role="progressbar" aria-valuenow="${v}" aria-valuemin="0" aria-valuemax="100"><i style="--p:${v / 100}"></i></span>`;
}
export function empty(icon, title, text, btn = '', cls = '', level = 2) {
  return `<div class="empty-state ${cls}"><div class="glyph">${ic(icon, 20)}</div><h${level} class="es-h">${esc(title)}</h${level}><p>${esc(text)}</p>${btn}</div>`;
}
export function hl(text, q) {
  if (!q) return esc(text);
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
}
/* The text of a comment. A name stands out only when that person was told about it. */
export const fmtComment = ({ text, mentions }) =>
  splitAtNames(
    text,
    mentions.map(id => mem(id)?.name),
  )
    .map((part, i) => (i % 2 ? `<span class="mention">@${esc(part)}</span>` : esc(part)))
    .join('');
export const FT = {
  fig: { c: '#8662C9', i: 'pen-tool', n: 'Figma' },
  pdf: { c: '#C4473A', i: 'file-text', n: 'PDF' },
  zip: { c: '#6B7280', i: 'folder-archive', n: 'Archive' },
  img: { c: '#23918A', i: 'image', n: 'Image' },
  sheet: { c: '#3D8E5F', i: 'file-spreadsheet', n: 'Spreadsheet' },
  doc: { c: '#3B82C4', i: 'file-text', n: 'Document' },
  code: { c: '#C48A1E', i: 'file-code', n: 'Code' },
  other: { c: '#6B7280', i: 'file', n: 'File' },
};
export function fileType(name) {
  const e = (name.split('.').pop() || '').toLowerCase();
  if (e === 'fig') return 'fig';
  if (e === 'pdf') return 'pdf';
  if (['zip', 'rar', '7z'].includes(e)) return 'zip';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(e)) return 'img';
  if (['xlsx', 'xls', 'csv', 'numbers'].includes(e)) return 'sheet';
  if (['doc', 'docx', 'txt', 'md', 'pages', 'rtf'].includes(e)) return 'doc';
  if (['js', 'ts', 'json', 'html', 'css', 'py'].includes(e)) return 'code';
  return 'other';
}
export function fsize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return Math.round(b / 1024) + ' KB';
  return (b / 1048576).toFixed(1) + ' MB';
}
/* Only through the server, which checks every time whether this person may still see it. */
export const fileUrl = (f, { download = false } = {}) => `/api/w/${D().ws.url}/files/${f.id}/content${download ? '?download' : ''}`;
const isPicture = f => Boolean(previewType(f.name)?.startsWith('image/'));
/* Pictures aren't made smaller, so a big one would be slow in a list. */
const SMALL = 5 * 1024 * 1024;
/* full: in a dialog of its own, where a picture may be big. */
export function filePrev(f, { full = false } = {}) {
  const type = fileType(f.name);
  const t = FT[type];
  if (isPicture(f) && full) return `<div class="fprev full"><img src="${fileUrl(f)}" alt="${esc(f.name)}"></div>`;
  let art;
  if (isPicture(f) && f.size <= SMALL) art = `<img src="${fileUrl(f)}" loading="lazy" alt="">`;
  else if (type === 'sheet') art = `<div class="art" style="display:grid;grid-template-columns:repeat(4,1fr);gap:3px">${'<i></i>'.repeat(20)}</div>`;
  else if (['doc', 'pdf', 'code'].includes(type))
    art = `<div class="art"><i class="h"></i><i></i><i></i><i style="width:80%"></i><i></i><i style="width:60%"></i></div>`;
  else art = `<div style="color:${t.c}">${ic(t.i, 30)}</div>`;
  const ext = f.name.match(/\.([^.]+)$/)?.[1].slice(0, 4);
  return `<div class="fprev">${art}${ext ? `<span class="ext" style="--c:${t.c}">${esc(ext)}</span>` : ''}</div>`;
}
export function fileIcon(name, size = 14) {
  const { c, i } = FT[fileType(name)];
  return `<span class="ftype" style="--c:${c}">${ic(i, size)}</span>`;
}
