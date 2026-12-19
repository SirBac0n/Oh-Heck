import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { HOUSE_RULES } from './engine';
import { MemoryRepository } from './history/repository';
import { ensureDefaultGroup, exportBackup, newPlayer, recordGame } from './history/service';
import { initialState } from './state/gameReducer';
import { createGame } from './engine';

type User = ReturnType<typeof userEvent.setup>;

/** Start a 1-card game from the setup screen with these names (all saved players). */
async function startOneCardGame(user: User, names: string[], guests: number[] = []) {
  await user.click(screen.getByRole('button', { name: 'Customize' }));
  const hand = screen.getByLabelText(/Starting hand/);
  await user.clear(hand);
  await user.type(hand, '1');
  while (screen.getAllByRole('textbox').length > names.length) {
    const rows = screen.getAllByRole('textbox').length;
    await user.click(screen.getByRole('button', { name: `Remove player ${rows}` }));
  }
  const inputs = screen.getAllByRole('textbox');
  for (const [i, n] of names.entries()) {
    await user.clear(inputs[i]!);
    await user.type(inputs[i]!, n);
  }
  for (const i of guests) await user.click(screen.getByRole('button', { name: `${names[i]} is a guest` }));
  await user.click(screen.getByRole('button', { name: 'Start game' }));
  await screen.findByText(/of 1/);
}

/** Play the single round: bids in bidding order, tricks pre-filled from bids. */
async function playRound(user: User, bids: number[]) {
  await user.click(screen.getByRole('radio', { name: 'Hearts' }));
  for (const b of bids) {
    const pad = screen.getByRole('group', { name: /^Bid for/ });
    await user.click(within(pad).getByRole('button', { name: String(b) }));
  }
  await user.click(screen.getByRole('button', { name: /Lock bids/ }));
  await user.click(screen.getByRole('button', { name: 'Hand done — enter tricks' }));
  await user.click(screen.getByRole('button', { name: 'Finish game' }));
}

