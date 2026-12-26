import type { ClientMessage, RoomView, ServerMessage } from './protocol';

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed' | 'failed';

export interface ConnectionState {
  status: ConnectionStatus;
  view: RoomView | null;
  /** Latest message from the server about something you tried (cleared on the next state). */
  error: string | null;
}

/** Minimal WebSocket surface, so tests can pass a fake. */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export type SocketFactory = (url: string) => SocketLike;

/** How often an idle connection checks the server is still there. */
const HEARTBEAT_MS = 20_000;
/** How long to wait for any reply before deciding the connection is dead and reconnecting. */
const HEARTBEAT_TIMEOUT_MS = 8_000;
/** After you tap something (or come back to the app), a dead connection is noticed faster. */
const ACTION_TIMEOUT_MS = 4_000;
/** Moves you make; a reply is expected, so a silent connection is treated as dead. */
const ACTIONS = new Set<ClientMessage['type']>(['bid', 'play', 'ready', 'continue', 'start', 'rematch', 'addBot', 'removeSeat', 'setRules']);

const OPEN = 1;
const SEAT_KEY = (code: string) => `oh-heck-online:seat:${code}`;
export const NAME_KEY = 'oh-heck-online:name';
export const SERVER_KEY = 'oh-heck-online:server';

function pageIsSecure(): boolean {
  return typeof location !== 'undefined' && location.protocol === 'https:';
}

/**
 * Turn whatever was typed or configured into a WebSocket address: https:// → wss://,
 * http:// → ws://, a bare host gets a scheme, and a secure page always uses wss:// (browsers
 * refuse insecure connections from secure pages).
 */
