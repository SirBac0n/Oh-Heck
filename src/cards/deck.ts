import type { Suit } from '../engine';

/** A real suit (the engine's Suit also allows 'none' for no-trump rounds). */
export type CardSuit = Exclude<Suit, 'none'>;

export const CARD_SUITS: CardSuit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

/** 2–10, then J = 11, Q = 12, K = 13, A = 14. */
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;

export const RANKS: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

export interface Card {
  suit: CardSuit;
  rank: Rank;
  /** Which deck the card came from (0 or 1 with two decks); identical cards differ only here. */
  copy: number;
}

export function cardId(card: Card): string {
  return `${card.rank}${card.suit[0]}${card.copy}`;
}

/** Same suit and rank (two decks hold two identical copies of every card). */
export function identical(a: Card, b: Card): boolean {
  return a.suit === b.suit && a.rank === b.rank;
}

export function sameCard(a: Card, b: Card): boolean {
  return identical(a, b) && a.copy === b.copy;
}

const RANK_LABEL: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

export function rankLabel(rank: Rank): string {
  return RANK_LABEL[rank] ?? String(rank);
}

export function createDeck(decks: number): Card[] {
  const cards: Card[] = [];
  for (let copy = 0; copy < decks; copy++) {
    for (const suit of CARD_SUITS) for (const rank of RANKS) cards.push({ suit, rank, copy });
  }
  return cards;
}

/** Small, fast seeded random number generator (mulberry32): same seed, same shuffle. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle into a new array. */
export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Hand order for display: grouped by suit (trump last), low to high within a suit. */
export function sortHand(hand: Card[], trump: CardSuit | null): Card[] {
  const order = CARD_SUITS.filter((s) => s !== trump).concat(trump ? [trump] : []);
  return [...hand].sort((a, b) => order.indexOf(a.suit) - order.indexOf(b.suit) || a.rank - b.rank || a.copy - b.copy);
}
