/* ---------- 404 / DENIED / FAILED ---------- */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S, mem } from '../core/store.js';

/* Outside a workspace the only way on is the person's own Home. */
export function page404(booting = false) {
  return `<div class="fullstate"><div class="box"><div class="empty-state" style="padding:0"><div class="glyph">${ic('file-question', 20)}</div></div><span class="code">ERROR 404</span><h1>Page not found</h1><p>The page you're looking for was moved, deleted, or never existed. Check the link or head back home.</p><div class="row">${booting ? '' : `<button class="btn btn-secondary" data-a="back">${ic('arrow-left', 14)}Go back</button>`}<button class="btn btn-primary" data-a="${booting ? 'ownHome' : 'go'}" data-r="home">Go to Home</button></div></div></div>`;
}
export const askButton = (p, size = '') =>
  S.ui.asked.has(p.id)
    ? `<button class="btn btn-secondary ${size}" disabled>${ic('check', 14)}Requested</button>`
    : `<button class="btn ${size ? 'btn-secondary' : 'btn-primary'} ${size}" data-a="requestAccess" data-id="${p.id}">Request access</button>`;
export function stateDenied(p) {
  const lead = mem(p.lead);
  return `<div class="fullstate"><div class="box"><div class="empty-state" style="padding:0"><div class="glyph">${ic('lock', 20)}</div></div><span class="code">ERROR 403</span><h1>You don't have access</h1><p><b>${esc(p.name)}</b> is a private project. Ask ${lead ? esc(lead.name) : 'the project lead'} to add you, or request access and we'll let them know.</p><div class="row"><button class="btn btn-secondary" data-a="go" data-r="projects">Back to projects</button>${askButton(p)}</div></div></div>`;
}
/* Before the app has loaded there is no Home to go to. */
export function stateFailed(booting = false) {
  return `<div class="fullstate"><div class="box"><div class="empty-state err" style="padding:0"><div class="glyph">${ic('cloud-alert', 20)}</div></div><h1>Something went wrong.</h1><p>This page failed to load. Your data is safe — try again in a moment.</p><div class="row">${booting ? '' : '<button class="btn btn-secondary" data-a="go" data-r="home">Go to Home</button>'}<button class="btn btn-primary" data-a="reload">${ic('refresh-cw', 14)}Try again</button></div></div></div>`;
}
