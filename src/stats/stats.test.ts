import { describe, expect, it } from 'vitest';
import { createGame, HOUSE_RULES, type Game, type Round } from '../engine';
import { newPlayer } from '../history/service';
import type { GameRecord, PlayerProfile } from '../history/types';
import { leaderboard, liveGames, percent, playerStats } from './stats';

const g = 'group';
const seth = { ...newPlayer(g, 'Seth'), id: 'seth' };
const mom = { ...newPlayer(g, 'Mom'), id: 'mom' };
const dad = { ...newPlayer(g, 'Dad'), id: 'dad' };
const players: PlayerProfile[] = [seth, mom, dad];

/** A finished game: hand sizes from `rounds`, each [bids, tricks]. */
function game(ids: (string | null)[], rounds: [number[], number[]][], opts: { endedEarly?: boolean; at?: number } = {}): GameRecord {
  const sizes = rounds.map(([, t]) => t.reduce((a, b) => a + b, 0));
  const base = createGame(
    ids.map((id) => id ?? 'Guest'),
    0,
    { ...HOUSE_RULES, maxHandSize: Math.max(...sizes) },
    opts.at ?? 1,
    `game-${Math.random()}`,
    ids,
  );
  const done: Round[] = base.rounds.map((r, i) => {
    const res = rounds[i];
    if (!res) return r;
    return { ...r, handSize: sizes[i]!, trump: 'spades', bids: res[0], tricks: res[1], phase: 'complete' };
  });
  const finished: Game = { ...base, rounds: opts.endedEarly ? done : done.slice(0, rounds.length), status: 'finished' };
  return {
    id: base.id,
    groupId: g,
    game: finished,
    playedAt: opts.at ?? 1,
    endedEarly: opts.endedEarly ?? false,
    recordedBy: null,
    createdAt: 1,
    updatedAt: 1,
    version: 1,
    deletedAt: null,
  };
}

describe('playerStats', () => {
  // Game 1 (2 rounds): Seth makes both (12 + 11 = 23); Mom misses the second.
  const g1 = game(['seth', 'mom', 'dad'], [
    [
      [2, 1, 0],
      [2, 1, 0],
    ],
    [
      [1, 1, 0],
      [1, 0, 0],
    ],
  ], { at: 10 });
  // Game 2: Mom wins outright; Seth overbids.
  const g2 = game(['mom', 'seth', 'dad'], [
    [
      [1, 1, 0],
      [1, 0, 0],
    ],
  ], { at: 20 });

  it('counts games, wins, scores and bidding', () => {
    const s = playerStats([g1, g2], seth, players);
    // g1: 12 + 11 = 23; g2: bid 1 took 0 → 0
    expect(s).toMatchObject({
      games: 2,
      wins: 1,
      sharedWins: 0,
      winRate: 0.5,
      averageScore: 11.5,
      bestScore: 23,
      worstScore: 0,
      rounds: 3,
      exactBids: 2,
      missedUnder: 1,
      missedOver: 0,
      zeroBids: 0,
      longestStreak: 2,
      currentStreak: 0,
    });
    expect(s.exactRate).toBeCloseTo(2 / 3);
    // Bid 2 + 1 + 1 = 4 tricks over 3 + 1 + 1 = 5 cards dealt.
    expect(s.aggression).toBeCloseTo(4 / 5);
    expect(s.byHandSize).toEqual([
      { handSize: 3, rounds: 1, made: 1 },
      { handSize: 1, rounds: 2, made: 1 },
    ]);
    expect(s.recent.map((r) => [r.gameId, r.score, r.rank, r.won])).toEqual([
      [g2.id, 0, 3, false], // Mom 11, Dad 10, Seth 0
      [g1.id, 23, 1, true],
    ]);
  });

  it('tracks zero bids, over-takes and shared wins', () => {
    // Seth and Dad both make 0 (10 each); Mom bid 0 but took the trick (0).
    const tie = game(['seth', 'mom', 'dad'], [
      [
        [0, 0, 0],
        [0, 1, 0],
      ],
    ]);
    const s = playerStats([tie], seth, players);
    expect(s).toMatchObject({ games: 1, wins: 0, sharedWins: 1, winRate: 1, zeroBids: 1, zeroBidsMade: 1, currentStreak: 1 });
    expect(playerStats([tie], mom, players)).toMatchObject({ missedOver: 1, missedUnder: 0, zeroBidsMade: 0 });
  });

  it('games ended early count for bidding but not for wins or scores', () => {
    const early = game(['seth', 'mom', 'dad'], [
      [
        [1, 0, 0],
        [1, 0, 0],
      ],
    ], { endedEarly: true });
    const s = playerStats([early], seth, players);
    expect(s).toMatchObject({ games: 0, wins: 0, winRate: null, averageScore: null, rounds: 1, exactBids: 1 });
    expect(s.recent[0]).toMatchObject({ endedEarly: true, won: true });
  });

  it('follows merged duplicates, skips guests and deleted games', () => {
    const grandma = { ...newPlayer(g, 'Grandma'), id: 'gma' };
    const dupe = { ...newPlayer(g, 'Grandma'), id: 'gma2', mergedInto: 'gma' };
    const all = [...players, grandma, dupe];
    const a = game(['gma', null, 'dad'], [
      [
        [1, 0, 0],
        [1, 0, 0],
      ],
    ]);
    const b = game(['gma2', 'seth', null], [
      [
        [0, 1, 0],
        [0, 1, 0],
      ],
    ]);
    const deleted = { ...game(['gma', 'seth', 'dad'], [
      [
        [1, 0, 0],
        [1, 0, 0],
      ],
    ]), deletedAt: 5 };
    expect(playerStats([a, b, deleted], grandma, all)).toMatchObject({ games: 2, rounds: 2, exactBids: 2 });
    expect(playerStats([a, b], dupe, all).games).toBe(0);
  });

  it('handles games saved before profiles existed', () => {
    const legacy = game(['seth', 'mom', 'dad'], [
      [
        [1, 0, 0],
        [1, 0, 0],
      ],
    ]);
    delete legacy.game.playerIds;
    expect(playerStats([legacy], seth, players).games).toBe(0);
  });

  it('is empty for someone who has not played', () => {
    expect(playerStats([], seth, players)).toMatchObject({ games: 0, rounds: 0, exactRate: null, aggression: null, recent: [] });
  });
});

