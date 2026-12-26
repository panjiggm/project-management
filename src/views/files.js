/* ---------- FILES ---------- */
import { ago, esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { D, S, may, mem, task } from '../core/store.js';
import { uploads } from '../sync/uploads.js';
import { FT, av, empty, fileIcon, filePrev, fileType, fsize } from '../ui/helpers.js';

/* Moves only the bar, because this happens many times a second. Everything has been sent a moment before the server is done. */
const percent = ({ sent, size }) => Math.min(99, Math.floor((sent / (size || 1)) * 100));
export function showProgress(item) {
  const [bar, text] = ['upbar', 'upct'].map(part => document.getElementById(`${part}-${item.id}`));
  bar?.style.setProperty('--p', percent(item) / 100);
  if (text) text.textContent = `${percent(item)}%`;
}

/* Rows for the uploads that belong here. */
const LATER = { waiting: 'Waiting…', done: 'Saving…' };
export function uploadsHtml(belongs) {
  const rows = uploads.list().filter(x => x.slug === D().ws.url && belongs(x));
  if (!rows.length) return '';
  const row = x => {
    const failed = x.state === 'failed';
    const button = (act, label) =>
      `<button class="btn btn-ghost btn-sm" data-a="${act}" data-id="${x.id}" aria-label="${label} ${esc(x.name)}">${label}</button>`;
    const buttons = failed
      ? (x.final ? '' : button('retryUpload', 'Retry')) + button('cancelUpload', 'Dismiss')
      : x.state === 'done'
        ? ''
        : button('cancelUpload', 'Cancel');
    const status = failed
      ? `<div class="err" role="alert" style="margin-top:3px">${esc(x.error)}</div>`
      : `<div class="prog" style="margin-top:6px"><i id="upbar-${x.id}" style="--p:${percent(x) / 100}"></i></div>`;
    return `<div class="upl">${fileIcon(x.name)}<div class="grow" style="min-width:0"><div class="row"><span class="trunc" style="font-weight:500">${esc(x.name)}</span><span class="sp"></span>${failed ? '' : `<span class="faint num" style="font-size:11.5px" id="upct-${x.id}">${LATER[x.state] ?? `${percent(x)}%`}</span>`}</div>${status}</div>${buttons}</div>`;
  };
  return `<div class="col" style="gap:6px;margin-bottom:16px">${rows.map(row).join('')}</div>`;
}
/* Is the row of this upload on the screen? */
export const isShown = x =>
  x.slug === S.data?.ws.url &&
  ((x.task && S.ui.drawer === x.task && !S.ui.subOpen) || (S.ui.route === 'project' && S.ui.params.id === x.project && S.ui.params.tab === 'files'));

export function filesHtml({ id: pid, ...p }) {
  const can = may({ id: pid, ...p }, 'edit');
  const u = S.ui;
  const q = (u.fileQ || '').toLowerCase();
  const ft = u.fileType || 'all';
  const sort = u.fileSort || 'date';
  let fs = D().files.filter(f => f.project === pid && (!q || f.name.toLowerCase().includes(q)) && (ft === 'all' || fileType(f.name) === ft));
  fs.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'type' ? fileType(a.name).localeCompare(fileType(b.name)) : b.at - a.at));
  const picker = `<input type="file" multiple hidden data-in="uploadFiles" data-project="${pid}" aria-label="Upload files">`;
  const view = u.fileView;
  return `<div class="toolbar">
      <div class="inwrap">${ic('search', 13)}<input class="input search-sm" id="file-q" data-in="fileQ" placeholder="Search files" value="${esc(u.fileQ || '')}" aria-label="Search files"></div>
      <select class="select" style="height:26px;width:auto;font-size:12px" data-in="fileType" aria-label="Filter by type"><option value="all">All types</option>${Object.entries(
        FT,
      )
        .filter(([k]) => k !== 'other')
        .map(([k, v]) => `<option value="${k}" ${ft === k ? 'selected' : ''}>${v.n}</option>`)
        .join('')}</select>
      <select class="select" style="height:26px;width:auto;font-size:12px" data-in="fileSort" aria-label="Sort">${[
        ['date', 'Newest'],
        ['name', 'Name'],
        ['type', 'Type'],
      ]
        .map(([k, n]) => `<option value="${k}" ${sort === k ? 'selected' : ''}>Sort: ${n}</option>`)
        .join('')}</select>
      <span class="sp"></span>
      <div class="seg">${[
        ['grid', 'layout-grid'],
        ['list', 'list'],
      ]
        .map(([k, i]) => `<button class="${view === k ? 'on' : ''}" data-a="set" data-k="fileView" data-v="${k}" aria-label="${k} view">${ic(i, 13)}</button>`)
        .join('')}</div>
      ${can ? `<label class="btn btn-primary btn-sm" style="cursor:pointer">${ic('upload', 13)}Upload${picker}</label>` : ''}
    </div>
    <div class="page wide" style="padding-top:16px">
      ${can ? `<label class="dropzone" data-dropzone="${pid}" style="margin-bottom:16px">${ic('upload-cloud', 18)}<span>Drop files here or <span class="link">browse</span> — up to 50 MB each</span>${picker}</label>` : ''}
      ${uploadsHtml(x => x.project === pid)}
      ${
        !fs.length
          ? empty(
              q || ft !== 'all' ? 'search-x' : 'folder-open',
              q || ft !== 'all' ? 'No results found' : 'No files yet',
              q || ft !== 'all'
                ? 'No files match your search.'
                : can
                  ? 'Upload designs, documents, and assets to share them with the project.'
                  : 'Files of this project will show up here.',
              '',
            )
          : view === 'grid'
            ? `<div class="fgrid">${fs.map(f => `<div class="fcard" data-ctx="file" data-id="${f.id}" data-a="previewFile" role="button" tabindex="0">${filePrev(f)}<div class="fi"><span class="fn trunc">${esc(f.name)}</span><span class="fm">${fsize(f.size)} · ${esc(mem(f.by)?.name.split(' ')[0] ?? 'Someone')} · ${ago(f.at)}</span></div><button class="ibtn ibtn-xs more" data-a="ctxBtn" data-ctx="file" data-id="${f.id}" aria-label="File options">${ic('ellipsis', 13)}</button></div>`).join('')}</div>`
            : `<div class="panel" style="overflow-x:auto"><table class="perm-t" style="min-width:680px"><thead><tr><th style="padding-left:14px">Name</th><th style="text-align:left">Type</th><th style="text-align:left">Size</th><th style="text-align:left">Uploaded by</th><th style="text-align:left">Date</th><th></th></tr></thead><tbody>${fs.map(f => `<tr data-ctx="file" data-id="${f.id}"><td style="padding-left:14px"><span class="row">${fileIcon(f.name)}<button class="link" style="font-weight:500;color:inherit;text-align:left;overflow-wrap:anywhere" data-a="previewFile" data-id="${f.id}"><span>${esc(f.name)}</span></button>${f.task && task(f.task) ? `<button class="badge" data-a="openTask" data-id="${f.task}">${ic('link', 10)}${task(f.task).key}</button>` : ''}</span></td><td style="text-align:left" class="muted">${FT[fileType(f.name)].n}</td><td style="text-align:left" class="num muted">${fsize(f.size)}</td><td style="text-align:left"><span class="row">${av(f.by, 'sm', false)}${esc(mem(f.by)?.name)}</span></td><td style="text-align:left" class="muted">${ago(f.at)}</td><td><button class="ibtn ibtn-sm" data-a="ctxBtn" data-ctx="file" data-id="${f.id}" aria-label="File options">${ic('ellipsis', 14)}</button></td></tr>`).join('')}</tbody></table></div>`
      }
    </div>`;
}
