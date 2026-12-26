import { useEffect, useRef, useState } from 'react';
import { maxAllowedHandSize, standings, winners } from '../engine';
import { gameServerUrl, NAME_KEY, normalizeServerUrl, RoomConnection, SERVER_KEY, type ConnectionState } from '../online/connection';
import { isRoomCode, makeRoomCode, MAX_SEATS, MIN_SEATS, normalizeRoomCode, type RoomView } from '../online/protocol';
import { PlayTable } from './PlayTable';
import { joinNames } from './Scoreboard';

interface Props {
  /** Room code from the link (?room=CODE). */
  initialCode?: string | null;
  /** Make the connection for a room (tests pass a fake). */
  connect?: (code: string) => RoomConnection;
  /** Told when you enter or leave a room (the app marks the Online tab while you're in one). */
  onRoomChange?: (code: string | null) => void;
}

function stored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function setRoomInUrl(code: string | null) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState(null, '', url);
}

export function roomLink(code: string): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

/** Fixed (not re-created per render) so a room's connection isn't torn down while typing. */
const defaultConnect = (code: string) => new RoomConnection(code);

export function OnlineScreen({ initialCode = null, connect = defaultConnect, onRoomChange }: Props) {
  const [code, setCode] = useState<string | null>(initialCode && isRoomCode(initialCode) ? initialCode : null);
  const [name, setName] = useState(() => stored(NAME_KEY, ''));

  useEffect(() => setRoomInUrl(code), [code]);
  const roomChanged = useRef(onRoomChange);
  useEffect(() => {
    roomChanged.current = onRoomChange;
  });
  useEffect(() => roomChanged.current?.(code), [code]);

  if (!code) return <OnlineEntry name={name} setName={setName} onOpen={setCode} />;
  return <OnlineRoom key={code} code={code} name={name} setName={setName} connect={connect} onExit={() => setCode(null)} />;
}

function OnlineEntry({ name, setName, onOpen }: { name: string; setName: (n: string) => void; onOpen: (code: string) => void }) {
  const [joinCode, setJoinCode] = useState('');
  const [server, setServer] = useState(gameServerUrl);
  const [saved, setSaved] = useState(false);
  const normalized = normalizeRoomCode(joinCode);
  return (
    <main className="page narrow">
      <header className="page-header">
        <h1>Play online</h1>
        <p className="muted">Everyone plays on their own device. Start a game and send the link — no account needed.</p>
      </header>
      <section className="panel online-entry">
        <label className="field">
          <span>Your name</span>
          <input value={name} maxLength={16} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="button" className="primary large" onClick={() => onOpen(makeRoomCode())}>
          Start a new game
        </button>
        <div className="or-divider">
          <span>or join one</span>
        </div>
        <form
          className="join-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (isRoomCode(normalized)) onOpen(normalized);
          }}
        >
          <input aria-label="Game code" placeholder="Game code (e.g. K7QXM)" value={joinCode} maxLength={8} onChange={(e) => setJoinCode(e.target.value)} />
          <button type="submit" className="secondary" disabled={!isRoomCode(normalized)}>
            Join
          </button>
        </form>
      </section>
      <details className="panel server-settings">
        <summary>Game server</summary>
        <p className="muted small-text">
          The address of the server that runs online games. Leave it as is unless you're running your own (for example
          <code> npm run server</code> on a computer at home: <code>ws://192.168.1.20:8787</code>).
        </p>
        <form
          className="join-form"
          onSubmit={(e) => {
            e.preventDefault();
            const address = normalizeServerUrl(server);
            setServer(address || gameServerUrl());
            try {
              if (address) localStorage.setItem(SERVER_KEY, address);
              else localStorage.removeItem(SERVER_KEY);
            } catch {
              /* not saved */
            }
            setSaved(true);
          }}
        >
          <input
            aria-label="Game server address"
            value={server}
            onChange={(e) => {
              setServer(e.target.value);
              setSaved(false);
            }}
          />
          <button type="submit" className="secondary">
            {saved ? 'Saved' : 'Save'}
          </button>
        </form>
        <p className="muted small-text">Clear the box and save to go back to the built-in address.</p>
      </details>
    </main>
  );
}

/** What the screens can do with the room (forwarded to whichever connection is open). */
interface RoomActions {
  send: RoomConnection['send'];
  join: RoomConnection['join'];
  leave: RoomConnection['leave'];
}

/**
 * Open the room's connection for as long as the screen is showing. The connection is created
 * inside the effect (not during render), so React's StrictMode — which sets screens up twice in
 * development — closes the first one and opens a fresh one instead of reusing a closed one.
 */