describe('leaderboard', () => {
  it('ranks active players who have played by wins, then win rate, then average', () => {
    const g1 = game(['seth', 'mom', 'dad'], [
      [
        [1, 0, 0],
        [1, 0, 0],
      ],
    ], { at: 1 });
    const g2 = game(['seth', 'mom', 'dad'], [
      [
        [0, 1, 0],
        [0, 1, 0],
      ],
    ], { at: 2 });
    const zed = { ...newPlayer(g, 'Zed'), id: 'zed' };
    const gone = { ...newPlayer(g, 'Gone'), id: 'gone', deletedAt: 3 };
    const board = leaderboard([g1, g2], [...players, zed, gone]);
    // Seth: win g1, Mom: win g2, Dad: shared? g1: Dad 10 vs Seth 11; g2: Dad 10 vs Mom 11 → no wins.
    expect(board.map((s) => s.name)).toEqual(['Mom', 'Seth', 'Dad']);
  });

  it('breaks full ties by name', () => {
    const tie = game(['seth', 'mom', 'dad'], [
      [
        [0, 0, 1],
        [0, 0, 1],
      ],
    ]);
    // Seth 10, Mom 10, Dad 11.
    const board = leaderboard([tie], players);
    expect(board.map((s) => s.name)).toEqual(['Dad', 'Mom', 'Seth']);
  });
});

describe('helpers', () => {
  it('liveGames drops deleted games and sorts oldest first', () => {
    const a = game(['seth', 'mom', 'dad'], [[[1, 0, 0], [1, 0, 0]]], { at: 5 });
    const b = game(['seth', 'mom', 'dad'], [[[1, 0, 0], [1, 0, 0]]], { at: 1 });
    expect(liveGames([a, b, { ...b, id: 'x', deletedAt: 1 }]).map((r) => r.playedAt)).toEqual([1, 5]);
  });
  it('percent formats rates', () => {
    expect(percent(null)).toBe('–');
    expect(percent(0.666)).toBe('67%');
  });
});
