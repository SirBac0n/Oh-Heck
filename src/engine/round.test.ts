import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  biddingOrder,
  createRounds,
  dealerFor,
  forbiddenDealerBid,
  leader,
  nextBidder,
  roundSequence,
  sumKnown,
  tricksAvailable,
  validateBids,
  validateTricks,
} from './round';
import { HOUSE_RULES } from './rules';
import type { HouseRules, Round } from './types';

function round(overrides: Partial<Round> = {}): Round {
  return {
    index: 0,
    handSize: 5,
    dealer: 0,
    trump: 'hearts',
    bids: [null, null, null, null],
    tricks: [null, null, null, null],
    deadTricks: 0,
    phase: 'bidding',
    ...overrides,
  };
}

const hook: HouseRules = { ...HOUSE_RULES, hookRule: true };

describe('roundSequence', () => {
  it('house rules go 10 down to 1', () => {
    expect(roundSequence(10, 'down')).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });
  it('supports up', () => {
    expect(roundSequence(3, 'up')).toEqual([1, 2, 3]);
  });
  it('down-up visits 1 only once', () => {
    expect(roundSequence(3, 'down-up')).toEqual([3, 2, 1, 2, 3]);
  });
  it('up-down visits the max only once', () => {
    expect(roundSequence(3, 'up-down')).toEqual([1, 2, 3, 2, 1]);
  });
});

describe('turn order', () => {
  it('rotates the deal clockwise and wraps around', () => {
    expect([0, 1, 2, 3, 4].map((r) => dealerFor(r, 2, 4))).toEqual([2, 3, 0, 1, 2]);
  });
  it('bids start left of the dealer and end with the dealer', () => {
    expect(biddingOrder(1, 4)).toEqual([2, 3, 0, 1]);
    expect(biddingOrder(3, 4)).toEqual([0, 1, 2, 3]);
  });
  it('the player left of the dealer leads', () => {
    expect(leader(3, 4)).toBe(0);
    expect(leader(0, 4)).toBe(1);
  });
  it('finds the next bidder in bidding order', () => {
    expect(nextBidder(round({ dealer: 1 }), 4)).toBe(2);
    expect(nextBidder(round({ dealer: 1, bids: [null, null, 1, 2] }), 4)).toBe(0);
    expect(nextBidder(round({ dealer: 1, bids: [0, 1, 1, 2] }), 4)).toBeNull();
  });
  it('every seat bids exactly once (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 10 }), fc.nat(), (n, d) => {
        const order = biddingOrder(d % n, n);
        expect([...order].sort((a, b) => a - b)).toEqual([...Array(n).keys()]);
        expect(order.at(-1)).toBe(d % n);
      }),
    );
  });
});

describe('hook rule', () => {
  it('is never applied when off (house rules)', () => {
    const r = round({ bids: [null, 1, 2, 1] });
    expect(forbiddenDealerBid(r, HOUSE_RULES)).toBeNull();
    expect(validateBids({ ...r, bids: [1, 1, 2, 1] }, HOUSE_RULES).ok).toBe(true);
  });
  it('blocks the bid that makes the total equal the hand size', () => {
    const r = round({ bids: [null, 1, 2, 1] });
    expect(forbiddenDealerBid(r, hook)).toBe(1);
    const result = validateBids({ ...r, bids: [1, 1, 2, 1] }, hook);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("Hook rule: the dealer can't bid 1.");
    expect(validateBids({ ...r, bids: [0, 1, 2, 1] }, hook).ok).toBe(true);
  });
  it('blocks nothing when the others already overbid', () => {
    expect(forbiddenDealerBid(round({ bids: [null, 3, 2, 1] }), hook)).toBeNull();
  });
  it('total bids never equal the hand size when on (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.array(fc.nat({ max: 10 }), { minLength: 2, maxLength: 9 }),
        fc.nat({ max: 10 }),
        (handSize, others, dealerBid) => {
          const bids = [Math.min(dealerBid, handSize), ...others.map((b) => Math.min(b, handSize))];
          const r = round({ handSize, bids, tricks: bids.map(() => null) });
          if (validateBids(r, hook).ok) {
            expect(sumKnown(bids)).not.toBe(handSize);
          }
        },
      ),
    );
  });
});

describe('validateBids', () => {
  it('reports missing and out-of-range bids', () => {
    const result = validateBids(round({ bids: [null, 6, -1, 1.5] }), HOUSE_RULES);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'Seat 1 has not bid.',
      'Seat 2 bid must be between 0 and 5.',
      'Seat 3 bid must be between 0 and 5.',
      'Seat 4 bid must be between 0 and 5.',
    ]);
  });
  it('accepts bids that total exactly the hand size with hook off', () => {
    expect(validateBids(round({ bids: [2, 1, 1, 1] }), HOUSE_RULES).ok).toBe(true);
  });
});

describe('validateTricks and dead tricks', () => {
  it('requires tricks to add up to the hand size', () => {
    expect(validateTricks(round({ tricks: [2, 1, 1, 1] })).ok).toBe(true);
    const bad = validateTricks(round({ tricks: [2, 1, 1, 0] }));
    expect(bad.ok).toBe(false);
    expect(bad.errors).toEqual(['Tricks add up to 4, but this round had 5 to win.']);
  });
  it.each([
    [0, [2, 1, 1, 1], true],
    [1, [2, 1, 1, 0], true],
    [2, [1, 1, 1, 0], true],
    [1, [2, 1, 1, 1], false],
    [2, [2, 1, 1, 0], false],
  ])('with %i dead tricks, %j valid=%s', (deadTricks, tricks, ok) => {
    expect(validateTricks(round({ deadTricks, tricks })).ok).toBe(ok);
  });
  it('rejects more dead tricks than cards', () => {
    const result = validateTricks(round({ deadTricks: 6, tricks: [0, 0, 0, 0] }));
    expect(result.errors).toContain('Dead tricks must be between 0 and 5.');
  });
  it('rejects missing and out-of-range tricks', () => {
    const result = validateTricks(round({ tricks: [null, 6, -1, 0] }));
    expect(result.errors).toEqual([
      'Seat 1 has no tricks entered.',
      'Seat 2 tricks must be between 0 and 5.',
      'Seat 3 tricks must be between 0 and 5.',
    ]);
  });
  it('tricksAvailable subtracts dead tricks', () => {
    expect(tricksAvailable({ handSize: 7, deadTricks: 2 })).toBe(5);
  });
});

describe('createRounds', () => {
  it('builds 10 rounds for house rules with rotating dealers', () => {
    const rounds = createRounds(4, 1, HOUSE_RULES);
    expect(rounds).toHaveLength(10);
    expect(rounds.map((r) => r.handSize)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(rounds.map((r) => r.dealer)).toEqual([1, 2, 3, 0, 1, 2, 3, 0, 1, 2]);
    expect(rounds[0]).toMatchObject({
      trump: null,
      bids: [null, null, null, null],
      tricks: [null, null, null, null],
      deadTricks: 0,
      phase: 'bidding',
    });
  });
});
