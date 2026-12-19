import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createGame, HOUSE_RULES, type Game } from '../engine';
import { mergeById, pickNewer, resolvePlayerId, touch } from './merge';
import { createRepository, IndexedDbRepository, MemoryRepository, type HistoryRepository } from './repository';
import {
  activePlayers,
  backupFileName,
  deleteGame,
  ensureDefaultGroup,
  exportBackup,
  findPlayerByName,
  importBackup,
  isEndedEarly,
  linkGamePlayers,
  mergePlayer,
  newPlayer,
  parseBackup,
  recordGame,
  renamePlayer,
  savePlayers,
  unrecordGame,
} from './service';
import type { PlayerProfile, SyncFields } from './types';

const rec = (id: string, version: number, updatedAt: number, extra = {}): SyncFields & { v?: string } => ({
  id,
  version,
  updatedAt,
  deletedAt: null,
  ...extra,
});

function finishedGame(names = ['Seth', 'Mom', 'Dad'], playerIds?: (string | null)[]): Game {
  const g = createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 1 }, 100, undefined, playerIds);
  return {
    ...g,
    playerIds: playerIds ?? (undefined as unknown as Game['playerIds']),
    status: 'finished',
    finishedAt: 200,
    rounds: [{ ...g.rounds[0]!, trump: 'hearts', bids: [1, 0, 0], tricks: [1, 0, 0], phase: 'complete' }],
  };
}

describe('merge rule', () => {
  it('higher version wins, then later update, then keeps current', () => {
    const a = rec('x', 2, 10);
    expect(pickNewer(a, rec('x', 3, 5))).toEqual(rec('x', 3, 5));
    expect(pickNewer(a, rec('x', 1, 99))).toBe(a);
    expect(pickNewer(a, rec('x', 2, 11))).toEqual(rec('x', 2, 11));
    expect(pickNewer(a, rec('x', 2, 10))).toBe(a);
  });

  it('mergeById reports only the incoming records that won', () => {
    const current = [rec('a', 1, 1), rec('b', 2, 1)];
    const { merged, accepted } = mergeById(current, [rec('a', 2, 5), rec('b', 1, 9), rec('c', 1, 1)]);
    expect(accepted.map((r) => r.id)).toEqual(['a', 'c']);
    expect(merged.map((r) => [r.id, r.version])).toEqual([
      ['a', 2],
      ['b', 2],
      ['c', 1],
    ]);
    // Importing the same data again changes nothing.
    expect(mergeById(merged, merged).accepted).toEqual([]);
  });

  it('touch bumps version and time', () => {
    expect(touch(rec('a', 4, 1), { v: 'new' }, 50)).toEqual({ ...rec('a', 5, 50), v: 'new' });
  });

  it('resolves merged players through chains and survives cycles', () => {
    const p = (id: string, mergedInto: string | null) => ({ ...newPlayer('g', id), id, mergedInto });
    const map = new Map([p('a', 'b'), p('b', 'c'), p('c', null), p('x', 'y'), p('y', 'x')].map((q) => [q.id, q]));
    expect(resolvePlayerId('a', map)).toBe('c');
    expect(resolvePlayerId('c', map)).toBe('c');
    expect(resolvePlayerId('unknown', map)).toBe('unknown');
    expect(['x', 'y']).toContain(resolvePlayerId('x', map));
  });
});

describe.each([
  ['memory', () => new MemoryRepository()],
  ['IndexedDB', () => new IndexedDbRepository(`test-${Math.random()}`)],
])('%s repository', (_, make: () => HistoryRepository) => {
  it('stores groups, players and games by group', async () => {
    const repo = make();
    const group = await ensureDefaultGroup(repo, 1);
    expect(await ensureDefaultGroup(repo, 2)).toEqual(group);
    const seth = newPlayer(group.id, ' Seth ', 5);
    const other = newPlayer('other-group', 'Zed', 5);
    await savePlayers(repo, [seth, other]);
    await savePlayers(repo, []);
    expect(await repo.getPlayers(group.id)).toEqual([{ ...seth, name: 'Seth' }]);

    const record = await recordGame(repo, group.id, finishedGame(['Seth', 'Mom', 'Dad'], [seth.id, null, null]), 300);
    expect(await repo.getGames(group.id)).toEqual([record]);
    expect(await repo.getGames('other-group')).toEqual([]);
  });

  it('returns copies, not live objects', async () => {
    const repo = make();
    const group = await ensureDefaultGroup(repo, 1);
    const p = newPlayer(group.id, 'A');
    await repo.putPlayers([p]);
    const [loaded] = await repo.getPlayers(group.id);
    loaded!.name = 'changed';
    expect((await repo.getPlayers(group.id))[0]!.name).toBe('A');
  });
});

describe('createRepository', () => {
  it('uses IndexedDB when available and memory otherwise', () => {
    expect(createRepository()).toBeInstanceOf(IndexedDbRepository);
    const original = globalThis.indexedDB;
    // @ts-expect-error -- simulate a browser without IndexedDB
    delete globalThis.indexedDB;
    try {
      expect(createRepository()).toBeInstanceOf(MemoryRepository);
    } finally {
      globalThis.indexedDB = original;
    }
  });
});

