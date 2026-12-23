import { useState } from 'react';
import { useHistory } from '../history/HistoryContext';
import { activePlayers, mergePlayer, renamePlayer } from '../history/service';
import type { PlayerProfile } from '../history/types';
import { leaderboard, percent, playerStats, type PlayerStats } from '../stats/stats';
import { formatDate } from './HistoryScreen';

function winsText(s: PlayerStats): string {
  return s.sharedWins > 0 ? `${s.wins} + ${s.sharedWins} shared` : String(s.wins);
}

/** Wins with the shared count; the word "shared" hides on phones to save width. */
function WinsCell({ s }: { s: PlayerStats }) {
  if (s.sharedWins === 0) return <>{s.wins}</>;
  return (
    <>
      {s.wins} + {s.sharedWins}
      <span className="wins-shared-label"> shared</span>
    </>
  );
}

function round1(n: number | null): string {
  return n === null ? '–' : String(Math.round(n * 10) / 10);
}

export function PlayersScreen({ onOpenPlayer }: { onOpenPlayer: (playerId: string) => void }) {
  const history = useHistory();
  const board = leaderboard(history.games, history.players);
  const played = new Set(board.map((s) => s.playerId));
  const unplayed = activePlayers(history.players).filter((p) => !played.has(p.id));

  return (
    <main className="page">
      <header className="page-header">
        <h1>Players</h1>
        <p className="muted">Ranked by wins. Games ended early count toward bidding stats only.</p>
      </header>

      {board.length === 0 ? (
        <p className="muted">No finished games yet. Stats appear here after your first game.</p>
      ) : (
        <div className="table-wrap">
          <table className="leaderboard">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Player</th>
                <th scope="col" className="col-wide">
                  Games
                </th>
                <th scope="col">Wins</th>
                <th scope="col">Win %</th>
                <th scope="col" className="col-wide">
                  Avg score
                </th>
                <th scope="col">Bids made</th>
              </tr>
            </thead>
            <tbody>
              {board.map((s, i) => (
                <tr key={s.playerId}>
                  <td className="muted">{i + 1}</td>
                  <th scope="row">
                    <button type="button" className="link-button plain" onClick={() => onOpenPlayer(s.playerId)}>
                      {s.name}
                    </button>
                  </th>
                  <td className="col-wide">{s.games}</td>
                  <td>
                    <WinsCell s={s} />
                  </td>
                  <td>{percent(s.winRate)}</td>
                  <td className="col-wide">{round1(s.averageScore)}</td>
                  <td>{percent(s.exactRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {unplayed.length > 0 && (
        <section className="panel">
          <h2>Saved players who haven't played yet</h2>
          <div className="roster">
            {unplayed.map((p) => (
              <button key={p.id} type="button" className="chip-button" onClick={() => onOpenPlayer(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

export function PlayerProfileScreen({
  player,
  onBack,
  onOpenGame,
}: {
  player: PlayerProfile;
  onBack: () => void;
  onOpenGame: (gameId: string) => void;
}) {
  const history = useHistory();
  const s = playerStats(history.games, player, history.players);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(player.name);
  const [mergeTarget, setMergeTarget] = useState('');
  const [confirmMerge, setConfirmMerge] = useState(false);
  const others = activePlayers(history.players).filter((p) => p.id !== player.id);
  const nameTaken = others.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const target = others.find((p) => p.id === mergeTarget);

  const saveName = async () => {
    await history.savePlayers([renamePlayer(player, name)]);
    setRenaming(false);
  };


  return (
    <main className="page">
      <header className="page-header row">
        <button type="button" className="secondary" onClick={onBack}>
          ← Players
        </button>
        {renaming ? (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && !nameTaken) void saveName();
            }}
          >
            <input aria-label="New name" value={name} maxLength={16} onChange={(e) => setName(e.target.value)} autoFocus />
            <button type="submit" className="primary" disabled={!name.trim() || nameTaken}>
              Save
            </button>
            <button type="button" className="secondary" onClick={() => setRenaming(false)}>
              Cancel
            </button>
            {nameTaken && <span className="error-text small-text">Another player already has that name.</span>}
          </form>
        ) : (
          <div className="title-with-action">
            <h1>{player.name}</h1>
            <button type="button" className="link-button" onClick={() => setRenaming(true)}>
              Rename
            </button>
          </div>
        )}
      </header>

      <div className="stat-tiles">
        <Tile label="Games" value={String(s.games)} />
        <Tile label="Wins" value={winsText(s)} sub={s.winRate === null ? undefined : `${percent(s.winRate)} win rate`} />
        <Tile label="Average score" value={round1(s.averageScore)} sub={s.bestScore === null ? undefined : `best ${s.bestScore} · worst ${s.worstScore}`} />
        <Tile label="Bids made" value={percent(s.exactRate)} sub={`${s.exactBids} of ${s.rounds} rounds`} />
        <Tile label="Longest streak" value={String(s.longestStreak)} sub={`bids made in a row · now ${s.currentStreak}`} />
      </div>

      {s.rounds > 0 && (
        <div className="profile-grid">
          <section className="panel">
            <h2>Bidding</h2>
            <dl className="facts">
              <dt>Missed by taking too few</dt>
              <dd>{s.missedUnder}</dd>
              <dt>Missed by taking too many</dt>
              <dd>{s.missedOver}</dd>
              <dt>Zero bids made</dt>
              <dd>
                {s.zeroBidsMade} of {s.zeroBids}
              </dd>
              <dt>Average bid</dt>
              <dd>{percent(s.aggression)} of cards dealt</dd>
            </dl>
          </section>

          <section className="panel">
            <h2>Bids made by hand size</h2>
            <ul className="hand-bars" aria-label="Bids made by hand size">
              {s.byHandSize.map((h) => {
                const rate = h.made / h.rounds;
                return (
                  <li key={h.handSize} title={`${h.handSize} cards: made ${h.made} of ${h.rounds} (${percent(rate)})`}>
                    <span className="hand-label">{h.handSize}</span>
                    <span className="hand-track">
                      <span className="hand-fill" style={{ width: `${rate * 100}%` }} />
                    </span>
                    <span className="hand-value">
                      {percent(rate)} <span className="muted">({h.made}/{h.rounds})</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}

      {s.recent.length > 0 && (
        <section className="panel">
          <h2>Recent games</h2>
          <ul className="recent-list">
            {s.recent.map((g) => (
              <li key={g.gameId}>
                <button type="button" className="history-item" onClick={() => onOpenGame(g.gameId)}>
                  <span className="history-date">{formatDate(g.playedAt)}</span>
                  <span>
                    {g.won ? <span className="crown">♛ </span> : null}
                    {ordinal(g.rank)} of {g.playerCount}
                  </span>
                  <span className="history-winner">{g.score} pts</span>
                  {g.endedEarly && <span className="tag lead">Ended early</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {others.length > 0 && (
        <section className="panel">
          <h2>Merge duplicate</h2>
          <p className="muted small-text">
            If {player.name} was saved twice under different names, merge this profile into the one to keep. All of{' '}
            {player.name}'s games will count for that player.
          </p>
          <div className="button-row start">
            <select aria-label="Merge into" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
              <option value="">Merge {player.name} into…</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button type="button" className="secondary" disabled={!target} onClick={() => setConfirmMerge(true)}>
              Merge
            </button>
          </div>
        </section>
      )}

      {confirmMerge && target && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirmMerge(false)}>
          <div className="dialog small" role="alertdialog" aria-modal="true" aria-labelledby="merge-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="merge-title">
              Merge {player.name} into {target.name}?
            </h2>
            <p className="muted">
              {player.name}'s games will count for {target.name}, and {player.name} disappears from the player list.
            </p>
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirmMerge(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  void history.savePlayers([mergePlayer(player, target)]).then(onBack);
                }}
              >
                Merge
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat-tile">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}
