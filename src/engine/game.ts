import { newId } from './id';
import { createRounds } from './round';
import type { Game, HouseRules } from './types';

export function createGame(
  players: string[],
  firstDealer: number,
  rules: HouseRules,
  now: number = Date.now(),
  id: string = newId(),
  playerIds?: (string | null)[],
): Game {
  return {
    id,
    players: players.map((p) => p.trim()),
    playerIds: playerIds ?? players.map(() => null),
    firstDealer,
    rules: { ...rules },
    rounds: createRounds(players.length, firstDealer, rules),
    currentRound: 0,
    status: 'playing',
    startedAt: now,
    finishedAt: null,
  };
}
