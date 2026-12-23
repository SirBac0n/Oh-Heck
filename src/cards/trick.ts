import { identical, type Card, type CardSuit } from './deck';

export interface Play {
  seat: number;
  card: Card;
}

export interface TrickResult {
  /** Suit of the first card played — it stays the suit led even if that card is cancelled. */
  ledSuit: CardSuit;
  /** cancelled[i] is true when plays[i] was cancelled by an identical card. */
  cancelled: boolean[];
  /** Seat that wins the trick, or null for a dead trick. */
  winner: number | null;
}

/**
 * Identical cards cancel in pairs from the outside in: the first with the last, the second with
 * the second-to-last, and so on; with an odd number the middle one counts. So two identical cards
 * cancel, with three the second one counts, and four all cancel. (With two decks there are only
 * ever two copies of a card.)
 */
export function cancelledPlays(plays: Play[]): boolean[] {
  const cancelled = plays.map(() => false);
  const seen = new Set<number>();
  plays.forEach((play, i) => {
    if (seen.has(i)) return;
    const group = plays.map((_, j) => j).filter((j) => identical(plays[j]!.card, play.card));
    group.forEach((j) => seen.add(j));
    for (let a = 0, b = group.length - 1; a < b; a++, b--) {
      cancelled[group[a]!] = true;
      cancelled[group[b]!] = true;
    }
  });
  return cancelled;
}

/**
 * Who wins: the highest surviving trump; otherwise the highest surviving card of the suit led;
 * otherwise (the led card was cancelled and nobody else followed suit or trumped) the highest
 * surviving card of any suit, the earliest played breaking a tie. Only when every card is
 * cancelled is the trick dead.
 */
export function resolveTrick(plays: Play[], trump: CardSuit | null): TrickResult {
  if (plays.length === 0) throw new Error('A trick needs at least one card.');
  const ledSuit = plays[0]!.card.suit;
  const cancelled = cancelledPlays(plays);
  const survivors = plays.filter((_, i) => !cancelled[i]);
  // Stable sort: among equal ranks the earliest play stays first.
  const highest = (cards: Play[]) => [...cards].sort((a, b) => b.card.rank - a.card.rank)[0];
  const ofSuit = (suit: CardSuit) => highest(survivors.filter((p) => p.card.suit === suit));
  const winning = (trump ? ofSuit(trump) : undefined) ?? ofSuit(ledSuit) ?? highest(survivors);
  return { ledSuit, cancelled, winner: winning ? winning.seat : null };
}

/** Seat currently winning a trick in progress (null if it would be dead right now). */
export function currentWinner(plays: Play[], trump: CardSuit | null): number | null {
  return plays.length === 0 ? null : resolveTrick(plays, trump).winner;
}
