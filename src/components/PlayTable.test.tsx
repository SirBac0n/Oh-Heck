import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createGame, HOUSE_RULES, type Game } from '../engine';
import type { Card } from '../cards/deck';
import type { CompletedTrick } from '../cards/hand';
import { PlayTable, type PlayTableProps, type TableHand, handColumns } from './PlayTable';

const card = (rank: number, suit: Card['suit'], copy = 0): Card => ({ rank, suit, copy }) as Card;
const NAMES = ['Seth', 'Mom', 'Dad', 'Sam'];

/** Force the phone list or the wide table (jsdom's own matchMedia goes by a 1024px window). */
function layout(wide: boolean) {
  const listeners: (() => void)[] = [];
  const mql = {
    matches: wide,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('matchMedia', () => mql);
  return {
    change(next: boolean) {
      mql.matches = next;
      act(() => listeners.forEach((fn) => fn()));
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

function hand(over: Partial<TableHand> = {}): TableHand {
  return {
    handSize: 3,
    dealer: 3,
    trumpCard: card(9, 'hearts'),
    trump: 'hearts',
    bids: [1, 0, 2, 1],
    phase: 'playing',
    turn: 0,
    leader: 1,
    currentTrick: [],
    tricksWon: [0, 0, 0, 0],
    deadTricks: 0,
    trumpBroken: false,
    cardCounts: [3, 3, 3, 3],
    ...over,
  };
}

function props(over: Partial<PlayTableProps> = {}): PlayTableProps {
  const game: Game = createGame(NAMES, 3, { ...HOUSE_RULES, maxHandSize: 3 }, 0, 'g');
  return {
    mode: 'online',
    seats: NAMES.map((name, i) => ({ name, bot: i === 3, away: false })),
    you: 0,
    hand: hand(),
    lastTrick: null,
    yourHand: [card(5, 'spades'), card(11, 'diamonds'), card(8, 'hearts')],
    legal: [card(5, 'spades')],
    game,
    rules: game.rules,
    forbiddenBid: null,
    waiting: null,
    isHost: true,
    code: 'K7QXM',
    onBid: vi.fn(),
    onPlay: vi.fn(),
    onReady: vi.fn(),
    onContinue: vi.fn(),
    onLeave: vi.fn(),
    leaveLabel: 'Leave',
    leaveQuestion: 'Leave this game?',
    ...over,
  };
}

/** Mom led K♠, Dad played Q♠, Sam played the other K♠: both kings cancel, Dad is winning. */
const trick = [
  { seat: 1, card: card(13, 'spades', 0) },
  { seat: 2, card: card(12, 'spades') },
  { seat: 3, card: card(13, 'spades', 1) },
];

describe('phone list', () => {
  it('lists players from whoever led, strikes through cancelled cards and marks the winner', async () => {
    layout(false);
    const user = userEvent.setup();
    const p = props({ hand: hand({ currentTrick: trick, cardCounts: [3, 2, 2, 2] }) });
    render(<PlayTable {...p} />);
    const rows = within(screen.getByRole('list', { name: 'Players' })).getAllByRole('listitem');
    expect(rows.map((r) => r.querySelector('.seat-player')!.textContent)).toEqual(['Mom', 'Dad', 'Sam', 'You']);
    expect(screen.getByText(/This trick, in play order · Mom led/)).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /K of Spades, cancelled/ })).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'Dad: Q of Spades, winning' })).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Winning')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Your turn · Dad is winning — Follow spades');
    expect(within(rows[3]!).getByText('Your turn')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Bid 0 · Won 0 · on bid ✓')).toBeInTheDocument();
    expect(document.querySelector('.bid-line')).toHaveTextContent('Bids 4 for 3 tricks — overbid by 1 · 3 tricks left');

    await user.click(screen.getByRole('button', { name: '5 of Spades' }));
    expect(p.onPlay).toHaveBeenCalledWith(card(5, 'spades'));
    expect(screen.getByRole('button', { name: 'J of Diamonds' })).toBeDisabled();
  });

  it('lists bidders from the left of the dealer while bidding', () => {
    layout(false);
    render(<PlayTable {...props({ hand: hand({ phase: 'bidding', bids: [null, null, null, null], turn: 0 }) })} />);
    expect(screen.getByText('Bid order · left of the dealer first')).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Players' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('You');
    expect(rows[0]).toHaveTextContent('Bidding…');
    expect(rows[1]).toHaveTextContent('Yet to bid');
    expect(document.querySelector('.bid-line')).toHaveTextContent('Bids so far 0 of 3');
  });
});

