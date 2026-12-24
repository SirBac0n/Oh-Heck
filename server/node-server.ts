import { createServer, type Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { isRoomCode, normalizeRoomCode, parseClientMessage, type ServerMessage } from '../src/online/protocol';
import { GameRoom, type Connection, type RoomOptions } from '../src/online/room';

/**
 * Local game server for development and home use: run it on a computer and point the app at
 * ws://<that computer>:8787. Each room lives in memory; Cloudflare runs the same GameRoom
 * in production (see server/cloudflare/).
 */
export interface GameServer {
  port: number;
  rooms: Map<string, GameRoom>;
  close(): Promise<void>;
}

export interface GameServerOptions {
  port?: number;
  host?: string;
  room?: RoomOptions;
  /** How long an empty room is kept (for players reconnecting). */
  emptyRoomTtl?: number;
}

export function startGameServer(options: GameServerOptions = {}): Promise<GameServer> {
  const rooms = new Map<string, GameRoom>();
  const emptySince = new Map<string, number>();
  const ttl = options.emptyRoomTtl ?? 30 * 60_000;
  let nextId = 0;

  const http: Server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    res.end(`Oh Heck game server: ${rooms.size} room(s)\n`);
  });
  const wss = new WebSocketServer({ noServer: true });

  http.on('upgrade', (req, socket, head) => {
    const match = /^\/room\/([^/?#]+)/.exec(req.url ?? '');
    const code = match ? normalizeRoomCode(decodeURIComponent(match[1]!)) : '';
    if (!isRoomCode(code)) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => attach(ws, code));
  });

  function attach(ws: WebSocket, code: string) {
    let room = rooms.get(code);
    if (!room) {
      room = new GameRoom(code, options.room);
      rooms.set(code, room);
    }
    emptySince.delete(code);
    const conn: Connection = {
      id: `n${nextId++}`,
      send: (m: ServerMessage) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
      },
    };
    room.connect(conn);
    ws.on('message', (data) => {
      const msg = parseClientMessage(data.toString());
      if (msg) room!.receive(conn, msg);
      else conn.send({ type: 'error', message: 'Could not read that message.' });
    });
    ws.on('close', () => {
      room!.disconnect(conn);
      if (room!.empty) emptySince.set(code, Date.now());
    });
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [code, since] of emptySince) {
      if (now - since > ttl) {
        rooms.get(code)?.close();
        rooms.delete(code);
        emptySince.delete(code);
      }
    }
  }, 60_000);

  return new Promise((resolve) => {
    http.listen(options.port ?? 8787, options.host ?? '0.0.0.0', () => {
      const address = http.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : options.port ?? 8787,
        rooms,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(sweep);
            for (const room of rooms.values()) room.close();
            for (const client of wss.clients) client.terminate();
            wss.close();
            http.close(() => done());
          }),
      });
    });
  });
}
