import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HOUSE_RULES, type HouseRules } from '../engine';
import { botBid, botPlay } from './bot';
import {
  cardId,
  createDeck,
  identical,
  rankLabel,
  sameCard,
  seededRandom,
  shuffle,
  sortHand,
  type Card,
  type CardSuit,
  type Rank,
} from './deck';
import { dealHand, forbiddenBid, IllegalMove, legalPlays, placeBid, playCard, trumpMustBeBroken, type HandState } from './hand';
import { cancelledPlays, currentWinner, resolveTrick, type Play } from './trick';

const S: Record<string, CardSuit> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const R: Record<string, Rank> = { J: 11, Q: 12, K: 13, A: 14 };
/** c('7h'), c('Qs', 1) → card; copy defaults to 0. */
function c(code: string, copy = 0): Card {
  const suit = S[code.at(-1)!]!;
  const r = code.slice(0, -1);
  return { suit, rank: (R[r] ?? Number(r)) as Rank, copy };
}
const plays = (...cards: Card[]): Play[] => cards.map((card, seat) => ({ seat, card }));
const rules = HOUSE_RULES;
const anytimeTrump: HouseRules = { ...HOUSE_RULES, trumpMustBeBroken: false };

/** A hand state set up by hand for rule tests. */
function state(overrides: Partial<HandState>): HandState {
  return {
    playerCount: 3,
    handSize: 2,
    dealer: 2,
    trumpCard: c('2s'),
    trump: 'spades',
    hands: [[], [], []],
    bids: [1, 0, 1],
    phase: 'playing',
    turn: 0,
    leader: 0,
    currentTrick: [],
    tricks: [],
    tricksWon: [0, 0, 0],
    deadTricks: 0,
    trumpBroken: false,
    ...overrides,
  };
}

describe('deck', () => {
  it('two decks hold 104 cards with two copies of each', () => {
    const deck = createDeck(2);
    expect(deck).toHaveLength(104);
    expect(new Set(deck.map(cardId)).size).toBe(104);
    expect(deck.filter((x) => identical(x, c('Ah')))).toHaveLength(2);
    expect(createDeck(1)).toHaveLength(52);
  });

  it('the same seed gives the same shuffle; different seeds differ', () => {
    const deck = createDeck(2);
    const a = shuffle(deck, seededRandom(42)).map(cardId);
    expect(shuffle(deck, seededRandom(42)).map(cardId)).toEqual(a);
    expect(shuffle(deck, seededRandom(43)).map(cardId)).not.toEqual(a);
    expect([...a].sort()).toEqual(deck.map(cardId).sort());
  });

  it('labels and compares cards', () => {
    expect([11, 12, 13, 14, 10].map((r) => rankLabel(r as Rank))).toEqual(['J', 'Q', 'K', 'A', '10']);
    expect(sameCard(c('7h'), c('7h', 1))).toBe(false);
    expect(identical(c('7h'), c('7h', 1))).toBe(true);
  });

  it('sorts a hand by suit with trump last, low to high', () => {
    const hand = [c('Ah'), c('2s'), c('Kc'), c('3h'), c('9d')];
    expect(sortHand(hand, 'hearts').map(cardId)).toEqual(['2s0', '9d0', '13c0', '3h0', '14h0']);
    expect(sortHand(hand, null).map(cardId)).toEqual(['2s0', '3h0', '14h0', '9d0', '13c0']);
  });
});

describe('cancelling identical cards', () => {
  it('two identical cards cancel each other', () => {
    expect(cancelledPlays(plays(c('7h'), c('9h'), c('7h', 1)))).toEqual([true, false, true]);
  });
  it('with three identical cards the second one counts', () => {
    expect(cancelledPlays(plays(c('Qd'), c('Qd', 1), c('Qd', 2)))).toEqual([true, false, true]);
  });
  it('four identical cards all cancel; five leave the middle one', () => {
    const q = (n: number) => Array.from({ length: n }, (_, i) => c('Qd', i));
    expect(cancelledPlays(plays(...q(4)))).toEqual([true, true, true, true]);
    expect(cancelledPlays(plays(...q(5)))).toEqual([true, true, false, true, true]);
  });
  it('different pairs cancel independently', () => {
    expect(cancelledPlays(plays(c('Ah'), c('Ks'), c('Ah', 1), c('Ks', 1), c('2c')))).toEqual([true, true, true, true, false]);
  });
});

