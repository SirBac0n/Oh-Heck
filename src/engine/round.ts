import type { HouseRules, Round, RoundSequence, ValidationResult } from './types';

/** Hand sizes for every round of the game, in order. */
export function roundSequence(maxHandSize: number, sequence: RoundSequence): number[] {
  const down = Array.from({ length: maxHandSize }, (_, i) => maxHandSize - i);
  const up = [...down].reverse();
  switch (sequence) {
    case 'down':
      return down;
    case 'up':
      return up;
    case 'down-up':
      return [...down, ...up.slice(1)];
    case 'up-down':
      return [...up, ...down.slice(1)];
  }
}

/** The deal passes clockwise (to the next seat) every round. */
export function dealerFor(roundIndex: number, firstDealer: number, playerCount: number): number {
  return (firstDealer + roundIndex) % playerCount;
}

/** Bidding starts left of the dealer and ends with the dealer. */
export function biddingOrder(dealer: number, playerCount: number): number[] {
  return Array.from({ length: playerCount }, (_, i) => (dealer + 1 + i) % playerCount);
}

/** The player left of the dealer leads the first trick. */
export function leader(dealer: number, playerCount: number): number {
  return (dealer + 1) % playerCount;
}

/** Next seat that still needs to bid, in bidding order; null when all have bid. */
export function nextBidder(round: Round, playerCount: number): number | null {
  return biddingOrder(round.dealer, playerCount).find((p) => round.bids[p] === null) ?? null;
}

export function sumKnown(values: (number | null)[]): number {
  return values.reduce<number>((acc, v) => acc + (v ?? 0), 0);
}

/**
 * The bid the dealer may not make under the hook rule, or null if no bid is forbidden
 * (hook rule off, or the other bids already exceed the hand size).
 */
export function forbiddenDealerBid(round: Round, rules: HouseRules): number | null {
  if (!rules.hookRule) return null;
  const othersTotal = sumKnown(round.bids.filter((_, i) => i !== round.dealer));
  const forbidden = round.handSize - othersTotal;
  return forbidden >= 0 ? forbidden : null;
}

function isWhole(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n);
}

export function validateBids(round: Round, rules: HouseRules): ValidationResult {
  const errors: string[] = [];
  round.bids.forEach((bid, seat) => {
    if (bid === null) {
      errors.push(`Seat ${seat + 1} has not bid.`);
    } else if (!isWhole(bid) || bid < 0 || bid > round.handSize) {
      errors.push(`Seat ${seat + 1} bid must be between 0 and ${round.handSize}.`);
    }
  });
  const forbidden = forbiddenDealerBid(round, rules);
  if (forbidden !== null && round.bids[round.dealer] === forbidden) {
    errors.push(`Hook rule: the dealer can't bid ${forbidden}.`);
  }
  return { ok: errors.length === 0, errors };
}

/** Tricks actually won by players this round: cards dealt minus dead tricks. */
export function tricksAvailable(round: Pick<Round, 'handSize' | 'deadTricks'>): number {
  return round.handSize - round.deadTricks;
}

export function validateTricks(round: Round): ValidationResult {
  const errors: string[] = [];
  if (!isWhole(round.deadTricks) || round.deadTricks < 0 || round.deadTricks > round.handSize) {
    errors.push(`Dead tricks must be between 0 and ${round.handSize}.`);
  }
  round.tricks.forEach((t, seat) => {
    if (t === null) {
      errors.push(`Seat ${seat + 1} has no tricks entered.`);
    } else if (!isWhole(t) || t < 0 || t > round.handSize) {
      errors.push(`Seat ${seat + 1} tricks must be between 0 and ${round.handSize}.`);
    }
  });
  const expected = tricksAvailable(round);
  const total = sumKnown(round.tricks);
  if (errors.length === 0 && total !== expected) {
    errors.push(`Tricks add up to ${total}, but this round had ${expected} to win.`);
  }
  return { ok: errors.length === 0, errors };
}

export function createRounds(
  playerCount: number,
  firstDealer: number,
  rules: HouseRules,
): Round[] {
  return roundSequence(rules.maxHandSize, rules.sequence).map((handSize, index) => ({
    index,
    handSize,
    dealer: dealerFor(index, firstDealer, playerCount),
    trump: null,
    bids: Array<number | null>(playerCount).fill(null),
    tricks: Array<number | null>(playerCount).fill(null),
    deadTricks: 0,
    phase: 'bidding',
  }));
}
