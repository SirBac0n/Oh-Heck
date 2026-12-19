import { describe, expect, it } from 'vitest';
import { HOUSE_RULES, totals, leaders, type HouseRules } from '../engine';
import { gameReducer, initialState, MAX_HISTORY, type Action, type AppState } from './gameReducer';
import { loadState, PERSISTED_HISTORY, saveState, STORAGE_KEY } from './storage';

const players = ['Seth', 'Mom', 'Dad', 'Sam'];

function run(actions: Action[], state: AppState = initialState): AppState {
  return actions.reduce(gameReducer, state);
}

function start(rules: HouseRules = { ...HOUSE_RULES, maxHandSize: 2 }, firstDealer = 0, trump = true) {
  return run([
    { type: 'START_GAME', players, firstDealer, rules, now: 1 },
    ...(trump ? [{ type: 'SET_TRUMP', suit: 'diamonds' } as Action] : []),
  ]);
}

/** Bids in seat order, then tricks in seat order, then submit. */
function playRound(bids: number[], tricks: number[], deadTricks = 0): Action[] {
  return [
    { type: 'SET_TRUMP', suit: 'spades' },
    ...bids.map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })),
    { type: 'CONFIRM_BIDS' },
    { type: 'HAND_DONE' },
    ...tricks.map((t, seat): Action => ({ type: 'SET_TRICKS', seat, tricks: t })),
    { type: 'SET_DEAD_TRICKS', deadTricks },
    { type: 'SUBMIT_ROUND', now: 99 },
  ];
}

