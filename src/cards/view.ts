import type { CardSuit } from './deck';
import type { CompletedTrick } from './hand';
import { cancelledPlays, currentWinner, type Play } from './trick';

/**
 * Small, pure helpers for showing a round on screen — shared by practice and online play so both
 * describe bids, tricks and seats the same way.
 */

export type StatusTone = 'neutral' | 'good' | 'bad' | 'pending';

export interface BidStatus {
  text: string;
  tone: StatusTone;
}

/** Tricks finished so far this round (won by someone or dead). */
export function tricksPlayed(tricksWon: number[], deadTricks: number): number {
  return tricksWon.reduce((a, b) => a + b, 0) + deadTricks;
}

/**
 * How a player stands against their bid, in words (never color alone):
 * "Bid 3 · Won 1 · needs 2", "on bid ✓", "over by 1 ✗", "can't make it ✗".
 */
export function bidStatus(bid: number | null, won: number, tricksLeft: number, bidding = false): BidStatus {
  if (bid === null) return bidding ? { text: 'Bidding…', tone: 'pending' } : { text: 'Yet to bid', tone: 'neutral' };
  const base = `Bid ${bid} · Won ${won}`;
  if (won > bid) return { text: `${base} · over by ${won - bid} ✗`, tone: 'bad' };
  if (won === bid) return { text: `${base} · on bid ✓`, tone: 'good' };
  const needs = bid - won;
  if (needs > tricksLeft) return { text: `${base} · can't make it ✗`, tone: 'bad' };
  return { text: `${base} · needs ${needs}`, tone: 'neutral' };
}

/** Seats in play order starting from `first`. */
export function playOrder(first: number, playerCount: number): number[] {
  return Array.from({ length: playerCount }, (_, i) => (first + i) % playerCount);
}

/** "overbid by 1", "underbid by 2" or "even" for a bid total against the tricks available. */
export function describeTotal(total: number, tricks: number): string {
  if (total > tricks) return `overbid by ${total - tricks}`;
  if (total < tricks) return `underbid by ${tricks - total}`;
  return 'even — everyone can make it';
}

export interface BidTotals {
  /** Sum of the bids placed so far. */
  total: number;
  /** Every player has bid. */
  complete: boolean;
}

export function bidTotals(bids: (number | null)[]): BidTotals {
  return {
    total: bids.reduce<number>((sum, b) => sum + (b ?? 0), 0),
    complete: bids.every((b) => b !== null),
  };
}

export interface TrickMarks {
  /** cancelled[i] matches plays[i]. */
  cancelled: boolean[];
  /** Seat winning (trick in progress) or that won (finished trick); null if every card cancelled. */
  winner: number | null;
}

/** Which cards on the table are cancelled and who is winning — for a finished trick or one in progress. */
export function trickMarks(plays: Play[], trump: CardSuit | null, finished: CompletedTrick | null): TrickMarks {
  if (finished) return { cancelled: finished.cancelled, winner: finished.winner };
  return { cancelled: cancelledPlays(plays), winner: currentWinner(plays, trump) };
}

export interface Point {
  /** Percent of the table's width. */
  x: number;
  /** Percent of the table's height. */
  y: number;
}

/**
 * Where seat `offset` (0 = you, then clockwise in turn order) sits around a table drawn as an
 * ellipse: you at the bottom, the next player to your left, and so on.
 */
export function aroundTable(offset: number, playerCount: number, rx: number, ry: number): Point {
  const angle = ((90 + (offset * 360) / playerCount) * Math.PI) / 180;
  const round = (v: number) => Math.round(v * 100) / 100;
  return { x: round(50 + rx * Math.cos(angle)), y: round(50 + ry * Math.sin(angle)) };
}

/** Points of an n-sided table top (SVG polygon in a 0–100 box), flat edges facing each seat. */
export function tablePolygon(playerCount: number, rx: number, ry: number): string {
  return Array.from({ length: playerCount }, (_, i) => {
    const p = aroundTable(i + 0.5, playerCount, rx, ry);
    return `${p.x},${p.y}`;
  }).join(' ');
}
