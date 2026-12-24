import { describe, expect, it } from 'vitest';
import type { Card } from './deck';
import { aroundTable, bidStatus, bidTotals, describeTotal, playOrder, tablePolygon, trickMarks, tricksPlayed } from './view';

const c = (rank: number, suit: Card['suit'], copy = 0): Card => ({ rank, suit, copy }) as Card;

describe('bid status wording', () => {
  it('says where each player stands, in words', () => {
    expect(bidStatus(null, 0, 5, true)).toEqual({ text: 'Bidding…', tone: 'pending' });
    expect(bidStatus(null, 0, 5)).toEqual({ text: 'Yet to bid', tone: 'neutral' });
    expect(bidStatus(3, 1, 4)).toEqual({ text: 'Bid 3 · Won 1 · needs 2', tone: 'neutral' });
    expect(bidStatus(2, 2, 3)).toEqual({ text: 'Bid 2 · Won 2 · on bid ✓', tone: 'good' });
    expect(bidStatus(0, 1, 3)).toEqual({ text: 'Bid 0 · Won 1 · over by 1 ✗', tone: 'bad' });
    expect(bidStatus(3, 0, 2)).toEqual({ text: "Bid 3 · Won 0 · can't make it ✗", tone: 'bad' });
  });

  it('counts tricks and totals bids', () => {
    expect(tricksPlayed([1, 0, 2], 1)).toBe(4);
    expect(bidTotals([1, null, 2])).toEqual({ total: 3, complete: false });
    expect(bidTotals([1, 0, 2])).toEqual({ total: 3, complete: true });
    expect(describeTotal(7, 6)).toBe('overbid by 1');
    expect(describeTotal(4, 6)).toBe('underbid by 2');
    expect(describeTotal(6, 6)).toMatch(/^even/);
  });
});

describe('seats and tricks on screen', () => {
  it('orders seats from whoever goes first', () => {
    expect(playOrder(3, 5)).toEqual([3, 4, 0, 1, 2]);
  });

  it('marks cancelled cards and the current winner, for a trick in progress or finished', () => {
    const plays = [
      { seat: 0, card: c(13, 'spades', 0) },
      { seat: 1, card: c(12, 'spades') },
      { seat: 2, card: c(13, 'spades', 1) },
    ];
    expect(trickMarks(plays, 'hearts', null)).toEqual({ cancelled: [true, false, true], winner: 1 });
    expect(trickMarks([], 'hearts', null).winner).toBeNull();
    const finished = { plays, leader: 0, ledSuit: 'spades' as const, cancelled: [true, false, true], winner: 1 };
    expect(trickMarks(plays, 'hearts', finished)).toEqual({ cancelled: [true, false, true], winner: 1 });
  });

  it('puts you at the bottom and the next player to your left', () => {
    expect(aroundTable(0, 4, 40, 40)).toEqual({ x: 50, y: 90 });
    expect(aroundTable(1, 4, 40, 40)).toEqual({ x: 10, y: 50 });
    expect(aroundTable(2, 4, 40, 40)).toEqual({ x: 50, y: 10 });
    expect(tablePolygon(4, 40, 40).split(' ')).toHaveLength(4);
  });
});
