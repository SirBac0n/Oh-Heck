import { useEffect, useRef } from 'react';
import { leaders, scoreSheet, standings, type Game, type Round } from '../engine';
import { SUIT_NAME, SUIT_SYMBOL, suitColorClass } from './suits';

interface Props {
  game: Game;
  onEditRound?: (roundIndex: number) => void;
  /** Full-width, larger text: used while a hand is being played and after the game. */
  large?: boolean;
}

/** From this many players, the full-size board puts each cell on one line so rows can be taller text. */
export const DENSE_FROM = 7;

/** Players are rows, rounds are columns, with the running total in the last column. */
export function Scoreboard({ game, onEditRound, large = false }: Props) {
  const sheet = scoreSheet(game);
  const byRound = new Map(sheet.map((row) => [row.round.index, row]));
  const lead = new Set(leaders(game));
  const ranks = new Map(standings(game).map((s) => [s.player, s.rank]));
  const totals = sheet.at(-1)?.totals ?? game.players.map(() => 0);
  const current = game.status === 'playing' ? game.rounds[game.currentRound] : undefined;

  // On narrow screens the board scrolls sideways: keep the current round in view.
  const wrapRef = useRef<HTMLDivElement>(null);
  const currentHeadRef = useRef<HTMLTableCellElement>(null);
  const focusIndex = current?.index ?? sheet.at(-1)?.round.index ?? 0;
  useEffect(() => {
    const wrap = wrapRef.current;
    const head = currentHeadRef.current;
    if (!wrap || !head || wrap.scrollWidth <= wrap.clientWidth) return;
    // Show as many earlier rounds as fit, starting on a whole column right after the
    // pinned names, so no half-cut column peeks out beside them.
    const cells = [...wrap.querySelectorAll<HTMLElement>('thead th')];
    const nameWidth = cells[0]?.offsetWidth ?? 0;
    const totalWidth = cells.at(-1)?.offsetWidth ?? 0;
    const room = wrap.clientWidth - nameWidth - totalWidth;
    const rounds = cells.slice(1, -1);
    const end = head.offsetLeft + head.offsetWidth;
    const first = rounds.find((c) => end - c.offsetLeft <= room) ?? head;
    wrap.scrollLeft = Math.max(0, first.offsetLeft - nameWidth);
    // Fine-tune with on-screen positions (handles fractional column widths).
    const nameCell = cells[0];
    if (nameCell) {
      wrap.scrollLeft += first.getBoundingClientRect().left - nameCell.getBoundingClientRect().right;
    }
  }, [focusIndex, game.players.length]);

  const columnClass = (round: Round) =>
    byRound.has(round.index) ? 'done' : current?.index === round.index ? 'current' : 'future';

  return (
    <div
      ref={wrapRef}
      className={`scoreboard-wrap ${large ? 'expanded' : ''} ${large && game.players.length >= DENSE_FROM ? 'dense' : ''}`}
      style={{ '--rows': game.players.length } as React.CSSProperties}
    >
      <table className="scoreboard">
        <thead>
          <tr>
            <th scope="col" className="player-col">
              Player
            </th>
            {game.rounds.map((round) => (
              <th
                key={round.index}
                ref={round.index === focusIndex ? currentHeadRef : undefined}
                scope="col"
                className={`round-head ${columnClass(round)}`}
              >
                <RoundLabel round={round} editable={byRound.has(round.index) && !!onEditRound} onEdit={onEditRound} />
              </th>
            ))}
            <th scope="col" className="total-col">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {game.players.map((name, seat) => (
            <tr key={seat} className={lead.has(seat) ? 'leader' : ''}>
              <th scope="row" className="player-col">
                <span className="player-head">
                  {lead.has(seat) && (
                    <span className="crown" aria-label="In the lead">
                      ♛
                    </span>
                  )}
                  <span className="player-name">{name}</span>
                  {current?.dealer === seat && (
                    <span className="tag dealer" title="Dealing this round">
                      D
                    </span>
                  )}
                </span>
              </th>
              {game.rounds.map((round) => {
                const row = byRound.get(round.index);
                if (row) {
                  const bid = round.bids[seat];
                  const took = round.tricks[seat];
                  const made = bid === took;
                  const points = row.points[seat] as number;
                  return (
                    <td
                      key={round.index}
                      className={made ? 'made' : 'missed'}
                      title={`Bid ${bid}, took ${took}: ${made ? '+' : ''}${points} points`}
                    >
                      <span className="cell-total">{row.totals[seat]}</span>
                      <span className="cell-detail">
                        {bid}/{took}
                      </span>
                    </td>
                  );
                }
                if (current?.index === round.index) {
                  const bid = round.bids[seat];
                  return (
                    <td key={round.index} className="pending">
                      <span className="cell-bid">{bid === null ? '·' : bid}</span>
                      {bid !== null && <span className="cell-detail">bid</span>}
                    </td>
                  );
                }
                return <td key={round.index} className="future" />;
              })}
              <td className="total-col">
                <span className="foot-total">{totals[seat]}</span>
                <span className="foot-rank">#{ranks.get(seat)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoundLabel({
  round,
  editable,
  onEdit,
}: {
  round: Round;
  editable: boolean;
  onEdit?: (roundIndex: number) => void;
}) {
  const content = (
    <>
      <span className="round-cards" title={`Round ${round.index + 1}: ${round.handSize} cards`}>
        {round.handSize}
      </span>
      <span className={`round-trump ${suitColorClass(round.trump)}`} title={round.trump ? `Trump: ${SUIT_NAME[round.trump]}` : undefined}>
        {round.trump ? SUIT_SYMBOL[round.trump] : ' '}
      </span>
      {round.deadTricks > 0 && (
        <span className="dead-marker" title={`${round.deadTricks} dead trick${round.deadTricks > 1 ? 's' : ''}`}>
          †{round.deadTricks > 1 ? round.deadTricks : ''}
        </span>
      )}
    </>
  );
  if (editable && onEdit) {
    return (
      <button type="button" className="round-edit" onClick={() => onEdit(round.index)} aria-label={`Edit round ${round.index + 1}`}>
        {content}
      </button>
    );
  }
  return <span className="round-label">{content}</span>;
}

export function LeaderBanner({ game }: { game: Game }) {
  const lead = leaders(game);
  const s = standings(game);
  if (lead.length === 0) return <div className="leader-banner muted">No scores yet</div>;
  const names = lead.map((p) => game.players[p]);
  const top = s[0]?.total ?? 0;
  const next = s.find((r) => r.rank !== 1);
  if (lead.length === game.players.length) {
    return <div className="leader-banner">Everyone tied · {top}</div>;
  }
  if (lead.length > 1) {
    return (
      <div className="leader-banner">
        <span className="crown">♛</span> {joinNames(names)} tied for the lead · {top}
      </div>
    );
  }
  return (
    <div className="leader-banner">
      <span className="crown">♛</span> <strong>{names[0]}</strong> leads by {top - (next?.total ?? top)} · {top}
    </div>
  );
}

export function joinNames(names: (string | undefined)[]): string {
  if (names.length <= 2) return names.join(' & ');
  return `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`;
}
