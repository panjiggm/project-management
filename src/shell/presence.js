/* ---------- who is online ---------- */
import { S, isOnline, mem } from '../core/store.js';
import { $$ } from '../core/utils.js';
import { spokenName } from '../ui/helpers.js';

/* Switches the dots that are on the page. Drawing everything again each time someone comes or goes would be a waste. */
export function showOnline(ids) {
  S.ui.online = new Set(ids);
  if (!S.data) return;
  for (const el of $$('[data-presence]')) {
    const id = el.dataset.presence;
    el.classList.toggle('off', !isOnline(id));
    if (mem(id)) el.setAttribute('aria-label', spokenName(mem(id)));
  }
}
