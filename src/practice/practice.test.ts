import { describe, expect, it } from 'vitest';
import { HOUSE_RULES, standings, totals } from '../engine';
import { legalPlays } from '../cards/hand';
import { bid, botMove, botToMove, loadPractice, nextRound, play, PRACTICE_KEY, savePractice, startPractice, type PracticeState } from './practice';

const short = { ...HOUSE_RULES, maxHandSize: 3 };

/** Play until it's your turn (or the round ends). */
function botsUntilYou(s: PracticeState): PracticeState {
  while (botToMove(s) !== null) s = botMove(s);
  return s;
}

describe('practice game', () => {
  it('starts with you in seat 0 and bots after you', () => {
    const s = startPractice(' Seth ', 3, short, 12, 1);
    expect(s.game.players).toEqual(['Seth', 'Ada', 'Bix', 'Cleo']);
    expect(s.game.playerIds).toEqual([null, null, null, null]);
    expect(s.game.rounds.map((r) => r.handSize)).toEqual([3, 2, 1]);
    expect(s.hand.hands[0]).toHaveLength(3);
    expect(s.game.firstDealer).toBe(0); // 12 % 4
    expect(s.game.rounds[0]!.trump).toBe(s.hand.trump);
    expect(startPractice('', 2, short, 1).game.players[0]).toBe('You');
  });

  it('plays a whole game: bots move, you move, rounds score, the game finishes', () => {
    let s = startPractice('Seth', 2, short, 99);
    let rounds = 0;
    while (s.game.status !== 'finished') {
      s = botsUntilYou(s);
      if (s.hand.phase === 'bidding') {
        s = bid(s, 0, 0);
      } else if (s.hand.phase === 'playing') {
        s = play(s, 0, legalPlays(s.hand, 0, s.game.rules)[0]!);
      } else {
        expect(s.game.rounds[s.game.currentRound]!.phase).toBe('complete');
        rounds += 1;
        s = nextRound(s, 500);
      }
    }
    expect(rounds).toBe(3);
    expect(s.game.finishedAt).toBe(500);
    expect(s.game.rounds.every((r) => r.phase === 'complete')).toBe(true);
    // Scores come from the normal scoring code.
    expect(standings(s.game)).toHaveLength(3);
    s.game.rounds.forEach((r) => {
      expect(r.tricks.reduce<number>((a, t) => a + (t ?? 0), 0) + r.deadTricks).toBe(r.handSize);
    });
    expect(totals(s.game).every((t) => t >= 0)).toBe(true);
  });

  it('reports illegal moves instead of crashing, and clears the message on the next good move', () => {
    let s = startPractice('Seth', 2, short, 5);
    const notYou = s.hand.turn === 0 ? 1 : 0;
    s = bid(s, notYou === 0 ? 0 : 1, 1);
    expect(s.error).toMatch(/isn't your turn|Bids/);
    s = botsUntilYou({ ...s, error: null });
    s = bid(s, 0, 9);
    expect(s.error).toBe('Bids must be between 0 and 3.');
    s = bid(s, 0, 1);
    expect(s.error).toBeNull();
  });

  it('rethrows unexpected errors', () => {
    const s = startPractice('Seth', 2, short, 5);
    expect(() => play({ ...s, hand: { ...s.hand, phase: 'playing', turn: 0, hands: null as never } }, 0, s.hand.hands[0]![0]!)).toThrow(TypeError);
  });

  it('does nothing when it is not a bot turn or the round is not over', () => {
    let s = botsUntilYou(startPractice('Seth', 2, short, 7));
    expect(botToMove(s)).toBeNull();
    expect(botMove(s)).toBe(s);
    expect(nextRound(s)).toBe(s);
    s = { ...s, game: { ...s.game, status: 'finished' } };
    expect(botToMove(s)).toBeNull();
  });

  it('saves and restores a game in progress', () => {
    const s = botsUntilYou(startPractice('Seth', 3, short, 3));
    savePractice(s);
    expect(loadPractice()).toEqual(s);
    savePractice(null);
    expect(loadPractice()).toBeNull();
    localStorage.setItem(PRACTICE_KEY, '{bad');
    expect(loadPractice()).toBeNull();
    localStorage.setItem(PRACTICE_KEY, '{"game":{}}');
    expect(loadPractice()).toBeNull();
    const broken = { setItem: () => { throw new Error('full'); } } as unknown as Storage;
    expect(() => savePractice(s, broken)).not.toThrow();
  });
});
