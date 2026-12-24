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

  constructor(
    readonly code: string,
    private readonly url: string = gameServerUrl(),
    private readonly factory: SocketFactory = (u) => new WebSocket(u) as unknown as SocketLike,
  ) {
    const token = savedSeatToken(code);
    if (token) this.joinedName = safeGet(NAME_KEY) ?? 'Player';
    this.open();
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
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify(message));
    else this.update({ error: 'Not connected — trying to reconnect…' });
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
    this.socket?.close();
    this.update({ status: 'closed' });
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
      if (msg.type === 'state') this.update({ view: msg.view });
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

  private update(changes: Partial<ConnectionState>): void {
    this.state = { ...this.state, ...changes };
    for (const l of this.listeners) l(this.state);
  }
}
