import {
  createGame,
  validateBids,
  validateTricks,
  type Game,
  type HouseRules,
  type Round,
  type Suit,
} from '../engine';

export interface AppState {
  game: Game | null;
  /** Previous versions of the game, most recent last, for undo. */
  history: Game[];
  /** Message from the last rejected action (shown to the user). */
  error: string | null;
}

export const MAX_HISTORY = 100;

export const initialState: AppState = { game: null, history: [], error: null };

export type Action =
  | {
      type: 'START_GAME';
      players: string[];
      firstDealer: number;
      rules: HouseRules;
      playerIds?: (string | null)[];
      now?: number;
    }
  | { type: 'SET_TRUMP'; suit: Suit }
  | { type: 'SET_BID'; seat: number; bid: number | null }
  | { type: 'CONFIRM_BIDS' }
  | { type: 'BACK_TO_BIDS' }
  | { type: 'HAND_DONE' }
  | { type: 'BACK_TO_PLAYING' }
  | { type: 'SET_TRICKS'; seat: number; tricks: number }
  | { type: 'SET_DEAD_TRICKS'; deadTricks: number }
  | { type: 'SUBMIT_ROUND'; now?: number }
  | {
      type: 'EDIT_ROUND';
      roundIndex: number;
      bids: number[];
      tricks: number[];
      deadTricks: number;
      trump: Suit | null;
    }
  | { type: 'UNDO' }
  | { type: 'END_GAME'; now?: number }
  | { type: 'NEW_GAME' }
  | { type: 'CLEAR_ERROR' };

function withRound(game: Game, index: number, update: (r: Round) => Round): Game {
  return { ...game, rounds: game.rounds.map((r) => (r.index === index ? update(r) : r)) };
}

function current(game: Game): Round {
  return game.rounds[game.currentRound] as Round;
}

/** Record a new game version, pushing the old one onto the undo stack. */
function commit(state: AppState, game: Game): AppState {
  const history = state.game ? [...state.history, state.game].slice(-MAX_HISTORY) : state.history;
  return { game, history, error: null };
}

function reject(state: AppState, error: string): AppState {
  return { ...state, error };
}

export function gameReducer(state: AppState, action: Action): AppState {
  if (action.type === 'START_GAME') {
    return {
      game: createGame(action.players, action.firstDealer, action.rules, action.now, undefined, action.playerIds),
      history: [],
      error: null,
    };
  }
  if (action.type === 'NEW_GAME') return initialState;
  if (action.type === 'CLEAR_ERROR') return { ...state, error: null };
  if (action.type === 'UNDO') {
    const previous = state.history.at(-1);
    if (!previous) return state;
    return { game: previous, history: state.history.slice(0, -1), error: null };
  }

  const game = state.game;
  if (!game) return state;

  if (action.type === 'EDIT_ROUND') {
    const target = game.rounds[action.roundIndex];
    if (!target || target.phase !== 'complete') {
      return reject(state, 'Only finished rounds can be edited.');
    }
    const edited: Round = {
      ...target,
      bids: action.bids,
      tricks: action.tricks,
      deadTricks: action.deadTricks,
      trump: action.trump,
    };
    const problems = [...validateBids(edited, game.rules).errors, ...validateTricks(edited).errors];
    if (problems.length > 0) return reject(state, problems[0] as string);
    return commit(state, withRound(game, target.index, () => edited));
  }

  if (game.status === 'finished') return state;
  const round = current(game);

  switch (action.type) {
    case 'SET_TRUMP':
      return commit(state, withRound(game, round.index, (r) => ({ ...r, trump: action.suit })));

    case 'SET_BID': {
      if (round.phase !== 'bidding') return state;
      if (action.bid !== null && (action.bid < 0 || action.bid > round.handSize)) {
        return reject(state, `Bids must be between 0 and ${round.handSize}.`);
      }
      return commit(
        state,
        withRound(game, round.index, (r) => ({
          ...r,
          bids: r.bids.map((b, i) => (i === action.seat ? action.bid : b)),
        })),
      );
    }

    case 'CONFIRM_BIDS': {
      if (round.phase !== 'bidding') return state;
      if (round.trump === null) return reject(state, 'Pick the trump suit first.');
      const result = validateBids(round, game.rules);
      if (!result.ok) return reject(state, result.errors[0] as string);
      return commit(
        state,
        withRound(game, round.index, (r) => ({
          ...r,
          phase: 'playing',
          // Most players make their bid, so start each player's tricks at their bid.
          tricks: r.tricks.map((t, i) => t ?? r.bids[i] ?? 0),
        })),
      );
    }

    case 'BACK_TO_BIDS':
      if (round.phase !== 'playing' && round.phase !== 'tricks') return state;
      return commit(state, withRound(game, round.index, (r) => ({ ...r, phase: 'bidding' })));

    case 'HAND_DONE':
      if (round.phase !== 'playing') return state;
      return commit(state, withRound(game, round.index, (r) => ({ ...r, phase: 'tricks' })));

    case 'BACK_TO_PLAYING':
      if (round.phase !== 'tricks') return state;
      return commit(state, withRound(game, round.index, (r) => ({ ...r, phase: 'playing' })));

    case 'SET_TRICKS': {
      if (round.phase !== 'tricks') return state;
      const tricks = Math.max(0, Math.min(round.handSize, action.tricks));
      return commit(
        state,
        withRound(game, round.index, (r) => ({
          ...r,
          tricks: r.tricks.map((t, i) => (i === action.seat ? tricks : t)),
        })),
      );
    }

    case 'SET_DEAD_TRICKS': {
      if (round.phase !== 'tricks') return state;
      const deadTricks = Math.max(0, Math.min(round.handSize, action.deadTricks));
      return commit(state, withRound(game, round.index, (r) => ({ ...r, deadTricks })));
    }

    case 'SUBMIT_ROUND': {
      if (round.phase !== 'tricks') return state;
      const result = validateTricks(round);
      if (!result.ok) return reject(state, result.errors[0] as string);
      const completed = withRound(game, round.index, (r) => ({ ...r, phase: 'complete' }));
      const isLast = round.index === game.rounds.length - 1;
      return commit(
        state,
        isLast
          ? { ...completed, status: 'finished', finishedAt: action.now ?? Date.now() }
          : { ...completed, currentRound: round.index + 1 },
      );
    }

    case 'END_GAME':
      return commit(state, { ...game, status: 'finished', finishedAt: action.now ?? Date.now() });
  }
}
