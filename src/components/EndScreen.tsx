import { standings, winners, type Game } from '../engine';
import { joinNames } from './Scoreboard';

interface Props {
  game: Game;
  onRematch: () => void;
  onNewGame: () => void;
  onShowScoreboard: () => void;
}

export function EndScreen({ game, onRematch, onNewGame, onShowScoreboard }: Props) {
  const win = winners(game);
  const rows = standings(game);
  const names = win.map((p) => game.players[p]);
  return (
    <main className="end-screen">
      <div className="winner-card">
        <div className="crown big">♛</div>
        <h1>
          {win.length > 1 ? 'Co-winners' : 'Winner'}: {joinNames(names)}
        </h1>
        <p className="muted">{rows[0]?.total} points</p>
      </div>
      <ol className="standings">
        {rows.map((r) => (
          <li key={r.player} className={r.rank === 1 ? 'first' : ''}>
            <span className="standing-rank">{r.rank}</span>
            <span className="standing-name">{r.name}</span>
            <span className="standing-exact muted">
              {r.exactBids}/{r.roundsPlayed} bids made ({r.roundsPlayed ? Math.round((100 * r.exactBids) / r.roundsPlayed) : 0}%)
            </span>
            <span className="standing-total">{r.total}</span>
          </li>
        ))}
      </ol>
      <div className="button-row">
        <button type="button" className="secondary" onClick={onShowScoreboard}>
          View scoreboard
        </button>
        <button type="button" className="secondary" onClick={onNewGame}>
          New players
        </button>
        <button type="button" className="primary large" onClick={onRematch}>
          Rematch
        </button>
      </div>
    </main>
  );
}