export function normalizeServerUrl(input: string, secure: boolean = pageIsSecure()): string {
  let url = input.trim().replace(/\/+$/, '');
  if (!url) return url;
  if (/^https:\/\//i.test(url)) url = `wss://${url.slice(8)}`;
  else if (/^http:\/\//i.test(url)) url = `ws://${url.slice(7)}`;
  else if (!/^wss?:\/\//i.test(url)) url = `${secure ? 'wss' : 'ws'}://${url}`;
  if (secure && /^ws:\/\//i.test(url)) url = `wss://${url.slice(5)}`;
  return url;
}

/** Where the game server is: a saved override, the build setting, or this computer's port 8787. */
export function gameServerUrl(): string {
  const saved = safeGet(SERVER_KEY);
  if (saved?.trim()) return normalizeServerUrl(saved);
  const built = import.meta.env.VITE_GAME_SERVER_URL as string | undefined;
  if (built?.trim()) return normalizeServerUrl(built);
  const host = typeof location !== 'undefined' && location.hostname ? location.hostname : 'localhost';
  return normalizeServerUrl(`ws://${host}:8787`);
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: you just can't reclaim your seat after a reload.
  }
}

/** The seat token saved for this room on this device (lets you rejoin after a reload). */
export function savedSeatToken(code: string): string | null {
  return safeGet(SEAT_KEY(code));
}

/** Identifies one pause (which round, trick or scores, after how many tricks); null when not paused. */
function pauseKey(view: RoomView | null): string | null {
  const w = view?.waiting;
  const hand = view?.hand;
  if (!w || !hand || !view.game) return null;
  const tricks = hand.tricksWon.reduce((a, b) => a + b, 0) + hand.deadTricks;
  return `${view.game.currentRound}:${w.kind}:${tricks}`;
}

/**
 * One device's connection to one room. Reconnects automatically (with back-off) and rejoins its
 * seat with the saved token, so a phone that sleeps or switches networks picks up where it was.
 */
export class RoomConnection {
  private socket: SocketLike | null = null;
  private listeners = new Set<(s: ConnectionState) => void>();
  private state: ConnectionState = { status: 'connecting', view: null, error: null };
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUs = false;
  /** Name to rejoin with; set once you've joined. */
  private joinedName: string | null = null;
  /** Messages heard from the server so far (to tell whether it answered since we asked). */
  private heard = 0;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private aliveTimer: ReturnType<typeof setTimeout> | null = null;
  /** The pause you tapped Ready for, until the server confirms it: sent again after a reconnect. */
  private readyFor: string | null = null;
  private readonly onWake = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.checkAlive(ACTION_TIMEOUT_MS);
  };

  constructor(
    readonly code: string,
    private readonly url: string = gameServerUrl(),
    private readonly factory: SocketFactory = (u) => new WebSocket(u) as unknown as SocketLike,
  ) {
    const token = savedSeatToken(code);
    if (token) this.joinedName = safeGet(NAME_KEY) ?? 'Player';
    this.open();
    this.heartbeat = setInterval(() => this.checkAlive(HEARTBEAT_TIMEOUT_MS), HEARTBEAT_MS);
    // A phone coming back from sleep or another app, or getting signal back: check right away.
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onWake);
    if (typeof window !== 'undefined') window.addEventListener('online', this.onWake);
  }

  get current(): ConnectionState {
    return this.state;
  }

  subscribe(listener: (s: ConnectionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  join(name: string): void {
    this.joinedName = name;
    safeSet(NAME_KEY, name);
    this.send({ type: 'join', name, token: savedSeatToken(this.code) ?? undefined });
  }

  send(message: ClientMessage): void {
    if (message.type === 'ready') this.readyFor = pauseKey(this.state.view);
    if (this.socket?.readyState === OPEN) {
      this.socket.send(JSON.stringify(message));
      // A connection can look open but be dead (a phone that slept). If the server doesn't
      // answer soon, reconnect — a pending Ready is sent again once back in.
      if (ACTIONS.has(message.type)) this.checkAlive(ACTION_TIMEOUT_MS, false);
    } else {
      this.update({ error: 'Not connected — trying to reconnect…' });
      this.reconnectNow();
    }
  }

  /** Leave the room for good (forget the seat on this device). */
  leave(): void {
    this.send({ type: 'leave' });
    safeSet(SEAT_KEY(this.code), null);
    this.close();
  }

  close(): void {
    this.closedByUs = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.aliveTimer) clearTimeout(this.aliveTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onWake);
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onWake);
    this.socket?.close();
    this.update({ status: 'closed' });
  }

  /**
   * Make sure the server is still answering: ping it (unless something was just sent that it
   * will answer anyway) and reconnect if nothing comes back within `timeout`.
   */
  private checkAlive(timeout: number, ping = true): void {
    if (this.closedByUs || this.state.status === 'failed') return;
    if (this.socket?.readyState !== OPEN) return this.reconnectNow();
    if (this.aliveTimer) return; // already waiting to hear back
    const before = this.heard;
    if (ping) this.socket.send(JSON.stringify({ type: 'ping' }));
    this.aliveTimer = setTimeout(() => {
      this.aliveTimer = null;
      if (this.heard === before) this.reconnectNow();
    }, timeout);
  }

  /** Drop the current socket (dead or retrying slowly) and connect again straight away. */
  private reconnectNow(): void {
    if (this.closedByUs || this.state.status === 'failed') return;
    if (this.socket?.readyState === 0) return; // a connection is already on its way
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.aliveTimer) clearTimeout(this.aliveTimer);
    this.retryTimer = null;
    this.aliveTimer = null;
    const old = this.socket;
    if (old) {
      old.onclose = null;
      old.onmessage = null;
      old.onopen = null;
      try {
        old.close();
      } catch {
        // Already gone.
      }
    }
    this.attempts = 0;
    this.update({ status: this.state.view ? 'reconnecting' : 'connecting' });
    this.open();
  }

  private open(): void {
    let socket: SocketLike;
    try {
      socket = this.factory(`${this.url}/room/${this.code}`);
    } catch (e) {
      // The browser refused the address outright (malformed, or insecure from a secure page).
      this.update({
        status: 'failed',
        error: `Can't connect to the game server at ${this.url || '(no address)'}. ${(e as Error).message ?? ''}`.trim(),
      });
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.attempts = 0;
      this.heard++;
      this.update({ status: 'open', error: null });
      const token = savedSeatToken(this.code);
      if (token && this.joinedName) socket.send(JSON.stringify({ type: 'join', name: this.joinedName, token }));
    };
    socket.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.heard++;
      if (msg.type === 'state') {
        this.update({ view: msg.view });
        this.resendReady(msg.view);
      }
      else if (msg.type === 'welcome') safeSet(SEAT_KEY(this.code), msg.token);
      else if (msg.type === 'error') this.update({ error: msg.message });
    };
    socket.onclose = () => {
      if (this.closedByUs) return;
      this.update({ status: 'reconnecting' });
      const delay = Math.min(10_000, 500 * 2 ** this.attempts++);
      this.retryTimer = setTimeout(() => this.open(), delay);
    };
  }

  /** A Ready tapped while the connection was down is sent again once the server shows the pause. */
  private resendReady(view: RoomView): void {
    if (this.readyFor === null) return;
    const you = view.you;
    // Only ever for the same pause: a Ready for a trick must not skip the scores that follow it.
    if (you === null || pauseKey(view) !== this.readyFor || view.waiting!.ready[you]) {
      this.readyFor = null; // confirmed, or that pause is over
    } else if (this.socket?.readyState === OPEN) {
      this.socket.send(JSON.stringify({ type: 'ready' }));
    }
  }

  private update(changes: Partial<ConnectionState>): void {
    this.state = { ...this.state, ...changes };
    for (const l of this.listeners) l(this.state);
  }
}
