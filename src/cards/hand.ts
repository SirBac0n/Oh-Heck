import { biddingOrder, leader as leaderOf, type HouseRules } from '../engine';
import { createDeck, sameCard, shuffle, type Card, type CardSuit } from './deck';
import { resolveTrick, type Play, type TrickResult } from './trick';

/** A finished trick, kept for the record (and for "trump broken"). */
export interface CompletedTrick extends TrickResult {
  plays: Play[];
  leader: number;
}

/**
 * One round of online play, from the deal to the last trick. Everything here is
 * server-side truth: each player's client should only ever see its own hand.
 */
export interface HandState {
  playerCount: number;
  handSize: number;
  dealer: number;
  /** The card turned up after the deal, or null when every card was dealt (no trump). */
  trumpCard: Card | null;
  trump: CardSuit | null;
  hands: Card[][];
  bids: (number | null)[];
  phase: 'bidding' | 'playing' | 'done';
  /** Seat whose turn it is (to bid or to play). */
  turn: number;
  /** Seat that led (or will lead) the current trick. */
  leader: number;
  currentTrick: Play[];
  tricks: CompletedTrick[];
  tricksWon: number[];
  deadTricks: number;
  /** A trump has been played in an earlier trick (even if it was cancelled or the trick died). */
  trumpBroken: boolean;
}

/** A move that the rules don't allow. The message is safe to show to the player. */
export class IllegalMove extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalMove';
  }
}

export function trumpMustBeBroken(rules: HouseRules): boolean {
  return rules.trumpMustBeBroken ?? true;
}

/**
 * Shuffle and deal: cards go one at a time starting left of the dealer, then the next card is
 * turned up for trump (no trump if the deck ran out).
 */
export function dealHand(
  playerCount: number,
  handSize: number,
  dealer: number,
  decks: number,
  random: () => number,
): HandState {
  const deck = shuffle(createDeck(decks), random);
  if (handSize * playerCount > deck.length) {
    throw new Error(`Can't deal ${handSize} cards to ${playerCount} players from ${decks} deck(s).`);
  }
  const hands: Card[][] = Array.from({ length: playerCount }, () => []);
  const order = biddingOrder(dealer, playerCount);
  let next = 0;
  for (let round = 0; round < handSize; round++) {
    for (const seat of order) hands[seat]!.push(deck[next++]!);
  }
  const trumpCard = deck[next] ?? null;
  const first = leaderOf(dealer, playerCount);
  return {
    playerCount,
    handSize,
    dealer,
    trumpCard,
    trump: trumpCard?.suit ?? null,
    hands,
    bids: Array<number | null>(playerCount).fill(null),
    phase: 'bidding',
    turn: first,
    leader: first,
    currentTrick: [],
    tricks: [],
    tricksWon: Array<number>(playerCount).fill(0),
    deadTricks: 0,
    trumpBroken: false,
  };
}

/** The bid the dealer can't make under the hook rule (null if none). */
export function forbiddenBid(state: HandState, seat: number, rules: HouseRules): number | null {
  if (!rules.hookRule || seat !== state.dealer) return null;
  const others = state.bids.reduce<number>((sum, b, i) => sum + (i === seat ? 0 : (b ?? 0)), 0);
  const forbidden = state.handSize - others;
  return forbidden >= 0 ? forbidden : null;
}

export function placeBid(state: HandState, seat: number, bid: number, rules: HouseRules): HandState {
  if (state.phase !== 'bidding') throw new IllegalMove('Bidding is over.');
  if (seat !== state.turn) throw new IllegalMove("It isn't your turn to bid.");
  if (!Number.isInteger(bid) || bid < 0 || bid > state.handSize) {
    throw new IllegalMove(`Bids must be between 0 and ${state.handSize}.`);
  }
  if (bid === forbiddenBid(state, seat, rules)) throw new IllegalMove(`Hook rule: the dealer can't bid ${bid}.`);
  const bids = state.bids.map((b, i) => (i === seat ? bid : b));
  const done = seat === state.dealer;
  return {
    ...state,
    bids,
    phase: done ? 'playing' : 'bidding',
    turn: done ? state.leader : (seat + 1) % state.playerCount,
  };
}

/** Cards this seat may play right now (empty when it isn't their turn to play). */
export function legalPlays(state: HandState, seat: number, rules: HouseRules): Card[] {
  if (state.phase !== 'playing' || seat !== state.turn) return [];
  const hand = state.hands[seat]!;
  const led = state.currentTrick[0]?.card.suit;
  if (led) {
    const following = hand.filter((c) => c.suit === led);
    return following.length > 0 ? following : hand;
  }
  // Leading: no trump until it's broken, unless the hand holds nothing else.
  if (state.trump && trumpMustBeBroken(rules) && !state.trumpBroken) {
    const nonTrump = hand.filter((c) => c.suit !== state.trump);
    if (nonTrump.length > 0) return nonTrump;
  }
  return hand;
}

function explainIllegal(state: HandState, card: Card, rules: HouseRules): string {
  const led = state.currentTrick[0]?.card.suit;
  if (led && card.suit !== led) return `You have to follow suit (${led}).`;
  if (!led && card.suit === state.trump && trumpMustBeBroken(rules) && !state.trumpBroken) {
    return "Trump can't be led until it's been played on an earlier trick.";
  }
  return "You can't play that card.";
}

export function playCard(state: HandState, seat: number, card: Card, rules: HouseRules): HandState {
  if (state.phase !== 'playing') throw new IllegalMove(state.phase === 'bidding' ? 'Bidding is still going.' : 'This round is over.');
  if (seat !== state.turn) throw new IllegalMove("It isn't your turn.");
  const hand = state.hands[seat]!;
  const index = hand.findIndex((c) => sameCard(c, card));
  if (index < 0) throw new IllegalMove("You don't have that card.");
  if (!legalPlays(state, seat, rules).some((c) => sameCard(c, card))) {
    throw new IllegalMove(explainIllegal(state, card, rules));
  }

  const hands = state.hands.map((h, i) => (i === seat ? h.filter((_, j) => j !== index) : h));
  const currentTrick = [...state.currentTrick, { seat, card: hand[index]! }];

  if (currentTrick.length < state.playerCount) {
    return { ...state, hands, currentTrick, turn: (seat + 1) % state.playerCount };
  }

  // Trick complete.
  const result = resolveTrick(currentTrick, state.trump);
  const completed: CompletedTrick = { ...result, plays: currentTrick, leader: state.leader };
  const tricksWon = state.tricksWon.map((n, i) => (i === result.winner ? n + 1 : n));
  // A dead trick is led again by the player who led it.
  const nextLeader = result.winner ?? state.leader;
  const trumpBroken = state.trumpBroken || (state.trump !== null && currentTrick.some((p) => p.card.suit === state.trump));
  const done = hands.every((h) => h.length === 0);
  return {
    ...state,
    hands,
    currentTrick: [],
    tricks: [...state.tricks, completed],
    tricksWon,
    deadTricks: state.deadTricks + (result.winner === null ? 1 : 0),
    trumpBroken,
    leader: nextLeader,
    turn: nextLeader,
    phase: done ? 'done' : 'playing',
  };
}