describe('who wins a trick', () => {
  it('highest card of the suit led, when no trump is played', () => {
    expect(resolveTrick(plays(c('7h'), c('Qh'), c('Ac')), 'spades')).toEqual({ ledSuit: 'hearts', cancelled: [false, false, false], winner: 1 });
  });
  it('any trump beats the suit led; highest trump wins', () => {
    expect(resolveTrick(plays(c('Ah'), c('2s'), c('9s')), 'spades').winner).toBe(2);
  });
  it('no trump suit (every card dealt): highest of the suit led', () => {
    expect(resolveTrick(plays(c('7h'), c('As'), c('8h')), null).winner).toBe(2);
  });
  it('cancelled cards cannot win, and the next highest takes it', () => {
    // Both aces of trump cancel; the king of trump wins.
    expect(resolveTrick(plays(c('As'), c('Ks'), c('As', 1)), 'spades').winner).toBe(1);
  });
  it('the suit led stays the same when the card that set it is cancelled', () => {
    // 7♥ led and cancelled; 9♥ still follows the suit led and beats the off-suit ace.
    const r = resolveTrick(plays(c('7h'), c('Ad'), c('7h', 1), c('9h')), 'spades');
    expect(r).toEqual({ ledSuit: 'hearts', cancelled: [true, false, true, false], winner: 3 });
  });
  it('every card cancelled → dead trick', () => {
    expect(resolveTrick(plays(c('7h'), c('7h', 1)), 'spades').winner).toBeNull();
  });
  it('only off-suit, non-trump cards survive → the highest of them wins', () => {
    expect(resolveTrick(plays(c('7h'), c('7h', 1), c('9d'), c('Qc')), 'spades').winner).toBe(3);
  });
  it('a tie in rank between different suits goes to the card played first', () => {
    expect(resolveTrick(plays(c('7h'), c('Ac'), c('7h', 1), c('Ad')), 'spades').winner).toBe(1);
  });
  it('rejects an empty trick and reports the current leader of a partial one', () => {
    expect(() => resolveTrick([], 'spades')).toThrow();
    expect(currentWinner([], 'spades')).toBeNull();
    expect(currentWinner(plays(c('7h'), c('9h')), 'spades')).toBe(1);
  });
});

describe('dealing and bidding', () => {
  it('deals one at a time from the left of the dealer and turns up trump', () => {
    const s = dealHand(4, 10, 1, 2, seededRandom(1));
    expect(s.hands.map((h) => h.length)).toEqual([10, 10, 10, 10]);
    const all = [...s.hands.flat(), s.trumpCard!].map(cardId);
    expect(new Set(all).size).toBe(41);
    expect(s.trump).toBe(s.trumpCard!.suit);
    expect(s).toMatchObject({ phase: 'bidding', turn: 2, leader: 2, trumpBroken: false });
  });
  it('no trump when every card is dealt', () => {
    const s = dealHand(4, 13, 0, 1, seededRandom(1));
    expect(s.trumpCard).toBeNull();
    expect(s.trump).toBeNull();
    expect(() => dealHand(4, 14, 0, 1, seededRandom(1))).toThrow("Can't deal 14 cards");
  });
  it('bids go clockwise from the left of the dealer; the dealer bids last, then play starts', () => {
    let s = dealHand(3, 2, 2, 2, seededRandom(5));
    expect(() => placeBid(s, 1, 1, rules)).toThrow("isn't your turn");
    expect(() => placeBid(s, 0, 3, rules)).toThrow('between 0 and 2');
    s = placeBid(s, 0, 1, rules);
    s = placeBid(s, 1, 0, rules);
    expect(s.turn).toBe(2);
    s = placeBid(s, 2, 1, rules); // totals equal cards: allowed with the hook rule off
    expect(s).toMatchObject({ phase: 'playing', turn: 0, bids: [1, 0, 1] });
    expect(() => placeBid(s, 0, 1, rules)).toThrow('Bidding is over');
  });
  it('enforces the hook rule only when it is on', () => {
    const hook = { ...HOUSE_RULES, hookRule: true };
    let s = dealHand(3, 2, 2, 2, seededRandom(5));
    s = placeBid(placeBid(s, 0, 1, hook), 1, 0, hook);
    expect(forbiddenBid(s, 2, hook)).toBe(1);
    expect(forbiddenBid(s, 1, hook)).toBeNull();
    expect(forbiddenBid(s, 2, rules)).toBeNull();
    expect(() => placeBid(s, 2, 1, hook)).toThrow("Hook rule: the dealer can't bid 1.");
    expect(forbiddenBid({ ...s, bids: [3, 3, null] }, 2, hook)).toBeNull();
  });
});

