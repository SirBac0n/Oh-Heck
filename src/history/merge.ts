import type { PlayerProfile, SyncFields } from './types';

/**
 * The merge rule shared by backup import and (later) cloud sync:
 * higher version wins; on equal versions the later update wins; on a full tie keep `current`.
 */
export function pickNewer<T extends SyncFields>(current: T, incoming: T): T {
  if (incoming.version !== current.version) return incoming.version > current.version ? incoming : current;
  return incoming.updatedAt > current.updatedAt ? incoming : current;
}

export interface MergeResult<T> {
  merged: T[];
  /** Incoming records that won and must be written locally. */
  accepted: T[];
}

export function mergeById<T extends SyncFields>(current: T[], incoming: T[]): MergeResult<T> {
  const byId = new Map(current.map((r) => [r.id, r]));
  const accepted: T[] = [];
  for (const rec of incoming) {
    const existing = byId.get(rec.id);
    const winner = existing ? pickNewer(existing, rec) : rec;
    if (winner !== existing) {
      byId.set(rec.id, winner);
      accepted.push(winner);
    }
  }
  return { merged: [...byId.values()], accepted };
}

/** A changed copy of a record, ready to save (and later to sync). */
export function touch<T extends SyncFields>(rec: T, changes: Partial<T>, now: number = Date.now()): T {
  return { ...rec, ...changes, version: rec.version + 1, updatedAt: now };
}

/**
 * Follow `mergedInto` links to the profile that now represents this player.
 * Returns the id itself when it is unknown; stops safely on a cycle.
 */
export function resolvePlayerId(id: string, players: Map<string, PlayerProfile>): string {
  let current = id;
  const seen = new Set<string>();
  for (;;) {
    const target = players.get(current)?.mergedInto;
    if (!target || seen.has(target)) return current;
    seen.add(current);
    current = target;
  }
}
