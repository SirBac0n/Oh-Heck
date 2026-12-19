import { useRef, useState } from 'react';
import { completedRounds, standings, winners } from '../engine';
import { useHistory } from '../history/HistoryContext';
import { backupFileName, parseBackup } from '../history/service';
import type { GameRecord } from '../history/types';
import { liveGames } from '../stats/stats';
import { joinNames, Scoreboard } from './Scoreboard';

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export function HistoryScreen({ onOpenGame }: { onOpenGame: (gameId: string) => void }) {
  const history = useHistory();
  const games = liveGames(history.games).reverse();
  return (
    <main className="page">
      <header className="page-header">
        <h1>Game history</h1>
        <p className="muted">
          {games.length === 0
            ? 'Finished games are saved here automatically.'
            : `${games.length} game${games.length === 1 ? '' : 's'} saved on this device.`}
        </p>
      </header>

      {games.length > 0 && (
        <ul className="history-list">
          {games.map((r) => (
            <li key={r.id}>
              <button type="button" className="history-item" onClick={() => onOpenGame(r.id)}>
                <span className="history-date">{formatDate(r.playedAt)}</span>
                <span className="history-players">{r.game.players.join(', ')}</span>
                <span className="history-winner">
                  <span className="crown">♛</span> {joinNames(winners(r.game).map((s) => r.game.players[s]))}
                  <span className="muted"> · {standings(r.game)[0]?.total}</span>
                </span>
                {r.endedEarly && (
                  <span className="tag lead">
                    Ended early ({completedRounds(r.game).length}/{r.game.rounds.length})
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      <BackupPanel />
    </main>
  );
}

function BackupPanel() {
  const history = useHistory();
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const download = async () => {
    const backup = await history.exportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName();
    a.click();
    URL.revokeObjectURL(url);
    setMessage({ text: `Backup downloaded (${backup.games.length} games, ${backup.players.length} players).` });
  };

  const restore = async (file: File) => {
    try {
      const result = await history.importBackup(parseBackup(await file.text()));
      setMessage({
        text:
          result.games + result.players === 0
            ? 'Nothing new in that backup — this device is already up to date.'
            : `Restored ${result.games} game${result.games === 1 ? '' : 's'} and ${result.players} player${result.players === 1 ? '' : 's'}.`,
      });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    }
  };

  return (
    <section className="panel" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Backup</h2>
      <p className="muted small-text">
        History is stored on this device. Download a backup now and then, or use one to copy history to another
        device. Restoring merges: nothing newer on this device is overwritten.
      </p>
      <div className="button-row start">
        <button type="button" className="secondary" onClick={() => void download()}>
          Download backup
        </button>
        <button type="button" className="secondary" onClick={() => fileInput.current?.click()}>
          Restore from backup…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Backup file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void restore(file);
            e.target.value = '';
          }}
        />
      </div>
      {message && (
        <p className={message.error ? 'error-text' : 'muted'} role={message.error ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
    </section>
  );
}

export function GameDetailScreen({ record, onBack }: { record: GameRecord; onBack: () => void }) {
  const history = useHistory();
  const [confirm, setConfirm] = useState(false);
  const { game } = record;
  const rows = standings(game);
  const champs = winners(game);
  return (
    <main className="page">
      <header className="page-header row">
        <button type="button" className="secondary" onClick={onBack}>
          ← History
        </button>
        <div>
          <h1>{formatDate(record.playedAt)}</h1>
          <p className="muted">
            {champs.length > 1 ? 'Co-winners' : 'Winner'}: {joinNames(champs.map((s) => game.players[s]))}
            {record.endedEarly && ` · ended early after ${completedRounds(game).length} of ${game.rounds.length} rounds`}
          </p>
        </div>
      </header>
      <Scoreboard game={{ ...game, status: 'finished' }} />
      <ol className="standings compact">
        {rows.map((r) => (
          <li key={r.player} className={r.rank === 1 ? 'first' : ''}>
            <span className="standing-rank">{r.rank}</span>
            <span className="standing-name">
              {r.name}
              {game.playerIds?.[r.player] === null && <span className="muted small-text"> (guest)</span>}
            </span>
            <span className="standing-exact muted">
              {r.exactBids}/{r.roundsPlayed} bids made
            </span>
            <span className="standing-total">{r.total}</span>
          </li>
        ))}
      </ol>
      <div className="button-row start">
        <button type="button" className="secondary danger-text" onClick={() => setConfirm(true)}>
          Delete game
        </button>
      </div>
      {confirm && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirm(false)}>
          <div className="dialog small" role="alertdialog" aria-modal="true" aria-labelledby="del-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="del-title">Delete this game?</h2>
            <p className="muted">It will be removed from history and stats on this device.</p>
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() => {
                  void history.deleteGame(record).then(onBack);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
