/* ---------- the queue of changes that still have to be saved ----------
   One at a time and in order, so that a change never arrives before the thing it changes. Knows nothing about the page. */
const PAUSES = [1, 2, 4, 8, 16, 30];
const isTemporary = status => status === 0 || status === 408 || status === 429 || status >= 500;

/* send(slug, { id, type, payload }) resolves with { seq, changes } or rejects with an ApiFailure.
   wait(ms) resolves later. The rest are told what happens:
   onState('ok' | 'offline' | 'server'), onRejected(message), onExpired(), and onIdle({ slug, seq, own, changes, reload })
   when nothing is waiting. "own" has the numbers these commands got. One that changed nothing answers with the newest number,
   which may belong to someone else. After a rejection "reload" is true, because the page shows something that wasn't saved. */
export function createQueue({ send, wait, onIdle, onState, onRejected, onExpired }) {
  let items = [];
  let held = new Map(); // slug => what onIdle will get
  let running = false;
  let expired = false;
  let complained = false;
  let hurry = () => {};
  let round = 0; // goes up when the queue is cleared, so late answers are recognized

  const heldFor = slug => {
    if (!held.has(slug)) held.set(slug, { slug, seq: 0, own: [], changes: [], reload: false });
    return held.get(slug);
  };
  function finish(item, result) {
    items.shift();
    item.resolve(result);
  }

  function reject(item, err) {
    if (!complained) onRejected(err.message);
    complained = true;
    heldFor(item.slug).reload = true;
    finish(item, { ok: false, changes: [] });
  }

  async function sendFirst(item) {
    const mine = round;
    if (!item.body) {
      const command = typeof item.command === 'function' ? item.command() : item.command;
      if (!command) return finish(item, { ok: true, changes: [] });
      // The id stays the same when it is sent again, so the server can tell that it already did this.
      item.body = { id: crypto.randomUUID(), ...command };
    }
    try {
      const { seq, changes, reply } = await send(item.slug, item.body);
      if (mine !== round) return;
      onState('ok');
      const h = heldFor(item.slug);
      h.seq = seq;
      if (changes.length) h.own.push(seq);
      h.changes.push(...changes);
      finish(item, { ok: true, changes, reply });
    } catch (err) {
      if (mine !== round) return;
      if (err.status === 401) {
        expired = true;
        return onExpired();
      }
      if (!isTemporary(err.status)) {
        onState('ok');
        return reject(item, err);
      }
      onState(err.status === 0 ? 'offline' : 'server');
      const seconds = err.retryAfter ?? PAUSES[Math.min(item.tries, PAUSES.length - 1)];
      item.tries++;
      await Promise.race([wait(seconds * 1000), new Promise(resolve => (hurry = resolve))]);
    }
  }

  async function run() {
    if (running) return;
    running = true;
    // A command that is a function may need the result of the one before it, which its caller gets first.
    while (items.length && !expired) {
      await sendFirst(items[0]);
      await null;
    }
    running = false;
    if (items.length) return;
    complained = false;
    const done = [...held.values()];
    held = new Map();
    for (const h of done) onIdle(h);
  }

  return {
    /* command: { type, payload }, or a function that answers with one right before it is sent (null: never mind). */
    push(slug, command) {
      return new Promise(resolve => {
        items.push({ slug, command, resolve, tries: 0 });
        run();
      });
    },
    retryNow: () => hurry(),
    resume() {
      expired = false;
      run();
    },
    clear() {
      round++;
      const dropped = items;
      items = [];
      held = new Map();
      expired = complained = false;
      dropped.forEach(i => i.resolve({ ok: false, changes: [] }));
      hurry();
    },
    get size() {
      return items.length;
    },
  };
}