function useConnection(code: string, connect: (code: string) => RoomConnection) {
  const current = useRef<RoomConnection | null>(null);
  const [state, setState] = useState<ConnectionState>({ status: 'connecting', view: null, error: null });
  const [actions] = useState<RoomActions>(() => ({
    send: (m) => current.current?.send(m),
    join: (name) => current.current?.join(name),
    leave: () => current.current?.leave(),
  }));
  useEffect(() => {
    const c = connect(code);
    current.current = c;
    const off = c.subscribe(setState);
    return () => {
      off();
      c.close();
      if (current.current === c) current.current = null;
    };
  }, [code, connect]);
  return { connection: actions, state };
}

function OnlineRoom({
  code,
  name,
  setName,
  connect,
  onExit,
}: {
  code: string;
  name: string;
  setName: (n: string) => void;
  connect: (code: string) => RoomConnection;
  onExit: () => void;
}) {
  const { connection, state } = useConnection(code, connect);
  const { view, status, error } = state;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const leave = () => {
    connection.leave();
    onExit();
  };

  if (status === 'failed') {
    return (
      <main className="page narrow">
        <h1>Can't reach the game server</h1>
        <p className="error-text" role="alert">
          {error}
        </p>
        <p className="muted">
          Check the address under <strong>Online → Game server</strong>. For the Cloudflare server it looks like{' '}
          <code>wss://oh-heck-game-server.your-name.workers.dev</code>.
        </p>
        <button type="button" className="primary" onClick={onExit}>
          Back
        </button>
      </main>
    );
  }

  return (
    <div className="online">
      {status !== 'open' && (
        <div className="connection-banner" role="status">
          {status === 'closed' ? 'Disconnected.' : view ? 'Connection lost — reconnecting…' : `Connecting to the game server (${gameServerUrl()})…`}
        </div>
      )}
      {error && error !== dismissed && (
        <div className="toast" role="alert">
          {error}
          <button type="button" className="link-button" onClick={() => setDismissed(error)}>
            OK
          </button>
        </div>
      )}
      {!view ? null : view.phase === 'lobby' ? (
        <Lobby view={view} name={name} setName={setName} connection={connection} onLeave={leave} />
      ) : view.you === null ? (
        <main className="page narrow">
          <h1>This game has already started</h1>
          <p className="muted">Ask for a new link when it finishes.</p>
          <button type="button" className="secondary" onClick={onExit}>
            Back
          </button>
        </main>
      ) : view.phase === 'playing' ? (
        <OnlineTable view={view} connection={connection} onLeave={leave} />
      ) : (
        <OnlineResults view={view} connection={connection} onLeave={leave} />
      )}
    </div>
  );
}

