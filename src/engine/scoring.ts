import type { Game, HouseRules, Round, Standing } from './types';

export function madeBid(bid: number, tricks: number): boolean {
  return bid === tricks;
}

export function scoreHand(bid: number, tricks: number, rules: HouseRules): number {
  if (madeBid(bid, tricks)) {
    return rules.exactBonus + rules.pointsPerTrick * tricks;
  }
  const off = Math.abs(bid - tricks);
  switch (rules.missScoring) {
    case 'zero':
      return 0;
    case 'minus-difference':
      return -off;
    case 'minus-per-trick':
      return -rules.missPenaltyPerTrick * off;
  }
}

/** Points for each seat in a completed round (bids and tricks are all entered). */
export function scoreRound(round: Round, rules: HouseRules): number[] {
  return round.bids.map((bid, seat) => scoreHand(bid as number, round.tricks[seat] as number, rules));
}

function madeInRound(round: Round, seat: number): boolean {
  return round.bids[seat] === round.tricks[seat];
}

export function completedRounds(game: Game): Round[] {
  return game.rounds.filter((r) => r.phase === 'complete');
}

export interface RoundScoreRow {
  round: Round;
  points: number[];
  /** Running total for each seat after this round. */
  totals: number[];
}

/** Score rows for every completed round, with running totals. */
export function scoreSheet(game: Game): RoundScoreRow[] {
  let running = game.players.map(() => 0);
  return completedRounds(game).map((round) => {
    const points = scoreRound(round, game.rules);
    running = running.map((total, seat) => total + (points[seat] as number));
    return { round, points, totals: running };
  });
}

export function totals(game: Game): number[] {
  const sheet = scoreSheet(game);
  return sheet.at(-1)?.totals ?? game.players.map(() => 0);
}

/** Standings sorted best-first, with shared ranks (1, 1, 3). */
export function standings(game: Game): Standing[] {
  const t = totals(game);
  const done = completedRounds(game);
  const rows = game.players.map((name, player) => ({
    player,
    name,
    total: t[player] as number,
    rank: 0,
    exactBids: done.filter((r) => madeInRound(r, player)).length,
    roundsPlayed: done.length,
  }));
  rows.sort((a, b) => b.total - a.total || a.player - b.player);
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.rank = prev && prev.total === row.total ? prev.rank : i + 1;
  });
  return rows;
}

/** Seats currently in the lead (several when tied). Empty before any round is scored. */
export function leaders(game: Game): number[] {
  if (completedRounds(game).length === 0) return [];
  return standings(game)
    .filter((s) => s.rank === 1)
    .map((s) => s.player);
}

/** Winners (ties share the win). Empty until the game is finished. */
export function winners(game: Game): number[] {
  if (game.status !== 'finished') return [];
  return standings(game)
    .filter((s) => s.rank === 1)
    .map((s) => s.player);
}

/** Lead over the next-best distinct score; 0 when tied or no rounds played. */
export function leadMargin(game: Game): number {
  const s = standings(game);
  const top = s[0];
  const next = s.find((row) => row.rank !== 1);
  if (!top || !next || completedRounds(game).length === 0) return 0;
  return leaders(game).length > 1 ? 0 : top.total - next.total;
}

/** Highest possible score for a game played with these rules. */
export function perfectScore(handSizes: number[], rules: HouseRules): number {
  return handSizes.reduce((acc, h) => acc + rules.exactBonus + rules.pointsPerTrick * h, 0);
}
