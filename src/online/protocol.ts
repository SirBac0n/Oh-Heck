import type { Game, HouseRules } from '../engine';
import type { Card, CardSuit } from '../cards/deck';
import type { CompletedTrick } from '../cards/hand';
import type { Play } from '../cards/trick';

/**
 * Messages between the app and the game server. Everything here is plain JSON so the same types
 * work over any WebSocket (the local dev server and Cloudflare).
 */

export type ClientMessage =
  /** Take a seat (or reclaim yours with the token you were given). */
  | { type: 'join'; name: string; token?: string }
  /** Host only, in the lobby. */
  | { type: 'addBot' }
  | { type: 'removeSeat'; seat: number }
  | { type: 'setRules'; rules: HouseRules }
  | { type: 'start' }
  /** During a game. */
  | { type: 'bid'; value: number }
  | { type: 'play'; card: Card }
  /** After a trick or a hand: "I've seen it, carry on". */
  | { type: 'ready' }
  /** Host only, while waiting for players to be ready: carry on without them. */
  | { type: 'continue' }
  /** Host only, after a game: same seats, new deal. */
  | { type: 'rematch' }
  | { type: 'leave' }
  /** "Are you still there?" — the server answers with a pong. Lets a phone spot a dead connection. */
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'welcome'; seat: number; token: string }
  | { type: 'state'; view: RoomView }
  | { type: 'error'; message: string }
  | { type: 'pong' };

export type RoomPhase = 'lobby' | 'playing' | 'finished';

export interface SeatView {
  name: string;
  kind: 'human' | 'bot';
  /** A human seat whose player is connected right now. */
  connected: boolean;
  /** A bot is playing for this human (they left or lost connection). */
  botPlaying: boolean;
}

/** What one player may see of the round in progress. Other players' cards are never included. */
export interface PublicHand {
  handSize: number;
  dealer: number;
  trumpCard: Card | null;
  trump: CardSuit | null;
  bids: (number | null)[];
  phase: 'bidding' | 'playing' | 'done';
  turn: number;
  leader: number;
  currentTrick: Play[];
  /** The trick just finished; shown on the table while the room waits for everyone (`waiting.kind === 'trick'`). */
  lastTrick: CompletedTrick | null;
  /** True while the finished trick is on the table (same as `waiting?.kind === 'trick'`). */
  showingTrick: boolean;
  tricksWon: number[];
  deadTricks: number;
  trumpBroken: boolean;
  /** How many cards each player still holds. */
  cardCounts: number[];
  /** Your own cards (empty for spectators). */
  yourHand: Card[];
  /** The cards you may play right now (empty unless it's your turn to play). */
  legal: Card[];
}

export interface RoomView {
  code: string;
  phase: RoomPhase;
  hostSeat: number | null;
  /** Your seat, or null if you have none. */
  you: number | null;
  seats: SeatView[];
  rules: HouseRules;
  /** Scoring model (bids, tricks, scores per round) — all public information. */
  game: Game | null;
  hand: PublicHand | null;
  /** Play is paused after a trick or a hand until every connected person taps Ready. */
  waiting: WaitingView | null;
}

export interface WaitingView {
  /** 'trick': a finished trick is on the table. 'round': the hand is over and the scores are up. */
  kind: 'trick' | 'round';
  /** ready[seat]: computer players and seats nobody is connected to always count as ready. */
  ready: boolean[];
}

export const MAX_SEATS = 10;
export const MIN_SEATS = 3;

/** Room codes: 5 letters/digits, no look-alikes (0/O, 1/I/L). */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeRoomCode(random: () => number = Math.random): string {
  return Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(random() * CODE_CHARS.length)]).join('');
}

export function isRoomCode(value: string): boolean {
  return new RegExp(`^[${CODE_CHARS}]{5}$`).test(value);
}

export function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Parse a message from the network; returns null for anything malformed. */
export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const msg = JSON.parse(raw) as { type?: unknown };
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return null;
    return msg as ClientMessage;
  } catch {
    return null;
  }
}
