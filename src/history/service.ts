import { newId, type Game } from '../engine';
import { mergeById, touch } from './merge';
import type { HistoryRepository } from './repository';
import { BACKUP_APP, BACKUP_SCHEMA, type Backup, type GameRecord, type Group, type PlayerProfile } from './types';

export const DEFAULT_GROUP_NAME = 'Family';

/** The device's current group: the first active one, created on first use. */
export async function ensureDefaultGroup(repo: HistoryRepository, now: number = Date.now()): Promise<Group> {
  const existing = (await repo.getGroups()).filter((g) => g.deletedAt === null).sort((a, b) => a.createdAt - b.createdAt)[0];
  if (existing) return existing;
  const group: Group = { id: newId(), name: DEFAULT_GROUP_NAME, createdAt: now, updatedAt: now, version: 1, deletedAt: null };
  await repo.putGroups([group]);
  return group;
}

export function newPlayer(groupId: string, name: string, now: number = Date.now()): PlayerProfile {
  return {
    id: newId(),
    groupId,
    name: name.trim(),
    emoji: null,
    mergedInto: null,
    userId: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
  };
}

/** Players that can be picked for a new game: not deleted and not merged away. */
export function activePlayers(players: PlayerProfile[]): PlayerProfile[] {
  return players
    .filter((p) => p.deletedAt === null && p.mergedInto === null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function findPlayerByName(players: PlayerProfile[], name: string): PlayerProfile | undefined {
  const key = name.trim().toLowerCase();
  return activePlayers(players).find((p) => p.name.toLowerCase() === key);
}

/**
 * Give every seat a profile id. Seats already linked (or explicitly guests, null) are kept;
 * games saved before profiles existed (no `playerIds`) are matched by name, creating
 * profiles for names not seen before.
 */
export function linkGamePlayers(
  game: Game,
  players: PlayerProfile[],
  groupId: string,
  now: number = Date.now(),
): { game: Game; created: PlayerProfile[] } {
  if (game.playerIds) return { game, created: [] };
  const { ids, created } = resolveSeats(players, game.players, game.players.map(() => false), groupId, now);
  return { game: { ...game, playerIds: ids }, created };
}

/** Profile ids for the seats of a new game, creating profiles for new names (guests get null). */
export function resolveSeats(
  players: PlayerProfile[],
  names: string[],
  guests: boolean[],
  groupId: string,
  now: number = Date.now(),
): { ids: (string | null)[]; created: PlayerProfile[] } {
  const known = [...players];
  const created: PlayerProfile[] = [];
  const ids = names.map((name, i) => {
    if (guests[i]) return null;
    const found = findPlayerByName(known, name);
    if (found) return found.id;
    const p = newPlayer(groupId, name, now);
    created.push(p);
    known.push(p);
    return p.id;
  });
  return { ids, created };
}

export function isEndedEarly(game: Game): boolean {
  return game.rounds.some((r) => r.phase !== 'complete');
}

/** Save a finished game to history (insert, or update the existing record for that game). */
export async function recordGame(
  repo: HistoryRepository,
  groupId: string,
  game: Game,
  now: number = Date.now(),
): Promise<GameRecord> {
  const players = await repo.getPlayers(groupId);
  const linked = linkGamePlayers(game, players, groupId, now);
  if (linked.created.length > 0) await repo.putPlayers(linked.created);

  const existing = (await repo.getGames(groupId)).find((r) => r.id === game.id);
  // Nothing changed (e.g. the app reloaded on a finished game): keep the version as it is.
  if (existing && existing.deletedAt === null && JSON.stringify(existing.game) === JSON.stringify(linked.game)) {
    return existing;
  }
  const fields = {
    game: linked.game,
    playedAt: game.startedAt,
    endedEarly: isEndedEarly(game),
    deletedAt: null,
  };
  const record: GameRecord = existing
    ? touch(existing, fields, now)
    : { id: game.id, groupId, recordedBy: null, createdAt: now, updatedAt: now, version: 1, ...fields };
  await repo.putGames([record]);
  return record;
}

/** Remove a game from history (soft delete, so the deletion can sync later). */
export async function deleteGame(repo: HistoryRepository, record: GameRecord, now: number = Date.now()): Promise<void> {
  if (record.deletedAt !== null) return;
  await repo.putGames([touch(record, { deletedAt: now }, now)]);
}

/** Take a game back out of history if it was recorded (e.g. "undo" reopened the last round). */
export async function unrecordGame(
  repo: HistoryRepository,
  groupId: string,
  gameId: string,
  now: number = Date.now(),
): Promise<void> {
  const existing = (await repo.getGames(groupId)).find((r) => r.id === gameId);
  if (existing) await deleteGame(repo, existing, now);
}

export async function savePlayers(repo: HistoryRepository, players: PlayerProfile[]): Promise<void> {
  if (players.length > 0) await repo.putPlayers(players);
}

export function renamePlayer(player: PlayerProfile, name: string, now: number = Date.now()): PlayerProfile {
  return touch(player, { name: name.trim() }, now);
}

/** Merge a duplicate into the player that should keep the history. */
export function mergePlayer(duplicate: PlayerProfile, keep: PlayerProfile, now: number = Date.now()): PlayerProfile {
  if (duplicate.id === keep.id) throw new Error("A player can't be merged into themselves.");
  return touch(duplicate, { mergedInto: keep.id }, now);
}

export async function exportBackup(repo: HistoryRepository, now: number = Date.now()): Promise<Backup> {
  const groups = await repo.getGroups();
  const players = (await Promise.all(groups.map((g) => repo.getPlayers(g.id)))).flat();
  const games = (await Promise.all(groups.map((g) => repo.getGames(g.id)))).flat();
  return { app: BACKUP_APP, schema: BACKUP_SCHEMA, exportedAt: now, groups, players, games };
}

export function backupFileName(now: number = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `oh-heck-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
}

export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a valid backup (it isn't JSON).");
  }
  const b = data as Partial<Backup>;
  if (!b || b.app !== BACKUP_APP || !Array.isArray(b.groups) || !Array.isArray(b.players) || !Array.isArray(b.games)) {
    throw new Error("That file isn't an Oh Heck Companion backup.");
  }
  if (typeof b.schema !== 'number' || b.schema > BACKUP_SCHEMA) {
    throw new Error('This backup was made by a newer version of the app. Update the app and try again.');
  }
  return b as Backup;
}

export interface ImportResult {
  players: number;
  games: number;
}

/**
 * Merge a backup into this device's group using the shared merge rule (newer versions win),
 * so importing the same backup twice changes nothing and nothing newer is overwritten.
 * Until a group switcher exists, everything in the backup goes into the current group.
 */
export async function importBackup(repo: HistoryRepository, backup: Backup, groupId: string): Promise<ImportResult> {
  const rehome = <T extends { groupId: string }>(r: T): T => ({ ...r, groupId });
  const players = mergeById(await repo.getPlayers(groupId), backup.players.map(rehome)).accepted;
  const games = mergeById(await repo.getGames(groupId), backup.games.map(rehome)).accepted;
  await repo.putPlayers(players);
  await repo.putGames(games);
  return { players: players.length, games: games.length };
}
