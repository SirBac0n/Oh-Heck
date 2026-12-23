import { useEffect, useState } from 'react';
import { HOUSE_RULES, maxAllowedHandSize, scoreRound, standings, winners, type HouseRules } from '../engine';
import { cardId, rankLabel, sameCard, sortHand, type Card } from '../cards/deck';
import { legalPlays } from '../cards/hand';
import {
  bid,
  botMove,
  botToMove,
  loadPractice,
  MAX_BOTS,
  MIN_BOTS,
  nextRound,
  play,
  savePractice,
  startPractice,
  type PracticeState,
} from '../practice/practice';
import { joinNames, Scoreboard } from './Scoreboard';
import { SUIT_NAME, SUIT_SYMBOL, suitColorClass } from './suits';

interface Props {
  /** Milliseconds a bot "thinks" before moving. */
  botDelay?: number;
  /** Milliseconds a finished trick stays on the table. */
  trickPause?: number;
}

interface Settings {
  name: string;
  bots: number;
  rules: HouseRules;
}

export function PracticeScreen({ botDelay = 700, trickPause = 1400 }: Props) {
  const [state, setState] = useState<PracticeState | null>(() => loadPractice());
  const [settings, setSettings] = useState<Settings>(() => ({
    name: state?.game.players[0] ?? 'You',
    bots: state ? state.game.players.length - 1 : 3,
    rules: state?.game.rules ?? HOUSE_RULES,
  }));

  useEffect(() => savePractice(state), [state]);

  if (!state) {
    return (
      <PracticeSetup
        settings={settings}
        onChange={setSettings}
        onStart={(final) => {
          setSettings(final);
          setState(startPractice(final.name, final.bots, final.rules));
        }}
      />
    );
  }
  return (
    <PracticeTable
      state={state}
      setState={setState}
      botDelay={botDelay}
      trickPause={trickPause}
      onPlayAgain={() => setState(startPractice(settings.name, settings.bots, settings.rules))}
      onQuit={() => setState(null)}
    />
  );
}