function Lobby({
  view,
  name,
  setName,
  connection,
  onLeave,
}: {
  view: RoomView;
  name: string;
  setName: (n: string) => void;
  connection: RoomActions;
  onLeave: () => void;
}) {
  const isHost = view.you !== null && view.you === view.hostSeat;
  const link = roomLink(view.code);
  const [copied, setCopied] = useState(false);
  const maxHand = Math.min(13, maxAllowedHandSize(view.rules.decks, Math.max(view.seats.length, MIN_SEATS)));
  const hand = Math.min(view.rules.maxHandSize, maxHand);
  const setRules = (changes: Partial<RoomView['rules']>) => connection.send({ type: 'setRules', rules: { ...view.rules, ...changes } });
  const host = view.hostSeat !== null ? view.seats[view.hostSeat]?.name : null;

  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share) {
      await nav.share({ title: 'Oh Heck', text: `Join my Oh Heck game (code ${view.code})`, url: link }).catch(() => undefined);
      return;
    }
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    setCopied(true);
  };

  return (
    <main className="page narrow">
      <header className="page-header">
        <h1>
          Game <span className="room-code">{view.code}</span>
        </h1>
        <p className="muted">Send the link to everyone who's playing. Empty seats can be filled with computer players.</p>
      </header>

      <section className="panel share-panel">
        <input aria-label="Game link" readOnly value={link} onFocus={(e) => e.target.select()} />
        <button type="button" className="secondary" onClick={() => void share()}>
          {copied ? 'Copied!' : 'Share link'}
        </button>
      </section>

      <section className="panel" aria-labelledby="seats-heading">
        <h2 id="seats-heading">
          Players <span className="muted">({view.seats.length}/{MAX_SEATS})</span>
        </h2>
        <ol className="lobby-seats">
          {view.seats.map((s, i) => (
            <li key={i}>
              <span className={`presence ${s.kind === 'bot' || s.connected ? 'on' : 'off'}`} aria-hidden="true" />
              <span className="lobby-name">
                {s.name}
                {i === view.you && <span className="muted"> (you)</span>}
              </span>
              {i === view.hostSeat && <span className="tag lead">Host</span>}
              {s.kind === 'bot' && <span className="tag lead">Computer</span>}
              {s.kind === 'human' && !s.connected && <span className="muted small-text">away</span>}
              {isHost && i !== view.you && (
                <button type="button" className="icon-button danger" aria-label={`Remove ${s.name}`} onClick={() => connection.send({ type: 'removeSeat', seat: i })}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ol>
        {isHost && (
          <button type="button" className="secondary" disabled={view.seats.length >= MAX_SEATS} onClick={() => connection.send({ type: 'addBot' })}>
            + Add computer player
          </button>
        )}
      </section>

      {view.you === null ? (
        <section className="panel join-panel">
          <form
            className="join-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) connection.join(name.trim());
            }}
          >
            <input aria-label="Your name" placeholder="Your name" value={name} maxLength={16} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="primary" disabled={!name.trim() || view.seats.length >= MAX_SEATS}>
              Join game
            </button>
          </form>
        </section>
      ) : isHost ? (
        <section className="panel host-panel">
          <h2>Rules</h2>
          <label className="field">
            <span>Starting hand (counts down to 1)</span>
            <select value={hand} onChange={(e) => setRules({ maxHandSize: Number(e.target.value) })}>
              {Array.from({ length: maxHand }, (_, i) => maxHand - i).map((n) => (
                <option key={n} value={n}>
                  {n} card{n === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </label>
          <label className="field checkbox">
            <input type="checkbox" checked={view.rules.trumpMustBeBroken ?? true} onChange={(e) => setRules({ trumpMustBeBroken: e.target.checked })} />
            <span>Trump can't be led until it has been played</span>
          </label>
          <button type="button" className="primary large" disabled={view.seats.length < MIN_SEATS} onClick={() => connection.send({ type: 'start' })}>
            {view.seats.length < MIN_SEATS ? `Need ${MIN_SEATS - view.seats.length} more player${MIN_SEATS - view.seats.length > 1 ? 's' : ''}` : 'Start game'}
          </button>
        </section>
      ) : (
        <p className="waiting muted">Waiting for {host ?? 'the host'} to start the game…</p>
      )}

      {view.you !== null && (
        <div className="button-row start">
          <button type="button" className="secondary" onClick={onLeave}>
            Leave game
          </button>
        </div>
      )}
    </main>
  );
}

function OnlineTable({ view, connection, onLeave }: { view: RoomView; connection: RoomActions; onLeave: () => void }) {
  const hand = view.hand!;
  const you = view.you!;
  const rules = view.rules;
  // The hook rule (if on) stops the dealer making the bids add up to the number of tricks.
  const others = hand.bids.reduce<number>((sum, b, i) => sum + (i === you ? 0 : (b ?? 0)), 0);
  const forbidden = rules.hookRule && you === hand.dealer && hand.handSize - others >= 0 ? hand.handSize - others : null;
  return (
    <PlayTable
      mode="online"
      seats={view.seats.map((s) => ({ name: s.name, bot: s.kind === 'bot', away: s.botPlaying }))}
      you={you}
      hand={hand}
      lastTrick={hand.lastTrick}
      yourHand={hand.yourHand}
      legal={hand.legal}
      game={view.game!}
      rules={rules}
      forbiddenBid={forbidden}
      waiting={view.waiting}
      isHost={view.hostSeat === you}
      code={view.code}
      onBid={(value) => connection.send({ type: 'bid', value })}
      onPlay={(card) => connection.send({ type: 'play', card })}
      onReady={() => connection.send({ type: 'ready' })}
      onContinue={() => connection.send({ type: 'continue' })}
      onLeave={onLeave}
      leaveLabel="Leave"
      leaveQuestion="Leave this game?"
      leaveNote="A computer player will take over your seat."
    />
  );
}

function OnlineResults({ view, connection, onLeave }: { view: RoomView; connection: RoomActions; onLeave: () => void }) {
  const game = view.game!;
  const champs = winners(game);
  const rows = standings(game);
  const isHost = view.you === view.hostSeat;
  const youWon = view.you !== null && champs.includes(view.you);
  return (
    <main className="end-screen">
      <div className="winner-card">
        <div className="crown big">♛</div>
        <h1>{youWon ? (champs.length > 1 ? 'You tied for the win!' : 'You win!') : `${champs.length > 1 ? 'Co-winners' : 'Winner'}: ${joinNames(champs.map((s) => game.players[s]))}`}</h1>
        <p className="muted">{rows[0]?.total} points</p>
      </div>
      <ol className="standings">
        {rows.map((r) => (
          <li key={r.player} className={r.rank === 1 ? 'first' : ''}>
            <span className="standing-rank">{r.rank}</span>
            <span className="standing-name">{r.player === view.you ? `${r.name} (you)` : r.name}</span>
            <span className="standing-exact muted">
              {r.exactBids}/{r.roundsPlayed} bids made
            </span>
            <span className="standing-total">{r.total}</span>
          </li>
        ))}
      </ol>
      <div className="button-row">
        <button type="button" className="secondary" onClick={onLeave}>
          Leave
        </button>
        {isHost ? (
          <button type="button" className="primary large" onClick={() => connection.send({ type: 'rematch' })}>
            Rematch
          </button>
        ) : (
          <span className="muted">The host can start a rematch.</span>
        )}
      </div>
    </main>
  );
}
