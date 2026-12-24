import { DurableObject } from 'cloudflare:workers';
import { isRoomCode, normalizeRoomCode, parseClientMessage, type ServerMessage } from '../../src/online/protocol';
import { GameRoom, type Connection } from '../../src/online/room';

/**
 * Production game server on Cloudflare. The Worker routes /room/<CODE> to one Durable Object
 * per room; the Durable Object runs the same GameRoom as the local server, so the rules and
 * hidden-hand handling are identical.
 */
export interface Env {
  ROOMS: DurableObjectNamespace<GameRoomObject>;
}

const CORS = { 'access-control-allow-origin': '*' };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const match = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!match) return new Response('Oh Heck game server\n', { headers: CORS });
    const code = normalizeRoomCode(decodeURIComponent(match[1]!));
    if (!isRoomCode(code)) return new Response('Unknown room', { status: 404, headers: CORS });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426, headers: CORS });
    }
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    return stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class GameRoomObject extends DurableObject<Env> {
  private room: GameRoom | null = null;
  private nextId = 0;

  async fetch(request: Request): Promise<Response> {
    const code = normalizeRoomCode(decodeURIComponent(new URL(request.url).pathname.split('/').pop() ?? ''));
    this.room ??= new GameRoom(code);
    const room = this.room;

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const conn: Connection = {
      id: `c${this.nextId++}`,
      send: (m: ServerMessage) => {
        try {
          server.send(JSON.stringify(m));
        } catch {
          // Socket already closed; the close handler cleans up.
        }
      },
    };
    room.connect(conn);
    server.addEventListener('message', (event) => {
      const msg = typeof event.data === 'string' ? parseClientMessage(event.data) : null;
      if (msg) room.receive(conn, msg);
      else conn.send({ type: 'error', message: 'Could not read that message.' });
    });
    const gone = () => room.disconnect(conn);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }
}
