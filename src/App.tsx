import { useEffect, useReducer, useState } from 'react';
import { EditRoundDialog } from './components/EditRoundDialog';
import { EndScreen } from './components/EndScreen';
import { PlayingBar } from './components/PlayingBar';
import { RoundPanel } from './components/RoundPanel';
import { DENSE_FROM, LeaderBanner, Scoreboard } from './components/Scoreboard';
import { SetupScreen } from './components/SetupScreen';
import type { Game, HouseRules } from './engine';
import { gameReducer, type AppState } from './state/gameReducer';
import { loadState, saveState } from './state/storage';
import { useWakeLock } from './state/useWakeLock';

interface Props {
  /** Starting state; defaults to whatever is saved on this device. */
  initial?: AppState;
}

interface Prefill {
  players: string[];
  rules: HouseRules;
}

export default function App({ initial }: Props) {
  const [state, dispatch] = useReducer(gameReducer, initial, (i) => i ?? loadState());
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [viewScoreboard, setViewScoreboard] = useState(false);
  const game = state.game;

  useEffect(() => saveState(state), [state]);
  useWakeLock(game?.status === 'playing');

  if (!game) {
    return (
      <SetupScreen
        initialPlayers={prefill?.players}
        initialRules={prefill?.rules}
        onStart={(players, firstDealer, rules) =>
          dispatch({ type: 'START_GAME', players, firstDealer, rules })
        }
      />
    );
  }

  const newPlayers = () => {
    setPrefill({ players: game.players, rules: game.rules });
    setViewScoreboard(false);
    dispatch({ type: 'NEW_GAME' });
  };

  if (game.status === 'finished' && !viewScoreboard) {
    return (
      <EndScreen
        game={game}
        onShowScoreboard={() => setViewScoreboard(true)}
        onNewGame={newPlayers}
        onRematch={() =>
          dispatch({
            type: 'START_GAME',
            players: game.players,
            firstDealer: (game.firstDealer + 1) % game.players.length,
            rules: game.rules,
          })
        }
      />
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
