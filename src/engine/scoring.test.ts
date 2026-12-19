import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createGame } from './game';
import { roundSequence } from './round';
import { HOUSE_RULES, PRESETS } from './rules';
import {
  leadMargin,
  leaders,
  madeBid,
  perfectScore,
  scoreHand,
  scoreRound,
  scoreSheet,
  standings,
  totals,
  winners,
} from './scoring';
import type { Game, HouseRules } from './types';

/** Play rounds by giving [bids, tricks] per round; marks game finished when all are played. */
function play(game: Game, results: [number[], number[], number?][]): Game {
  const rounds = game.rounds.map((r, i) => {
    const res = results[i];
    if (!res) return r;
    const [bids, tricks, deadTricks = 0] = res;
    return { ...r, bids, tricks, deadTricks, phase: 'complete' as const };
  });
  const finished = results.length >= game.rounds.length;
  return {
    ...game,
    rounds,
    currentRound: Math.min(results.length, game.rounds.length - 1),
    status: finished ? 'finished' : 'playing',
  };
}

const names = ['Seth', 'Mom', 'Dad', 'Sam'];

describe('scoreHand (house rules: 10 + tricks, miss = 0)', () => {
  it.each([
    [3, 3, 13],
    [0, 0, 10],
    [10, 10, 20],
    [3, 2, 0],
    [3, 4, 0],
    [0, 1, 0],
  ])('bid %i, took %i → %i', (bid, took, points) => {
    expect(scoreHand(bid, took, HOUSE_RULES)).toBe(points);
  });

  it('madeBid is an exact match', () => {
    expect(madeBid(2, 2)).toBe(true);
    expect(madeBid(2, 3)).toBe(false);
  });
});

describe('scoreHand variants', () => {
  it('minus-difference', () => {
    const rules: HouseRules = { ...HOUSE_RULES, missScoring: 'minus-difference' };
    expect(scoreHand(3, 1, rules)).toBe(-2);
    expect(scoreHand(1, 4, rules)).toBe(-3);
  });
  it('minus-per-trick (hard penalty preset)', () => {
    const rules = PRESETS.hardPenalty!.rules;
    expect(scoreHand(3, 1, rules)).toBe(-20);
    expect(scoreHand(2, 2, rules)).toBe(12);
  });
  it('custom bonus and per-trick points', () => {
    const rules: HouseRules = { ...HOUSE_RULES, exactBonus: 5, pointsPerTrick: 2 };
    expect(scoreHand(3, 3, rules)).toBe(11);
  });
  it('a made bid always outscores a miss with house rules (property)', () => {
    fc.assert(
      fc.property(fc.nat({ max: 10 }), fc.nat({ max: 10 }), (bid, took) => {
        const s = scoreHand(bid, took, HOUSE_RULES);
        expect(s).toBe(bid === took ? 10 + took : 0);
      }),
    );
  });
});

describe('scoreRound and scoreSheet', () => {
  it('a dead trick can make a player miss', () => {
    const game = play(createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 3 }), [
      [
        [2, 1, 0, 0],
        [1, 1, 0, 0],
        1,
      ],
    ]);
    expect(scoreRound(game.rounds[0]!, game.rules)).toEqual([0, 11, 10, 10]);
  });

  it('keeps running totals', () => {
    const game = play(createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 2 }), [
      [
        [1, 1, 0, 0],
        [1, 0, 1, 0],
      ],
      [
        [1, 0, 0, 0],
        [1, 0, 0, 0],
      ],
    ]);
    const sheet = scoreSheet(game);
    expect(sheet.map((r) => r.points)).toEqual([
      [11, 0, 0, 10],
      [11, 10, 10, 10],
    ]);
    expect(sheet.map((r) => r.totals)).toEqual([
      [11, 0, 0, 10],
      [22, 10, 10, 20],
    ]);
    expect(totals(game)).toEqual([22, 10, 10, 20]);
  });

  it('totals are zero before any round', () => {
    expect(totals(createGame(names, 0, HOUSE_RULES))).toEqual([0, 0, 0, 0]);
  });
});

