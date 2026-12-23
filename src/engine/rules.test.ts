import { describe, expect, it } from 'vitest';
import { createGame } from './game';
import { newId } from './id';
import {
  HOUSE_RULES,
  maxAllowedHandSize,
  PRESETS,
  trumpCardAvailable,
  validateSetup,
} from './rules';

const four = ['Seth', 'Mom', 'Dad', 'Sam'];

describe('house rules preset', () => {
  it('matches our group', () => {
    expect(HOUSE_RULES).toEqual({
      decks: 2,
      maxHandSize: 10,
      sequence: 'down',
      exactBonus: 10,
      pointsPerTrick: 1,
      missScoring: 'zero',
      missPenaltyPerTrick: 10,
      hookRule: false,
      trumpMustBeBroken: true,
    });
    expect(PRESETS.house!.rules).toBe(HOUSE_RULES);
  });
});

describe('deck limits', () => {
  it('two decks allow 10 cards for up to 10 players', () => {
    expect(maxAllowedHandSize(2, 10)).toBe(10);
    expect(maxAllowedHandSize(1, 4)).toBe(13);
  });
  it('with two decks there is always a trump card at 10 cards for 10 players', () => {
    expect(trumpCardAvailable(10, 10, 2)).toBe(true);
    expect(trumpCardAvailable(13, 4, 1)).toBe(false);
  });
});

describe('validateSetup', () => {
  it('accepts 3 and 10 players', () => {
    expect(validateSetup(['A', 'B', 'C'], HOUSE_RULES).ok).toBe(true);
    expect(validateSetup('ABCDEFGHIJ'.split(''), HOUSE_RULES).ok).toBe(true);
  });
  it('rejects 2 and 11 players', () => {
    expect(validateSetup(['A', 'B'], HOUSE_RULES).errors).toContain('Oh Heck needs 3–10 players.');
    expect(validateSetup('ABCDEFGHIJK'.split(''), HOUSE_RULES).ok).toBe(false);
  });
  it('rejects blank and duplicate names', () => {
    const result = validateSetup(['Seth', ' ', 'seth '], HOUSE_RULES);
    expect(result.errors).toEqual(['Every player needs a name.', 'Player names must be different.']);
  });
  it('rejects a hand too big for the decks', () => {
    const result = validateSetup(four, { ...HOUSE_RULES, decks: 1, maxHandSize: 14 });
    expect(result.errors).toEqual(['With 4 players and 1 deck, the largest hand is 13 cards.']);
    expect(validateSetup('ABCDEFGHIJ'.split(''), { ...HOUSE_RULES, maxHandSize: 11 }).errors).toEqual([
      'With 10 players and 2 decks, the largest hand is 10 cards.',
    ]);
  });
  it('rejects a hand size below 1', () => {
    expect(validateSetup(four, { ...HOUSE_RULES, maxHandSize: 0 }).errors).toEqual([
      'Starting hand size must be at least 1.',
    ]);
  });
  it('skips the hand-size check when there are no players', () => {
    expect(validateSetup([], HOUSE_RULES).errors).toEqual(['Oh Heck needs 3–10 players.']);
  });
});

describe('newId', () => {
  it('makes unique v4 UUIDs, with a fallback when crypto.randomUUID is missing', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(newId()).toMatch(uuid);
    expect(new Set(Array.from({ length: 50 }, newId)).size).toBe(50);
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const ids = Array.from({ length: 50 }, newId);
      ids.forEach((id) => expect(id).toMatch(uuid));
      expect(new Set(ids).size).toBe(50);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});

describe('createGame', () => {
  it('stores profile ids per seat', () => {
    expect(createGame(['A', 'B', 'C'], 0, HOUSE_RULES, 1, 'g', ['p1', null, 'p3']).playerIds).toEqual(['p1', null, 'p3']);
  });

  it('trims names and copies rules', () => {
    const game = createGame([' Seth ', 'Mom', 'Dad'], 2, HOUSE_RULES, 1000);
    expect(game.players).toEqual(['Seth', 'Mom', 'Dad']);
    expect(game.rules).not.toBe(HOUSE_RULES);
    expect(game.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(game.playerIds).toEqual([null, null, null]);
    expect(game).toMatchObject({
      firstDealer: 2,
      currentRound: 0,
      status: 'playing',
      startedAt: 1000,
      finishedAt: null,
    });
    expect(game.rounds[0]!.dealer).toBe(2);
  });
});
