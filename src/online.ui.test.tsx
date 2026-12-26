import { StrictMode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { MemoryRepository } from './history/repository';
import { RoomConnection, SERVER_KEY, type SocketFactory, type SocketLike } from './online/connection';
import { parseClientMessage, type RoomView, type ServerMessage } from './online/protocol';
import { GameRoom, type Connection } from './online/room';
import { initialState } from './state/gameReducer';

type User = ReturnType<typeof userEvent.setup>;

/** Connect the app's WebSocket straight to in-memory rooms (no network). */
function inMemoryServer() {
  const rooms = new Map<string, GameRoom>();
  let id = 0;
  const factory: SocketFactory = (url) => {
    const code = url.split('/').pop()!;
    if (!rooms.has(code)) rooms.set(code, new GameRoom(code, { botDelay: 0 }));
    const room = rooms.get(code)!;
    const conn: Connection = {
      id: `ui${id++}`,
      send: (m: ServerMessage) =>
        queueMicrotask(() => {
          if (socket.readyState === 1) socket.onmessage?.({ data: JSON.stringify(m) });
        }),
    };
    const socket: SocketLike = {
      readyState: 0,
      send: (data) => room.receive(conn, parseClientMessage(data)!),
      close: () => {
        socket.readyState = 3;
        room.disconnect(conn);
      },
      onopen: null,
      onmessage: null,
      onclose: null,
    };
    queueMicrotask(() => {
      if (socket.readyState === 3) return; // closed before it opened, like a real WebSocket
      socket.readyState = 1;
      socket.onopen?.({});
      room.connect(conn);
    });
    return socket;
  };
  return { rooms, connect: (code: string) => new RoomConnection(code, 'ws://test', factory) };
}

/** A second player controlled directly through the room (not through the UI). */
function directPlayer(room: GameRoom, name: string) {
  const messages: ServerMessage[] = [];
  const conn: Connection = { id: `direct-${name}`, send: (m) => messages.push(m) };
  room.connect(conn);
  room.receive(conn, { type: 'join', name });
  const view = () => (messages.filter((m) => m.type === 'state').at(-1) as { view: RoomView }).view;
  return { conn, view, send: (m: Parameters<GameRoom['receive']>[1]) => room.receive(conn, m) };
}

afterEach(() => window.history.replaceState(null, '', '/'));

/** Tap Ready when play is paused; on your turn bid 0 or play the first playable card; otherwise wait a moment. */
async function act(user: User) {
  const ready = screen.queryByRole('button', { name: /Next trick|See the scores|Deal round|Ready for round|See final results/ });
  if (ready) return user.click(ready);
  const pad = screen.queryByRole('radiogroup', { name: 'Your bid' });
  if (pad) {
    await user.click(within(pad).getByRole('radio', { name: '0' }));
    return user.click(screen.getByRole('button', { name: 'Confirm bid: 0' }));
  }
  const cards = screen.queryByRole('group', { name: 'Your cards' });
  const playable = cards ? within(cards).queryAllByRole('button').find((b) => !(b as HTMLButtonElement).disabled) : undefined;
  if (playable) return user.click(playable);
  await new Promise((r) => setTimeout(r, 5));
}

describe('online play', () => {
  it('stays connected under React StrictMode (the dev server sets up each screen twice)', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    render(
      <StrictMode>
        <App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />
      </StrictMode>,
    );
    await user.click(screen.getByRole('button', { name: 'Online' }));
    await user.type(screen.getByLabelText('Your name'), 'Seth');
    await user.click(screen.getByRole('button', { name: 'Start a new game' }));
    await screen.findByRole('heading', { name: /^Game / });
    expect(screen.queryByText('Disconnected.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Join game' }));
    expect(await screen.findByText('(you)')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps you in the room and connected while you look at another tab', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    await user.click(screen.getByRole('button', { name: 'Online' }));
    await user.type(screen.getByLabelText('Your name'), 'Seth');
    await user.click(screen.getByRole('button', { name: 'Start a new game' }));
    const heading = await screen.findByRole('heading', { name: /^Game / });
    const code = heading.textContent!.replace('Game ', '').trim();
    await user.click(screen.getByRole('button', { name: 'Join game' }));
    expect(await screen.findByText('(you)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'History' }));
    expect(screen.getByRole('heading', { name: `Game ${code}`, hidden: true })).not.toBeVisible();
    expect(screen.getByRole('heading', { name: 'Game history' })).toBeVisible();
    const watcher = directPlayer(server.rooms.get(code)!, 'Mom');
    expect(watcher.view().seats[0]).toMatchObject({ name: 'Seth', connected: true });
    // The Online tab is marked so you can find your way back.
    await user.click(screen.getByRole('button', { name: 'Online (game in progress)' }));
    expect(screen.getByRole('heading', { name: `Game ${code}` })).toBeVisible();
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.getByText('Mom')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('starts a game, fills seats with computer players, plays it out and offers a rematch', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    await user.click(screen.getByRole('button', { name: 'Online' }));
    await user.type(screen.getByLabelText('Your name'), 'Seth');
    await user.click(screen.getByRole('button', { name: 'Start a new game' }));

    // The lobby: link with the code, and a Join button (you haven't taken a seat yet).
    const heading = await screen.findByRole('heading', { name: /^Game / });
    const code = heading.textContent!.replace('Game ', '').trim();
    expect(window.location.search).toBe(`?room=${code}`);
    expect((screen.getByLabelText('Game link') as HTMLInputElement).value).toContain(`room=${code}`);
    await user.click(screen.getByRole('button', { name: 'Join game' }));
    expect(await screen.findByText('(you)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Need 2 more players' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '+ Add computer player' }));
    await user.click(screen.getByRole('button', { name: '+ Add computer player' }));
    await waitFor(() => expect(screen.getAllByText('Computer')).toHaveLength(2));
    await user.selectOptions(screen.getByLabelText('Starting hand (counts down to 1)'), '2');
    await user.click(screen.getByRole('button', { name: 'Remove Bix' }));
    await waitFor(() => expect(screen.getAllByText('Computer')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '+ Add computer player' }));
    await user.click(await screen.findByRole('button', { name: 'Start game' }));

    expect(await screen.findByText(/Round 1/)).toHaveTextContent('Round 1 of 2');
    for (let i = 0; i < 300 && !screen.queryByRole('heading', { name: /win|Winner|Co-winners/ }); i++) await act(user);
    expect(screen.getByRole('heading', { name: /win|Winner|Co-winners/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(await screen.findByText(/Round 1/)).toBeInTheDocument();
    expect(server.rooms.get(code)).toBeDefined();
  });

  it('joins from a link, waits for the host, plays, and can leave (a computer takes over)', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    // The host creates the room first.
    server.connect('HJKMN').close();
    const room = server.rooms.get('HJKMN')!;
    const host = directPlayer(room, 'Mom');
    window.history.replaceState(null, '', '/?room=HJKMN');

    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    expect(await screen.findByRole('heading', { name: 'Game HJKMN' })).toBeInTheDocument();
    expect(screen.getByText('Mom')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your name'), 'Seth');
    await user.click(screen.getByRole('button', { name: 'Join game' }));
    expect(await screen.findByText('Waiting for Mom to start the game…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add computer/ })).not.toBeInTheDocument();

    host.send({ type: 'addBot' });
    host.send({ type: 'setRules', rules: { ...host.view().rules, maxHandSize: 3 } });
    host.send({ type: 'start' });
    expect(await screen.findByText(/Round 1/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Players' })).toHaveTextContent('Seth (you)');

    await user.click(screen.getByRole('button', { name: 'Scores' }));
    expect(within(screen.getByRole('dialog', { name: 'Scores' })).getByRole('table')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the table' }));

    await user.click(screen.getByRole('button', { name: 'Leave' }));
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { name: 'Play online' })).toBeInTheDocument();
    await waitFor(() => expect(host.view().seats[1]).toMatchObject({ name: 'Seth', botPlaying: true }));
    expect(window.location.search).toBe('');
  });

  it('waits for everyone after a trick; the host can carry on without them', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    server.connect('MNPQR').close();
    const room = server.rooms.get('MNPQR')!;
    const host = directPlayer(room, 'Mom');
    window.history.replaceState(null, '', '/?room=MNPQR');
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    await user.type(await screen.findByLabelText('Your name'), 'Seth');
    await user.click(screen.getByRole('button', { name: 'Join game' }));
    await screen.findByText('Waiting for Mom to start the game…');
    host.send({ type: 'addBot' });
    host.send({ type: 'setRules', rules: { ...host.view().rules, maxHandSize: 3 } });
    host.send({ type: 'start' });
    await screen.findByText(/Round 1/);

    // Mom (driven directly) bids 0 and plays her first legal card; Seth plays through the screen.
    const momActs = () => {
      const v = host.view();
      if (!v.hand || v.waiting || v.hand.turn !== v.you) return;
      if (v.hand.phase === 'bidding') host.send({ type: 'bid', value: 0 });
      else if (v.hand.legal[0]) host.send({ type: 'play', card: v.hand.legal[0] });
    };
    for (let i = 0; i < 200 && !screen.queryByRole('button', { name: 'Next trick' }); i++) {
      momActs();
      const pad = screen.queryByRole('radiogroup', { name: 'Your bid' });
      if (pad) {
        await user.click(within(pad).getByRole('radio', { name: '0' }));
        await user.click(screen.getByRole('button', { name: 'Confirm bid: 0' }));
        continue;
      }
      const playable = within(screen.getByRole('group', { name: 'Your cards' }))
        .queryAllByRole('button')
        .find((b) => !(b as HTMLButtonElement).disabled);
      if (playable) await user.click(playable);
      else await new Promise((r) => setTimeout(r, 5));
    }
    await user.click(screen.getByRole('button', { name: 'Next trick' }));
    expect(await screen.findByRole('button', { name: "✓ You're ready" })).toBeDisabled();
    expect(screen.getByText('Waiting for Mom')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue anyway' })).not.toBeInTheDocument(); // Seth isn't the host

    host.send({ type: 'continue' });
    await waitFor(() => expect(screen.queryByRole('button', { name: "✓ You're ready" })).not.toBeInTheDocument());
    expect(host.view().waiting).toBeNull();
  });

  it('tells a newcomer when the game has already started', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    server.connect('PQRST').close();
    const room = server.rooms.get('PQRST')!;
    const host = directPlayer(room, 'Mom');
    host.send({ type: 'addBot' });
    host.send({ type: 'addBot' });
    host.send({ type: 'start' });
    window.history.replaceState(null, '', '/?room=PQRST');
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    expect(await screen.findByRole('heading', { name: 'This game has already started' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Play online' })).toBeInTheDocument();
  });

  it('shows a clear message instead of a blank screen when the server address is refused', async () => {
    const user = userEvent.setup();
    const refusing = (code: string) =>
      new RoomConnection(code, 'oh-heck.example.workers.dev', () => {
        throw new SyntaxError("Failed to construct 'WebSocket': The URL is invalid.");
      });
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={refusing} />);
    await user.click(screen.getByRole('button', { name: 'Online' }));
    await user.click(screen.getByRole('button', { name: 'Start a new game' }));
    expect(await screen.findByRole('heading', { name: "Can't reach the game server" })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('oh-heck.example.workers.dev');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Play online' })).toBeInTheDocument();
  });

  it('tidies a typed server address when saving, and clearing it goes back to the default', async () => {
    const user = userEvent.setup();
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={inMemoryServer().connect} />);
    await user.click(screen.getByRole('button', { name: 'Online' }));
    await user.click(screen.getByText('Game server'));
    const address = screen.getByLabelText('Game server address');
    await user.clear(address);
    await user.type(address, 'http://192.168.1.20:8787/');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(SERVER_KEY)).toBe('ws://192.168.1.20:8787');
    expect(address).toHaveValue('ws://192.168.1.20:8787');
    expect(screen.getByRole('button', { name: 'Saved' })).toBeInTheDocument();
    await user.clear(address);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(SERVER_KEY)).toBeNull();
    expect((address as HTMLInputElement).value).toMatch(/^ws:\/\/.+:8787$/);
  });

  it('joins by code and saves a custom game server address', async () => {
    const user = userEvent.setup();
    const server = inMemoryServer();
    render(<App initial={initialState} repository={new MemoryRepository()} connectOnline={server.connect} />);
    await user.click(screen.getByRole('button', { name: 'Online' }));
    const join = screen.getByRole('button', { name: 'Join' });
    await user.type(screen.getByLabelText('Game code'), 'k7q');
    expect(join).toBeDisabled();
    await user.type(screen.getByLabelText('Game code'), 'xm');
    await user.click(screen.getByText('Game server'));
    const address = screen.getByLabelText('Game server address');
    await user.clear(address);
    await user.type(address, 'ws://192.168.1.20:8787');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(SERVER_KEY)).toBe('ws://192.168.1.20:8787');
    await user.click(join);
    expect(await screen.findByRole('heading', { name: 'Game K7QXM' })).toBeInTheDocument();
  });
});
