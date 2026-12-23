import type { HouseRules } from './types';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 10;
export const CARDS_PER_DECK = 52;

export const HOUSE_RULES: HouseRules = {
  decks: 2,
  maxHandSize: 10,
  sequence: 'down',
  exactBonus: 10,
  pointsPerTrick: 1,
  missScoring: 'zero',
  missPenaltyPerTrick: 10,
  hookRule: false,
  trumpMustBeBroken: true,
};

export const PRESETS: Record<string, { label: string; rules: HouseRules }> = {
  house: { label: 'House rules (default)', rules: HOUSE_RULES },
  standard: {
    label: 'Standard (1 deck, hook rule)',
    rules: { ...HOUSE_RULES, decks: 1, maxHandSize: 7, sequence: 'down-up', hookRule: true },
  },
  hardPenalty: {
    label: 'Hard penalty (−10 per trick off)',
    rules: { ...HOUSE_RULES, missScoring: 'minus-per-trick', missPenaltyPerTrick: 10 },
  },
};

/** Largest hand that can be dealt to every player from the decks in play. */
export function maxAllowedHandSize(decks: number, playerCount: number): number {
  return Math.floor((CARDS_PER_DECK * decks) / playerCount);
}

/** Whether a card is left over after the deal to turn up for trump. */
export function trumpCardAvailable(handSize: number, playerCount: number, decks: number): boolean {
  return handSize * playerCount < CARDS_PER_DECK * decks;
}

export function validateSetup(
  players: string[],
  rules: HouseRules,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const names = players.map((p) => p.trim());
  if (names.length < MIN_PLAYERS || names.length > MAX_PLAYERS) {
    errors.push(`Oh Heck needs ${MIN_PLAYERS}–${MAX_PLAYERS} players.`);
  }
  if (names.some((n) => n === '')) {
    errors.push('Every player needs a name.');
  }
  const lower = names.map((n) => n.toLowerCase()).filter((n) => n !== '');
  if (new Set(lower).size !== lower.length) {
    errors.push('Player names must be different.');
  }
  if (!Number.isInteger(rules.maxHandSize) || rules.maxHandSize < 1) {
    errors.push('Starting hand size must be at least 1.');
  } else if (names.length > 0) {
    const max = maxAllowedHandSize(rules.decks, names.length);
    if (rules.maxHandSize > max) {
      errors.push(
        `With ${names.length} players and ${rules.decks} deck${rules.decks > 1 ? 's' : ''}, the largest hand is ${max} cards.`,
      );
    }
  }
  return { ok: errors.length === 0, errors };
}
