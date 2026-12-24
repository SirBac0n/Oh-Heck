import { useEffect, useRef, useState } from 'react';
import { maxAllowedHandSize, scoreRound, standings, winners } from '../engine';
import { cardId, rankLabel, sameCard, sortHand } from '../cards/deck';
import { gameServerUrl, NAME_KEY, normalizeServerUrl, RoomConnection, SERVER_KEY, type ConnectionState } from '../online/connection';
import { isRoomCode, makeRoomCode, MAX_SEATS, MIN_SEATS, normalizeRoomCode, type RoomView } from '../online/protocol';
import { PlayingCard } from './PracticeScreen';
import { joinNames, Scoreboard } from './Scoreboard';
import { SUIT_NAME } from './suits';

interface Props {
  /** Room code from the link (?room=CODE). */
  initialCode?: string | null;
  /** Make the connection for a room (tests pass a fake). */
  connect?: (code: string) => RoomConnection;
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

export function OnlineScreen({ initialCode = null, connect = defaultConnect }: Props) {
  const [code, setCode] = useState<string | null>(initialCode && isRoomCode(initialCode) ? initialCode : null);
  const [name, setName] = useState(() => stored(NAME_KEY, ''));

  useEffect(() => setRoomInUrl(code), [code]);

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
  const game = view.game!;
  const hand = view.hand!;
  const you = view.you!;
  const n = view.seats.length;
  const round = game.rounds[game.currentRound]!;
  const [scores, setScores] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const showing = hand.showingTrick && hand.lastTrick ? hand.lastTrick : null;
  const tablePlays = showing ? showing.plays : hand.currentTrick;
  const cancelled = showing ? showing.cancelled : [];
  const yourTurn = !showing && hand.turn === you && hand.phase !== 'done';
  const mustBreak = (view.rules.trumpMustBeBroken ?? true) && hand.trump !== null;
  const leadSeat = showing ? showing.leader : hand.leader;
  const name = (seat: number) => (seat === you ? 'You' : view.seats[seat]!.name);

  return (
    <div className="practice">
      <header className="practice-bar">
        <div className="practice-info">
          <div className="round-title">
            Round {round.index + 1} <span className="muted">of {game.rounds.length}</span>
            <span className="playing-cards"> · {round.handSize} card{round.handSize === 1 ? '' : 's'}</span>
          </div>
          <div className="playing-facts">
            <span>
              Dealer <strong>{view.seats[hand.dealer]!.name}</strong>
            </span>
            {mustBreak && <span>{hand.trumpBroken ? 'Trump broken' : 'Trump not broken yet'}</span>}
            <span>Game {view.code}</span>
          </div>
        </div>
        <div className="practice-trump" aria-label={hand.trumpCard ? `Trump card: ${rankLabel(hand.trumpCard.rank)} of ${SUIT_NAME[hand.trumpCard.suit]}` : 'No trump'}>
          {hand.trumpCard ? <PlayingCard card={hand.trumpCard} label="Trump card" /> : <span className="no-trump">No trump</span>}
          <span className="trump-label">Trump</span>
        </div>
        <div className="practice-actions">
          <button type="button" className="secondary" onClick={() => setScores(true)}>
            Scores
          </button>
          <button type="button" className="secondary" onClick={() => setConfirmLeave(true)}>
            Leave
          </button>
        </div>
      </header>

      <ol className="seats" aria-label="Players">
        {Array.from({ length: n }, (_, i) => (you + 1 + i) % n).map((seat) => {
          const s = view.seats[seat]!;
          const played = tablePlays.findIndex((p) => p.seat === seat);
          return (
            <li
              key={seat}
              className={`seat ${!showing && hand.turn === seat && hand.phase !== 'done' ? 'turn' : ''} ${showing && showing.winner === seat ? 'won' : ''} ${seat === you ? 'you' : ''}`}
              aria-current={!showing && hand.turn === seat ? 'step' : undefined}
            >
              <span className="seat-name">
                <span className="seat-player">{seat === you ? `${s.name} (you)` : s.name}</span>
                {seat === hand.dealer && <span className="tag dealer">D</span>}
                {seat === leadSeat && hand.phase !== 'bidding' && <span className="tag lead">Led</span>}
                {s.kind === 'bot' && (
                  <span className="tag lead" title="Computer player">
                    CPU
                  </span>
                )}
                {s.botPlaying && (
                  <span className="tag away" title="Away — a computer is playing for them">
                    Away
                  </span>
                )}
              </span>
              <span className="seat-score">{hand.bids[seat] === null ? 'bidding…' : `bid ${hand.bids[seat]} · won ${hand.tricksWon[seat]}`}</span>
              <span className="seat-card">
                {played >= 0 ? <PlayingCard card={tablePlays[played]!.card} dim={cancelled[played]} /> : <span className="card-slot" />}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="trick-status" role="status">
        {showing
          ? showing.winner === null
            ? 'Dead trick — every card cancelled. Same leader again.'
            : `${showing.winner === you ? 'You win' : `${name(showing.winner)} wins`} the trick${showing.cancelled.some(Boolean) ? ' (identical cards cancelled)' : ''}.`
          : hand.phase === 'bidding'
            ? hand.turn === you
              ? 'Your bid'
              : `${name(hand.turn)} is bidding…`
            : hand.phase === 'playing'
              ? hand.turn === you
                ? hand.currentTrick.length === 0
                  ? 'Your lead'
                  : 'Your turn'
                : `${name(hand.turn)} is playing…`
              : null}
      </div>

      {hand.phase === 'done' && !showing ? (
        <RoundResults view={view} />
      ) : (
        <section className="your-hand" aria-label="Your hand">
          {hand.phase === 'bidding' && yourTurn && (
            <div className="number-pad" role="group" aria-label="Your bid">
              {Array.from({ length: hand.handSize + 1 }, (_, v) => (
                <button key={v} type="button" className="number-button" onClick={() => connection.send({ type: 'bid', value: v })}>
                  {v}
                </button>
              ))}
            </div>
          )}
          <div className="hand-cards" role="group" aria-label="Your cards">
            {sortHand(hand.yourHand, hand.trump).map((card) => {
              const canPlay = yourTurn && hand.phase === 'playing' && hand.legal.some((c) => sameCard(c, card));
              return (
                <PlayingCard
                  key={cardId(card)}
                  card={card}
                  disabled={!canPlay}
                  dim={yourTurn && hand.phase === 'playing' && !canPlay}
                  onClick={() => connection.send({ type: 'play', card })}
                />
              );
            })}
          </div>
        </section>
      )}

      {scores && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setScores(false)}>
          <div className="dialog wide" role="dialog" aria-modal="true" aria-label="Scores" onClick={(e) => e.stopPropagation()}>
            <Scoreboard game={game} />
            <div className="button-row">
              <button type="button" className="primary" onClick={() => setScores(false)}>
                Back to the table
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmLeave && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirmLeave(false)}>
          <div className="dialog small" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="leave-title">Leave this game?</h2>
            <p className="muted">A computer player will take over your seat.</p>
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirmLeave(false)}>
                Stay
              </button>
              <button type="button" className="primary danger" onClick={onLeave}>
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RoundResults({ view }: { view: RoomView }) {
  const game = view.game!;
  const round = game.rounds[game.currentRound]!;
  const points = scoreRound(round, game.rules);
  const last = game.currentRound === game.rounds.length - 1;
  return (
    <section className="panel round-summary" aria-label="Round results">
      <h2>Round {round.index + 1} results</h2>
      <ul className="summary-list">
        {view.seats.map((s, seat) => {
          const made = round.bids[seat] === round.tricks[seat];
          return (
            <li key={seat} className={made ? 'made' : 'missed'}>
              <span>{seat === view.you ? `${s.name} (you)` : s.name}</span>
              <span className="muted">
                bid {round.bids[seat]} · took {round.tricks[seat]}
              </span>
              <span className="summary-points">{made ? `+${points[seat]}` : '0'}</span>
            </li>
          );
        })}
      </ul>
      <p className="muted">{last ? 'Final results coming up…' : 'Next round is being dealt in a few seconds…'}</p>
    </section>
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
