import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { EditRoundDialog } from './components/EditRoundDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EndScreen } from './components/EndScreen';
import { GameDetailScreen, HistoryScreen } from './components/HistoryScreen';
import { NavBar, type MainView } from './components/NavBar';
import { PlayerProfileScreen, PlayersScreen } from './components/PlayersScreen';
import { PlayingBar } from './components/PlayingBar';
import { OnlineScreen } from './components/OnlineScreen';
import { PracticeScreen } from './components/PracticeScreen';
import type { RoomConnection } from './online/connection';
import { RoundPanel } from './components/RoundPanel';
import { DENSE_FROM, LeaderBanner, Scoreboard } from './components/Scoreboard';
import { SetupScreen } from './components/SetupScreen';
import type { Game, HouseRules } from './engine';
import { HistoryProvider, useHistory } from './history/HistoryContext';
import { createRepository, type HistoryRepository } from './history/repository';
import { activePlayers } from './history/service';
import { gameReducer, type AppState } from './state/gameReducer';
import { loadState, saveState } from './state/storage';
import { useWakeLock } from './state/useWakeLock';

interface Props {
  /** Starting state; defaults to whatever is saved on this device. */
  initial?: AppState;
  /** Where game history is stored; defaults to IndexedDB on this device. */
  repository?: HistoryRepository;
  /** Online connections (tests pass a fake). */
  connectOnline?: (code: string) => RoomConnection;
}

interface Prefill {
  players: string[];
  guests: boolean[];
  rules: HouseRules;
}

export default function App({ initial, repository, connectOnline }: Props) {
  const repo = useMemo(() => repository ?? createRepository(), [repository]);
  return (
    <ErrorBoundary>
      <HistoryProvider repository={repo}>
        <Main initial={initial} connectOnline={connectOnline} />
      </HistoryProvider>
    </ErrorBoundary>
  );
}

/** A game link (?room=CODE) opens straight into that online game. */
function roomFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('room');
}

function Main({ initial, connectOnline }: { initial?: AppState; connectOnline?: (code: string) => RoomConnection }) {
  const [state, dispatch] = useReducer(gameReducer, initial, (i) => i ?? loadState());
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [viewScoreboard, setViewScoreboard] = useState(false);
  const [linkRoom] = useState(roomFromUrl);
  const [view, setView] = useState<MainView>(linkRoom ? 'online' : 'play');
  // Once opened, the online screen stays mounted (hidden on other tabs) so switching tabs
  // doesn't close your connection or drop you out of the room.
  const [onlineOpened, setOnlineOpened] = useState(view === 'online');
  const [inRoom, setInRoom] = useState(false);
  const [openGameId, setOpenGameId] = useState<string | null>(null);
  const [openPlayerId, setOpenPlayerId] = useState<string | null>(null);
  const history = useHistory();
  const game = state.game;

  useEffect(() => saveState(state), [state]);
  useWakeLock(game?.status === 'playing' && view === 'play');

  // Save finished games to history; take a game back out if "undo" reopens it.
  // Latest history API without re-running the effect below on every history reload.
  const historyRef = useRef(history);
  useEffect(() => {
    historyRef.current = history;
  });
  const previous = useRef<{ id: string; status: Game['status'] } | null>(null);
  useEffect(() => {
    if (!history.ready) return;
    const prev = previous.current;
    if (game?.status === 'finished') void historyRef.current.recordGame(game);
    else if (game && prev?.id === game.id && prev.status === 'finished') void historyRef.current.unrecordGame(game.id);
    previous.current = game ? { id: game.id, status: game.status } : null;
  }, [game, history.ready]);

  const navigate = (next: MainView) => {
    setView(next);
    if (next === 'online') setOnlineOpened(true);
    setOpenGameId(null);
    setOpenPlayerId(null);
  };
  const playLabel = !game ? 'New game' : game.status === 'playing' ? 'Back to game' : 'Results';
  const nav = <NavBar current={view} onNavigate={navigate} playLabel={playLabel} onlineLive={inRoom} />;
  const online = onlineOpened ? (
    <div className="online-host" hidden={view !== 'online'}>
      <OnlineScreen initialCode={linkRoom} connect={connectOnline} onRoomChange={(code) => setInRoom(code !== null)} />
    </div>
  ) : null;

  return (
    <>
      {view === 'online' ? nav : renderPage()}
      {online}
    </>
  );

  function renderPage() {

  if (view === 'practice') {
    return (
      <>
        {nav}
        <PracticeScreen />
      </>
    );
  }

  if (view === 'history') {
    const record = history.games.find((r) => r.id === openGameId && r.deletedAt === null);
    return (
      <>
        {nav}
        {record ? (
          <GameDetailScreen record={record} onBack={() => setOpenGameId(null)} />
        ) : (
          <HistoryScreen onOpenGame={setOpenGameId} />
        )}
      </>
    );
  }

  if (view === 'players') {
    const player = history.players.find((p) => p.id === openPlayerId);
    const record = history.games.find((r) => r.id === openGameId && r.deletedAt === null);
    return (
      <>
        {nav}
        {record ? (
          <GameDetailScreen record={record} onBack={() => setOpenGameId(null)} />
        ) : player ? (
          <PlayerProfileScreen player={player} onBack={() => setOpenPlayerId(null)} onOpenGame={setOpenGameId} />
        ) : (
          <PlayersScreen onOpenPlayer={setOpenPlayerId} />
        )}
      </>
    );
  }

  if (!game) {
    return (
      <>
        {nav}
        <SetupScreen
          initialPlayers={prefill?.players}
          initialGuests={prefill?.guests}
          initialRules={prefill?.rules}
          savedPlayers={activePlayers(history.players)}
          onStart={(players, firstDealer, rules, guests) => {
            void history.resolvePlayers(players, guests).then((playerIds) =>
              dispatch({ type: 'START_GAME', players, firstDealer, rules, playerIds }),
            );
          }}
        />
      </>
    );
  }

  const newPlayers = () => {
    setPrefill({
      players: game.players,
      guests: game.players.map((_, i) => game.playerIds?.[i] === null),
      rules: game.rules,
    });
    setViewScoreboard(false);
    dispatch({ type: 'NEW_GAME' });
  };

  if (game.status === 'finished' && !viewScoreboard) {
    return (
      <>
        {nav}
        <EndScreen
          game={game}
          onShowScoreboard={() => setViewScoreboard(true)}
          onNewGame={newPlayers}
          onRematch={() =>
            dispatch({
              type: 'START_GAME',
              players: game.players,
              playerIds: game.playerIds,
              firstDealer: (game.firstDealer + 1) % game.players.length,
              rules: game.rules,
            })
          }
        />
      </>
    );
  }

  return (
    <GameScreen
      state={state}
      game={game}
      dispatch={dispatch}
      onBackToResults={() => setViewScoreboard(false)}
      onNewGame={newPlayers}
    />
  );
  }
}

