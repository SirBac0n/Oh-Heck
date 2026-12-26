import { createGame, HOUSE_RULES, maxAllowedHandSize, newId, type Game, type HouseRules } from '../engine';
import { BOT_NAMES, botBid, botPlay } from '../cards/bot';
import { dealRound, syncRound } from '../cards/game';
import { IllegalMove, legalPlays, placeBid, playCard, type HandState } from '../cards/hand';
import {
  MAX_SEATS,
  MIN_SEATS,
  type ClientMessage,
  type PublicHand,
  type RoomPhase,
  type RoomView,
  type ServerMessage,
} from './protocol';

/** One open WebSocket, however the host platform represents it. */
export interface Connection {
  id: string;
  send(message: ServerMessage): void;
}

/** Time source and timers, injected so tests can run the clock by hand. */
export interface RoomClock {
  now(): number;
  /** Run `fn` after `ms`; returns a function that cancels it. */
  schedule(fn: () => void, ms: number): () => void;
}

export interface RoomOptions {
  clock?: RoomClock;
  random?: () => number;
  /** How long a bot "thinks" before moving. */
  botDelay?: number;
  /**
   * How long a dropped player keeps their seat to themselves before a bot plays for them and
   * hosting moves on. Phones drop the connection when you switch apps or tabs, so a short absence
   * just pauses on their turn instead of handing it to a bot.
   */
  takeoverDelay?: number;
}

/** Paused after a trick or a hand until everyone connected is ready (or the host carries on). */
interface Waiting {
  kind: 'trick' | 'round';
  ready: Set<number>;
}

interface Seat {
  name: string;
  kind: 'human' | 'bot';
  /** Secret that lets a player reclaim this seat after a dropped connection. */
  token: string | null;
  /** Connection currently controlling the seat (null: disconnected). */
  connId: string | null;
  /** When the seat lost its connection (a bot takes over once the takeover delay has passed). */
  goneSince: number | null;
}

