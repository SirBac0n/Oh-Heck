import type { Game, Round } from '../engine';
import { seededRandom } from './deck';
import { dealHand, type HandState } from './hand';

/** Deal the current round of a game (each round gets its own shuffle from the game's seed). */
export function dealRound(game: Game, seed: number): HandState {
  const round = game.rounds[game.currentRound] as Round;
  return dealHand(game.players.length, round.handSize, round.dealer, game.rules.decks, seededRandom(seed + round.index * 7919));
}

/** Copy what happened in a hand of card play into the scoring model. */
export function syncRound(game: Game, hand: HandState): Game {
  const rounds = game.rounds.map((r): Round => {
    if (r.index !== game.currentRound) return r;
    return {
      ...r,
      trump: hand.trump ?? 'none',
      bids: hand.bids,
      tricks: hand.phase === 'done' ? hand.tricksWon : r.tricks,
      deadTricks: hand.deadTricks,
      phase: hand.phase === 'done' ? 'complete' : hand.phase === 'playing' ? 'playing' : 'bidding',
    };
  });
  return { ...game, rounds };
}