describe('perfect and worst games', () => {
  it('a perfect house-rules game scores 155', () => {
    const sizes = roundSequence(10, 'down');
    expect(perfectScore(sizes, HOUSE_RULES)).toBe(155);
    // Seat 0 makes every bid by taking every trick; others bid and take 0.
    const results = sizes.map((h) => [
      [h, 0, 0, 0],
      [h, 0, 0, 0],
    ]) as [number[], number[]][];
    const game = play(createGame(names, 0, HOUSE_RULES), results);
    expect(totals(game)[0]).toBe(155);
  });

  it('missing every bid scores 0', () => {
    const sizes = roundSequence(10, 'down');
    const results = sizes.map((h) => [
      [0, 0, 0, h === 1 ? 2 : 1],
      [h, 0, 0, 0],
    ]) as [number[], number[]][];
    expect(totals(play(createGame(names, 0, HOUSE_RULES), results))).toEqual([0, 100, 100, 0]);
  });
});

describe('standings, leaders and winners (ties share the win)', () => {
  const base = createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 1 });

  it('no leaders before any round is scored', () => {
    expect(leaders(base)).toEqual([]);
    expect(leadMargin(base)).toBe(0);
    expect(winners(base)).toEqual([]);
  });

  it('a single winner with lead margin', () => {
    const game = play(base, [
      [
        [1, 1, 0, 1],
        [1, 0, 0, 0],
      ],
    ]);
    expect(leaders(game)).toEqual([0]);
    expect(winners(game)).toEqual([0]);
    expect(leadMargin(game)).toBe(1);
  });

  it('a two-way tie for first is shared', () => {
    const twoWay = play(createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 2 }), [
      [
        [1, 0, 1, 1],
        [1, 0, 0, 1],
      ],
      [
        [0, 1, 0, 1],
        [0, 1, 0, 0],
      ],
    ]);
    // Seat 0: 11+10=21, Seat 1: 10+11=21, Seat 2: 0+10=10, Seat 3: 11+0=11
    expect(winners(twoWay)).toEqual([0, 1]);
    expect(leadMargin(twoWay)).toBe(0);
    expect(standings(twoWay).map((s) => [s.name, s.total, s.rank])).toEqual([
      ['Seth', 21, 1],
      ['Mom', 21, 1],
      ['Sam', 11, 3],
      ['Dad', 10, 4],
    ]);
  });

  it('a three-way tie for first', () => {
    // Seats 0-2 bid 0 and took 0 (10 each); seat 3 bid 0 but took the trick (0)
    const three = play(base, [
      [
        [0, 0, 0, 0],
        [0, 0, 0, 1],
      ],
    ]);
    expect(winners(three)).toEqual([0, 1, 2]);
  });

  it('a tie for second does not affect the winner', () => {
    const game = play(base, [
      [
        [1, 0, 0, 1],
        [1, 0, 0, 0],
      ],
    ]);
    // Seat 0: 11, Seats 1 & 2: 10 (tied for second), Seat 3: 0
    expect(winners(game)).toEqual([0]);
    expect(standings(game).map((r) => r.rank)).toEqual([1, 2, 2, 4]);
  });

  it('everyone at 0 are all co-winners', () => {
    const allMiss = play(base, [
      [
        [0, 1, 1, 1],
        [1, 0, 0, 0],
      ],
    ]);
    expect(totals(allMiss)).toEqual([0, 0, 0, 0]);
    expect(winners(allMiss)).toEqual([0, 1, 2, 3]);
  });

  it('a game ended before any round is a shared win for everyone', () => {
    expect(winners({ ...base, status: 'finished' })).toEqual([0, 1, 2, 3]);
  });

  it('tracks exact bids per player', () => {
    const game = play(base, [
      [
        [1, 0, 1, 0],
        [1, 0, 0, 0],
      ],
    ]);
    const bySeat = Object.fromEntries(standings(game).map((s) => [s.player, s.exactBids]));
    expect(bySeat).toEqual({ 0: 1, 1: 1, 2: 0, 3: 1 });
  });
});