describe('game flow', () => {
  it('starts a game with house rules', () => {
    const s = start(HOUSE_RULES, 3, false);
    expect(s.game?.rounds).toHaveLength(10);
    expect(s.game?.rounds[0]?.dealer).toBe(3);
    expect(s.history).toEqual([]);
  });

  it('plays a full game and finishes after the last round', () => {
    const s = run([...playRound([1, 0, 0, 1], [1, 0, 0, 1]), ...playRound([1, 0, 0, 0], [1, 0, 0, 0])], start());
    expect(s.game?.status).toBe('finished');
    expect(s.game?.finishedAt).toBe(99);
    expect(totals(s.game!)).toEqual([22, 20, 20, 21]);
    expect(leaders(s.game!)).toEqual([0]);
  });

  it('advances to the next round after submitting', () => {
    const s = run(playRound([1, 0, 0, 1], [1, 0, 0, 1]), start());
    expect(s.game?.currentRound).toBe(1);
    expect(s.game?.rounds[0]?.phase).toBe('complete');
    expect(s.game?.rounds[1]?.dealer).toBe(1);
  });

  it('pre-fills tricks with bids when bids are confirmed', () => {
    const s = run(
      [0, 1, 0, 1].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })).concat({ type: 'CONFIRM_BIDS' }),
      start(),
    );
    expect(s.game?.rounds[0]?.tricks).toEqual([0, 1, 0, 1]);
    expect(s.game?.rounds[0]?.phase).toBe('playing');
  });

  it('allows bids totalling the hand size (no hook rule)', () => {
    const s = run([1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })).concat({ type: 'CONFIRM_BIDS' }), start());
    expect(s.error).toBeNull();
    expect(s.game?.rounds[0]?.phase).toBe('playing');
  });

  it('enforces the hook rule when it is on', () => {
    const s = run(
      [1, 0, 1, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })).concat({ type: 'CONFIRM_BIDS' }),
      start({ ...HOUSE_RULES, maxHandSize: 2, hookRule: true }),
    );
    expect(s.error).toBe("Hook rule: the dealer can't bid 1.");
    expect(s.game?.rounds[0]?.phase).toBe('bidding');
  });

  it('requires the trump suit before bids are confirmed', () => {
    const s = run([1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })).concat({ type: 'CONFIRM_BIDS' }), start(undefined, 0, false));
    expect(s.error).toBe('Pick the trump suit first.');
  });

  it('rejects confirming before everyone has bid', () => {
    const s = run([{ type: 'SET_BID', seat: 0, bid: 1 }, { type: 'CONFIRM_BIDS' }], start());
    expect(s.error).toBe('Seat 2 has not bid.');
  });

  it('rejects out-of-range bids and can clear a bid', () => {
    let s = run([{ type: 'SET_BID', seat: 0, bid: 3 }], start());
    expect(s.error).toBe('Bids must be between 0 and 2.');
    s = run([{ type: 'CLEAR_ERROR' }, { type: 'SET_BID', seat: 0, bid: 1 }, { type: 'SET_BID', seat: 0, bid: null }], s);
    expect(s.error).toBeNull();
    expect(s.game?.rounds[0]?.bids[0]).toBeNull();
  });

  it('rejects submitting when tricks do not add up', () => {
    const s = run(
      [
        ...[1, 0, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })),
        { type: 'CONFIRM_BIDS' },
        { type: 'HAND_DONE' },
        { type: 'SUBMIT_ROUND' },
      ],
      start(),
    );
    expect(s.error).toBe('Tricks add up to 1, but this round had 2 to win.');
    expect(s.game?.currentRound).toBe(0);
  });

  it('accepts a dead trick and clamps entries', () => {
    let s = run(
      [
        ...[1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })),
        { type: 'CONFIRM_BIDS' },
        { type: 'HAND_DONE' },
        { type: 'SET_TRICKS', seat: 1, tricks: 0 },
        { type: 'SET_DEAD_TRICKS', deadTricks: 9 },
      ],
      start(),
    );
    expect(s.game?.rounds[0]?.deadTricks).toBe(2);
    s = run([{ type: 'SET_DEAD_TRICKS', deadTricks: 1 }, { type: 'SET_TRICKS', seat: 2, tricks: -4 }, { type: 'SUBMIT_ROUND' }], s);
    expect(s.error).toBeNull();
    expect(totals(s.game!)).toEqual([11, 0, 10, 10]);
  });

  it('moves bidding → playing → tricks, and back again', () => {
    let s = run([...[1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })), { type: 'CONFIRM_BIDS' }], start());
    expect(s.game?.rounds[0]?.phase).toBe('playing');
    s = gameReducer(s, { type: 'HAND_DONE' });
    expect(s.game?.rounds[0]?.phase).toBe('tricks');
    s = gameReducer(s, { type: 'BACK_TO_PLAYING' });
    expect(s.game?.rounds[0]?.phase).toBe('playing');
    s = gameReducer(s, { type: 'BACK_TO_BIDS' });
    expect(s.game?.rounds[0]?.phase).toBe('bidding');
  });

  it('can go back from tricks to bids', () => {
    const s = run(
      [...[1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })), { type: 'CONFIRM_BIDS' }, { type: 'HAND_DONE' }, { type: 'BACK_TO_BIDS' }],
      start(),
    );
    expect(s.game?.rounds[0]?.phase).toBe('bidding');
  });

  it('ignores actions that do not fit the current phase', () => {
    const s = start();
    expect(run([{ type: 'BACK_TO_BIDS' }, { type: 'SET_TRICKS', seat: 0, tricks: 1 }, { type: 'SET_DEAD_TRICKS', deadTricks: 1 }, { type: 'SUBMIT_ROUND' }], s)).toBe(s);
    const playing = run([...[1, 1, 0, 0].map((bid, seat): Action => ({ type: 'SET_BID', seat, bid })), { type: 'CONFIRM_BIDS' }], s);
    expect(
      run([{ type: 'SET_BID', seat: 0, bid: 0 }, { type: 'CONFIRM_BIDS' }, { type: 'BACK_TO_PLAYING' }, { type: 'SET_TRICKS', seat: 0, tricks: 0 }, { type: 'SUBMIT_ROUND' }], playing),
    ).toBe(playing);
    const inTricks = gameReducer(playing, { type: 'HAND_DONE' });
    expect(run([{ type: 'HAND_DONE' }, { type: 'CONFIRM_BIDS' }], inTricks)).toBe(inTricks);
  });

  it('ignores game actions with no game, and play actions after the game ends', () => {
    expect(run([{ type: 'SET_TRUMP', suit: 'hearts' }, { type: 'UNDO' }])).toBe(initialState);
    const ended = run([{ type: 'END_GAME', now: 5 }], start());
    expect(ended.game?.status).toBe('finished');
    expect(ended.game?.finishedAt).toBe(5);
    expect(run([{ type: 'SET_TRUMP', suit: 'hearts' }], ended)).toBe(ended);
  });

  it('NEW_GAME resets everything', () => {
    expect(run([{ type: 'NEW_GAME' }], start())).toEqual(initialState);
  });

  it('uses the clock when no time is given', () => {
    const s = run([{ type: 'END_GAME' }], start());
    expect(s.game?.finishedAt).toBeGreaterThan(1);
    const t = run([...playRound([1, 0, 0, 1], [1, 0, 0, 1]), ...playRound([1, 0, 0, 0], [1, 0, 0, 0]).slice(0, -1), { type: 'SUBMIT_ROUND' }], start());
    expect(t.game?.finishedAt).toBeGreaterThan(1);
  });
});

