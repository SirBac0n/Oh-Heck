import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { GameRecord, Group, PlayerProfile } from './types';

/**
 * Storage for the game history. The app talks only to this interface, so the same code can
 * later sit on top of a cloud-synced store.
 */
export interface HistoryRepository {
  getGroups(): Promise<Group[]>;
  putGroups(groups: Group[]): Promise<void>;
  /** All players of a group, including merged and deleted ones (callers filter). */
  getPlayers(groupId: string): Promise<PlayerProfile[]>;
  putPlayers(players: PlayerProfile[]): Promise<void>;
  /** All games of a group, including deleted ones (callers filter). */
  getGames(groupId: string): Promise<GameRecord[]>;
  putGames(games: GameRecord[]): Promise<void>;
}

export class MemoryRepository implements HistoryRepository {
  private groups = new Map<string, Group>();
  private players = new Map<string, PlayerProfile>();
  private games = new Map<string, GameRecord>();

  async getGroups() {
    return clone([...this.groups.values()]);
  }
  async putGroups(groups: Group[]) {
    groups.forEach((g) => this.groups.set(g.id, clone(g)));
  }
  async getPlayers(groupId: string) {
    return clone([...this.players.values()].filter((p) => p.groupId === groupId));
  }
  async putPlayers(players: PlayerProfile[]) {
    players.forEach((p) => this.players.set(p.id, clone(p)));
  }
  async getGames(groupId: string) {
    return clone([...this.games.values()].filter((g) => g.groupId === groupId));
  }
  async putGames(games: GameRecord[]) {
    games.forEach((g) => this.games.set(g.id, clone(g)));
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

interface HistoryDB extends DBSchema {
  groups: { key: string; value: Group };
  players: { key: string; value: PlayerProfile; indexes: { byGroup: string } };
  games: { key: string; value: GameRecord; indexes: { byGroup: string } };
}

// Kept from the app's old name (Oh Heck Companion) so history already saved on devices still loads.
export const DB_NAME = 'oh-heck-companion';
const DB_VERSION = 1;

export class IndexedDbRepository implements HistoryRepository {
  private db: Promise<IDBPDatabase<HistoryDB>>;

  constructor(name: string = DB_NAME) {
    this.db = openDB<HistoryDB>(name, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('groups', { keyPath: 'id' });
        db.createObjectStore('players', { keyPath: 'id' }).createIndex('byGroup', 'groupId');
        db.createObjectStore('games', { keyPath: 'id' }).createIndex('byGroup', 'groupId');
      },
    });
  }

  async getGroups() {
    return (await this.db).getAll('groups');
  }
  async putGroups(groups: Group[]) {
    const tx = (await this.db).transaction('groups', 'readwrite');
    await Promise.all([...groups.map((g) => tx.store.put(g)), tx.done]);
  }
  async getPlayers(groupId: string) {
    return (await this.db).getAllFromIndex('players', 'byGroup', groupId);
  }
  async putPlayers(players: PlayerProfile[]) {
    const tx = (await this.db).transaction('players', 'readwrite');
    await Promise.all([...players.map((p) => tx.store.put(p)), tx.done]);
  }
  async getGames(groupId: string) {
    return (await this.db).getAllFromIndex('games', 'byGroup', groupId);
  }
  async putGames(games: GameRecord[]) {
    const tx = (await this.db).transaction('games', 'readwrite');
    await Promise.all([...games.map((g) => tx.store.put(g)), tx.done]);
  }
}

/** IndexedDB when the browser has it, otherwise an in-memory store (history won't persist). */
export function createRepository(): HistoryRepository {
  return typeof indexedDB === 'undefined' ? new MemoryRepository() : new IndexedDbRepository();
}