interface GameScreenProps {
  state: AppState;
  game: Game;
  dispatch: React.Dispatch<Parameters<typeof gameReducer>[1]>;
  onBackToResults: () => void;
  onNewGame: () => void;
}

function GameScreen({ state, game, dispatch, onBackToResults, onNewGame }: GameScreenProps) {
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<'end' | 'new' | null>(null);
  const finished = game.status === 'finished';
  const phase = finished ? null : game.rounds[game.currentRound]?.phase;
  const playing = phase === 'playing';
  // With many players, entering tricks gets the whole screen (two columns of players).
  const wideTricks = phase === 'tricks' && game.players.length >= DENSE_FROM;

  return (
    <div className="game-screen">
      <header className="top-bar">
        <LeaderBanner game={game} />
        <div className="top-actions">
          <button
            type="button"
            className="secondary"
            disabled={state.history.length === 0}
            onClick={() => dispatch({ type: 'UNDO' })}
          >
            ↶ Undo
          </button>
          {finished ? (
            <button type="button" className="primary" onClick={onBackToResults}>
              Results
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => setConfirm('end')}>
              End game
            </button>
          )}
          <button type="button" className="secondary" onClick={() => setConfirm('new')}>
            New game
          </button>
        </div>
      </header>

      {state.error && (
        <div className="toast" role="alert">
          {state.error}
          <button type="button" className="link-button" onClick={() => dispatch({ type: 'CLEAR_ERROR' })}>
            Dismiss
          </button>
        </div>
      )}

      {playing && <PlayingBar game={game} dispatch={dispatch} />}

      <div className={`game-layout ${finished || playing || wideTricks ? 'full' : ''}`}>
        {!wideTricks && <Scoreboard game={game} onEditRound={setEditing} large={finished || playing} />}
        {!finished && !playing && <RoundPanel game={game} dispatch={dispatch} />}
      </div>

      {editing !== null && (
        <EditRoundDialog game={game} roundIndex={editing} dispatch={dispatch} onClose={() => setEditing(null)} />
      )}

      {confirm && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirm(null)}>
          <div className="dialog small" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="confirm-title">{confirm === 'end' ? 'End the game now?' : 'Start a new game?'}</h2>
            <p className="muted">
              {confirm === 'end'
                ? 'Scores so far become final. You can still undo.'
                : 'This game will be cleared from the tablet.'}
            </p>
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() => {
                  if (confirm === 'end') dispatch({ type: 'END_GAME' });
                  else onNewGame();
                  setConfirm(null);
                }}
              >
                {confirm === 'end' ? 'End game' : 'New game'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
