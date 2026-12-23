export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs' | 'none';

export type RoundSequence = 'down' | 'up' | 'down-up' | 'up-down';

export type MissScoring = 'zero' | 'minus-difference' | 'minus-per-trick';

export interface HouseRules {
  /** Number of 52-card decks in play. */
  decks: 1 | 2;
  /** Largest hand dealt (the first round for "down" sequences). */
  maxHandSize: number;
  sequence: RoundSequence;
  /** Points awarded for making your bid exactly, before per-trick points. */
  exactBonus: number;
  /** Points per trick taken when the bid is made exactly. */
  pointsPerTrick: number;
  missScoring: MissScoring;
  /** Used by "minus-per-trick": points lost for each trick over or under. */
  missPenaltyPerTrick: number;
  /** Dealer may not bid the number that makes total bids equal the cards dealt. */
  hookRule: boolean;
  /**
   * Online play: trump can't be led until a trump has been played on an earlier trick (unless the
   * leader holds only trump). Missing on games saved before online play existed → treated as on.
   */
  trumpMustBeBroken?: boolean;
}

/**
 * bidding → playing (hand in progress; scoreboard view) → tricks (enter results) → complete
 */
export type RoundPhase = 'bidding' | 'playing' | 'tricks' | 'complete';

export interface Round {
  index: number;
  handSize: number;
  /** Seat index of the dealer. */
  dealer: number;
  /** Trump suit; null until it has been entered. 'none' means no trump. */
  trump: Suit | null;
  /** Bids by seat index; null until entered. */
  bids: (number | null)[];
  /** Tricks taken by seat index; null until entered. */
  tricks: (number | null)[];
  /** Tricks in which every card was cancelled by a duplicate — nobody wins them. */
  deadTricks: number;
  phase: RoundPhase;
}

export interface Game {
  id: string;
  /** Player names in seat (clockwise) order (a snapshot; profiles may be renamed later). */
  players: string[];
  /**
   * Saved player profile id for each seat, or null for a guest. Missing on games saved
   * before player profiles existed.
   */
  playerIds?: (string | null)[];
  /** Seat index of the first round's dealer. */
  firstDealer: number;
  rules: HouseRules;
  rounds: Round[];
  currentRound: number;
  status: 'playing' | 'finished';
  startedAt: number;
  finishedAt: number | null;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export interface Standing {
  player: number;
  name: string;
  total: number;
  /** Shared ranks: two players tied for first are both rank 1, next is rank 3. */
  rank: number;
  exactBids: number;
  roundsPlayed: number;
}
