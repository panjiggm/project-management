/* ---------- hearing about changes at once ----------
   A WebSocket that says there is something new, and who is online. It never carries the changes themselves.
   Without it everything still works, only slower: the page asks every minute and when it is opened again. */
import { catchUp, heard } from './save.js';

const PAUSES = [1, 2, 4, 8, 16, 30];
const STEADY = 10_000; // a connection that lasted this long was fine, so the pauses start over
const ANSWER = 10_000; // how long an answer to a ping may take

/* open(slug) makes a WebSocket. The page is told: onSeq(number), onOnline(member ids),
   and onCheck() when a message may have been missed. */
export function createLive({ open, wait, now = Date.now, random = Math.random, onSeq, onOnline, onCheck }) {
  let slug = null;
  let socket = null;
  let openedAt = null;
  let pinged = false;
  let tries = 0;
  let turn = 0; // goes up when a planned attempt no longer counts

  function forget() {
    const old = socket;
    socket = null;
    pinged = false;
    turn++;
    old?.close();
  }

  function connect() {
    forget();
    openedAt = null;
    let mine;
    try {
      mine = socket = open(slug);
    } catch {
      return lost();
    }
    mine.onopen = () => {
      if (socket !== mine) return;
      openedAt = now();
      onCheck();
    };
    mine.onmessage = ({ data }) => {
      if (socket !== mine) return;
      pinged = false;
      if (data !== 'pong') read(data);
    };
    mine.onclose = () => socket === mine && lost();
  }

  function read(data) {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (Number.isInteger(message?.seq)) onSeq(message.seq);
    if (Array.isArray(message?.online)) onOnline(message.online);
  }

  async function lost() {
    forget();
    // The browser doesn't say why it couldn't connect. Asking the API finds out whether the session has ended.
    // Not after a connection that worked: a new password ends it too, and then the new cookie may still be on its way.
    if (openedAt === null) onCheck();
    else if (now() - openedAt >= STEADY) tries = 0;
    onOnline([]);
    const mine = turn;
    // Not everyone at the same moment after an outage.
    await wait(PAUSES[Math.min(tries++, PAUSES.length - 1)] * 1000 * (0.5 + random() / 2));
    if (mine === turn && slug) connect();
  }

  /* A laptop that was asleep can have a connection that looks fine and is dead. */
  async function ping() {
    const mine = socket;
    if (!mine || openedAt === null || pinged) return;
    pinged = true;
    mine.send('ping');
    await wait(ANSWER);
    if (socket === mine && pinged) lost();
  }

  return {
    /* Follows this workspace, or none. */
    watch(next) {
      if (next === slug) return;
      slug = next;
      tries = 0;
      onOnline([]);
      if (slug) connect();
      else forget();
    },
    /* This browser got a new session, and the connection still belongs to the old one. It may take a while before that is closed. */
    renew() {
      if (slug) connect();
    },
    /* The tab or the network is back. */
    check() {
      if (!slug) return;
      onCheck();
      if (socket) ping();
      else connect();
    },
    /* Every minute. */
    tick(visible) {
      if (!slug) return;
      if (visible) onCheck();
      ping();
    },
    offline() {
      if (socket) lost();
    },
  };
}

let page = { online() {} };
export const live = createLive({
  open: slug => new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/w/${slug}/live`),
  wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  onSeq: heard,
  onOnline: ids => page.online(ids),
  onCheck: catchUp,
});

/* online(ids): someone came or went. */
export function watchLive(handlers) {
  page = handlers;
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => visible() && live.check());
  addEventListener('online', () => live.check());
  addEventListener('offline', () => live.offline());
  setInterval(() => live.tick(visible()), 60_000);
}
