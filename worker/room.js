import { DurableObject } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { getDb } from './db/index.js';
import { member } from './db/schema.js';

const OPEN = 1;
export const SESSION_ENDED = 4401;

/* One room per workspace. It says "something changed up to seq", and who is online. Browsers then ask the API,
   which checks what each person may see. The room itself checks nobody: only worker/live.js may forward a request here,
   and it says who it is in x-member-id and x-session-id.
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
    this.ctx.acceptWebSocket(server, [`s:${request.headers.get('x-session-id')}`]);
    server.serializeAttachment({ memberId });
    if (wasOnline) this.#send([server], { online: this.#online() });
    else this.#send(this.#open(), { online: this.#online() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async notify(seq) {
    return this.#send(this.#open(), { seq });
  }

  /* Closes the connections of a session that has ended. */
  async disconnect(sessionId) {
    const sockets = this.ctx.getWebSockets(`s:${sessionId}`).filter(ws => ws.readyState === OPEN);
    for (const ws of sockets) ws.close(SESSION_ENDED, 'Session ended');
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
    this.#send(this.#open(ws), { online });
    await getDb(this.env).update(member).set({ lastSeenAt: Date.now() }).where(eq(member.id, memberId));
  }
}
