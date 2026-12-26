import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PracticeScreen } from './components/PracticeScreen';
import { loadPractice } from './practice/practice';
import App from './App';
import { MemoryRepository } from './history/repository';
import { initialState } from './state/gameReducer';

type User = ReturnType<typeof userEvent.setup>;

async function deal(user: User, cards = '2') {
  await user.selectOptions(screen.getByLabelText('Starting hand (counts down to 1)'), cards);
  await user.click(screen.getByRole('button', { name: 'Deal' }));
}

/** Take one action for "you" if there is one; returns false when the game is over. */
async function step(user: User, { tapThrough = true } = {}): Promise<boolean> {
  if (screen.queryByRole('button', { name: 'Play again' })) return false;
  const next = tapThrough ? screen.queryByRole('button', { name: /Next trick|See the scores|Deal round|See final results/ }) : null;
  if (next) {
    await user.click(next);
    return true;
  }
  const pad = screen.queryByRole('radiogroup', { name: 'Your bid' });
  if (pad) {
    await user.click(within(pad).getByRole('radio', { name: '0' }));
    await user.click(screen.getByRole('button', { name: 'Confirm bid: 0' }));
    return true;
  }
  const hand = screen.queryByRole('group', { name: 'Your cards' });
  const playable = hand ? within(hand).queryAllByRole('button').filter((b) => !(b as HTMLButtonElement).disabled) : [];
  if (playable.length > 0) {
    await user.click(playable[0]!);
    return true;
  }
  await act(() => new Promise((r) => setTimeout(r, 5)));
  return true;
}

describe('practice mode', () => {
  it('plays a whole game against bots through the screen', async () => {
    const user = userEvent.setup();
    render(<PracticeScreen botDelay={0} />);
    await user.clear(screen.getByLabelText('Your name'));
    await user.type(screen.getByLabelText('Your name'), 'Seth');
    await user.selectOptions(screen.getByLabelText('Computer players'), '2');
    await deal(user);
    expect(screen.getByText(/Round 1/)).toHaveTextContent('Round 1 of 2');
    expect(screen.getByRole('list', { name: 'Players' })).toHaveTextContent('Seth (you)');

    let guard = 0;
    while ((await step(user)) && guard++ < 400) {
      /* keep playing */
    }
    expect(await screen.findByRole('heading', { name: /You win|You tied|Winner|Co-winners/ })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
    const saved = loadPractice();
    expect(saved?.game.status).toBe('finished');

    await user.click(screen.getByRole('button', { name: 'Play again' }));
    expect(await screen.findByText(/Round 1/)).toBeInTheDocument();
  });

  it('only lets you play legal cards, on your turn', async () => {
    const user = userEvent.setup();
    render(<PracticeScreen botDelay={0} />);
    await deal(user, '5');
    // Bid when it's your turn.
    const pad = await screen.findByRole('radiogroup', { name: 'Your bid' }, { timeout: 3000 });
    expect(within(screen.getByRole('group', { name: 'Your cards' })).getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    // Picking a number previews it; nothing is bid until you confirm.
    expect(screen.getByRole('button', { name: 'Confirm bid' })).toBeDisabled();
    await user.click(within(pad).getByRole('radio', { name: '2' }));
    await user.click(within(pad).getByRole('radio', { name: '1' }));
    expect(screen.getByText(/With your 1, bids/)).toBeInTheDocument();
    expect(loadPractice()!.hand.bids[0]).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Confirm bid: 1' }));
    expect(loadPractice()!.hand.bids[0]).toBe(1);
    await waitFor(() => {
      const cards = within(screen.getByRole('group', { name: 'Your cards' })).getAllByRole('button');
      expect(cards.some((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    });
    const s = loadPractice()!;
    const legalCount = within(screen.getByRole('group', { name: 'Your cards' }))
      .getAllByRole('button')
      .filter((b) => !(b as HTMLButtonElement).disabled).length;
    expect(legalCount).toBeGreaterThan(0);
    expect(legalCount).toBeLessThanOrEqual(s.hand.hands[0]!.length);
  });

  it('shows the scores, asks before quitting, and resumes a saved game', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<PracticeScreen botDelay={10_000} />);
    await deal(user);
    await user.click(screen.getByRole('button', { name: 'Scores' }));
    expect(within(screen.getByRole('dialog', { name: 'Scores' })).getByRole('table')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the table' }));

    unmount();
    render(<PracticeScreen botDelay={10_000} />);
    expect(screen.getByText(/Round 1/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Quit' }));
    await user.click(screen.getByRole('button', { name: 'Keep playing' }));
    await user.click(screen.getByRole('button', { name: 'Quit' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Quit' }));
    expect(screen.getByRole('button', { name: 'Deal' })).toBeInTheDocument();
    expect(loadPractice()).toBeNull();
  });

  it('keeps a finished trick on the table until you tap Next trick, and waits after each hand', async () => {
    const user = userEvent.setup();
    render(<PracticeScreen botDelay={0} />);
    await deal(user, '3');
    let guard = 0;
    // Bid and play for "you", but never tap through a pause: that's what's being tested.
    while (!screen.queryByRole('button', { name: 'Next trick' }) && guard++ < 200) await step(user, { tapThrough: false });
    expect(screen.getByRole('status')).toHaveTextContent(/wins? the trick|Dead trick/);
    await act(() => new Promise((r) => setTimeout(r, 30)));
    // Still there: no timer clears it, and the bots wait.
    expect(screen.getByRole('button', { name: 'Next trick' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next trick' }));
    expect(screen.queryByRole('button', { name: 'Next trick' })).not.toBeInTheDocument();

    guard = 0;
    while (!screen.queryByRole('button', { name: 'See the scores' }) && guard++ < 200) {
      const nextTrick = screen.queryByRole('button', { name: 'Next trick' });
      if (nextTrick) await user.click(nextTrick);
      else await step(user, { tapThrough: false });
    }
    await user.click(screen.getByRole('button', { name: 'See the scores' }));
    expect(screen.getByRole('region', { name: 'Round results' })).toHaveTextContent(/Round 1 results/);
    expect(screen.getByRole('button', { name: 'Deal round 2' })).toBeInTheDocument();
  });

  it('is reachable from the main navigation', async () => {
    const user = userEvent.setup();
    render(<App initial={initialState} repository={new MemoryRepository()} />);
    await user.click(screen.getByRole('button', { name: 'Practice' }));
    expect(screen.getByRole('heading', { name: 'Practice' })).toBeInTheDocument();
  });
});