describe('legal plays', () => {
  it('must follow suit when able, otherwise anything', () => {
    const s = state({ turn: 1, currentTrick: [{ seat: 0, card: c('7h') }], hands: [[], [c('2h'), c('As'), c('Kd')], []] });
    expect(legalPlays(s, 1, rules).map(cardId)).toEqual(['2h0']);
    const void_ = { ...s, hands: [[], [c('As'), c('Kd')], []] };
    expect(legalPlays(void_, 1, rules).map(cardId)).toEqual(['14s0', '13d0']);
  });
  it("can't lead trump until it's broken — a setting", () => {
    const s = state({ hands: [[c('As'), c('3h')], [], []] });
    expect(legalPlays(s, 0, rules).map(cardId)).toEqual(['3h0']);
    expect(legalPlays({ ...s, trumpBroken: true }, 0, rules)).toHaveLength(2);
    expect(legalPlays(s, 0, anytimeTrump)).toHaveLength(2);
    expect(trumpMustBeBroken({ ...HOUSE_RULES, trumpMustBeBroken: undefined })).toBe(true);
  });
  it('may lead trump when holding only trump', () => {
    const s = state({ hands: [[c('As'), c('3s')], [], []] });
    expect(legalPlays(s, 0, rules)).toHaveLength(2);
  });
  it('nothing is legal out of turn or outside play', () => {
    const s = state({ hands: [[c('3h')], [c('4h')], []] });
    expect(legalPlays(s, 1, rules)).toEqual([]);
    expect(legalPlays({ ...s, phase: 'bidding' }, 0, rules)).toEqual([]);
  });
});

describe('playing cards', () => {
  it('rejects illegal moves with a clear reason', () => {
    const s = state({ turn: 1, currentTrick: [{ seat: 0, card: c('7h') }], hands: [[c('9c')], [c('2h'), c('As')], [c('3d')]] });
    expect(() => playCard(s, 2, c('3d'), rules)).toThrow("isn't your turn");
    expect(() => playCard(s, 1, c('Kd'), rules)).toThrow("don't have that card");
    expect(() => playCard(s, 1, c('2h', 1), rules)).toThrow("don't have that card");
    expect(() => playCard(s, 1, c('As'), rules)).toThrow('follow suit (hearts)');
    expect(() => playCard({ ...s, phase: 'bidding' }, 1, c('2h'), rules)).toThrow('Bidding is still going');
    expect(() => playCard({ ...s, phase: 'done' }, 1, c('2h'), rules)).toThrow('round is over');
    const lead = state({ hands: [[c('As'), c('3h')], [], []] });
    expect(() => playCard(lead, 0, c('As'), rules)).toThrow("Trump can't be led");
    expect(new IllegalMove('x')).toBeInstanceOf(Error);
  });

  it('plays a full trick: winner leads next and trump becomes broken', () => {
    let s = state({ hands: [[c('7h'), c('2c')], [c('9h'), c('3c')], [c('4s'), c('5c')]] });
    s = playCard(s, 0, c('7h'), rules);
    s = playCard(s, 1, c('9h'), rules);
    expect(s.turn).toBe(2);
    s = playCard(s, 2, c('4s'), rules); // can't follow hearts: trumps
    expect(s).toMatchObject({ leader: 2, turn: 2, tricksWon: [0, 0, 1], trumpBroken: true, currentTrick: [], phase: 'playing' });
    expect(s.tricks[0]).toMatchObject({ winner: 2, leader: 0, ledSuit: 'hearts' });
    s = playCard(s, 2, c('5c'), rules);
    s = playCard(s, 0, c('2c'), rules);
    s = playCard(s, 1, c('3c'), rules);
    expect(s).toMatchObject({ phase: 'done', tricksWon: [0, 0, 2], deadTricks: 0 });
  });

  it('a dead trick is led again by the player who led it, and its trump still breaks trump', () => {
    let s = state({ turn: 1, leader: 1, hands: [[c('7h', 1), c('Kd')], [c('7h'), c('Qd')], [c('3s'), c('2d')]] });
    s = playCard(s, 1, c('7h'), rules);
    s = playCard(s, 2, c('3s'), rules);
    // Seat 0 cancels the 7♥; the 3♠ (trump) survives and wins — not dead.
    s = playCard(s, 0, c('7h', 1), rules);
    expect(s.tricks[0]!.winner).toBe(2);

    let d = state({ turn: 1, leader: 1, trumpBroken: false, hands: [[c('3s', 1), c('Kd')], [c('7h'), c('Qd')], [c('3s'), c('2d')]] });
    d = playCard(d, 1, c('7h'), rules);
    d = playCard(d, 2, c('3s'), rules);
    d = playCard(d, 0, c('3s', 1), rules);
    // 7♥ survives alone → seat 1 wins. Cancelled trumps still broke trump.
    expect(d.tricks[0]!.winner).toBe(1);
    expect(d.trumpBroken).toBe(true);

    let dead = state({ playerCount: 2, turn: 1, leader: 1, bids: [0, 1], tricksWon: [0, 0], hands: [[c('Qs', 1), c('2d')], [c('Qs'), c('3d')]], trumpBroken: true });
    dead = playCard(dead, 1, c('Qs'), rules);
    dead = playCard(dead, 0, c('Qs', 1), rules);
    expect(dead).toMatchObject({ deadTricks: 1, leader: 1, turn: 1, tricksWon: [0, 0] });
    expect(dead.tricks[0]!.winner).toBeNull();
  });

  it('a no-trump round never breaks trump', () => {
    let s = state({ trump: null, trumpCard: null, hands: [[c('7h')], [c('9s')], [c('2c')]], handSize: 1 });
    s = playCard(playCard(playCard(s, 0, c('7h'), rules), 1, c('9s'), rules), 2, c('2c'), rules);
    expect(s).toMatchObject({ trumpBroken: false, tricksWon: [1, 0, 0], phase: 'done' });
  });
});