describe('players', () => {
  const g = 'group';
  const players: PlayerProfile[] = [
    newPlayer(g, 'Mom'),
    { ...newPlayer(g, 'Dad'), deletedAt: 5 },
    { ...newPlayer(g, 'Grandma'), mergedInto: 'x' },
    newPlayer(g, 'abby'),
  ];

  it('lists active players alphabetically and finds them by name', () => {
    expect(activePlayers(players).map((p) => p.name)).toEqual(['abby', 'Mom']);
    expect(findPlayerByName(players, ' MOM ')?.name).toBe('Mom');
    expect(findPlayerByName(players, 'Dad')).toBeUndefined();
  });

  it('renames and merges with a version bump', () => {
    const mom = players[0]!;
    expect(renamePlayer(mom, ' Mother ', 9)).toMatchObject({ name: 'Mother', version: 2, updatedAt: 9 });
    expect(mergePlayer(players[3]!, mom, 9)).toMatchObject({ mergedInto: mom.id, version: 2 });
    expect(() => mergePlayer(mom, mom)).toThrow("can't be merged into themselves");
  });

  it('links an old game by name, creating profiles for new names', () => {
    const legacy = finishedGame(['Mom', 'Sam', 'sam']);
    const { game, created } = linkGamePlayers(legacy, players, g, 7);
    expect(created.map((p) => p.name)).toEqual(['Sam']);
    expect(game.playerIds).toEqual([players[0]!.id, created[0]!.id, created[0]!.id]);
    // Games that already have ids (including guests) are left alone.
    const linked = finishedGame(['A', 'B', 'C'], ['a', null, 'c']);
    expect(linkGamePlayers(linked, players, g).game).toBe(linked);
  });
});

describe('recording games', () => {
  it('records once, updates on re-record, and soft-deletes', async () => {
    const repo = new MemoryRepository();
    const group = await ensureDefaultGroup(repo, 1);
    const game = finishedGame();
    const first = await recordGame(repo, group.id, game, 300);
    expect(first).toMatchObject({ id: game.id, version: 1, playedAt: 100, endedEarly: false, deletedAt: null });
    // Legacy game without ids: profiles were created for each name.
    expect((await repo.getPlayers(group.id)).map((p) => p.name).sort()).toEqual(['Dad', 'Mom', 'Seth']);

    // Recording the same game again is a no-op.
    expect(await recordGame(repo, group.id, first.game, 350)).toEqual(first);
    const edited = { ...first.game, finishedAt: 250 };
    const second = await recordGame(repo, group.id, edited, 400);
    expect(second).toMatchObject({ version: 2, updatedAt: 400, createdAt: 300 });
    expect(await repo.getGames(group.id)).toHaveLength(1);

    await unrecordGame(repo, group.id, game.id, 500);
    const [deleted] = await repo.getGames(group.id);
    expect(deleted).toMatchObject({ deletedAt: 500, version: 3 });
    await deleteGame(repo, deleted!, 600);
    expect((await repo.getGames(group.id))[0]!.version).toBe(3);
    await unrecordGame(repo, group.id, 'missing', 700);

    // Finishing again brings it back.
    expect(await recordGame(repo, group.id, second.game, 800)).toMatchObject({ deletedAt: null, version: 4 });
  });

  it('flags games ended before the last round', () => {
    const g = createGame(['A', 'B', 'C'], 0, HOUSE_RULES, 1);
    expect(isEndedEarly({ ...g, status: 'finished' })).toBe(true);
    expect(isEndedEarly(finishedGame())).toBe(false);
  });
});

describe('backup', () => {
  it('exports everything and imports into another device without duplicates', async () => {
    const tablet = new MemoryRepository();
    const group = await ensureDefaultGroup(tablet, 1);
    await recordGame(tablet, group.id, finishedGame(), 300);
    const backup = await exportBackup(tablet, 999);
    expect(backup).toMatchObject({ app: 'oh-heck-companion', schema: 1, exportedAt: 999 });
    expect(backup.players).toHaveLength(3);
    expect(backup.games).toHaveLength(1);

    const phone = new MemoryRepository();
    const phoneGroup = await ensureDefaultGroup(phone, 2);
    const parsed = parseBackup(JSON.stringify(backup));
    expect(await importBackup(phone, parsed, phoneGroup.id)).toEqual({ players: 3, games: 1 });
    expect((await phone.getGames(phoneGroup.id))[0]!.groupId).toBe(phoneGroup.id);
    expect(await importBackup(phone, parsed, phoneGroup.id)).toEqual({ players: 0, games: 0 });
  });

  it('does not overwrite newer local changes', async () => {
    const repo = new MemoryRepository();
    const group = await ensureDefaultGroup(repo, 1);
    const p = newPlayer(group.id, 'Mom', 1);
    await repo.putPlayers([renamePlayer(p, 'Mother', 2)]);
    const backup = { ...(await exportBackup(repo)), players: [p] };
    expect(await importBackup(repo, backup, group.id)).toEqual({ players: 0, games: 0 });
    expect((await repo.getPlayers(group.id))[0]!.name).toBe('Mother');
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('nope')).toThrow("isn't JSON");
    expect(() => parseBackup('{"app":"other"}')).toThrow("isn't an Oh Heck Companion backup");
    expect(() => parseBackup('null')).toThrow("isn't an Oh Heck Companion backup");
    const base = { app: 'oh-heck-companion', groups: [], players: [], games: [] };
    expect(() => parseBackup(JSON.stringify({ ...base, schema: 2 }))).toThrow('newer version');
    expect(() => parseBackup(JSON.stringify(base))).toThrow('newer version');
  });

  it('names backup files by date', () => {
    expect(backupFileName(new Date(2026, 11, 5).getTime())).toBe('oh-heck-backup-2026-12-05.json');
  });
});
