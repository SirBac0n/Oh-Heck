import type { HouseRules } from '../engine';
import type { Card } from './deck';
import { forbiddenBid, legalPlays, type HandState } from './hand';
import { currentWinner } from './trick';

/**
 * Simple computer players. They are meant to be reasonable, not strong: enough to fill an empty
 * seat, take over for someone who left, and drive simulation tests.
 */

/** Names for computer players. */
export const BOT_NAMES = ['Ada', 'Bix', 'Cleo', 'Dex', 'Echo', 'Finn', 'Gus', 'Hal', 'Iris'];

/** Rough chance that one card wins a trick. */
function cardValue(card: Card, state: HandState): number {
  const isTrump = card.suit === state.trump;
  if (isTrump) return card.rank >= 13 ? 0.9 : card.rank >= 11 ? 0.7 : card.rank >= 8 ? 0.45 : 0.25;
  if (card.rank === 14) return 0.75;
  if (card.rank === 13) return 0.45;
  if (card.rank === 12) return 0.2;
  return 0.05;
}

export function botBid(state: HandState, seat: number, rules: HouseRules): number {
  const hand = state.hands[seat]!;
  // More players → each high card is less likely to hold up (and identical cards can cancel).
  const crowd = Math.min(1, 4 / state.playerCount + 0.1);
  const estimate = hand.reduce((sum, c) => sum + cardValue(c, state), 0) * crowd;
  let bid = Math.max(0, Math.min(state.handSize, Math.round(estimate)));
  const forbidden = forbiddenBid(state, seat, rules);
  if (bid === forbidden) bid = bid > 0 && estimate < bid ? bid - 1 : Math.min(state.handSize, bid + 1);
  if (bid === forbidden) bid = Math.max(0, bid - 2);
  return bid;
}

/** Strength order for choosing among legal cards: trump above everything, then rank. */
function strength(card: Card, state: HandState): number {
  return (card.suit === state.trump ? 100 : 0) + card.rank;
}

export function botPlay(state: HandState, seat: number, rules: HouseRules): Card {
  const options = legalPlays(state, seat, rules);
  if (options.length === 0) throw new Error('Bot asked to play when it has no legal card.');
  const wantsTricks = (state.bids[seat] ?? 0) > state.tricksWon[seat]!;
  const sorted = [...options].sort((a, b) => strength(a, state) - strength(b, state));
  const lowest = sorted[0]!;
  const highest = sorted.at(-1)!;

  if (state.currentTrick.length === 0) {
    // Leading: push hard when tricks are needed, otherwise lead low.
    return wantsTricks ? highest : lowest;
  }

  const wouldWin = (card: Card) => currentWinner([...state.currentTrick, { seat, card }], state.trump) === seat;
  if (wantsTricks) {
    // Cheapest card that takes the lead right now; if none can, dump the lowest.
    return sorted.find(wouldWin) ?? lowest;
  }
  // Already made the bid (or bid 0): highest card that still loses; if every card wins, play low.
  return [...sorted].reverse().find((c) => !wouldWin(c)) ?? lowest;
}
