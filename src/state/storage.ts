import type { AppState } from './gameReducer';
import { initialState } from './gameReducer';

// Kept from the app's old name (Oh Heck Companion) so a game in progress survives the rename.
export const STORAGE_KEY = 'oh-heck-companion:v1';
/** Undo history kept across reloads (the rest is dropped to keep storage small). */
export const PERSISTED_HISTORY = 30;

export function saveState(state: AppState, storage: Storage = localStorage): void {
  try {
    const data = { game: state.game, history: state.history.slice(-PERSISTED_HISTORY) };
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or unavailable (private mode): the game continues in memory.
  }
}

function looksLikeGame(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const g = value as Record<string, unknown>;
  return Array.isArray(g.players) && Array.isArray(g.rounds) && typeof g.rules === 'object';
}

export function loadState(storage: Storage = localStorage): AppState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return initialState;
    const data = JSON.parse(raw) as { game?: unknown; history?: unknown };
    if (!looksLikeGame(data.game)) return initialState;
    const history = Array.isArray(data.history) ? data.history.filter(looksLikeGame) : [];
    return { game: data.game as AppState['game'], history: history as AppState['history'], error: null };
  } catch {
    return initialState;
  }
}