function PracticeSetup({
  settings,
  onChange,
  onStart,
}: {
  settings: Settings;
  onChange: (s: Settings) => void;
  onStart: (final: Settings) => void;
}) {
  const players = settings.bots + 1;
  const maxHand = Math.min(13, maxAllowedHandSize(settings.rules.decks, players));
  const hand = Math.min(settings.rules.maxHandSize, maxHand);
  const setRules = (changes: Partial<HouseRules>) => onChange({ ...settings, rules: { ...settings.rules, ...changes } });
  return (
    <main className="page narrow">
      <header className="page-header">
        <h1>Practice</h1>
        <p className="muted">Play the real card game against computer players on this device. Practice games don't count toward stats.</p>
      </header>
      <section className="panel practice-setup">
        <label className="field">
          <span>Your name</span>
          <input value={settings.name} maxLength={16} onChange={(e) => onChange({ ...settings, name: e.target.value })} />
        </label>
        <label className="field">
          <span>Computer players</span>
          <select value={settings.bots} onChange={(e) => onChange({ ...settings, bots: Number(e.target.value) })}>
            {Array.from({ length: MAX_BOTS - MIN_BOTS + 1 }, (_, i) => i + MIN_BOTS).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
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
          <input
            type="checkbox"
            checked={settings.rules.trumpMustBeBroken ?? true}
            onChange={(e) => setRules({ trumpMustBeBroken: e.target.checked })}
          />
          <span>Trump can't be led until it has been played</span>
        </label>
        <p className="muted small-text">
          Other rules: {settings.rules.decks} decks · exact bid = {settings.rules.exactBonus} + tricks · miss = 0 · identical cards
          cancel · an all-cancelled trick is dead and its leader leads again.
        </p>
        <button type="button" className="primary large" onClick={() => onStart({ ...settings, rules: { ...settings.rules, maxHandSize: hand } })}>
          Deal
        </button>
      </section>
    </main>
  );
}

/** "Seth (you)", but just "You" when the name already says so. */
function youLabel(name: string): string {
  return name.toLowerCase() === 'you' ? name : `${name} (you)`;
}

export function PlayingCard({
  card,
  onClick,
  disabled,
  dim,
  label,
}: {
  card: Card;
  onClick?: () => void;
  disabled?: boolean;
  dim?: boolean;
  label?: string;
}) {
  const content = (
    <>
      <span className="pc-rank">{rankLabel(card.rank)}</span>
      <span className="pc-suit">{SUIT_SYMBOL[card.suit]}</span>
    </>
  );
  const name = label ?? `${rankLabel(card.rank)} of ${SUIT_NAME[card.suit]}`;
  const cls = `playing-card ${suitColorClass(card.suit)} ${dim ? 'dim' : ''}`;
  if (!onClick) {
    return (
      <span className={cls} role="img" aria-label={name}>
        {content}
      </span>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-label={name}>
      {content}
    </button>
  );
}

function PracticeTable({
  state,
  setState,
  botDelay,
  trickPause,
  onPlayAgain,
  onQuit,
}: {
  state: PracticeState;
  setState: React.Dispatch<React.SetStateAction<PracticeState | null>>;
  botDelay: number;
  trickPause: number;
  onPlayAgain: () => void;
  onQuit: () => void;
}) {
  const { game, hand, you } = state;
  const round = game.rounds[game.currentRound]!;
  const n = game.players.length;
  // Finished tricks the player has already seen (per round). A newer one is shown for a moment.
  const [seen, setSeen] = useState({ round: round.index, count: hand.tricks.length });
  const seenCount = seen.round === round.index ? seen.count : 0;
  const showing = hand.tricks.length > seenCount ? hand.tricks.at(-1)! : null;
  const [scores, setScores] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);

  const acknowledge = () => setSeen({ round: round.index, count: hand.tricks.length });

  // Bots move on their own, a beat apart; they wait while a finished trick is on show.
  useEffect(() => {
    if (showing || botToMove(state) === null) return;
    const t = setTimeout(() => setState((s) => (s ? botMove(s) : s)), botDelay);
    return () => clearTimeout(t);
  }, [state, showing, botDelay, setState]);

  // A finished trick clears itself after a pause (or on tap).
  useEffect(() => {
    if (!showing) return;
    const t = setTimeout(acknowledge, trickPause);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showing, trickPause]);

  if (game.status === 'finished') {
    return <PracticeResults state={state} onPlayAgain={onPlayAgain} onQuit={onQuit} />;
  }

  const legal = legalPlays(hand, you, game.rules);
  const yourTurn = !showing && hand.turn === you && hand.phase !== 'done';
  const tablePlays = showing ? showing.plays : hand.currentTrick;
  const cancelled = showing ? showing.cancelled : [];
  const roundOver = hand.phase === 'done' && !showing;
  const leadSeat = showing ? showing.leader : hand.leader;
  const mustBreak = (game.rules.trumpMustBeBroken ?? true) && hand.trump !== null;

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
              Dealer <strong>{game.players[hand.dealer]}</strong>
            </span>
            {mustBreak && <span>{hand.trumpBroken ? 'Trump broken' : 'Trump not broken yet'}</span>}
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
          <button type="button" className="secondary" onClick={() => setConfirmQuit(true)}>
            Quit
          </button>
        </div>
      </header>

      <ol className="seats" aria-label="Players">
        {Array.from({ length: n }, (_, i) => (you + 1 + i) % n).map((seat) => {
          const played = tablePlays.findIndex((p) => p.seat === seat);
          const winner = showing && showing.winner === seat;
          return (
            <li
              key={seat}
              className={`seat ${!showing && hand.turn === seat && hand.phase !== 'done' ? 'turn' : ''} ${winner ? 'won' : ''} ${seat === you ? 'you' : ''}`}
              aria-current={!showing && hand.turn === seat ? 'step' : undefined}
            >
              <span className="seat-name">
                <span className="seat-player">{seat === you ? youLabel(game.players[seat]!) : game.players[seat]}</span>
                {seat === hand.dealer && <span className="tag dealer">D</span>}
                {seat === leadSeat && hand.phase !== 'bidding' && <span className="tag lead">Led</span>}
              </span>
              <span className="seat-score">
                {hand.bids[seat] === null ? 'bidding…' : `bid ${hand.bids[seat]} · won ${hand.tricksWon[seat]}`}
              </span>
              <span className="seat-card">
                {played >= 0 ? (
                  <PlayingCard card={tablePlays[played]!.card} dim={cancelled[played]} />
                ) : (
                  <span className="card-slot" />
                )}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="trick-status" role="status">
        {showing ? (
          <button type="button" className="link-button plain" onClick={acknowledge}>
            {showing.winner === null
              ? 'Dead trick — every card cancelled. Same leader again.'
              : `${showing.winner === you ? 'You win' : `${game.players[showing.winner]} wins`} the trick${showing.cancelled.some(Boolean) ? ' (identical cards cancelled)' : ''}.`}{' '}
            <span className="muted">Tap to continue</span>
          </button>
        ) : hand.phase === 'bidding' ? (
          hand.turn === you ? (
            'Your bid'
          ) : (
            `${game.players[hand.turn]} is bidding…`
          )
        ) : hand.phase === 'playing' ? (
          hand.turn === you ? (
            hand.currentTrick.length === 0 ? (
              'Your lead'
            ) : (
              'Your turn'
            )
          ) : (
            `${game.players[hand.turn]} is playing…`
          )
        ) : null}
      </div>

      {state.error && (
        <div className="toast" role="alert">
          {state.error}
        </div>
      )}

      {roundOver ? (
        <RoundSummary state={state} onNext={() => setState((s) => (s ? nextRound(s) : s))} />
      ) : (
        <section className="your-hand" aria-label="Your hand">
          {hand.phase === 'bidding' && yourTurn && (
            <div className="number-pad" role="group" aria-label="Your bid">
              {Array.from({ length: hand.handSize + 1 }, (_, v) => (
                <button key={v} type="button" className="number-button" onClick={() => setState((s) => (s ? bid(s, you, v) : s))}>
                  {v}
                </button>
              ))}
            </div>
          )}
          <div className="hand-cards" role="group" aria-label="Your cards">
            {sortHand(hand.hands[you]!, hand.trump).map((card) => {
              const canPlay = yourTurn && hand.phase === 'playing' && legal.some((c) => sameCard(c, card));
              return (
                <PlayingCard
                  key={cardId(card)}
                  card={card}
                  disabled={!canPlay}
                  dim={yourTurn && hand.phase === 'playing' && !canPlay}
                  onClick={() => setState((s) => (s ? play(s, you, card) : s))}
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

      {confirmQuit && (
        <div className="dialog-backdrop" role="presentation" onClick={() => setConfirmQuit(false)}>
          <div className="dialog small" role="alertdialog" aria-modal="true" aria-labelledby="quit-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="quit-title">Quit this practice game?</h2>
            <div className="button-row">
              <button type="button" className="secondary" onClick={() => setConfirmQuit(false)}>
                Keep playing
              </button>
              <button type="button" className="primary danger" onClick={onQuit}>
                Quit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RoundSummary({ state, onNext }: { state: PracticeState; onNext: () => void }) {
  const { game } = state;
  const round = game.rounds[game.currentRound]!;
  const points = scoreRound(round, game.rules);
  const last = game.currentRound === game.rounds.length - 1;
  return (
    <section className="panel round-summary" aria-label="Round results">
      <h2>Round {round.index + 1} results</h2>
      <ul className="summary-list">
        {game.players.map((name, seat) => {
          const made = round.bids[seat] === round.tricks[seat];
          return (
            <li key={seat} className={made ? 'made' : 'missed'}>
              <span>{seat === state.you ? youLabel(name) : name}</span>
              <span className="muted">
                bid {round.bids[seat]} · took {round.tricks[seat]}
              </span>
              <span className="summary-points">{made ? `+${points[seat]}` : '0'}</span>
            </li>
          );
        })}
      </ul>
      {round.deadTricks > 0 && (
        <p className="muted small-text">
          {round.deadTricks} dead trick{round.deadTricks > 1 ? 's' : ''} this round.
        </p>
      )}
      <button type="button" className="primary large" onClick={onNext}>
        {last ? 'See final results' : `Deal round ${round.index + 2}`}
      </button>
    </section>
  );
}

function PracticeResults({ state, onPlayAgain, onQuit }: { state: PracticeState; onPlayAgain: () => void; onQuit: () => void }) {
  const { game } = state;
  const champs = winners(game);
  const rows = standings(game);
  const youWon = champs.includes(state.you);
  return (
    <main className="end-screen">
      <div className="winner-card">
        <div className="crown big">♛</div>
        <h1>
          {youWon ? (champs.length > 1 ? 'You tied for the win!' : 'You win!') : `${champs.length > 1 ? 'Co-winners' : 'Winner'}: ${joinNames(champs.map((s) => game.players[s]))}`}
        </h1>
        <p className="muted">{rows[0]?.total} points</p>
      </div>
      <ol className="standings">
        {rows.map((r) => (
          <li key={r.player} className={r.rank === 1 ? 'first' : ''}>
            <span className="standing-rank">{r.rank}</span>
            <span className="standing-name">{r.player === state.you ? youLabel(r.name) : r.name}</span>
            <span className="standing-exact muted">
              {r.exactBids}/{r.roundsPlayed} bids made
            </span>
            <span className="standing-total">{r.total}</span>
          </li>
        ))}
      </ol>
      <div className="button-row">
        <button type="button" className="secondary" onClick={onQuit}>
          Change settings
        </button>
        <button type="button" className="primary large" onClick={onPlayAgain}>
          Play again
        </button>
      </div>
    </main>
  );
}

