import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { createGame, HOUSE_RULES, type Game } from './engine';
import { initialState } from './state/gameReducer';
import { loadState, saveState } from './state/storage';

const names = ['Seth', 'Mom', 'Dad'];

function withGame(game: Game) {
  return { game, history: [], error: null };
}

async function setupGame(user: ReturnType<typeof userEvent.setup>, rules = HOUSE_RULES) {
  render(<App initial={withGame(createGame(names, 0, rules, 1))} />);
  return user;
}

/** Bid for whoever the pad is asking for, in order. */
async function enterBids(user: ReturnType<typeof userEvent.setup>, bids: number[]) {
  for (const b of bids) {
    const pad = screen.getByRole('group', { name: /^Bid for/ });
    await user.click(within(pad).getByRole('button', { name: String(b) }));
  }
}

describe('setup screen', () => {
  it('shows validation errors and starts a valid game', async () => {
    const user = userEvent.setup();
    render(<App initial={initialState} />);
    await user.click(screen.getByRole('button', { name: 'Start game' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Every player needs a name.');

    const inputs = screen.getAllByRole('textbox');
    for (const [i, n] of ['Seth', 'Mom', 'Dad', 'Sam'].entries()) await user.type(inputs[i]!, n);
    await user.click(screen.getByRole('button', { name: 'Mom deals first' }));
    await user.click(screen.getByRole('button', { name: 'Start game' }));

    expect(screen.getByText(/of 10/)).toBeInTheDocument();
    expect(screen.getByText('Dealer:', { exact: false })).toHaveTextContent('Dealer: Mom');
  });

  it('adds, removes and reorders players', async () => {
    const user = userEvent.setup();
    render(<App initial={initialState} />);
    await user.click(screen.getByRole('button', { name: '+ Add player' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Remove player 5' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(4);
    await user.type(screen.getByLabelText('Player 1 name'), 'Ann');
    await user.click(screen.getByRole('button', { name: 'Move player 1 down' }));
    expect(screen.getByLabelText('Player 2 name')).toHaveValue('Ann');
    await user.click(screen.getByRole('button', { name: 'Move player 2 up' }));
    expect(screen.getByLabelText('Player 1 name')).toHaveValue('Ann');
  });

  it('switches presets and customizes rules', async () => {
    const user = userEvent.setup();
    render(<App initial={initialState} />);
    expect(screen.getByText(/hook rule off/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Preset'), 'standard');
    expect(screen.getByText(/hook rule on/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    await user.selectOptions(screen.getByLabelText('Missed bid'), 'minus-per-trick');
    expect(screen.getByLabelText('Penalty per trick off (N)')).toBeInTheDocument();
    expect(screen.getByLabelText('Preset')).toHaveValue('custom');
  });
});

describe('playing a round', () => {
  it('requires trump, takes bids in order, and scores the round', async () => {
    const user = await setupGame(userEvent.setup(), { ...HOUSE_RULES, maxHandSize: 2 });
    // Dealer is Seth, so Mom bids first and leads.
    const order = screen.getByRole('list', { name: 'Bidding order' });
    expect(within(order).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['MomLeads–', 'Dad–', 'SethD–']);
    expect(screen.getByRole('group', { name: 'Bid for Mom' })).toBeInTheDocument();

    await enterBids(user, [1, 0, 1]);
    expect(screen.getByText(/Bids:/)).toHaveTextContent('Bids: 2 / 2 cards — even');
    const confirm = screen.getByRole('button', { name: 'Set trump to continue' });
    expect(confirm).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Hearts' }));
    expect(screen.getByLabelText('Trump: Hearts')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Lock bids/ }));

    // Playing view: entry panel hidden, full-size scoreboard, round info in a bar.
    const bar = screen.getByRole('region', { name: 'Hand in progress' });
    expect(bar).toHaveTextContent('Round 1 of 2');
    expect(bar).toHaveTextContent('Dealer Seth');
    expect(bar).toHaveTextContent('Leads Mom');
    expect(bar).toHaveTextContent('Bids 2 / 2 — even');
    expect(within(bar).getByLabelText('Trump: Hearts')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Current round' })).not.toBeInTheDocument();
    expect(document.querySelector('.scoreboard-wrap.expanded')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
    expect(document.querySelector('.scoreboard-wrap.expanded')).toBeNull();

    // Tricks pre-filled from bids → valid already. Make Dad take one off Seth.
    expect(screen.getByText(/Tricks:/)).toHaveTextContent('✓');
    await user.click(screen.getByRole('button', { name: 'More tricks for Dad' }));
    expect(screen.getByRole('button', { name: 'Score round' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Fewer tricks for Seth' }));
    await user.click(screen.getByRole('button', { name: 'Score round' }));

    // Mom made 1 (11), Dad missed (0), Seth missed (0).
    expect(screen.getByText('Round 2', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/leads by 11/)).toHaveTextContent('♛ Mom leads by 11 · 11');
    // Players are rows; the last cell in each row is the total.
    const playerRows = screen.getAllByRole('row').slice(1);
    expect(playerRows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['Seth', '♛MomD', 'Dad']);
    expect(playerRows.map((r) => within(r).getAllByRole('cell').at(-1)!.textContent)).toEqual(['0#2', '11#1', '0#2']);
    // Round 1 column shows bid/took; round 2 column shows bids as they come in.
    expect(within(playerRows[1]!).getAllByRole('cell')[0]).toHaveTextContent('111/1');
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Player', '2♥\uFE0E', '1\u00a0', 'Total']);
  });

  it('lets you change a bid already entered', async () => {
    const user = await setupGame(userEvent.setup());
    await enterBids(user, [3]);
    await user.click(screen.getByRole('button', { name: 'Mom: 3' }));
    await user.click(within(screen.getByRole('group', { name: 'Bid for Mom' })).getByRole('button', { name: '2' }));
    expect(screen.getByRole('button', { name: 'Mom: 2' })).toBeInTheDocument();
  });

  it('tapping any player in the bidding order enters their bid, even out of turn', async () => {
    const user = await setupGame(userEvent.setup());
    await user.click(screen.getByRole('button', { name: 'Seth: no bid yet' }));
    await user.click(within(screen.getByRole('group', { name: 'Bid for Seth' })).getByRole('button', { name: '4' }));
    expect(screen.getByRole('button', { name: 'Seth: 4' })).toBeInTheDocument();
    // Goes back to the next player still waiting, in bidding order.
    expect(screen.getByRole('group', { name: 'Bid for Mom' })).toBeInTheDocument();
  });

  it('greys out the dealer bid only when the hook rule is on', async () => {
    const user = await setupGame(userEvent.setup(), { ...HOUSE_RULES, maxHandSize: 3, hookRule: true });
    await enterBids(user, [1, 1]);
    const pad = screen.getByRole('group', { name: 'Bid for Seth' });
    expect(within(pad).getByRole('button', { name: '1' })).toBeDisabled();
    expect(screen.getByText("Hook rule: dealer can't bid 1")).toBeInTheDocument();
  });

  it('records a dead trick', async () => {
    const user = await setupGame(userEvent.setup(), { ...HOUSE_RULES, maxHandSize: 2 });
    await user.click(screen.getByRole('radio', { name: 'Spades' }));
    await enterBids(user, [1, 1, 0]);
    await user.click(screen.getByRole('button', { name: /Lock bids/ }));
    await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
    expect(screen.getByRole('button', { name: 'More dead tricks' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Fewer tricks for Dad' }));
    await user.click(screen.getByRole('button', { name: 'More dead tricks' }));
    expect(screen.getByText(/Tricks:/)).toHaveTextContent('Tricks: 1 / 2 cards · 1 dead ✓');
    await user.click(screen.getByRole('button', { name: 'Score round' }));
    expect(screen.getByTitle('1 dead trick')).toBeInTheDocument();
  });

  it('undo steps back, and you can move back from tricks to the hand to bids', async () => {
    const user = await setupGame(userEvent.setup());
    const undo = screen.getByRole('button', { name: '↶ Undo' });
    expect(undo).toBeDisabled();
    await enterBids(user, [2]);
    await user.click(undo);
    expect(screen.queryByRole('button', { name: 'Mom: 2' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Clubs' }));
    await enterBids(user, [2, 2, 2]);
    await user.click(screen.getByRole('button', { name: /Lock bids/ }));
    expect(screen.getByRole('region', { name: 'Hand in progress' })).toHaveTextContent('Bids 6 / 10 — underbid by 4');
    await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
    await user.click(screen.getByRole('button', { name: '← Back to hand' }));
    await user.click(screen.getByRole('button', { name: '← Change bids' }));
    expect(screen.getByRole('button', { name: /Lock bids/ })).toBeInTheDocument();
  });
});

describe('9–10 players', () => {
  const ten = ['Seth', 'Mom', 'Dad', 'Sam', 'Abby', 'Ben', 'Caleb', 'Dana', 'Eli', 'Fiona'];

  it('uses the one-line board while playing and a full-width, two-column tricks screen', async () => {
    const user = userEvent.setup();
    render(<App initial={withGame(createGame(ten, 0, { ...HOUSE_RULES, maxHandSize: 5 }, 1))} />);
    await user.click(screen.getByRole('radio', { name: 'Spades' }));
    await enterBids(user, [1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    // Bidding: normal side-by-side board.
    expect(document.querySelector('.scoreboard-wrap.dense')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Lock bids/ }));
    expect(document.querySelector('.scoreboard-wrap.expanded.dense')).not.toBeNull();
    expect(screen.getAllByRole('rowheader')).toHaveLength(10);

    await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(document.querySelector('.trick-list.two-col')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Score round' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('keeps the regular layout for 6 players', async () => {
    const user = userEvent.setup();
    render(<App initial={withGame(createGame(ten.slice(0, 6), 0, { ...HOUSE_RULES, maxHandSize: 5 }, 1))} />);
    await user.click(screen.getByRole('radio', { name: 'Spades' }));
    await enterBids(user, [1, 0, 1, 0, 1, 0]);
    await user.click(screen.getByRole('button', { name: /Lock bids/ }));
    expect(document.querySelector('.scoreboard-wrap.expanded')).not.toBeNull();
    expect(document.querySelector('.scoreboard-wrap.dense')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(document.querySelector('.trick-list.two-col')).toBeNull();
  });
});

describe('scoreboard editing and the end of the game', () => {
  function finishedGame(): Game {
    const g = createGame(names, 0, { ...HOUSE_RULES, maxHandSize: 1 }, 1);
    return {
      ...g,
      status: 'finished',
      finishedAt: 2,
      rounds: [{ ...g.rounds[0]!, trump: 'hearts', bids: [0, 0, 1], tricks: [0, 0, 1], phase: 'complete' }],
    };
  }

  it('shows co-winners and lets you edit a round to break the tie', async () => {
    const user = userEvent.setup();
    // Seth 10, Mom 10, Dad 11 → change so Seth and Mom both make it and Dad misses.
    const g = finishedGame();
    render(<App initial={withGame({ ...g, rounds: [{ ...g.rounds[0]!, bids: [0, 0, 0], tricks: [0, 0, 1] }] })} />);
    expect(screen.getByRole('heading', { name: 'Co-winners: Seth & Mom' })).toBeInTheDocument();
    expect(screen.getAllByText('1/1 bids made (100%)')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'View scoreboard' }));
    expect(screen.getByText(/Seth & Mom tied for the lead/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit round 1' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Dad bid'), '1');
    await user.selectOptions(within(dialog).getByLabelText('Mom tricks'), '1');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Tricks add up to 2, but this round had 1 to win.');
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText('Mom tricks'), '0');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText(/leads by/)).toHaveTextContent('♛ Dad leads by 1 · 11');
    await user.click(screen.getByRole('button', { name: 'Results' }));
    expect(screen.getByRole('heading', { name: 'Winner: Dad' })).toBeInTheDocument();
  });

  it('rematch rotates the first dealer; new players keeps the names', async () => {
    const user = userEvent.setup();
    render(<App initial={withGame(finishedGame())} />);
    await user.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(screen.getByText('Dealer:', { exact: false })).toHaveTextContent('Dealer: Mom');

    await user.click(screen.getByRole('button', { name: 'New game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'New game' }));
    expect(screen.getByLabelText('Player 1 name')).toHaveValue('Seth');
  });

  it('ending early asks first, then shows results', async () => {
    const user = await setupGame(userEvent.setup());
    await user.click(screen.getByRole('button', { name: 'End game' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'End game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'End game' }));
    expect(screen.getByRole('heading', { name: 'Co-winners: Seth, Mom & Dad' })).toBeInTheDocument();
  });
});

describe('persistence', () => {
  it('saves every change and restores the game on reload', async () => {
    const user = userEvent.setup();
    saveState(withGame(createGame(names, 0, HOUSE_RULES, 1)));
    const { unmount } = render(<App />);
    await enterBids(user, [4]);
    unmount();
    expect(loadState().game?.rounds[0]?.bids).toEqual([null, 4, null]);
    render(<App />);
    expect(screen.getByRole('button', { name: 'Mom: 4' })).toBeInTheDocument();
  });
});
