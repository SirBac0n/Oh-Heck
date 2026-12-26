import { afterEach, describe, expect, it, vi } from 'vitest';
import { gameServerUrl, NAME_KEY, normalizeServerUrl, RoomConnection, savedSeatToken, SERVER_KEY, type SocketLike } from './connection';
import type { RoomView } from './protocol';

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: unknown[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  // test helpers
  serverOpens() {
    this.readyState = 1;
    this.onopen?.({});
  }
  serverSends(msg: unknown) {
    this.onmessage?.({ data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
  serverDrops() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

/** Every connection a test makes, closed afterwards so none keeps listening for wake-ups. */
const made: RoomConnection[] = [];
function track(c: RoomConnection): RoomConnection {
  made.push(c);
  return c;
}

afterEach(() => {
  for (const c of made.splice(0)) c.close();
  FakeSocket.all = [];
  vi.useRealTimers();
});

const view = { code: 'ABCDE', phase: 'lobby', you: 0 } as RoomView;

describe('RoomConnection', () => {
  it('connects to /room/CODE, joins, saves the seat token and passes on state and errors', () => {
    const c = track(new RoomConnection('ABCDE', 'ws://srv', (u) => new FakeSocket(u)));
    const socket = FakeSocket.all[0]!;
    expect(socket.url).toBe('ws://srv/room/ABCDE');
    const states: string[] = [];
    c.subscribe((s) => states.push(s.status));
    c.join('Seth'); // not open yet
    expect(c.current.error).toMatch(/Not connected/);
    socket.serverOpens();
    c.join('Seth');
    expect(socket.sent).toEqual([{ type: 'join', name: 'Seth' }]);
    expect(localStorage.getItem(NAME_KEY)).toBe('Seth');
    socket.serverSends({ type: 'welcome', seat: 0, token: 'tok-1' });
    expect(savedSeatToken('ABCDE')).toBe('tok-1');
    socket.serverSends({ type: 'state', view });
    expect(c.current.view?.code).toBe('ABCDE');
    socket.serverSends({ type: 'error', message: 'Only the host can do that.' });
    expect(c.current.error).toBe('Only the host can do that.');
    socket.serverSends('garbage');
    // subscribe, failed join, open, state, error (the welcome only saves the token)
    expect(states).toEqual(['connecting', 'connecting', 'open', 'open', 'open']);
  });

  it('reconnects with back-off and rejoins its seat automatically', () => {
    vi.useFakeTimers();
    localStorage.setItem('oh-heck-online:seat:QWERT', 'tok-9');
    localStorage.setItem(NAME_KEY, 'Mom');
    const c = track(new RoomConnection('QWERT', 'ws://srv', (u) => new FakeSocket(u)));
    FakeSocket.all[0]!.serverOpens();
    expect(FakeSocket.all[0]!.sent).toEqual([{ type: 'join', name: 'Mom', token: 'tok-9' }]);
    FakeSocket.all[0]!.serverDrops();
    expect(c.current.status).toBe('reconnecting');
    vi.advanceTimersByTime(499);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]!.serverDrops();
    vi.advanceTimersByTime(1000);
    FakeSocket.all[2]!.serverOpens();
    expect(FakeSocket.all[2]!.sent).toEqual([{ type: 'join', name: 'Mom', token: 'tok-9' }]);
    expect(c.current.status).toBe('open');
  });

  /** A paused view: waiting after `tricks` tricks of round 0, with `you` ready or not. */
  const paused = (kind: 'trick' | 'round', tricks: number, youReady: boolean) =>
    ({
      code: 'PLMNK',
      phase: 'playing',
      you: 0,
      game: { currentRound: 0 },
      hand: { tricksWon: [tricks, 0], deadTricks: 0 },
      waiting: { kind, ready: [youReady, false] },
    }) as unknown as RoomView;

  it('spots a connection that looks open but is dead after you tap something, and reconnects', () => {
    vi.useFakeTimers();
    localStorage.setItem('oh-heck-online:seat:PLMNK', 'tok');
    const c = track(new RoomConnection('PLMNK', 'ws://srv', (u) => new FakeSocket(u)));
    const s = FakeSocket.all[0]!;
    s.serverOpens();
    s.serverSends({ type: 'state', view: paused('trick', 1, false) });
    c.send({ type: 'ready' }); // the phone slept: nothing comes back
    expect(s.sent.at(-1)).toEqual({ type: 'ready' });
    vi.advanceTimersByTime(3999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    expect(c.current.status).toBe('reconnecting');
    // Back in: rejoin, and the Ready for this same pause goes again.
    const s2 = FakeSocket.all[1]!;
    s2.serverOpens();
    s2.serverSends({ type: 'state', view: paused('trick', 1, false) });
    expect(s2.sent).toEqual([{ type: 'join', name: 'Player', token: 'tok' }, { type: 'ready' }]);
    s2.serverSends({ type: 'state', view: paused('trick', 1, true) }); // confirmed
    s2.serverSends({ type: 'state', view: paused('round', 1, false) }); // the next pause is yours to tap
    expect(s2.sent.filter((m) => (m as { type: string }).type === 'ready')).toHaveLength(1);
    c.close();
  });

  it('never carries a Ready over to the next pause', () => {
    const c = track(new RoomConnection('PLMNK', 'ws://srv', (u) => new FakeSocket(u)));
    const s = FakeSocket.all[0]!;
    s.serverOpens();
    s.serverSends({ type: 'state', view: paused('trick', 3, false) });
    c.send({ type: 'ready' });
    // Everyone was ready, and the last trick's pause went straight to the scores.
    s.serverSends({ type: 'state', view: paused('round', 3, false) });
    expect(s.sent.filter((m) => (m as { type: string }).type === 'ready')).toHaveLength(1);
    c.close();
  });

  it('a tap while disconnected reconnects at once instead of waiting out the back-off', () => {
    vi.useFakeTimers();
    const c = track(new RoomConnection('PLMNK', 'ws://srv', (u) => new FakeSocket(u)));
    FakeSocket.all[0]!.serverOpens();
    FakeSocket.all[0]!.serverDrops();
    vi.advanceTimersByTime(500);
    FakeSocket.all[1]!.serverDrops(); // now waiting a second before trying again
    expect(FakeSocket.all).toHaveLength(2);
    c.send({ type: 'ready' });
    expect(c.current.error).toMatch(/Not connected/);
    expect(FakeSocket.all).toHaveLength(3);
    c.send({ type: 'ready' }); // already connecting: no extra socket
    expect(FakeSocket.all).toHaveLength(3);
    c.close();
  });

  it('checks in regularly, and when you come back to the app', () => {
    vi.useFakeTimers();
    const c = track(new RoomConnection('PLMNK', 'ws://srv', (u) => new FakeSocket(u)));
    const s = FakeSocket.all[0]!;
    s.serverOpens();
    vi.advanceTimersByTime(20_000);
    expect(s.sent).toEqual([{ type: 'ping' }]);
    s.serverSends({ type: 'pong' });
    vi.advanceTimersByTime(8_000);
    expect(FakeSocket.all).toHaveLength(1); // it answered: still the same connection

    document.dispatchEvent(new Event('visibilitychange'));
    expect(s.sent).toEqual([{ type: 'ping' }, { type: 'ping' }]);
    vi.advanceTimersByTime(4_000); // no answer this time
    expect(FakeSocket.all).toHaveLength(2);
    window.dispatchEvent(new Event('online')); // the new socket is still connecting: leave it be
    expect(FakeSocket.all).toHaveLength(2);
    c.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(2); // closed for good: no more checks
  });

  it('leaving forgets the seat and stops reconnecting', () => {
    const c = track(new RoomConnection('ZXCVB', 'ws://srv', (u) => new FakeSocket(u)));
    const s = FakeSocket.all[0]!;
    s.serverOpens();
    s.serverSends({ type: 'welcome', seat: 2, token: 'tok' });
    c.leave();
    expect(s.sent.at(-1)).toEqual({ type: 'leave' });
    expect(savedSeatToken('ZXCVB')).toBeNull();
    expect(c.current.status).toBe('closed');
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('reports a refused address instead of crashing', () => {
    const c = track(new RoomConnection('ZXCVB', 'nonsense', () => {
      throw new SyntaxError("Failed to construct 'WebSocket': The URL 'nonsense/room/ZXCVB' is invalid.");
    }));
    expect(c.current.status).toBe('failed');
    expect(c.current.error).toMatch(/Can't connect to the game server at nonsense\. Failed to construct/);
    const empty = track(new RoomConnection('ZXCVB', '', () => {
      throw new Error('');
    }));
    expect(empty.current.error).toBe("Can't connect to the game server at (no address).");
  });

  it('unsubscribes listeners', () => {
    const c = track(new RoomConnection('ZXCVB', 'ws://srv', (u) => new FakeSocket(u)));
    const fn = vi.fn();
    const off = c.subscribe(fn);
    off();
    FakeSocket.all[0]!.serverOpens();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('normalizeServerUrl', () => {
  it('turns typed addresses into WebSocket addresses', () => {
    expect(normalizeServerUrl('https://oh-heck.me.workers.dev/', true)).toBe('wss://oh-heck.me.workers.dev');
    expect(normalizeServerUrl('oh-heck.me.workers.dev', true)).toBe('wss://oh-heck.me.workers.dev');
    expect(normalizeServerUrl('  192.168.1.20:8787 ', false)).toBe('ws://192.168.1.20:8787');
    expect(normalizeServerUrl('http://192.168.1.20:8787', false)).toBe('ws://192.168.1.20:8787');
    expect(normalizeServerUrl('ws://oh-heck.me.workers.dev', true)).toBe('wss://oh-heck.me.workers.dev');
    expect(normalizeServerUrl('wss://x.dev', false)).toBe('wss://x.dev');
    expect(normalizeServerUrl('   ', true)).toBe('');
  });
});

describe('gameServerUrl', () => {
  it('prefers a saved address, then this computer on port 8787', () => {
    expect(gameServerUrl()).toBe(`ws://${location.hostname || 'localhost'}:8787`);
    localStorage.setItem(SERVER_KEY, 'wss://game.example.workers.dev/');
    expect(gameServerUrl()).toBe('wss://game.example.workers.dev');
    localStorage.setItem(SERVER_KEY, 'https://game.example.workers.dev');
    expect(gameServerUrl()).toBe('wss://game.example.workers.dev');
  });
});
