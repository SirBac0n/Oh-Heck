import { useState } from 'react';
import {
  biddingOrder,
  forbiddenDealerBid,
  leader,
  nextBidder,
  sumKnown,
  tricksAvailable,
  type Game,
  type Round,
} from '../engine';
import type { Action } from '../state/gameReducer';
import { DENSE_FROM } from './Scoreboard';
import { SUITS, SUIT_NAME, SUIT_SYMBOL, suitColorClass } from './suits';

interface Props {
  game: Game;
  dispatch: (a: Action) => void;
}

export function RoundPanel({ game, dispatch }: Props) {
  const round = game.rounds[game.currentRound] as Round;
  return (
    <section className="round-panel" aria-label="Current round">
      <RoundHeader game={game} round={round} />
      {round.phase === 'bidding' ? (
        <>
          <TrumpPicker round={round} dispatch={dispatch} />
          <BidEntry key={round.index} game={game} round={round} dispatch={dispatch} />
        </>
      ) : (
        <TrickEntry game={game} round={round} dispatch={dispatch} />
      )}
    </section>
  );
}

function RoundHeader({ game, round }: { game: Game; round: Round }) {
  return (
    <div className="round-header">
      <div>
        <div className="round-title">
          Round {round.index + 1} <span className="muted">of {game.rounds.length}</span>
        </div>
        <div className="round-sub">
          <strong>{round.handSize}</strong> card{round.handSize === 1 ? '' : 's'} · Dealer:{' '}
          <strong>{game.players[round.dealer]}</strong>
        </div>
      </div>
      <div className={`trump-display ${suitColorClass(round.trump)}`} aria-label={`Trump: ${round.trump ? SUIT_NAME[round.trump] : 'not set'}`}>
        <span className="trump-symbol">{round.trump ? SUIT_SYMBOL[round.trump] : '?'}</span>
        <span className="trump-label">{round.trump ? 'Trump' : 'Set trump'}</span>
      </div>
    </div>
  );
}

function TrumpPicker({ round, dispatch }: { round: Round; dispatch: Props['dispatch'] }) {
  return (
    <div className="trump-picker" role="radiogroup" aria-label="Trump suit">
      {[...SUITS, 'none' as const].map((suit) => (
        <button
          key={suit}
          type="button"
          role="radio"
          aria-checked={round.trump === suit}
          aria-label={SUIT_NAME[suit]}
          className={`suit-button ${suitColorClass(suit)} ${round.trump === suit ? 'selected' : ''}`}
          onClick={() => dispatch({ type: 'SET_TRUMP', suit })}
        >
          {SUIT_SYMBOL[suit]}
        </button>
      ))}
    </div>
  );
}

