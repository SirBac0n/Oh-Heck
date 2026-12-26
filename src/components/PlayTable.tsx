import { useState, useSyncExternalStore, type CSSProperties } from 'react';
import { scoreRound, standings, type Game, type HouseRules } from '../engine';
import { cardId, rankLabel, sameCard, sortHand, type Card, type CardSuit } from '../cards/deck';
import type { CompletedTrick } from '../cards/hand';
import type { Play } from '../cards/trick';
import {
  aroundTable,
  bidStatus,
  bidTotals,
  describeTotal,
  playOrder,
  tablePolygon,
  trickMarks,
  tricksPlayed,
  type BidStatus,
} from '../cards/view';
import { CardBacks, PlayingCard, type CardMark } from './PlayingCard';
import { joinNames, Scoreboard } from './Scoreboard';
import { SUIT_NAME } from './suits';

/**
 * The card table for a round in progress, shared by practice and online play.
 *
 * Wide screens get a top-down table with everyone seated around it (you at the bottom, then
 * clockwise in turn order). Phones get a list of players in the order they play this trick.
 * After every trick and every hand play pauses until people tap Ready (online) or Continue
 * (practice); the host can carry on without everyone.
 */

export interface TableSeat {
  name: string;
  bot: boolean;
  /** A person who left or lost connection; a computer plays for them. */
  away: boolean;
}

/** What everyone at the table can see of the round (no other player's cards). */
export interface TableHand {
  handSize: number;
  dealer: number;
  trumpCard: Card | null;
  trump: CardSuit | null;
  bids: (number | null)[];
  phase: 'bidding' | 'playing' | 'done';
  turn: number;
  leader: number;
  currentTrick: Play[];
  tricksWon: number[];
  deadTricks: number;
  trumpBroken: boolean;
  cardCounts: number[];
}

export interface TableWaiting {
  kind: 'trick' | 'round';
  /** Online only: ready[seat]. Practice leaves it empty (only you need to tap). */
  ready: boolean[];
}

export interface PlayTableProps {
  mode: 'online' | 'practice';
  seats: TableSeat[];
  you: number;
  hand: TableHand;
  /** The trick just finished (shown while `waiting.kind === 'trick'`). */
  lastTrick: CompletedTrick | null;
  yourHand: Card[];
  legal: Card[];
  game: Game;
  rules: HouseRules;
  /** The bid you may not make (hook rule), if any. */
  forbiddenBid: number | null;
  waiting: TableWaiting | null;
  isHost: boolean;
  code?: string;
  error?: string | null;
  onBid: (value: number) => void;
  onPlay: (card: Card) => void;
  onReady: () => void;
  onContinue?: () => void;
  onLeave: () => void;
  leaveLabel: string;
  leaveQuestion: string;
  leaveNote?: string;
}

const WIDE_QUERY = '(min-width: 900px)';

function subscribeWide(onChange: () => void): () => void {
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE_QUERY) : null;
  mql?.addEventListener('change', onChange);
  return () => mql?.removeEventListener('change', onChange);
}

function isWide(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(WIDE_QUERY).matches;
}

/** True on tablets in landscape and bigger: room for the round table. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribeWide, isWide, () => false);
}

/** Everything the table, list and status lines need, worked out once per render. */
interface Derived {
  showing: CompletedTrick | null;
  plays: Play[];
  marks: { cancelled: boolean[]; winner: number | null };
  tricksLeft: number;
  active: boolean;
  name: (seat: number) => string;
  status: (seat: number) => BidStatus;
  markFor: (index: number) => CardMark | undefined;
}

function derive(p: PlayTableProps): Derived {
  const { hand, waiting, lastTrick, seats, you } = p;
  const showing = waiting?.kind === 'trick' ? lastTrick : null;
  const plays = showing ? showing.plays : hand.currentTrick;
  const marks = trickMarks(plays, hand.trump, showing);
  const tricksLeft = hand.handSize - tricksPlayed(hand.tricksWon, hand.deadTricks);
  const active = !waiting && hand.phase !== 'done';
  return {
    showing,
    plays,
    marks,
    tricksLeft,
    active,
    name: (seat) => (seat === you ? 'You' : seats[seat]!.name),
    status: (seat) =>
      hand.phase === 'bidding' && hand.bids[seat] !== null
        ? { text: `Bid ${hand.bids[seat]}`, tone: 'neutral' }
        : bidStatus(hand.bids[seat] ?? null, hand.tricksWon[seat] ?? 0, tricksLeft, active && hand.phase === 'bidding' && hand.turn === seat),
    markFor: (i) => (marks.cancelled[i] ? 'cancelled' : plays[i] && plays[i].seat === marks.winner ? (showing ? 'won' : 'winning') : undefined),
  };
}

