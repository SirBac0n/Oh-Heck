import type { Game } from '../engine';

/**
 * Fields every synced record carries. They exist from the start (before any cloud sync) so
 * syncing later needs no data migration.
 */
export interface SyncFields {
  id: string;
  /** Bumped on every change; the merge rule keeps the higher version. */
  version: number;
  updatedAt: number;
  /** Soft delete ("tombstone") so deletions can sync to other devices. */
  deletedAt: number | null;
}

export interface Group extends SyncFields {
  name: string;
  createdAt: number;
}

export interface PlayerProfile extends SyncFields {
  groupId: string;
  name: string;
  emoji: string | null;
  /** Set when this profile was merged into another (duplicates); stats follow the link. */
  mergedInto: string | null;
  /** Signed-in user who claimed this player (later phases). */
  userId: string | null;
  createdAt: number;
}

export interface GameRecord extends SyncFields {
  groupId: string;
  game: Game;
  playedAt: number;
  /** Ended before the last round: counts for bidding stats, not for wins or scores. */
  endedEarly: boolean;
  /** Signed-in user who recorded it (later phases). */
  recordedBy: string | null;
  createdAt: number;
}

// Kept from the app's old name so backups made before the rename can still be restored.
export const BACKUP_APP = 'oh-heck-companion';
export const BACKUP_SCHEMA = 1;

export interface Backup {
  app: typeof BACKUP_APP;
  schema: number;
  exportedAt: number;
  groups: Group[];
  players: PlayerProfile[];
  games: GameRecord[];
}