const realClock: RoomClock = {
  now: () => Date.now(),
  schedule: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

/**
 * One online game: the server's source of truth. It deals, holds every hand, checks each move
 * with the shared card rules, lets bots play empty or abandoned seats, and sends each player a
 * view containing only their own cards.
 */
export class GameRoom {
  readonly code: string;
  private phase: RoomPhase = 'lobby';
  private seats: Seat[] = [];
  private hostSeat: number | null = null;
  private rules: HouseRules = { ...HOUSE_RULES };
  private game: Game | null = null;
  private hand: HandState | null = null;
  private seed = 0;
  private waiting: Waiting | null = null;
  private cancelTimer: (() => void) | null = null;
  private readonly conns = new Map<string, Connection>();
  private readonly clock: RoomClock;
  private readonly random: () => number;
  private readonly botDelay: number;
  private readonly takeoverDelay: number;
  private cancelTakeover: (() => void) | null = null;

  constructor(code: string, options: RoomOptions = {}) {
    this.code = code;
    this.clock = options.clock ?? realClock;
    this.random = options.random ?? Math.random;
    this.botDelay = options.botDelay ?? 900;
    this.takeoverDelay = options.takeoverDelay ?? 60_000;
  }

  /** True when nobody is connected (the host platform may discard the room). */
  get empty(): boolean {
    return this.conns.size === 0;
  }

  connect(conn: Connection): void {
    this.conns.set(conn.id, conn);
    // Until they join, a new connection can watch the lobby (to see who's there).
    conn.send({ type: 'state', view: this.viewFor(null) });
  }

  disconnect(conn: Connection): void {
    this.conns.delete(conn.id);
    const seat = this.seatOf(conn);
    if (seat === null) return;
    this.seats[seat]!.connId = null;
    this.seats[seat]!.goneSince = this.clock.now();
    this.passHostIfGone();
    this.checkWaiting();
    this.changed();
  }

  receive(conn: Connection, message: ClientMessage): void {
    try {
      this.handle(conn, message);
    } catch (e) {
      if (e instanceof IllegalMove || e instanceof RoomError) {
        conn.send({ type: 'error', message: e.message });
        return;
      }
      throw e;
    }
  }

  /** Stop timers (the host platform is shutting the room down). */
  close(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.cancelTakeover?.();
    this.cancelTakeover = null;
  }

  // ---------------------------------------------------------------- messages

  private handle(conn: Connection, msg: ClientMessage): void {
    switch (msg.type) {
      case 'join':
        return this.join(conn, msg.name, msg.token);
      case 'leave':
        return this.leave(conn);
      case 'ping':
        return conn.send({ type: 'pong' });
      case 'addBot':
        this.requireHost(conn, 'lobby');
        if (this.seats.length >= MAX_SEATS) throw new RoomError(`A game can have at most ${MAX_SEATS} players.`);
        this.seats.push({ name: this.botName(), kind: 'bot', token: null, connId: null, goneSince: null });
        return this.changed();
      case 'removeSeat': {
        const host = this.requireHost(conn, 'lobby');
        const target = this.seats[msg.seat];
        if (!target) throw new RoomError('No such seat.');
        if (msg.seat === host) throw new RoomError("You can't remove yourself — use Leave.");
        if (target.connId) this.conns.get(target.connId)?.send({ type: 'error', message: 'The host removed you from the game.' });
        this.removeSeat(msg.seat);
        return this.changed();
      }
      case 'setRules':
        this.requireHost(conn, 'lobby');
        this.rules = { ...msg.rules };
        return this.changed();
      case 'start':
        this.requireHost(conn, 'lobby');
        return this.startGame((this.random() * this.seats.length) | 0);
      case 'rematch': {
        this.requireHost(conn, 'finished');
        const next = this.game ? (this.game.firstDealer + 1) % this.seats.length : 0;
        return this.startGame(next);
      }
      case 'bid': {
        const seat = this.requirePlayer(conn);
        return this.apply((h) => placeBid(h, seat, msg.value, this.rules));
      }
      case 'play': {
        const seat = this.requirePlayer(conn);
        return this.apply((h) => playCard(h, seat, msg.card, this.rules));
      }
      case 'ready': {
        const seat = this.seatOf(conn);
        // A late tap (the pause already ended) is harmless: ignore it.
        if (seat === null || this.phase !== 'playing' || !this.waiting) return;
        this.waiting.ready.add(seat);
        this.checkWaiting();
        return this.changed();
      }
      case 'continue':
        this.requireHost(conn, 'playing');
        if (!this.waiting) return;
        this.advanceWaiting();
        this.checkWaiting();
        return this.changed();
      default:
        throw new RoomError('Unknown message.');
    }
  }

  private join(conn: Connection, rawName: string, token?: string): void {
    const existing = token ? this.seats.findIndex((s) => s.token === token) : -1;
    if (existing >= 0) {
      // Reclaim a seat; a bot stops playing for them. A second tab takes over from the first.
      const seat = this.seats[existing]!;
      const previous = seat.connId && seat.connId !== conn.id ? this.conns.get(seat.connId) : undefined;
      previous?.send({ type: 'error', message: 'This seat was opened on another device.' });
      this.detach(conn);
      seat.connId = conn.id;
      seat.goneSince = null;
      if (this.hostSeat === null) this.hostSeat = existing;
      conn.send({ type: 'welcome', seat: existing, token: seat.token! });
      return this.changed();
    }
    if (this.phase !== 'lobby') throw new RoomError('This game has already started. Ask for a new link when it finishes.');
    if (this.seats.length >= MAX_SEATS) throw new RoomError('This game is full.');
    if (this.seatOf(conn) !== null) throw new RoomError("You're already in this game.");
    const name = this.uniqueName(rawName.trim().slice(0, 16) || 'Player');
    const seatToken = newId();
    this.seats.push({ name, kind: 'human', token: seatToken, connId: conn.id, goneSince: null });
    const seat = this.seats.length - 1;
    if (this.hostSeat === null) this.hostSeat = seat;
    conn.send({ type: 'welcome', seat, token: seatToken });
    this.changed();
  }

  private leave(conn: Connection): void {
    const seat = this.seatOf(conn);
    if (seat === null) return;
    if (this.phase === 'lobby') {
      this.removeSeat(seat);
    } else {
      // Mid-game: a bot takes over straight away; the link still lets them come back.
      this.seats[seat]!.connId = null;
      this.seats[seat]!.goneSince = null;
    }
    this.passHostIfGone();
    this.checkWaiting();
    this.changed();
  }

  // ---------------------------------------------------------------- game flow

  private startGame(firstDealer: number): void {
    if (this.seats.length < MIN_SEATS) throw new RoomError(`You need at least ${MIN_SEATS} players (add bots to fill seats).`);
    const max = maxAllowedHandSize(this.rules.decks, this.seats.length);
    const rules = { ...this.rules, maxHandSize: Math.min(this.rules.maxHandSize, max) };
    this.rules = rules;
    this.seed = (this.random() * 2 ** 31) | 0;
    const game = createGame(
      this.seats.map((s) => s.name),
      firstDealer,
      rules,
      this.clock.now(),
      newId(),
      this.seats.map(() => null),
    );
    this.hand = dealRound(game, this.seed);
    this.game = syncRound(game, this.hand);
    this.phase = 'playing';
    this.waiting = null;
    this.changed();
  }

  /** Apply a move to the hand; a finished trick pauses play until everyone is ready. */
  private apply(move: (hand: HandState) => HandState): void {
    const before = this.hand!;
    const after = move(before);
    this.hand = after;
    this.game = syncRound(this.game!, after);
    if (after.tricks.length > before.tricks.length) this.waiting = { kind: 'trick', ready: new Set() };
    this.checkWaiting();
    this.changed();
  }

  /** Seats that must tap Ready: connected people. Bots and empty seats never hold up the table. */
  private mustBeReady(seat: number): boolean {
    const s = this.seats[seat]!;
    return s.kind === 'human' && s.connId !== null;
  }

  /**
   * Move on once every connected person is ready. With nobody connected the table stays paused
   * (so an abandoned room doesn't race to the end on its own).
   */
  private checkWaiting(): void {
    if (!this.waiting || this.phase !== 'playing') return;
    const required = this.seats.map((_, i) => i).filter((i) => this.mustBeReady(i));
    if (required.length > 0 && required.every((i) => this.waiting!.ready.has(i))) {
      this.advanceWaiting();
      this.checkWaiting();
    }
  }

  /** End the current pause: after the hand's last trick come the scores, after the scores the next deal. */
  private advanceWaiting(): void {
    const waiting = this.waiting!;
    if (waiting.kind === 'trick' && this.hand!.phase === 'done') {
      this.waiting = { kind: 'round', ready: new Set() };
    } else if (waiting.kind === 'trick') {
      this.waiting = null;
    } else {
      this.nextRound();
    }
  }

  private nextRound(): void {
    const game = this.game!;
    this.waiting = null;
    if (game.currentRound >= game.rounds.length - 1) {
      this.game = { ...game, status: 'finished', finishedAt: this.clock.now() };
      this.phase = 'finished';
      this.hand = null;
      return;
    }
    const advanced = { ...game, currentRound: game.currentRound + 1 };
    this.hand = dealRound(advanced, this.seed);
    this.game = syncRound(advanced, this.hand);
  }

  private botStep(): void {
    const seat = this.hand!.turn;
    this.apply((h) =>
      h.phase === 'bidding' ? placeBid(h, seat, botBid(h, seat, this.rules), this.rules) : playCard(h, seat, botPlay(h, seat, this.rules), this.rules),
    );
  }

  /** After any change: tell everyone, then line up the next automatic step. */
  private changed(): void {
    this.broadcast();
    this.scheduleNext();
    this.scheduleTakeover();
  }

  /** Wake up when the next dropped player's seat is due to pass to a bot (and hosting on). */
  private scheduleTakeover(): void {
    this.cancelTakeover?.();
    this.cancelTakeover = null;
    const now = this.clock.now();
    const due = this.seats
      .filter((s) => s.kind === 'human' && s.connId === null && s.goneSince !== null && now - s.goneSince < this.takeoverDelay)
      .map((s) => s.goneSince! + this.takeoverDelay - now);
    if (due.length === 0) return;
    this.cancelTakeover = this.clock.schedule(() => {
      this.cancelTakeover = null;
      this.passHostIfGone();
      this.changed();
    }, Math.min(...due));
  }

  /** A disconnected player still inside the takeover delay: their seat waits for them. */
  private holding(seat: number): boolean {
    const s = this.seats[seat]!;
    return s.kind === 'human' && s.connId === null && s.goneSince !== null && this.clock.now() - s.goneSince < this.takeoverDelay;
  }

  private scheduleNext(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
    if (this.phase !== 'playing' || !this.hand || this.waiting || this.hand.phase === 'done') return;
    if (!this.botControls(this.hand.turn)) return;
    this.cancelTimer = this.clock.schedule(() => {
      this.cancelTimer = null;
      this.botStep();
    }, this.botDelay);
  }

  // ---------------------------------------------------------------- views

  private broadcast(): void {
    for (const conn of this.conns.values()) conn.send({ type: 'state', view: this.viewFor(this.seatOf(conn)) });
  }

  viewFor(seat: number | null): RoomView {
    const waiting = this.waiting;
    return {
      code: this.code,
      phase: this.phase,
      hostSeat: this.hostSeat,
      you: seat,
      seats: this.seats.map((s, i) => ({
        name: s.name,
        kind: s.kind,
        connected: s.connId !== null,
        botPlaying: s.kind === 'human' && s.connId === null && this.phase !== 'lobby' && !this.holding(i),
      })),
      rules: this.rules,
      game: this.game,
      hand: this.hand ? this.publicHand(this.hand, seat) : null,
      waiting: waiting
        ? { kind: waiting.kind, ready: this.seats.map((_, i) => !this.mustBeReady(i) || waiting.ready.has(i)) }
        : null,
    };
  }

  private publicHand(hand: HandState, seat: number | null): PublicHand {
    const showing = this.waiting?.kind === 'trick';
    return {
      handSize: hand.handSize,
      dealer: hand.dealer,
      trumpCard: hand.trumpCard,
      trump: hand.trump,
      bids: hand.bids,
      phase: hand.phase,
      turn: hand.turn,
      leader: hand.leader,
      currentTrick: hand.currentTrick,
      lastTrick: hand.tricks.at(-1) ?? null,
      showingTrick: showing,
      tricksWon: hand.tricksWon,
      deadTricks: hand.deadTricks,
      trumpBroken: hand.trumpBroken,
      cardCounts: hand.hands.map((h) => h.length),
      yourHand: seat === null ? [] : hand.hands[seat]!,
      legal: seat === null || this.waiting ? [] : legalPlays(hand, seat, this.rules),
    };
  }

  // ---------------------------------------------------------------- helpers

  private seatOf(conn: Connection): number | null {
    const i = this.seats.findIndex((s) => s.connId === conn.id);
    return i >= 0 ? i : null;
  }

  private detach(conn: Connection): void {
    const seat = this.seatOf(conn);
    if (seat !== null) this.seats[seat]!.connId = null;
  }

  private botControls(seat: number): boolean {
    const s = this.seats[seat]!;
    return s.kind === 'bot' || (s.connId === null && !this.holding(seat));
  }

  private requireHost(conn: Connection, phase: RoomPhase): number {
    const seat = this.seatOf(conn);
    if (seat === null || seat !== this.hostSeat) throw new RoomError('Only the host can do that.');
    if (this.phase !== phase) {
      const why = { lobby: 'The game has already started.', playing: 'The game is not in progress.', finished: 'The game is still going.' };
      throw new RoomError(why[phase]);
    }
    return seat;
  }

  private requirePlayer(conn: Connection): number {
    const seat = this.seatOf(conn);
    if (seat === null) throw new RoomError("You don't have a seat in this game.");
    if (this.phase !== 'playing') throw new RoomError('The game is not in progress.');
    if (this.waiting) throw new RoomError('One moment — waiting for everyone to be ready.');
    return seat;
  }

  private removeSeat(seat: number): void {
    this.seats.splice(seat, 1);
    if (this.hostSeat !== null) {
      if (this.hostSeat === seat) this.hostSeat = null;
      else if (this.hostSeat > seat) this.hostSeat -= 1;
    }
  }

  /** If the host has gone, hand hosting to the first connected human. */
  private passHostIfGone(): void {
    if (this.hostSeat !== null && (this.seats[this.hostSeat]?.connId || this.holding(this.hostSeat))) return;
    const next = this.seats.findIndex((s) => s.kind === 'human' && s.connId !== null);
    this.hostSeat = next >= 0 ? next : this.hostSeat !== null && this.seats[this.hostSeat] ? this.hostSeat : null;
  }

  private botName(): string {
    const used = new Set(this.seats.map((s) => s.name));
    return BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${this.seats.length + 1}`;
  }

  private uniqueName(name: string): string {
    const used = new Set(this.seats.map((s) => s.name.toLowerCase()));
    if (!used.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) if (!used.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
  }
}

export class RoomError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomError';
  }
}