describe('phone list columns', () => {
  const six = ['Seth', 'Mom', 'Dad', 'Sam', 'Ada', 'Bix'];
  function bidding(mode: 'online' | 'practice') {
    const base = props({ mode });
    return {
      ...base,
      seats: six.map((name) => ({ name, bot: false, away: false })),
      hand: hand({ phase: 'bidding', dealer: 5, bids: [null, null, null, null, null, null], turn: 0, tricksWon: [0, 0, 0, 0, 0, 0], cardCounts: [3, 3, 3, 3, 3, 3] }),
    };
  }

  it('online: one column of players in turn order, even with many players', () => {
    layout(false);
    render(<PlayTable {...bidding('online')} />);
    const list = screen.getByRole('list', { name: 'Players' });
    expect(list).not.toHaveClass('two-col');
    expect(within(list).getAllByRole('listitem').map((r) => r.querySelector('.seat-player')!.textContent)).toEqual(['You', 'Mom', 'Dad', 'Sam', 'Ada', 'Bix']);
  });

  it('practice keeps two columns while bidding with many players', () => {
    layout(false);
    render(<PlayTable {...bidding('practice')} />);
    expect(screen.getByRole('list', { name: 'Players' })).toHaveClass('two-col');
  });
});

describe('round table', () => {
  it('seats everyone around the table with card backs and counts; you sit at the bottom', () => {
    const media = layout(true);
    render(<PlayTable {...props({ hand: hand({ cardCounts: [3, 2, 1, 3], currentTrick: trick }) })} />);
    const table = screen.getByRole('region', { name: 'Table' });
    const seats = within(table).getAllByRole('listitem');
    expect(seats[0]).toHaveTextContent('Seth (you)');
    expect(seats[0]!.style.top).toBe('100%');
    expect(within(seats[1]!).getByLabelText('2 cards left')).toBeInTheDocument();
    expect(within(seats[2]!).getByLabelText('1 card left')).toBeInTheDocument();
    expect(within(seats[0]!).queryByLabelText(/cards? left/)).not.toBeInTheDocument();
    expect(within(table).getAllByText('Cancelled')).toHaveLength(2);
    expect(within(table).getByText('Winning')).toBeInTheDocument();
    // Turning a tablet upright switches to the list.
    media.change(false);
    expect(screen.queryByRole('region', { name: 'Table' })).not.toBeInTheDocument();
  });

  it('says whose lead it is on an empty table', () => {
    layout(true);
    render(<PlayTable {...props({ hand: hand({ turn: 1 }) })} />);
    expect(screen.getByText('Trick 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('Mom leads')).toBeInTheDocument();
  });

  it('after a trick, shows who won and waits for everyone; the host can carry on', async () => {
    layout(true);
    const user = userEvent.setup();
    const done: CompletedTrick = { plays: trick, leader: 1, ledSuit: 'spades', cancelled: [true, false, true], winner: 2 };
    const p = props({ lastTrick: done, hand: hand({ leader: 2, turn: 2, tricksWon: [0, 0, 1, 0] }), waiting: { kind: 'trick', ready: [false, true, false, true] } });
    const { rerender } = render(<PlayTable {...p} />);
    expect(screen.getByRole('status')).toHaveTextContent('Dad wins the trick (identical cards cancelled).');
    expect(screen.getByRole('img', { name: 'Dad: Q of Spades, won' })).toBeInTheDocument();
    expect(screen.getByText('Waiting for Dad')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '2 of 4 ready' })).toBeInTheDocument();
    expect(screen.getAllByText('✓ Ready')).toHaveLength(2);
    // No moves while paused.
    expect(screen.getByRole('button', { name: '5 of Spades' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next trick' }));
    expect(p.onReady).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
    expect(p.onContinue).toHaveBeenCalled();

    rerender(<PlayTable {...p} isHost={false} waiting={{ kind: 'trick', ready: [true, true, true, true] }} />);
    expect(screen.getByRole('button', { name: "✓ You're ready" })).toBeDisabled();
    expect(screen.getByText('Everyone else is ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue anyway' })).not.toBeInTheDocument();
  });

  it('shows a dead trick', () => {
    layout(true);
    const pair = [
      { seat: 0, card: card(4, 'clubs', 0) },
      { seat: 1, card: card(4, 'clubs', 1) },
    ];
    const dead: CompletedTrick = { plays: pair, leader: 0, ledSuit: 'clubs', cancelled: [true, true], winner: null };
    render(<PlayTable {...props({ mode: 'practice', lastTrick: dead, waiting: { kind: 'trick', ready: [] }, hand: hand({ phase: 'done', deadTricks: 1 }) })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Dead trick — every card cancelled.');
    // The last trick of a hand leads to the scores.
    expect(screen.getByRole('button', { name: 'See the scores' })).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for/)).not.toBeInTheDocument();
  });
});

describe('bidding', () => {
  it('previews a bid and sends it only on Confirm; the hook-rule bid is crossed out', async () => {
    layout(false);
    const user = userEvent.setup();
    const p = props({ you: 3, forbiddenBid: 2, hand: hand({ phase: 'bidding', bids: [1, 0, 2, null], turn: 3 }) });
    render(<PlayTable {...p} />);
    const pad = screen.getByRole('radiogroup', { name: 'Your bid' });
    expect(within(pad).getByRole('radio', { name: '2 (not allowed)' })).toBeDisabled();
    expect(screen.getByText("Hook rule: you can't bid 2.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm bid' })).toBeDisabled();
    await user.click(within(pad).getByRole('radio', { name: '1' }));
    expect(screen.getByText('With your 1, bids total 4 for 3 — overbid by 1.')).toBeInTheDocument();
    expect(p.onBid).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm bid: 1' }));
    expect(p.onBid).toHaveBeenCalledWith(1);
  });

  it('when not last to bid, previews the running total', async () => {
    layout(false);
    const user = userEvent.setup();
    render(<PlayTable {...props({ hand: hand({ phase: 'bidding', bids: [null, 1, null, null], turn: 0 }) })} />);
    await user.click(within(screen.getByRole('radiogroup', { name: 'Your bid' })).getByRole('radio', { name: '0' }));
    expect(screen.getByText('With your 0, bids so far total 1 of 3.')).toBeInTheDocument();
  });
});

describe('end of a hand', () => {
  function finished(round = 0) {
    const p = props();
    const game = { ...p.game, currentRound: round };
    game.rounds = game.rounds.map((r) => (r.index <= round ? { ...r, bids: [1, 0, 2, 1], tricks: [1, 0, 1, 1], phase: 'complete' as const, deadTricks: 0 } : r));
    return { ...p, game, hand: hand({ phase: 'done' as const, cardCounts: [0, 0, 0, 0] }) };
  }

  it('shows this hand, the totals and who is ready for the next round', () => {
    layout(true);
    render(<PlayTable {...finished()} waiting={{ kind: 'round', ready: [false, true, false, true] }} />);
    const results = screen.getByRole('region', { name: 'Round results' });
    const rows = within(results).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Seth (you)');
    expect(rows[0]).toHaveTextContent('+11 made ✓');
    expect(rows.at(-1)).toHaveTextContent('Dad');
    expect(rows.at(-1)).toHaveTextContent('+0 missed ✗');
    expect(within(results).getByRole('button', { name: 'Ready for round 2' })).toBeInTheDocument();
    expect(within(results).getByText('Waiting for Dad')).toBeInTheDocument();
  });

  it('after the last round, practice offers the final results', () => {
    layout(false);
    const p = finished(2);
    render(<PlayTable {...p} mode="practice" waiting={{ kind: 'round', ready: [] }} />);
    expect(screen.getByRole('button', { name: 'See final results' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Ready' })).not.toBeInTheDocument();
  });
});

it('without matchMedia, falls back to the phone list', () => {
  vi.stubGlobal('matchMedia', undefined);
  render(<PlayTable {...props()} />);
  expect(screen.queryByRole('region', { name: 'Table' })).not.toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Players' })).toBeInTheDocument();
});

describe('hand rows on a phone', () => {
  it('keeps up to 5 cards on one row and splits more into two even rows', () => {
    expect([1, 2, 5, 6, 7, 9, 10].map(handColumns)).toEqual([1, 2, 5, 3, 4, 5, 5]);
    expect(handColumns(0)).toBe(1);
  });
});
