import { createGame, newId, type Game, type HouseRules, type Round } from '../engine';
import { botBid, botPlay } from '../cards/bot';
import { seededRandom, type Card } from '../cards/deck';
import { dealHand, IllegalMove, placeBid, playCard, type HandState } from '../cards/hand';

/**
 * Practice mode: one person against bots, all on this device. It runs the same card-play rules
 * the online server will use, and keeps an ordinary `Game` alongside so the existing scoring and
 * scoreboard work unchanged.
 */
export interface PracticeState {
  game: Game;
  hand: HandState;
  /** Seat of the person playing (always 0); every other seat is a bot. */
  you: number;
  seed: number;
  error: string | null;
}

export const BOT_NAMES = ['Ada', 'Bix', 'Cleo', 'Dex', 'Echo', 'Finn', 'Gus', 'Hal', 'Iris'];
export const MIN_BOTS = 2;
export const MAX_BOTS = 9;

function dealFor(game: Game, seed: number): HandState {
  const round = game.rounds[game.currentRound] as Round;
  return dealHand(game.players.length, round.handSize, round.dealer, game.rules.decks, seededRandom(seed + round.index * 7919));
}

/** Copy what happened in the hand into the scoring model. */
function syncRound(game: Game, hand: HandState): Game {
  const rounds = game.rounds.map((r): Round => {
    if (r.index !== game.currentRound) return r;
    return {
      ...r,
      trump: hand.trump ?? 'none',
      bids: hand.bids,
      tricks: hand.phase === 'done' ? hand.tricksWon : r.tricks,
      deadTricks: hand.deadTricks,
      phase: hand.phase === 'done' ? 'complete' : hand.phase === 'playing' ? 'playing' : 'bidding',
    };
  });
  return { ...game, rounds };
}

export function startPractice(
  name: string,
  bots: number,
  rules: HouseRules,
  seed: number = Math.floor(Math.random() * 2 ** 31),
  now: number = Date.now(),
): PracticeState {
  const players = [name.trim() || 'You', ...BOT_NAMES.slice(0, bots)];
  const firstDealer = seed % players.length;
  const game = createGame(players, firstDealer, rules, now, newId(), players.map(() => null));
  const hand = dealFor(game, seed);
  return { game: syncRound(game, hand), hand, you: 0, seed, error: null };
}

function apply(state: PracticeState, move: (hand: HandState) => HandState): PracticeState {
  try {
    const hand = move(state.hand);
    return { ...state, hand, game: syncRound(state.game, hand), error: null };
  } catch (e) {
    if (e instanceof IllegalMove) return { ...state, error: e.message };
    throw e;
  }
}

export function bid(state: PracticeState, seat: number, value: number): PracticeState {
  return apply(state, (h) => placeBid(h, seat, value, state.game.rules));
}

export function play(state: PracticeState, seat: number, card: Card): PracticeState {
  return apply(state, (h) => playCard(h, seat, card, state.game.rules));
}

/** Whose move it is, if it's a bot's. */
export function botToMove(state: PracticeState): number | null {
  const { hand } = state;
  if (hand.phase === 'done' || state.game.status === 'finished') return null;
  return hand.turn === state.you ? null : hand.turn;
}

/** Let the bot whose turn it is make its move. */
export function botMove(state: PracticeState): PracticeState {
  const seat = botToMove(state);
  if (seat === null) return state;
  const { hand, game } = state;
  return hand.phase === 'bidding' ? bid(state, seat, botBid(hand, seat, game.rules)) : play(state, seat, botPlay(hand, seat, game.rules));
}

/** After a round is scored: deal the next one, or finish the game after the last. */
export function nextRound(state: PracticeState, now: number = Date.now()): PracticeState {
  if (state.hand.phase !== 'done') return state;
  const { game } = state;
  if (game.currentRound >= game.rounds.length - 1) {
    return { ...state, game: { ...game, status: 'finished', finishedAt: now } };
  }
  const advanced = { ...game, currentRound: game.currentRound + 1 };
  const hand = dealFor(advanced, state.seed);
  return { ...state, hand, game: syncRound(advanced, hand), error: null };
}

export const PRACTICE_KEY = 'oh-heck-companion:practice:v1';

export function savePractice(state: PracticeState | null, storage: Storage = localStorage): void {
  try {
    if (state) storage.setItem(PRACTICE_KEY, JSON.stringify(state));
    else storage.removeItem(PRACTICE_KEY);
  } catch {
    // Storage unavailable: practice continues in memory.
  }
}

export function loadPractice(storage: Storage = localStorage): PracticeState | null {
  try {
    const raw = storage.getItem(PRACTICE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<PracticeState>;
    if (!data.game || !data.hand || !Array.isArray(data.hand.hands) || !Array.isArray(data.game.rounds)) return null;
    return data as PracticeState;
  } catch {
    return null;
  }
}
