import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Game } from '../engine';
import type { HistoryRepository } from './repository';
import * as service from './service';
import type { Backup, GameRecord, Group, PlayerProfile } from './types';

export interface HistoryApi {
  ready: boolean;
  group: Group | null;
  /** Every player of the group, including merged and deleted ones. */
  players: PlayerProfile[];
  /** Every game of the group, including deleted ones. */
  games: GameRecord[];
  recordGame(game: Game): Promise<void>;
  unrecordGame(gameId: string): Promise<void>;
  deleteGame(record: GameRecord): Promise<void>;
  savePlayers(players: PlayerProfile[]): Promise<void>;
  /**
   * Profile id for each seat of a new game: saved players are matched by name, new names
   * become saved players, and guests get null.
   */
  resolvePlayers(names: string[], guests: boolean[]): Promise<(string | null)[]>;
  exportBackup(): Promise<Backup>;
  importBackup(backup: Backup): Promise<service.ImportResult>;
}

const HistoryContext = createContext<HistoryApi | null>(null);

export function HistoryProvider({ repository, children }: { repository: HistoryRepository; children: ReactNode }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [games, setGames] = useState<GameRecord[]>([]);

  const reload = useCallback(
    async (g: Group) => {
      const [p, gm] = await Promise.all([repository.getPlayers(g.id), repository.getGames(g.id)]);
      setPlayers(p);
      setGames(gm);
    },
    [repository],
  );

  useEffect(() => {
    let cancelled = false;
    void service.ensureDefaultGroup(repository).then(async (g) => {
      if (cancelled) return;
      await reload(g);
      if (!cancelled) setGroup(g);
    });
    return () => {
      cancelled = true;
    };
  }, [repository, reload]);

  const api = useMemo<HistoryApi>(() => {
    /** Run a change against the current group, then reload from storage. */
    const withGroup = async <T,>(fn: (g: Group) => Promise<T>): Promise<T> => {
      const g = group ?? (await service.ensureDefaultGroup(repository));
      const result = await fn(g);
      await reload(g);
      return result;
    };
    return {
      ready: group !== null,
      group,
      players,
      games,
      recordGame: (game) => withGroup((g) => service.recordGame(repository, g.id, game)).then(() => undefined),
      unrecordGame: (id) => withGroup((g) => service.unrecordGame(repository, g.id, id)),
      deleteGame: (record) => withGroup(() => service.deleteGame(repository, record)),
      savePlayers: (list) => withGroup(() => service.savePlayers(repository, list)),
      resolvePlayers: (names, guests) =>
        withGroup(async (g) => {
          const { ids, created } = service.resolveSeats(await repository.getPlayers(g.id), names, guests, g.id);
          await service.savePlayers(repository, created);
          return ids;
        }),
      exportBackup: () => service.exportBackup(repository),
      importBackup: (backup) => withGroup((g) => service.importBackup(repository, backup, g.id)),
    };
  }, [group, players, games, repository, reload]);

  return <HistoryContext.Provider value={api}>{children}</HistoryContext.Provider>;
}

export function useHistory(): HistoryApi {
  const api = useContext(HistoryContext);
  if (!api) throw new Error('useHistory must be used inside <HistoryProvider>.');
  return api;
}