describe('bots', () => {
  it('bid a sensible number and respect the hook rule', () => {
    const s = state({ phase: 'bidding', turn: 2, bids: [1, 0, null], handSize: 2, hands: [[], [], [c('As'), c('Ks')]] });
    expect(botBid(s, 2, rules)).toBe(2);
    expect(botBid({ ...s, hands: [[], [], [c('2h'), c('3d')]] }, 2, rules)).toBe(0);
    const hook = { ...HOUSE_RULES, hookRule: true };
    const forced = botBid({ ...s, bids: [0, 0, null] }, 2, hook);
    expect(forced).not.toBe(2);
    expect(botBid({ ...s, bids: [1, 1, null], hands: [[], [], [c('2h'), c('3d')]] }, 2, hook)).toBe(1);
  });

  it('try to win when they need tricks and to lose when they do not', () => {
    const lead = state({ hands: [[c('2h'), c('Ah')], [], []], bids: [1, 0, 0] });
    expect(cardId(botPlay(lead, 0, rules))).toBe('14h0');
    expect(cardId(botPlay({ ...lead, bids: [0, 0, 0] }, 0, rules))).toBe('2h0');

    const follow = state({ turn: 1, currentTrick: [{ seat: 0, card: c('9h') }], hands: [[], [c('2h'), c('Jh'), c('Ah')], []], bids: [0, 1, 0] });
    expect(cardId(botPlay(follow, 1, rules))).toBe('11h0'); // cheapest winner
    expect(cardId(botPlay({ ...follow, bids: [0, 0, 0] }, 1, rules))).toBe('2h0'); // highest loser
    const cantWin = { ...follow, currentTrick: [{ seat: 0, card: c('Kh') }], hands: [[], [c('2h'), c('Jh')], []] };
    expect(cardId(botPlay(cantWin, 1, rules))).toBe('2h0');
    const allWin = { ...follow, currentTrick: [{ seat: 0, card: c('2h') }], hands: [[], [c('5h'), c('Jh')], []], bids: [0, 0, 0] };
    expect(cardId(botPlay(allWin, 1, rules))).toBe('5h0');
    expect(() => botPlay({ ...follow, turn: 0 }, 1, rules)).toThrow();
  });
});

describe('simulation: bot-only rounds', () => {
  it('every rule holds over thousands of random rounds', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 10 }),
        fc.integer({ min: 1, max: 10 }),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        fc.boolean(),
        (players, handSize, dealerSeed, seed, hookRule, mustBreak) => {
          const r: HouseRules = { ...HOUSE_RULES, hookRule, trumpMustBeBroken: mustBreak };
          const dealer = dealerSeed % players;
          let s = dealHand(players, handSize, dealer, 2, seededRandom(seed));
          const dealt = s.hands.flat().map(cardId).sort();
          while (s.phase === 'bidding') s = placeBid(s, s.turn, botBid(s, s.turn, r), r);
          if (hookRule) expect(s.bids.reduce<number>((a, b) => a + (b ?? 0), 0)).not.toBe(handSize);
          const played: string[] = [];
          while (s.phase === 'playing') {
            const seat = s.turn;
            const card = botPlay(s, seat, r);
            expect(legalPlays(s, seat, r).some((x) => sameCard(x, card))).toBe(true);
            if (s.currentTrick.length === 0 && card.suit === s.trump && mustBreak && !s.trumpBroken) {
              expect(s.hands[seat]!.every((x) => x.suit === s.trump)).toBe(true);
            }
            played.push(cardId(card));
            s = playCard(s, seat, card, r);
          }
          expect(played.sort()).toEqual(dealt);
          expect(s.tricks).toHaveLength(handSize);
          expect(s.tricksWon.reduce((a, b) => a + b, 0) + s.deadTricks).toBe(handSize);
          expect(s.hands.every((h) => h.length === 0)).toBe(true);
          s.tricks.forEach((t) => expect(t.plays).toHaveLength(players));
        },
      ),
      { numRuns: 2000 },
    );
  });
});