/** Players in bidding order. Tap a player to enter or change their bid. */
function TurnOrder({
  game,
  round,
  selected,
  onSelect,
}: {
  game: Game;
  round: Round;
  selected: number | null;
  onSelect: (seat: number) => void;
}) {
  const n = game.players.length;
  const leads = leader(round.dealer, n);
  return (
    <ol className="turn-order" aria-label="Bidding order">
      {biddingOrder(round.dealer, n).map((seat) => {
        const bid = round.bids[seat];
        const name = game.players[seat];
        return (
          <li key={seat}>
            <button
              type="button"
              className={`turn-chip ${selected === seat ? 'current' : ''}`}
              aria-current={selected === seat ? 'step' : undefined}
              aria-label={bid === null ? `${name}: no bid yet` : `${name}: ${bid}`}
              onClick={() => onSelect(seat)}
            >
              <span className="turn-name">{name}</span>
              <span className="turn-tags">
                {seat === leads && (
                  <span className="tag lead" title="Bids first and leads">
                    Leads
                  </span>
                )}
                {seat === round.dealer && (
                  <span className="tag dealer" title="Dealer">
                    D
                  </span>
                )}
              </span>
              <span className="turn-bid">{bid ?? '–'}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function BidTotal({ round }: { round: Round }) {
  const total = sumKnown(round.bids);
  const diff = total - round.handSize;
  const allIn = round.bids.every((b) => b !== null);
  let note = '';
  if (allIn) note = diff === 0 ? 'even' : diff > 0 ? `overbid by ${diff}` : `underbid by ${-diff}`;
  return (
    <div className="total-line" aria-live="polite">
      Bids: <strong>{total}</strong> / {round.handSize} cards{note && <span className="muted"> — {note}</span>}
    </div>
  );
}

function BidEntry({ game, round, dispatch }: Props & { round: Round }) {
  const n = game.players.length;
  const next = nextBidder(round, n);
  const [selected, setSelected] = useState<number | null>(null);
  const seat = selected ?? next;
  const forbidden = seat === round.dealer ? forbiddenDealerBid(round, game.rules) : null;
  const allIn = round.bids.every((b) => b !== null);

  const bid = (value: number) => {
    if (seat === null) return;
    dispatch({ type: 'SET_BID', seat, bid: value });
    setSelected(null);
  };

  return (
    <div className="entry">
      <TurnOrder game={game} round={round} selected={seat} onSelect={setSelected} />
      <div className="entry-prompt">
        {seat !== null ? (
          <>
            <span className="muted">Bid for</span> <strong className="bidder-name">{game.players[seat]}</strong>
            {forbidden !== null && <span className="hook-note">Hook rule: dealer can't bid {forbidden}</span>}
          </>
        ) : (
          <span>All bids are in. Tap a player to change their bid.</span>
        )}
      </div>
      {seat !== null && (
        <div className="number-pad" role="group" aria-label={`Bid for ${game.players[seat]}`}>
          {Array.from({ length: round.handSize + 1 }, (_, v) => (
            <button
              key={v}
              type="button"
              className={`number-button ${round.bids[seat] === v ? 'selected' : ''}`}
              disabled={v === forbidden}
              onClick={() => bid(v)}
            >
              {v}
            </button>
          ))}
        </div>
      )}
      <BidTotal round={round} />
      <button
        type="button"
        className="primary large"
        disabled={!allIn || round.trump === null}
        onClick={() => dispatch({ type: 'CONFIRM_BIDS' })}
      >
        {round.trump === null ? 'Set trump to continue' : allIn ? 'Lock bids — play the hand' : 'Waiting for bids'}
      </button>
    </div>
  );
}

function TrickEntry({ game, round, dispatch }: Props & { round: Round }) {
  const n = game.players.length;
  const total = sumKnown(round.tricks);
  const expected = tricksAvailable(round);
  const ok = total === expected;
  return (
    <div className="entry">
      <div className="entry-prompt">
        <span className="muted">Tricks taken — fix anyone who missed their bid</span>
      </div>
      <ul className={`trick-list ${n >= DENSE_FROM ? 'two-col' : ''}`}>
        {biddingOrder(round.dealer, n).map((seat) => {
          const t = round.tricks[seat] ?? 0;
          const made = t === round.bids[seat];
          return (
            <li key={seat} className={`trick-row ${made ? 'made' : 'missed'}`}>
              <span className="trick-who">
                <span className="trick-name">{game.players[seat]}</span>
                <span className="trick-bid">bid {round.bids[seat]}</span>
              </span>
              <button
                type="button"
                className="step-button"
                aria-label={`Fewer tricks for ${game.players[seat]}`}
                disabled={t <= 0}
                onClick={() => dispatch({ type: 'SET_TRICKS', seat, tricks: t - 1 })}
              >
                −
              </button>
              <span className="trick-count" aria-label={`${game.players[seat]} took ${t}`}>
                {t}
              </span>
              <button
                type="button"
                className="step-button"
                aria-label={`More tricks for ${game.players[seat]}`}
                disabled={t >= round.handSize}
                onClick={() => dispatch({ type: 'SET_TRICKS', seat, tricks: t + 1 })}
              >
                +
              </button>
              <span className="made-badge" aria-label={made ? 'made' : 'missed'}>
                {made ? '✓' : '✗'}
                <span className="made-text">{made ? ' made' : ' missed'}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="dead-row">
        <span>Dead tricks</span>
        <button
          type="button"
          className="step-button small"
          aria-label="Fewer dead tricks"
          disabled={round.deadTricks <= 0}
          onClick={() => dispatch({ type: 'SET_DEAD_TRICKS', deadTricks: round.deadTricks - 1 })}
        >
          −
        </button>
        <span className="trick-count" aria-label={`${round.deadTricks} dead tricks`}>
          {round.deadTricks}
        </span>
        <button
          type="button"
          className="step-button small"
          aria-label="More dead tricks"
          disabled={round.deadTricks >= round.handSize - total}
          onClick={() => dispatch({ type: 'SET_DEAD_TRICKS', deadTricks: round.deadTricks + 1 })}
        >
          +
        </button>
        <span className="muted small-text">every card cancelled — nobody wins it</span>
      </div>
      <div className={`total-line ${ok ? 'ok' : 'bad'}`} aria-live="polite">
        Tricks: <strong>{total}</strong> / {round.handSize} cards
        {round.deadTricks > 0 && <> · {round.deadTricks} dead</>} {ok ? '✓' : `— need ${expected}`}
      </div>
      <div className="button-row">
        <button type="button" className="secondary" onClick={() => dispatch({ type: 'BACK_TO_PLAYING' })}>
          ← Back to hand
        </button>
        <button type="button" className="primary large" disabled={!ok} onClick={() => dispatch({ type: 'SUBMIT_ROUND' })}>
          {round.index === game.rounds.length - 1 ? 'Finish game' : 'Score round'}
        </button>
      </div>
    </div>
  );
}
