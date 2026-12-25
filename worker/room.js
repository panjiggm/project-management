import { DurableObject } from 'cloudflare:workers';

/* One room per workspace. It only says "something changed up to seq"; browsers then ask the API,
   which checks what each person may see. Whoever forwards a request here must check membership first. */
export class WorkspaceRoom extends DurableObject {
  async fetch(request) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async notify(seq) {
    const message = JSON.stringify({ seq });
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
        sent++;
      } catch {
        /* The browser is already gone. It catches up when it reconnects. */
      }
    }
    return sent;
  }
}
