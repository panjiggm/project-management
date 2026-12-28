/* =====================================================================
   ACTIONS · COMMENTS, INBOX AND NOTIFICATIONS
   ===================================================================== */
import { $ } from '../core/utils.js';
import { mentionedIn, movedPeople } from '../core/mentions.js';
import { D, S, inbox, mem, task } from '../core/store.js';
import { api } from '../sync/api.js';
import { copy, mutate, toast, undoToast } from '../ui/toast.js';
import { autosize, go, render } from '../shell/render.js';
import { A, IN, KEY, newId } from './actions.js';

const commentOf = el => D().comments.find(c => c.id === el.dataset.id);

/* ---------- writing ----------
   What someone is writing about a task: S.ui.drafts[task] = { text, people: [{ id, name }], ws, by }, where people are the ones
   picked from the menu, in which workspace, and who is writing. The menu is open while S.ui.mention = { tid, q, field, end }: what was typed after the @,
   in which box, and where that ends. */
const draftOf = id => S.ui.drafts[id] ?? { text: '', people: [], ws: D().ws.url, by: S.email };
/* The draft with another text. The people in it move along. */
const edited = (draft, text, cursor) => ({ ...draft, text, people: movedPeople(draft.people, draft.text, text, cursor) });
/* Shows a draft that was changed by a button, with the cursor there. */
function showDraft(field, at) {
  render();
  const box = $('#' + field);
  box?.focus();
  box?.setSelectionRange?.(at, at);
}
IN.draft = el => {
  const { id } = el.dataset;
  const end = el.selectionStart;
  S.ui.drafts[id] = edited(draftOf(id), el.value, end);
  const typed = el.value.slice(0, end).match(/(?:^|\s)@([\p{L}\p{N}'’-]*)$/u);
  const before = S.ui.mention;
  S.ui.mention = typed ? { tid: id, q: typed[1], field: el.id, end } : null;
  if (before || typed) render();
  if (el.dataset.autosize != null) autosize(el);
};
A.pickMention = el => {
  const { id, member } = el.dataset;
  const { q, field, end } = S.ui.mention;
  const draft = draftOf(id);
  const { text } = draft;
  const { name } = mem(member);
  const before = `${text.slice(0, end - q.length)}${name}`;
  const after = text.slice(end);
  const space = after.startsWith(' ') ? '' : ' ';
  const next = edited(draft, before + space + after, before.length + space.length);
  next.people = [...next.people, { id: member, name, at: end - q.length - 1 }];
  S.ui.drafts[id] = next;
  S.ui.mention = null;
  showDraft(field, before.length + 1);
};
A.insertAt = el => {
  const { id, field } = el.dataset;
  const draft = draftOf(id);
  const { text } = draft;
  const at = $('#' + field)?.selectionStart ?? text.length;
  const before = text.slice(0, at) + (/\S$/.test(text.slice(0, at)) ? ' @' : '@');
  S.ui.drafts[id] = edited(draft, before + text.slice(at), before.length);
  S.ui.mention = { tid: id, q: '', field, end: before.length };
  showDraft(field, before.length);
};
A.dropDraft = el => {
  delete S.ui.drafts[el.dataset.id];
  render();
};
A.postComment = el => {
  const { id } = el.dataset;
  const draft = draftOf(id);
  const text = draft.text.trim();
  if (!text || !task(id)) return $('#d-cmt, #inbox-reply')?.focus();
  const me = D().me;
  const values = { id: newId(), task: id, text, mentions: mentionedIn(draft.text, draft.people) };
  const { done } = mutate(
    () => {
      D().comments.push({ ...values, by: me, at: Date.now(), re: {} });
      delete S.ui.drafts[id];
      S.ui.mention = null;
      S.ui.drawerTab = 'comments';
    },
    { type: 'comment.create', payload: values },
  );
  if (!S.ui.drawer && S.ui.route === 'inbox') toast('Reply posted');
  done.then(({ ok }) => {
    // Someone else may have signed in here in the meantime.
    if (ok || S.data?.me !== me) return;
    if (!draftOf(id).text.trim()) S.ui.drafts[id] = { ...draft, told: draft.text };
    render();
    toast("Your comment wasn't posted.", { kind: 'info', ms: 15_000, action: 'Copy text', onAction: () => copy(text, 'Copied to clipboard') });
  });
};
KEY.postComment = el => A.postComment(el);

/* ---------- comments that are there ---------- */
A.delComment = el => {
  const c = commentOf(el);
  if (!c) return;
  mutate(() => (D().comments = D().comments.filter(x => x !== c)), { type: 'comment.delete', payload: { id: c.id } });
  undoToast('Comment deleted', () => D().comments.push(c), { type: 'comment.restore', payload: { id: c.id } });
};
A.react = el => {
  const c = commentOf(el);
  S.ui.pop = null;
  if (!c) return render();
  const { e: emoji } = el.dataset;
  const { me } = D();
  const who = c.re[emoji] ?? [];
  const on = !who.includes(me);
  mutate(() => (c.re = { ...c.re, [emoji]: on ? [...who, me] : who.filter(id => id !== me) }), {
    type: 'comment.react',
    payload: { id: c.id, emoji, on },
  });
};

/* ---------- notifications ---------- */
const notifOf = el => inbox().find(n => n.id === el.dataset.id);
/* Draws the page, also when nothing had to be saved. */
const setRead = (n, read) => (n.read === read ? render() : mutate(() => (n.read = read), { type: 'notification.setRead', payload: { ids: [n.id], read } }));
A.selNotif = el => {
  const n = notifOf(el);
  if (!n) return render();
  S.ui.inboxSel = n.id;
  S.ui.mention = null;
  setRead(n, true);
};
A.toggleRead = el => {
  const n = notifOf(el);
  if (n) setRead(n, !n.read);
};
A.markAllRead = () => {
  const shown = inbox();
  if (shown.every(n => n.read)) return;
  const until = shown[0].at;
  mutate(
    () => {
      for (const n of shown) n.read = true;
    },
    { type: 'notification.markAllRead', payload: { until } },
  );
  toast("You're all caught up.");
};
A.toggleUnreadOnly = () => {
  S.ui.inboxUnread = !S.ui.inboxUnread;
  render();
};
A.openNotif = el => {
  const n = notifOf(el);
  if (!n) return render();
  setRead(n, true);
  if (n.task) A.openTask({ dataset: { id: n.task } });
  else if (n.type === 'access') A.share({ dataset: { id: n.project } });
  else if (n.project) go('project', { id: n.project, tab: 'overview' });
  else go('mytasks');
};
IN.npToggle = async el => {
  const { k } = el.dataset;
  const { notifPrefs } = D();
  const on = el.checked;
  notifPrefs[k] = on;
  try {
    await api('/api/me/notif-prefs', { method: 'PATCH', body: { [k]: on } });
  } catch (err) {
    notifPrefs[k] = !on;
    render();
    toast(err.message, { kind: 'err' });
  }
};
