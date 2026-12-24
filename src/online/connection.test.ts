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

afterEach(() => {
  FakeSocket.all = [];
  vi.useRealTimers();
});

const view = { code: 'ABCDE', phase: 'lobby', you: 0 } as RoomView;

describe('RoomConnection', () => {
  it('connects to /room/CODE, joins, saves the seat token and passes on state and errors', () => {
    const c = new RoomConnection('ABCDE', 'ws://srv', (u) => new FakeSocket(u));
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
    const c = new RoomConnection('QWERT', 'ws://srv', (u) => new FakeSocket(u));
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

  it('leaving forgets the seat and stops reconnecting', () => {
    const c = new RoomConnection('ZXCVB', 'ws://srv', (u) => new FakeSocket(u));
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
    const c = new RoomConnection('ZXCVB', 'nonsense', () => {
      throw new SyntaxError("Failed to construct 'WebSocket': The URL 'nonsense/room/ZXCVB' is invalid.");
    });
    expect(c.current.status).toBe('failed');
    expect(c.current.error).toMatch(/Can't connect to the game server at nonsense\. Failed to construct/);
    const empty = new RoomConnection('ZXCVB', '', () => {
      throw new Error('');
    });
    expect(empty.current.error).toBe("Can't connect to the game server at (no address).");
  });

  it('unsubscribes listeners', () => {
    const c = new RoomConnection('ZXCVB', 'ws://srv', (u) => new FakeSocket(u));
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
