import { DurableObject } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { getDb } from './db/index.js';
import { member } from './db/schema.js';

const OPEN = 1;
export const SESSION_ENDED = 4401;
export const CONNECT_AGAIN = 4000;

/* One room per workspace. It says "something changed up to seq", and who is online. Browsers then ask the API,
   which checks what each person may see. The room itself checks nobody: only worker/live.js may forward a request here,
   and it says who it is in x-member-id, x-session-id and x-role.
   No timers here. They would keep the room awake, and that time is paid for. */
export class WorkspaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const memberId = request.headers.get('x-member-id');
    const wasOnline = this.#online().includes(memberId);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [`s:${request.headers.get('x-session-id')}`, `m:${memberId}`]);
    const guest = request.headers.get('x-role') === 'guest';
    server.serializeAttachment({ memberId, guest });
    // Guests don't get to know who else is here.
    if (guest) this.#send([server], { online: [memberId] });
    if (!wasOnline) this.#send(this.#colleagues(), { online: this.#online() });
    else if (!guest) this.#send([server], { online: this.#online() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async notify(seq) {
    return this.#send(this.#open(), { seq });
  }

  /* Closes the connections of a session that has ended. */
  async disconnect(sessionId) {
    return this.#close(`s:${sessionId}`, SESSION_ENDED);
  }
  /* The same for everything one member has open. */
  async disconnectMember(memberId, code) {
    return this.#close(`m:${memberId}`, code);
  }

  async disconnectAll() {
    return this.#close(undefined, SESSION_ENDED);
  }

  async #close(tag, code) {
    const sockets = this.ctx.getWebSockets(tag).filter(ws => ws.readyState === OPEN);
    for (const ws of sockets) ws.close(code, code === SESSION_ENDED ? 'Session ended' : 'Connect again');
    for (const ws of sockets) await this.#left(ws);
    return sockets.length;
  }

  async webSocketClose(ws) {
    await this.#left(ws);
  }
  async webSocketError(ws) {
    await this.#left(ws);
  }

  #open(except) {
    return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === OPEN);
  }
  #colleagues(except) {
    return this.#open(except).filter(ws => !ws.deserializeAttachment()?.guest);
  }
  #online(except) {
    return [...new Set(this.#open(except).map(ws => ws.deserializeAttachment()?.memberId))].filter(Boolean).sort();
  }
  #send(sockets, message) {
    const text = JSON.stringify(message);
    let sent = 0;
    for (const ws of sockets) {
      try {
        ws.send(text);
        sent++;
      } catch {
        /* The browser is already gone. It catches up when it reconnects. */
      }
    }
    return sent;
  }
  async #left(ws) {
    const memberId = ws.deserializeAttachment()?.memberId;
    const online = this.#online(ws);
    if (!memberId || online.includes(memberId)) return;
    this.#send(this.#colleagues(ws), { online });
    await getDb(this.env).update(member).set({ lastSeenAt: Date.now() }).where(eq(member.id, memberId));
  }
}
