/* ---------- sending files ----------
   A few at a time, next to the queue of changes. Lives until the tab closes: the browser doesn't keep files for a page. */
import { cleanName } from '../../shared/files.js';
import { LIMITS } from '../../shared/limits.js';
import { D } from '../core/store.js';
import { ApiFailure, api, upload } from './api.js';
import { heard, isUpTo, settled } from './save.js';

const AT_ONCE = 3;
const PAUSES = [2, 8, 30];
export const TOO_BIG = 'Files can be up to 50 MB.';
const UNREADABLE = "We couldn't read this file.";
const isTemporary = status => status === 0 || status === 408 || status === 429 || status >= 500;

/* send(item, onProgress(bytes), signal) resolves with { seq } or rejects with an ApiFailure. ready() resolves when
   everything that was made before is saved. wait(ms) resolves later. release(item) tells
   the server that the rest won't come. The page is told: onChange(), onProgress(item),
   onDone(item) and onExpired().
   An item is { id, name, size, slug, project, task, sent, state, error, final }, and its state 'waiting', 'sending', 'failed' or
   'done'. The id stays the same when it is sent again, so the server never makes two of it. "final": trying again can't help. */
export function createUploads({ send, release, ready, wait, onChange, onProgress, onDone, onExpired }) {
  let items = [];
  let expired = false;
  const isHere = item => items.includes(item);
  const find = id => items.find(i => i.id === id);

  function next() {
    while (!expired && items.filter(i => i.state === 'sending').length < AT_ONCE) {
      const item = items.find(i => i.state === 'waiting' && !i.hurry);
      if (!item) return;
      run(item);
    }
  }
  function stop(item, error, more) {
    Object.assign(item, { state: 'failed', error, ...more });
  }

  async function run(item) {
    const stopper = new AbortController();
    Object.assign(item, { state: 'sending', sent: 0, error: null, stopper });
    try {
      // A folder, or a file that was changed or deleted after it was chosen.
      const readable = await item.file
        .slice(0, 1)
        .arrayBuffer()
        .then(
          () => true,
          () => false,
        );
      if (!readable) return stop(item, UNREADABLE, { final: true });
      await ready();
      if (!isHere(item)) return;
      const progress = sent => {
        item.sent = sent;
        if (isHere(item)) onProgress(item);
      };
      const { seq } = await send(item, progress, stopper.signal);
      if (!isHere(item)) return;
      Object.assign(item, { state: 'done', seq, file: null });
      onDone(item);
    } catch (err) {
      if (isHere(item)) failed(item, err);
    } finally {
      next();
      onChange();
    }
  }

  function failed(item, err) {
    if (!(err instanceof ApiFailure)) throw err;
    if (err.status === 401) {
      item.state = 'waiting';
      if (!expired) onExpired();
      expired = true;
    } else if (isTemporary(err.status) && item.tries < PAUSES.length) pause(item);
    else stop(item, err.message, { lost: isTemporary(err.status) });
  }
  async function pause(item) {
    item.state = 'waiting';
    await Promise.race([wait(PAUSES[item.tries++] * 1000), new Promise(resolve => (item.hurry = resolve))]);
    item.hurry = null;
    next();
    onChange();
  }

  function retry(item) {
    if (item?.state !== 'failed' || item.final) return;
    Object.assign(item, { state: 'waiting', tries: 0, lost: false });
    next();
    onChange();
  }

  return {
    add(files, place) {
      for (const file of files) {
        const { size } = file;
        const item = {
          id: crypto.randomUUID(),
          file,
          name: cleanName(file.name),
          size,
          ...place,
          sent: 0,
          state: 'waiting',
          error: null,
          final: false,
          tries: 0,
        };
        if (size > LIMITS.file) stop(item, TOO_BIG, { final: true });
        items.push(item);
      }
      next();
      onChange();
    },
    retry: id => retry(find(id)),
    /* Stops one, or forgets one that failed. */
    cancel(id) {
      const item = find(id);
      if (!item) return;
      items = items.filter(i => i !== item);
      item.stopper?.abort();
      if (item.stopper && item.state !== 'done') release(item);
      next();
      onChange();
    },
    /* The network is back. */
    online() {
      for (const item of items) {
        if (item.hurry) {
          item.tries = 0;
          item.hurry();
        } else if (item.lost) retry(item);
      }
    },
    /* The same person signed in again. */
    resume() {
      expired = false;
      next();
    },
    clear() {
      const dropped = items;
      items = [];
      expired = false;
      dropped.forEach(i => i.stopper?.abort());
    },
    /* A finished one stays until its file is in the page, so that it doesn't disappear for a moment. */
    dropArrived(hasArrived) {
      items = items.filter(i => i.state !== 'done' || !hasArrived(i));
    },
    list: () => items,
    get busy() {
      return items.some(i => i.state === 'waiting' || i.state === 'sending');
    },
  };
}

let page = { change() {}, progress() {}, expired() {} };
export const onUploading = handlers => {
  page = handlers;
};
export const uploads = createUploads({
  send({ id, slug, project, task, name, file }, onProgress, signal) {
    const query = new URLSearchParams({ project, name, ...(task && { task }) });
    return upload(`/api/w/${slug}/files/${id}/content?${query}`, file, { onProgress, signal });
  },
  // When this fails, the server forgets the file by itself after a day.
  release: ({ id, slug }) => api(`/api/w/${slug}/files/${id}/content`, { method: 'DELETE', body: {} }).catch(() => {}),
  ready: settled,
  wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  onChange: () => page.change(),
  onProgress: item => page.progress(item),
  onDone: ({ slug, seq }) => heard(seq, slug),
  onExpired: () => page.expired(),
});
/* To the open workspace. */
export const sendFiles = (files, { project, task = null }) => uploads.add([...files], { slug: D().ws.url, project, task });
export const dropArrived = () => uploads.dropArrived(({ slug, seq }) => isUpTo(seq, slug));

/* Files belong to one person. When that person signs in again they are sent after all. */
let owner = null;
export function takeUploads(userId) {
  if (owner !== userId) uploads.clear();
  owner = userId;
  if (userId) uploads.resume();
}