export function PlayTable(props: PlayTableProps) {
  const { hand, game, seats, you, waiting, mode } = props;
  const wide = useWideLayout();
  const [scores, setScores] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const d = derive(props);
  const round = game.rounds[game.currentRound]!;
  const mustBreak = (props.rules.trumpMustBeBroken ?? true) && hand.trump !== null;
  const roundOver = waiting?.kind === 'round' || (hand.phase === 'done' && !d.showing);
  const yourTurn = d.active && hand.turn === you;
  const totals = bidTotals(hand.bids);

  return (
    <div className={`practice play-screen ${wide ? 'wide' : 'narrow'} ${seats.length >= 8 ? 'crowded' : ''}`}>
      <header className="practice-bar">
        <div className="practice-info">
          <div className="round-title">
            Round {round.index + 1} <span className="muted">of {game.rounds.length}</span>
            <span className="playing-cards">
              {' '}
              · {round.handSize} card{round.handSize === 1 ? '' : 's'}
            </span>
          </div>
          <div className="playing-facts">
            <span>
              Dealer <strong>{seats[hand.dealer]!.name}</strong>
            </span>
            {mustBreak && <span>{hand.trumpBroken ? 'Trump broken' : 'Trump not broken yet'}</span>}
            {props.code && <span>Game {props.code}</span>}
          </div>
          <div className="bid-line">
            {totals.complete ? (
              <>
                Bids <strong>{totals.total}</strong> for {hand.handSize} trick{hand.handSize === 1 ? '' : 's'} — {describeTotal(totals.total, hand.handSize)}
                {hand.phase === 'playing' && (
                  <>
                    {' '}
                    · <strong>{d.tricksLeft}</strong> trick{d.tricksLeft === 1 ? '' : 's'} left
                  </>
                )}
              </>
            ) : (
              <>
                Bids so far <strong>{totals.total}</strong> of {hand.handSize}
              </>
            )}
          </div>
        </div>
        <div
          className="practice-trump"
          aria-label={hand.trumpCard ? `Trump card: ${rankLabel(hand.trumpCard.rank)} of ${SUIT_NAME[hand.trumpCard.suit]}` : 'No trump'}
        >
          {hand.trumpCard ? <PlayingCard card={hand.trumpCard} label="Trump card" /> : <span className="no-trump">No trump</span>}
          <span className="trump-label">Trump</span>
        </div>
        <div className="practice-actions">
          <button type="button" className="secondary" onClick={() => setScores(true)}>
            Scores
          </button>
          <button type="button" className="secondary" onClick={() => setConfirmLeave(true)}>
            {props.leaveLabel}
          </button>
        </div>
      </header>

      {props.error && (
        <div className="toast" role="alert">
          {props.error}
        </div>
      )}

      {roundOver ? (
        <HandResults {...props} wide={wide} />
      ) : (
        <>
          {wide ? <RoundTable {...props} d={d} /> : <SeatList {...props} d={d} />}
          <TrickStatus {...props} d={d} />
          <section className={`your-hand ${waiting ? 'paused' : ''}`} aria-label="Your hand">
            {waiting && <ReadyBar {...props} />}
            {hand.phase === 'bidding' && yourTurn && (
              <BidPicker key={`${round.index}`} hand={hand} you={you} forbidden={props.forbiddenBid} onBid={props.onBid} />
            )}
            <div className="hand-cards" role="group" aria-label="Your cards" style={handStyle(props.yourHand.length)}>
              {sortHand(props.yourHand, hand.trump).map((card) => {
                const canPlay = yourTurn && hand.phase === 'playing' && props.legal.some((c) => sameCard(c, card));
                return (
                  <PlayingCard
                    key={cardId(card)}
                    card={card}
                    disabled={!canPlay}
                    dim={yourTurn && hand.phase === 'playing' && !canPlay}
                    onClick={() => props.onPlay(card)}
                  />
                );
              })}
            </div>
          </section>
        </>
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
            <h2 id="leave-title">{props.leaveQuestion}</h2>
            {props.leaveNote && <p className="muted">{props.leaveNote}</p>}
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirmLeave(false)}>
                {mode === 'online' ? 'Stay' : 'Keep playing'}
              </button>
              <button type="button" className="primary danger" onClick={props.onLeave}>
                {props.leaveLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type WithDerived = PlayTableProps & { d: Derived };

/** "Seth (you)", but just "You" for a player already called that. */
function youLabel(name: string): string {
  return name.toLowerCase() === 'you' ? 'You' : `${name} (you)`;
}

function SeatTags({ props, seat }: { props: PlayTableProps; seat: number }) {
  const s = props.seats[seat]!;
  const leadSeat = props.waiting?.kind === 'trick' && props.lastTrick ? props.lastTrick.leader : props.hand.leader;
  return (
    <>
      {seat === props.hand.dealer && (
        <span className="tag dealer" title="Dealer">
          D
        </span>
      )}
      {seat === leadSeat && props.hand.phase !== 'bidding' && <span className="tag lead">Led</span>}
      {s.bot && (
        <span className="tag lead cpu" title="Computer player">
          CPU
        </span>
      )}
      {s.away && (
        <span className="tag away" title="Away — a computer is playing for them">
          Away
        </span>
      )}
    </>
  );
}

function ReadyMark({ props, seat, short }: { props: PlayTableProps; seat: number; short?: boolean }) {
  const w = props.waiting;
  if (!w || props.mode !== 'online') return null;
  const ready = w.ready[seat];
  const word = ready ? 'Ready' : 'Waiting';
  return (
    <span className={`ready-mark ${ready ? 'ready' : ''}`} aria-label={short ? word : undefined} title={short ? word : undefined}>
      {short ? (ready ? '✓' : '…') : ready ? '✓ Ready' : 'Waiting…'}
    </span>
  );
}

function StatusChip({ status }: { status: BidStatus }) {
  return <span className={`status-chip tone-${status.tone}`}>{status.text}</span>;
}

/** Wide screens: everyone around an n-sided table, cards played toward the middle. */
function RoundTable(props: WithDerived) {
  const { seats, you, hand, d } = props;
  const n = seats.length;
  const crowded = n >= 8;
  return (
    <section className="round-table" aria-label="Table">
      <div className="rt-field">
        <svg className="table-top" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={tablePolygon(n, 44, 40)} vectorEffect="non-scaling-stroke" />
        </svg>
        <ol className="rt-seats" aria-label="Players">
          {seats.map((s, seat) => {
            const offset = (seat - you + n) % n;
            const pos = aroundTable(offset, n, 50, 50);
            const turn = d.active && hand.turn === seat;
            const won = d.showing?.winner === seat;
            return (
              <li
                key={seat}
                className={`rt-seat ${turn ? 'turn' : ''} ${won ? 'won' : ''} ${seat === you ? 'you' : ''}`}
                style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                aria-current={turn ? 'step' : undefined}
              >
                <span className="seat-name">
                  <span className="seat-player">{seat === you ? youLabel(s.name) : s.name}</span>
                  <SeatTags props={props} seat={seat} />
                  <span className="rt-side">
                    {props.waiting && props.mode === 'online' ? (
                      <ReadyMark props={props} seat={seat} />
                    ) : seat !== you ? (
                      <CardBacks count={hand.cardCounts[seat] ?? 0} />
                    ) : null}
                  </span>
                </span>
                <StatusChip status={d.status(seat)} />
              </li>
            );
          })}
        </ol>
        {d.plays.map((play, i) => {
          const at = cardSpot((play.seat - you + n) % n, n, crowded);
          const mark = props.d.markFor(i);
          return (
            <span key={`${play.seat}-${cardId(play.card)}`} className="rt-card" style={at}>
              <PlayingCard card={play.card} mark={mark} label={`${d.name(play.seat)}: ${cardLabel(play.card, mark)}`} />
              {mark && <span className={`card-label label-${mark}`}>{MARK_LABEL[mark]}</span>}
            </span>
          );
        })}
        {d.plays.length === 0 && (
          <div className="rt-center" aria-hidden="true">
            {centerText(props)}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Where a played card sits: a fixed distance in from its player's seat, toward the middle. Seats
 * on the sides move their card mostly sideways, so cards of neighbours stacked on one side
 * never pile on top of each other.
 */
function cardSpot(offset: number, playerCount: number, crowded: boolean): { left: string; top: string } {
  const seat = aroundTable(offset, playerCount, 50, 50);
  const angle = ((90 + (offset * 360) / playerCount) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Top and bottom seats push their card straight in; side seats (|sin| small) barely move it up or down.
  const lift = Math.max(0, Math.abs(sin) - 0.35) / 0.65;
  const dx = Math.round(-cos * (crowded ? 130 : 170));
  // Toward the middle by up to ~90px, but never more than about a third of the table's height,
  // so short screens (laptops, tablets in landscape) still keep top and bottom cards apart.
  const px = Math.round(Math.min(lift * (crowded ? 120 : 108), crowded ? 86 : 92));
  const pct = Math.round(lift * 32);
  const top = px === 0 ? `${seat.y}%` : `calc(${seat.y}% ${sin > 0 ? '-' : '+'} min(${px}px, ${pct}%))`;
  return { left: `calc(${seat.x}% + ${dx}px)`, top };
}

const MARK_LABEL: Record<CardMark, string> = { winning: 'Winning', won: 'Won', cancelled: 'Cancelled' };

function cardLabel(card: Card, mark?: CardMark): string {
  const base = `${rankLabel(card.rank)} of ${SUIT_NAME[card.suit]}`;
  return mark ? `${base}, ${MARK_LABEL[mark].toLowerCase()}` : base;
}

/** Shown in the middle of the table while no cards are on it. */
function centerText({ hand, d, you }: WithDerived) {
  if (hand.phase === 'bidding') return <strong>{hand.turn === you ? 'Your bid' : `${d.name(hand.turn)} is bidding…`}</strong>;
  return (
    <>
      <span className="rt-trick">
        Trick {tricksPlayed(hand.tricksWon, hand.deadTricks) + 1} of {hand.handSize}
      </span>
      <strong className={hand.turn === you ? 'your-turn' : ''}>{hand.turn === you ? 'Your lead' : `${d.name(hand.turn)} leads`}</strong>
    </>
  );
}

/** Phones: players listed in the order they play this trick (or bid this round). */
function SeatList(props: WithDerived) {
  const { seats, you, hand, d } = props;
  const n = seats.length;
  const bidding = hand.phase === 'bidding';
  const first = bidding ? (hand.dealer + 1) % n : d.showing ? d.showing.leader : hand.leader;
  return (
    <section className="seat-list-wrap">
      <h2 className="list-heading">
        {bidding ? 'Bid order · left of the dealer first' : `This trick, in play order · ${first === you ? 'you' : seats[first]!.name} led`}
      </h2>
      <ol className={`seat-list ${bidding || n >= 8 ? 'compact' : ''} ${bidding && n >= 6 && props.mode === 'practice' ? 'two-col' : ''}`} aria-label="Players">
        {playOrder(first, n).map((seat) => {
          const s = seats[seat]!;
          const i = d.plays.findIndex((p) => p.seat === seat);
          const mark = i >= 0 ? d.markFor(i) : undefined;
          const turn = d.active && hand.turn === seat;
          const won = d.showing?.winner === seat;
          return (
            <li key={seat} className={`sl-row ${turn ? 'turn' : ''} ${won ? 'won' : ''} ${seat === you ? 'you' : ''}`} aria-current={turn ? 'step' : undefined}>
              <span className="sl-info">
                <span className="seat-name">
                  <span className="seat-player">{seat === you ? 'You' : s.name}</span>
                  <SeatTags props={props} seat={seat} />
                  {seat !== you && <span className="cards-left">{hand.cardCounts[seat]} left</span>}
                </span>
                <span className="sl-status">
                  {turn && !bidding && n < 8 && <StatusChip status={{ text: seat === you ? 'Your turn' : 'Playing…', tone: 'pending' }} />}
                  <StatusChip status={d.status(seat)} />
                  <ReadyMark props={props} seat={seat} short={n >= 8} />
                </span>
              </span>
              {!bidding && (
                <span className="sl-card">
                  {mark && <span className={`card-label label-${mark}`}>{MARK_LABEL[mark]}</span>}
                  {i >= 0 ? (
                    <PlayingCard card={d.plays[i]!.card} mark={mark} label={`${d.name(seat)}: ${cardLabel(d.plays[i]!.card, mark)}`} />
                  ) : (
                    <span className="card-slot" aria-label="Not played yet" role="img" />
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function TrickStatus({ hand, you, d, legal, yourHand }: WithDerived) {
  let text: string | null = null;
  if (d.showing) {
    text =
      d.showing.winner === null
        ? 'Dead trick — every card cancelled. Same leader again.'
        : `${d.showing.winner === you ? 'You win' : `${d.name(d.showing.winner)} wins`} the trick${d.showing.cancelled.some(Boolean) ? ' (identical cards cancelled)' : ''}.`;
  } else if (hand.phase === 'bidding') {
    text = hand.turn === you ? 'Your bid' : `${d.name(hand.turn)} is bidding…`;
  } else if (hand.phase === 'playing') {
    const lead = hand.currentTrick.length === 0;
    text = hand.turn === you ? (lead ? 'Your lead' : 'Your turn') : `${d.name(hand.turn)} is playing…`;
    if (!lead && d.marks.winner !== null) text += ` · ${d.marks.winner === you ? 'you are' : `${d.name(d.marks.winner)} is`} winning`;
  }
  const yourPlay = d.active && hand.phase === 'playing' && hand.turn === you;
  const hint = !yourPlay
    ? null
    : legal.length < yourHand.length && hand.currentTrick.length > 0
      ? `Follow ${SUIT_NAME[hand.currentTrick[0]!.card.suit].toLowerCase()}`
      : legal.length < yourHand.length
        ? "Trump can't be led yet"
        : 'Tap a card to play it';
  return (
    <div className="trick-status" role="status">
      {text}
      {hint && <span className="hand-hint"> — {hint}</span>}
    </div>
  );
}

/** Pick a bid, see what it does to the total, then confirm — nothing is sent until you do. */
function BidPicker({ hand, you, forbidden, onBid }: { hand: TableHand; you: number; forbidden: number | null; onBid: (v: number) => void }) {
  const [choice, setChoice] = useState<number | null>(null);
  const others = hand.bids.reduce<number>((sum, b, i) => sum + (i === you ? 0 : (b ?? 0)), 0);
  const last = hand.bids.every((b, i) => i === you || b !== null);
  return (
    <div className="bid-picker">
      <div className="number-pad" role="radiogroup" aria-label="Your bid">
        {Array.from({ length: hand.handSize + 1 }, (_, v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={choice === v}
            className={`number-button ${choice === v ? 'selected' : ''} ${v === forbidden ? 'forbidden' : ''}`}
            disabled={v === forbidden}
            aria-label={v === forbidden ? `${v} (not allowed)` : String(v)}
            onClick={() => setChoice(v)}
          >
            {v}
          </button>
        ))}
      </div>
      {forbidden !== null && <p className="hook-note">Hook rule: you can't bid {forbidden}.</p>}
      <p className="bid-preview" aria-live="polite">
        {choice === null
          ? 'Pick a number, then confirm.'
          : last
            ? `With your ${choice}, bids total ${others + choice} for ${hand.handSize} — ${describeTotal(others + choice, hand.handSize)}.`
            : `With your ${choice}, bids so far total ${others + choice} of ${hand.handSize}.`}
      </p>
      <button type="button" className="primary large confirm-bid" disabled={choice === null} onClick={() => choice !== null && onBid(choice)}>
        {choice === null ? 'Confirm bid' : `Confirm bid: ${choice}`}
      </button>
    </div>
  );
}

function readyLabel(props: PlayTableProps): string {
  const { game, waiting } = props;
  const lastRound = game.currentRound >= game.rounds.length - 1;
  if (waiting?.kind === 'trick') return props.hand.phase === 'done' ? 'See the scores' : 'Next trick';
  if (lastRound) return 'See final results';
  return props.mode === 'online' ? `Ready for round ${game.currentRound + 2}` : `Deal round ${game.currentRound + 2}`;
}

/** After a trick or a hand: your Ready (or Continue) button, who we're waiting for, and the host's override. */
function ReadyBar(props: PlayTableProps) {
  const { waiting, seats, you, mode, isHost } = props;
  if (!waiting) return null;
  const label = readyLabel(props);
  if (mode === 'practice') {
    return (
      <div className="ready-bar">
        <button type="button" className="primary large" onClick={props.onReady}>
          {label}
        </button>
      </div>
    );
  }
  const youReady = waiting.ready[you] ?? false;
  const notReady = seats.map((_, i) => i).filter((i) => !waiting.ready[i]);
  const readyCount = seats.length - notReady.length;
  const others = notReady.filter((i) => i !== you).map((i) => seats[i]!.name);
  return (
    <div className="ready-bar" role="group" aria-label="Ready for the next step">
      {youReady ? (
        <button type="button" className="secondary large is-ready" disabled>
          ✓ You're ready
        </button>
      ) : (
        <button type="button" className="ready-button large" onClick={props.onReady}>
          {label}
        </button>
      )}
      <div className="ready-progress">
        <span>{others.length === 0 ? 'Everyone else is ready' : `Waiting for ${joinNames(others)}`}</span>
        <span className="meter" role="img" aria-label={`${readyCount} of ${seats.length} ready`}>
          <span style={{ width: `${(readyCount / seats.length) * 100}%` }} />
        </span>
      </div>
      {isHost && props.onContinue && others.length > 0 && (
        <button type="button" className="secondary continue-anyway" onClick={props.onContinue}>
          Continue anyway
        </button>
      )}
    </div>
  );
}

/** End of a hand: this hand's points, running totals, and (online) who is ready for the next deal. */
function HandResults(props: PlayTableProps & { wide: boolean }) {
  const { game, seats, you, mode } = props;
  const round = game.rounds[game.currentRound]!;
  const points = scoreRound(round, game.rules);
  const rows = standings(game);
  return (
    <section className="panel round-summary hand-results" aria-label="Round results">
      <h2>Round {round.index + 1} results</h2>
      <div className="results-scroll">
        <table className="results-table">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Player</th>
            <th scope="col">This hand</th>
            <th scope="col" className="num">
              Total
            </th>
            {mode === 'online' &&
              (props.wide ? (
                <th scope="col">Ready</th>
              ) : (
                <th scope="col" aria-label="Ready" title="Ready">
                  ✓
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const seat = r.player;
            const made = round.bids[seat] === round.tricks[seat];
            return (
              <tr key={seat} className={seat === you ? 'you' : ''}>
                <td className="muted">{r.rank}</td>
                <th scope="row">{seat === you ? youLabel(seats[seat]!.name) : seats[seat]!.name}</th>
                <td>
                  <span className={`hand-delta ${made ? 'made' : 'missed'}`}>
                      {made ? `+${points[seat]}` : '+0'}
                      <span className="delta-word">{made ? ' made' : ' missed'}</span>
                      {made ? ' ✓' : ' ✗'}
                    </span>{' '}
                  <span className="muted small-text">
                    bid {round.bids[seat]} · won {round.tricks[seat]}
                  </span>
                </td>
                <td className="num total">{r.total}</td>
                {mode === 'online' && (
                  <td>
                    <ReadyMark props={props} seat={seat} short={!props.wide} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        </table>
      </div>
      {round.deadTricks > 0 && (
        <p className="muted small-text">
          {round.deadTricks} dead trick{round.deadTricks > 1 ? 's' : ''} this round.
        </p>
      )}
      <ReadyBar {...props} />
    </section>
  );
}

/**
 * Sizes for your hand. `--n` is the card count (wide screens: one overlapping row); `--cols` is
 * how many go on a row on a phone, where more than 5 cards wrap onto two even rows instead of
 * overlapping (10 cards: 5 + 5, 7 cards: 4 + 3).
 */
export function handColumns(count: number): number {
  return count <= 5 ? Math.max(count, 1) : Math.ceil(count / 2);
}

function handStyle(count: number): CSSProperties {
  return { '--n': Math.max(count, 2), '--cols': handColumns(count) } as CSSProperties;
}
