/* ---------- who is online ---------- */
import { S, isOnline, mem } from '../core/store.js';
import { $$ } from '../core/utils.js';
import { lastSeen, spokenName } from '../ui/helpers.js';

/* Switches the dots that are on the page. Drawing everything again each time someone comes or goes would be a waste. */
export function showOnline(ids) {
  // An empty list means that we lost the connection ourselves, which says nothing about the others.
  const left = ids.length ? [...S.ui.online].filter(id => !ids.includes(id)) : [];
  S.ui.online = new Set(ids);
  if (!S.data) return;
  for (const id of left) if (mem(id)) mem(id).lastSeen = Date.now();
  for (const el of $$('[data-presence]')) {
    const id = el.dataset.presence;
    el.classList.toggle('off', !isOnline(id));
    if (mem(id)) el.setAttribute('aria-label', spokenName(mem(id)));
  }
  for (const el of $$('[data-last-seen]')) if (mem(el.dataset.lastSeen)) el.innerHTML = lastSeen(mem(el.dataset.lastSeen));
}