describe('player history', () => {
  it('saves new players, records the finished game, and shows history and stats', async () => {
    const user = userEvent.setup();
    const repo = new MemoryRepository();
    render(<App initial={initialState} repository={repo} />);
    await startOneCardGame(user, ['Seth', 'Mom', 'Dad', 'Sam'], [3]);
    // Dealer is Seth: Mom, Dad, Sam, then Seth bid. Mom bids 1 and takes the only trick.
    await playRound(user, [1, 0, 0, 0]);
    expect(await screen.findByRole('heading', { name: /Winner: Mom/ })).toBeInTheDocument();

    const group = await ensureDefaultGroup(repo);
    await waitFor(async () => expect(await repo.getGames(group.id)).toHaveLength(1));
    const [saved] = await repo.getGames(group.id);
    const profiles = await repo.getPlayers(group.id);
    // Sam played as a guest, so only three profiles were created.
    expect(profiles.map((p) => p.name).sort()).toEqual(['Dad', 'Mom', 'Seth']);
    expect(saved!.game.playerIds?.[3]).toBeNull();

    await user.click(screen.getByRole('button', { name: 'History' }));
    const item = await screen.findByRole('button', { name: /Seth, Mom, Dad, Sam/ });
    expect(item).toHaveTextContent('♛ Mom · 11');
    await user.click(item);
    expect(screen.getByText('(guest)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '← History' }));

    await user.click(screen.getByRole('button', { name: 'Players' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    // Dad and Seth made their 0 bids (10 points each); ties are listed by name.
    expect(rows.map((r) => r.textContent)).toEqual(['1Mom11100%11100%', '2Dad100%10100%', '3Seth100%10100%']);
    expect(screen.queryByText('Sam')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mom' }));
    expect(screen.getByRole('heading', { name: 'Mom' })).toBeInTheDocument();
    expect(screen.getByText('Bids made').nextSibling).toHaveTextContent('100%');
    expect(screen.getByRole('list', { name: 'Bids made by hand size' })).toHaveTextContent('1100% (1/1)');
    expect(screen.getByRole('button', { name: /1st of 4/ })).toBeInTheDocument();
  });

  it('offers saved players on the setup screen and matches them by name', async () => {
    const user = userEvent.setup();
    const repo = new MemoryRepository();
    const group = await ensureDefaultGroup(repo, 1);
    const grandma = newPlayer(group.id, 'Grandma', 1);
    await repo.putPlayers([grandma, newPlayer(group.id, 'Aunt Jo', 1)]);
    render(<App initial={initialState} repository={repo} />);
    const roster = await screen.findByRole('group', { name: 'Saved players' });
    await user.click(within(roster).getByRole('button', { name: '+ Grandma' }));
    expect(screen.getByLabelText('Player 1 name')).toHaveValue('Grandma');
    expect(within(roster).queryByRole('button', { name: '+ Grandma' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Grandma is a guest' })).toHaveTextContent('Saved');
    await user.type(screen.getByLabelText('Player 2 name'), 'Newbie');
    expect(screen.getByRole('button', { name: 'Newbie is a guest' })).toHaveTextContent('New');
    // Fill every row, then a pick adds a new seat at the end.
    await user.type(screen.getByLabelText('Player 3 name'), 'C');
    await user.type(screen.getByLabelText('Player 4 name'), 'D');
    await user.click(within(roster).getByRole('button', { name: '+ Aunt Jo' }));
    expect(screen.getByLabelText('Player 5 name')).toHaveValue('Aunt Jo');
    await user.click(screen.getByRole('button', { name: 'Start game' }));
    await screen.findByText(/of 10/);
    await waitFor(async () => expect((await repo.getPlayers(group.id)).map((p) => p.name).sort()).toEqual(['Aunt Jo', 'C', 'D', 'Grandma', 'Newbie']));
    // No duplicate Grandma: the existing profile was reused.
  });

  it('keeps guest flags for "New players", and rematch reuses the same profiles', async () => {
    const user = userEvent.setup();
    const repo = new MemoryRepository();
    render(<App initial={initialState} repository={repo} />);
    await startOneCardGame(user, ['A', 'B', 'C'], [2]);
    await playRound(user, [1, 0, 0]);
    await user.click(await screen.findByRole('button', { name: 'Rematch' }));
    await screen.findByText(/of 1/);
    await user.click(screen.getByRole('button', { name: 'New game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'New game' }));
    expect(screen.getByRole('button', { name: 'C is a guest' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'A is a guest' })).toHaveAttribute('aria-pressed', 'false');
    const group = await ensureDefaultGroup(repo);
    expect(await repo.getPlayers(group.id)).toHaveLength(2);
  });

  it('undo after the last round takes the game back out of history', async () => {
    const user = userEvent.setup();
    const repo = new MemoryRepository();
    render(<App initial={initialState} repository={repo} />);
    await startOneCardGame(user, ['A', 'B', 'C']);
    await playRound(user, [1, 0, 0]);
    await user.click(await screen.findByRole('button', { name: 'View scoreboard' }));
    const group = await ensureDefaultGroup(repo);
    await waitFor(async () => expect((await repo.getGames(group.id))[0]?.deletedAt).toBeNull());
    await user.click(screen.getByRole('button', { name: '↶ Undo' }));
    await waitFor(async () => expect((await repo.getGames(group.id))[0]?.deletedAt).not.toBeNull());
    await user.click(screen.getByRole('button', { name: 'Finish game' }));
    await waitFor(async () => expect((await repo.getGames(group.id))[0]?.deletedAt).toBeNull());
  });
});

describe('managing history', () => {
  /** Two games: Mom wins the first; "Mother" (a duplicate of Mom) plays the second, which Dad wins. */
  async function seeded() {
    const repo = new MemoryRepository();
    const group = await ensureDefaultGroup(repo, 1);
    const mom = newPlayer(group.id, 'Mom', 1);
    const mother = newPlayer(group.id, 'Mother', 1);
    const dad = newPlayer(group.id, 'Dad', 1);
    await repo.putPlayers([mom, mother, dad]);
    const play = async (id: string, ids: (string | null)[], bids: number[], at: number) => {
      const base = createGame(['P1', 'P2', 'Guest'], 0, { ...HOUSE_RULES, maxHandSize: 1 }, at, id, ids);
      await recordGame(repo, group.id, {
        ...base,
        status: 'finished',
        finishedAt: at + 1,
        rounds: [{ ...base.rounds[0]!, trump: 'clubs', bids, tricks: bids, phase: 'complete' }],
      });
    };
    await play('g1', [mom.id, dad.id, null], [1, 0, 0], 10);
    await play('g2', [mother.id, dad.id, null], [0, 1, 0], 20);
    return { repo, group, mom, mother };
  }

  it('renames and merges players', async () => {
    const user = userEvent.setup();
    const { repo, group, mom } = await seeded();
    render(<App initial={initialState} repository={repo} />);
    await user.click(screen.getByRole('button', { name: 'Players' }));
    await user.click(await screen.findByRole('button', { name: 'Mother' }));

    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await user.clear(screen.getByLabelText('New name'));
    await user.type(screen.getByLabelText('New name'), 'dad');
    expect(screen.getByText('Another player already has that name.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New name'));
    await user.type(screen.getByLabelText('New name'), 'Mama');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Mama' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Merge into'), mom.id);
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Merge' }));
    // Back on the leaderboard: Mama is gone and her game now counts for Mom (2 games, 1 win).
    const rows = await screen.findAllByRole('row');
    expect(rows.slice(1).map((r) => r.textContent)).toEqual(['1Dad2150%10.5100%', '2Mom2150%10.5100%']);
    expect((await repo.getPlayers(group.id)).find((p) => p.name === 'Mama')?.mergedInto).toBe(mom.id);
  });

  it('opens a game from a player profile and deletes it after confirming', async () => {
    const user = userEvent.setup();
    const { repo, group } = await seeded();
    render(<App initial={initialState} repository={repo} />);
    await user.click(screen.getByRole('button', { name: 'Players' }));
    await user.click(await screen.findByRole('button', { name: 'Dad' }));
    expect(screen.getAllByRole('button', { name: /of 3/ })).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: /of 3/ })[0]!);
    await user.click(screen.getByRole('button', { name: 'Delete game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Delete game' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await repo.getGames(group.id)).filter((r) => r.deletedAt !== null)).toHaveLength(1));
    // Back on Dad's profile with one game left.
    expect(await screen.findByRole('heading', { name: 'Dad' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /of 3/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'History' }));
    expect(screen.getByText('1 game saved on this device.')).toBeInTheDocument();
  });

  it('downloads a backup and restores one', async () => {
    const user = userEvent.setup();
    const { repo } = await seeded();
    const createUrl = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<App initial={initialState} repository={repo} />);
    await user.click(screen.getByRole('button', { name: 'History' }));
    await user.click(await screen.findByRole('button', { name: 'Download backup' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Backup downloaded (2 games, 3 players).');
    expect(click).toHaveBeenCalled();

    // Restore a backup from another device into a fresh one.
    const backup = await exportBackup(repo);
    cleanup();
    render(<App initial={initialState} repository={new MemoryRepository()} />);
    await user.click(screen.getByRole('button', { name: 'History' }));
    const input = await screen.findByLabelText('Backup file');
    await user.upload(input, new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' }));
    expect(await screen.findByText('Restored 2 games and 3 players.')).toBeInTheDocument();
    await user.upload(input, new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' }));
    expect(await screen.findByText(/Nothing new in that backup/)).toBeInTheDocument();
    await user.upload(input, new File(['nope'], 'b.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("isn't JSON");
    click.mockRestore();
  });
});
