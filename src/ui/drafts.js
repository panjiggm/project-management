/* ---------- comments that were being written about something that is gone ---------- */
import { D, S, task } from '../core/store.js';
import { copy, toast } from './toast.js';

/* Their box is gone too, so this message is the last chance to keep the text. Answers whether there were any.
   slug: the workspace they belong to, which may not be open any more. */
export function rescueDrafts(slug = D()?.ws.url) {
  let found = false;
  for (const [id, { text, ws, by, told }] of Object.entries(S.ui.drafts)) {
    if (ws !== slug || (D()?.ws.url === slug && task(id))) continue;
    delete S.ui.drafts[id];
    found = true;
    // Someone else may have signed in here, and a refused comment already had such a message.
    if (by !== S.email || !text.trim() || told === text) continue;
    toast("Your comment wasn't posted, because its task is gone or no longer open to you.", {
      kind: 'info',
      ms: 60_000,
      action: 'Copy text',
      onAction: () => copy(text, 'Copied to clipboard'),
    });
  }
  return found;
}
