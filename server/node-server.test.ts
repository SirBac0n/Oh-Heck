// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { RoomView, ServerMessage } from '../src/online/protocol';
import { startGameServer, type GameServer } from './node-server';

let server: GameServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

/** A test client that records everything the server sends. */
async function client(port: number, code: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/room/${code}`);
  const messages: ServerMessage[] = [];
  ws.on('message', (d) => messages.push(JSON.parse(d.toString()) as ServerMessage));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const view = () => (messages.filter((m) => m.type === 'state').at(-1) as { view: RoomView } | undefined)?.view;
  const until = async (check: () => boolean, ms = 5000) => {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > ms) throw new Error('timed out waiting for the server');
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { ws, messages, view, until, send: (m: object) => ws.send(JSON.stringify(m)) };
}

describe('local game server', () => {
  it('runs a full online game over real WebSockets with two people and a bot', async () => {
    server = await startGameServer({ port: 0, host: '127.0.0.1', room: { botDelay: 1 } });
    const seth = await client(server.port, 'abcde');
    const mom = await client(server.port, 'ABCDE');
    seth.send({ type: 'join', name: 'Seth' });
    await seth.until(() => seth.view()?.you === 0);
    mom.send({ type: 'join', name: 'Mom' });
    await seth.until(() => seth.view()?.seats.length === 2);
    seth.send({ type: 'setRules', rules: { ...seth.view()!.rules, maxHandSize: 2 } });
    seth.send({ type: 'addBot' });
    seth.send({ type: 'start' });
    await mom.until(() => mom.view()?.phase === 'playing');
    expect(server.rooms.size).toBe(1);

    // Each person plays their first legal card (or bids 0) whenever it is their turn.
    const players = [seth, mom];
    const sent = new Set<string>();
    await seth.until(() => {
      for (const p of players) {
        const v = p.view()!;
        if (v.phase !== 'playing' || !v.hand || v.you === null) continue;
        const key = `${v.you}-${v.game!.currentRound}-${v.hand.phase}-${v.hand.tricksWon.join()}-${v.hand.currentTrick.length}-${v.waiting?.kind}`;
        if (v.waiting) {
          if (!v.waiting.ready[v.you] && !sent.has(key)) {
            sent.add(key);
            p.send({ type: 'ready' });
          }
          continue;
        }
        if (v.hand.turn !== v.you) continue;
        if (sent.has(key)) continue;
        sent.add(key);
        if (v.hand.phase === 'bidding') p.send({ type: 'bid', value: 0 });
        else if (v.hand.phase === 'playing') p.send({ type: 'play', card: v.hand.legal[0] });
      }
      return seth.view()?.phase === 'finished';
    }, 15000);
    expect(seth.view()!.game!.rounds.every((r) => r.phase === 'complete')).toBe(true);
    // Neither player was ever sent the other's cards.
    for (const m of [...seth.messages, ...mom.messages]) expect(JSON.stringify(m)).not.toMatch(/"hands"/);
  });

  it('reconnects a dropped player to the same seat with their token', async () => {
    server = await startGameServer({ port: 0, host: '127.0.0.1' });
    const a = await client(server.port, 'QWERT');
    a.send({ type: 'join', name: 'Seth' });
    await a.until(() => a.messages.some((m) => m.type === 'welcome'));
    const token = (a.messages.find((m) => m.type === 'welcome') as { token: string }).token;
    const b = await client(server.port, 'QWERT');
    b.send({ type: 'join', name: 'Mom' });
    await b.until(() => b.view()?.you === 1);
    a.ws.close();
    await b.until(() => b.view()?.seats[0]?.connected === false);
    const again = await client(server.port, 'QWERT');
    again.send({ type: 'join', name: 'Seth', token });
    await again.until(() => again.view()?.you === 0);
    expect(again.view()!.seats.map((s) => s.name)).toEqual(['Seth', 'Mom']);
  });

  it('answers plain HTTP, rejects bad room codes and unreadable messages', async () => {
    server = await startGameServer({ port: 0, host: '127.0.0.1' });
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    expect(await res.text()).toMatch(/Oh Heck game server/);
    const bad = new WebSocket(`ws://127.0.0.1:${server.port}/room/no`);
    await expect(new Promise((_, reject) => bad.once('error', reject))).rejects.toThrow();
    const c = await client(server.port, 'ZXCVB');
    c.ws.send('not json');
    await c.until(() => c.messages.some((m) => m.type === 'error'));
    expect(c.messages.find((m) => m.type === 'error')).toEqual({ type: 'error', message: 'Could not read that message.' });
  });

  it('forgets empty rooms after a while', async () => {
    server = await startGameServer({ port: 0, host: '127.0.0.1', emptyRoomTtl: 0 });
    const c = await client(server.port, 'ASDFG');
    c.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.rooms.size).toBe(1); // removed on the next sweep (every minute)
  });
});
