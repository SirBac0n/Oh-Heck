import { standings, winners, type Game } from '../engine';
import { resolvePlayerId } from '../history/merge';
import type { GameRecord, PlayerProfile } from '../history/types';

export interface HandSizeStat {
  handSize: number;
  rounds: number;
  made: number;
}

export interface RecentGame {
  gameId: string;
  playedAt: number;
  score: number;
  rank: number;
  playerCount: number;
  won: boolean;
  endedEarly: boolean;
}

export interface PlayerStats {
  playerId: string;
  name: string;
  /** Games played to the end (games ended early don't count for wins or scores). */
  games: number;
  wins: number;
  /** Wins tied with someone else. Counted separately from outright wins. */
  sharedWins: number;
  /** (wins + shared wins) / games, or null with no games. */
  winRate: number | null;
  averageScore: number | null;
  bestScore: number | null;
  worstScore: number | null;
  /** Rounds bid, including rounds from games ended early. */
  rounds: number;
  exactBids: number;
  exactRate: number | null;
  /** Missed by taking fewer tricks than bid. */
  missedUnder: number;
  /** Missed by taking more tricks than bid. */
  missedOver: number;
  zeroBids: number;
  zeroBidsMade: number;
  /** Average bid as a share of cards dealt (0 = always bids 0, 1 = always bids every trick). */
  aggression: number | null;
  longestStreak: number;
  currentStreak: number;
  byHandSize: HandSizeStat[];
  /** Newest first. */
  recent: RecentGame[];
}

const RECENT_LIMIT = 10;

function emptyStats(player: PlayerProfile): PlayerStats {
  return {
    playerId: player.id,
    name: player.name,
    games: 0,
    wins: 0,
    sharedWins: 0,
    winRate: null,
    averageScore: null,
    bestScore: null,
    worstScore: null,
    rounds: 0,
    exactBids: 0,
    exactRate: null,
    missedUnder: 0,
    missedOver: 0,
    zeroBids: 0,
    zeroBidsMade: 0,
    aggression: null,
    longestStreak: 0,
    currentStreak: 0,
    byHandSize: [],
    recent: [],
  };
}

/** Live (not deleted) games, oldest first. */
export function liveGames(records: GameRecord[]): GameRecord[] {
  return records.filter((r) => r.deletedAt === null).sort((a, b) => a.playedAt - b.playedAt);
}

/** Seats in this game that belong to the given player (after following merges). */
function seatsFor(game: Game, playerId: string, players: Map<string, PlayerProfile>): number[] {
  return (game.playerIds ?? [])
    .map((id, seat) => (id !== null && resolvePlayerId(id, players) === playerId ? seat : -1))
    .filter((seat) => seat >= 0);
}

export function playerStats(records: GameRecord[], player: PlayerProfile, allPlayers: PlayerProfile[]): PlayerStats {
  const players = new Map(allPlayers.map((p) => [p.id, p]));
  const stats = emptyStats(player);
  const byHand = new Map<number, HandSizeStat>();
  const scores: number[] = [];
  let bidTotal = 0;
  let cardTotal = 0;
  let streak = 0;

  for (const record of liveGames(records)) {
    const { game } = record;
    const seats = seatsFor(game, player.id, players);
    if (seats.length === 0) continue;
    const table = standings(game);
    const champs = winners(game);

    for (const seat of seats) {
      for (const round of game.rounds) {
        if (round.phase !== 'complete') continue;
        const bid = round.bids[seat] as number;
        const took = round.tricks[seat] as number;
        const made = bid === took;
        stats.rounds += 1;
        bidTotal += bid;
        cardTotal += round.handSize;
        if (made) stats.exactBids += 1;
        else if (took < bid) stats.missedUnder += 1;
        else stats.missedOver += 1;
        if (bid === 0) {
          stats.zeroBids += 1;
          if (made) stats.zeroBidsMade += 1;
        }
        const h = byHand.get(round.handSize) ?? { handSize: round.handSize, rounds: 0, made: 0 };
        h.rounds += 1;
        if (made) h.made += 1;
        byHand.set(round.handSize, h);
        streak = made ? streak + 1 : 0;
        stats.longestStreak = Math.max(stats.longestStreak, streak);
      }

      const row = table.find((s) => s.player === seat)!;
      const won = champs.includes(seat);
      stats.recent.push({
        gameId: record.id,
        playedAt: record.playedAt,
        score: row.total,
        rank: row.rank,
        playerCount: game.players.length,
        won,
        endedEarly: record.endedEarly,
      });
      if (record.endedEarly) continue;
      stats.games += 1;
      scores.push(row.total);
      if (won) {
        if (champs.length > 1) stats.sharedWins += 1;
        else stats.wins += 1;
      }
    }
  }

  stats.currentStreak = streak;
  stats.byHandSize = [...byHand.values()].sort((a, b) => b.handSize - a.handSize);
  stats.recent = stats.recent.reverse().slice(0, RECENT_LIMIT);
  if (stats.games > 0) {
    stats.winRate = (stats.wins + stats.sharedWins) / stats.games;
    stats.averageScore = scores.reduce((a, b) => a + b, 0) / scores.length;
    stats.bestScore = Math.max(...scores);
    stats.worstScore = Math.min(...scores);
  }
  if (stats.rounds > 0) {
    stats.exactRate = stats.exactBids / stats.rounds;
    stats.aggression = bidTotal / cardTotal;
  }
  return stats;
}

/** Stats for every active player who has played, best first. */
export function leaderboard(records: GameRecord[], allPlayers: PlayerProfile[]): PlayerStats[] {
  return allPlayers
    .filter((p) => p.deletedAt === null && p.mergedInto === null)
    .map((p) => playerStats(records, p, allPlayers))
    .filter((s) => s.rounds > 0)
    .sort(
      (a, b) =>
        b.wins + b.sharedWins - (a.wins + a.sharedWins) ||
        (b.winRate ?? 0) - (a.winRate ?? 0) ||
        (b.averageScore ?? 0) - (a.averageScore ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

export function percent(rate: number | null): string {
  return rate === null ? '–' : `${Math.round(rate * 100)}%`;
}