describe('undo', () => {
  it('reverts the last change, one step at a time', () => {
    let s = run([{ type: 'SET_TRUMP', suit: 'hearts' }, { type: 'SET_BID', seat: 1, bid: 2 }], start());
    s = gameReducer(s, { type: 'UNDO' });
    expect(s.game?.rounds[0]?.bids[1]).toBeNull();
    expect(s.game?.rounds[0]?.trump).toBe('hearts');
    s = gameReducer(s, { type: 'UNDO' });
    expect(s.game?.rounds[0]?.trump).toBe('diamonds');
    s = gameReducer(s, { type: 'UNDO' });
    expect(s.game?.rounds[0]?.trump).toBeNull();
    expect(s.history).toEqual([]);
    expect(gameReducer(s, { type: 'UNDO' })).toBe(s);
  });

  it('can undo a submitted round', () => {
    let s = run(playRound([1, 0, 0, 1], [1, 0, 0, 1]), start());
    s = gameReducer(s, { type: 'UNDO' });
    expect(s.game?.currentRound).toBe(0);
    expect(s.game?.rounds[0]?.phase).toBe('tricks');
  });

  it('a new game starts with no undo history; the first change adds one', () => {
    expect(start().history).toHaveLength(1);
  });

  it('caps history length', () => {
    const actions = Array.from({ length: MAX_HISTORY + 20 }, (_, i): Action => ({ type: 'SET_BID', seat: 0, bid: i % 2 }));
    expect(run(actions, start()).history).toHaveLength(MAX_HISTORY);
  });
});

describe('editing a past round', () => {
  const played = () => run([...playRound([1, 0, 0, 1], [1, 0, 0, 1])], start());

  it('recalculates totals and the leader', () => {
    const before = played();
    expect(totals(before.game!)).toEqual([11, 10, 10, 11]);
    const after = gameReducer(before, {
      type: 'EDIT_ROUND',
      roundIndex: 0,
      bids: [1, 0, 0, 1],
      tricks: [2, 0, 0, 0],
      deadTricks: 0,
      trump: 'clubs',
    });
    expect(after.error).toBeNull();
    expect(totals(after.game!)).toEqual([0, 10, 10, 0]);
    expect(leaders(after.game!)).toEqual([1, 2]);
    expect(after.game?.rounds[0]?.trump).toBe('clubs');
    // and undo restores the original
    expect(totals(gameReducer(after, { type: 'UNDO' }).game!)).toEqual([11, 10, 10, 11]);
  });

  it('can edit after the game has finished', () => {
    const done = run([...playRound([1, 0, 0, 0], [1, 0, 0, 0])], played());
    const edited = gameReducer(done, { type: 'EDIT_ROUND', roundIndex: 1, bids: [0, 0, 0, 0], tricks: [1, 0, 0, 0], deadTricks: 0, trump: 'spades' });
    expect(totals(edited.game!)).toEqual([11, 20, 20, 21]);
  });

  it('rejects invalid edits and rounds not yet played', () => {
    const s = played();
    expect(gameReducer(s, { type: 'EDIT_ROUND', roundIndex: 0, bids: [1, 0, 0, 1], tricks: [1, 0, 0, 0], deadTricks: 0, trump: 'spades' }).error).toBe(
      'Tricks add up to 1, but this round had 2 to win.',
    );
    expect(gameReducer(s, { type: 'EDIT_ROUND', roundIndex: 1, bids: [0, 0, 0, 1], tricks: [0, 0, 0, 1], deadTricks: 0, trump: null }).error).toBe(
      'Only finished rounds can be edited.',
    );
  });
});

describe('persistence', () => {
  it('round-trips through storage', () => {
    const s = run(playRound([1, 0, 0, 1], [1, 0, 0, 1]), start());
    saveState(s);
    const loaded = loadState();
    expect(loaded.game).toEqual(s.game);
    expect(loaded.history).toEqual(s.history.slice(-PERSISTED_HISTORY));
    expect(loaded.error).toBeNull();
  });

  it('returns a fresh state for missing, corrupt or wrong-shaped data', () => {
    expect(loadState()).toEqual(initialState);
    localStorage.setItem(STORAGE_KEY, '{not json');
    expect(loadState()).toEqual(initialState);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ game: { players: 'x' } }));
    expect(loadState()).toEqual(initialState);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ game: null }));
    expect(loadState()).toEqual(initialState);
  });

  it('drops malformed history entries', () => {
    const s = start();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ game: s.game, history: [s.game, 5] }));
    expect(loadState().history).toHaveLength(1);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ game: s.game, history: 'nope' }));
    expect(loadState().history).toEqual([]);
  });

  it('keeps playing if storage throws', () => {
    const broken = { setItem: () => { throw new Error('full'); } } as unknown as Storage;
    expect(() => saveState(start(), broken)).not.toThrow();
  });
});
