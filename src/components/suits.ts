import type { Suit } from '../engine';

export const SUITS: Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

export const SUIT_SYMBOL: Record<Suit, string> = {
  spades: '♠\uFE0E',
  hearts: '♥\uFE0E',
  diamonds: '♦\uFE0E',
  clubs: '♣\uFE0E',
  none: 'NT',
};

export const SUIT_NAME: Record<Suit, string> = {
  spades: 'Spades',
  hearts: 'Hearts',
  diamonds: 'Diamonds',
  clubs: 'Clubs',
  none: 'No trump',
};

export function suitColorClass(suit: Suit | null): string {
  if (suit === 'hearts' || suit === 'diamonds') return 'suit-red';
  if (suit === 'none') return 'suit-none';
  return 'suit-dark';
}
