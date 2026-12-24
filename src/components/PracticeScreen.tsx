import { useEffect, useState } from 'react';
import { HOUSE_RULES, maxAllowedHandSize, standings, winners, type HouseRules } from '../engine';
import { forbiddenBid, legalPlays } from '../cards/hand';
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
import { PlayTable, type TableWaiting } from './PlayTable';
import { joinNames } from './Scoreboard';

interface Props {
  /** Milliseconds a bot "thinks" before moving. */
  botDelay?: number;
}

interface Settings {
  name: string;
  bots: number;
  rules: HouseRules;
}

export function PracticeScreen({ botDelay = 700 }: Props) {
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

export { PlayingCard } from './PlayingCard';

function PracticeTable({
  state,
  setState,
  botDelay,
  onPlayAgain,
  onQuit,
}: {
  state: PracticeState;
  setState: React.Dispatch<React.SetStateAction<PracticeState | null>>;
  botDelay: number;
  onPlayAgain: () => void;
  onQuit: () => void;
}) {
  const { game, hand, you } = state;
  const round = game.rounds[game.currentRound]!;
  // Finished tricks the player has already seen (per round). A newer one stays up until they tap.
  const [seen, setSeen] = useState({ round: round.index, count: hand.tricks.length });
  const seenCount = seen.round === round.index ? seen.count : 0;
  const showing = hand.tricks.length > seenCount ? hand.tricks.at(-1)! : null;

  // Bots move on their own, a beat apart; they wait while a finished trick is on show.
  useEffect(() => {
    if (showing || botToMove(state) === null) return;
    const t = setTimeout(() => setState((s) => (s ? botMove(s) : s)), botDelay);
    return () => clearTimeout(t);
  }, [state, showing, botDelay, setState]);

  if (game.status === 'finished') {
    return <PracticeResults state={state} onPlayAgain={onPlayAgain} onQuit={onQuit} />;
  }

  const waiting: TableWaiting | null = showing ? { kind: 'trick', ready: [] } : hand.phase === 'done' ? { kind: 'round', ready: [] } : null;
  const names = game.players;
  return (
    <PlayTable
      mode="practice"
      seats={names.map((name) => ({ name, bot: false, away: false }))}
      you={you}
      hand={{ ...hand, cardCounts: hand.hands.map((h) => h.length) }}
      lastTrick={showing}
      yourHand={hand.hands[you]!}
      legal={legalPlays(hand, you, game.rules)}
      game={game}
      rules={game.rules}
      forbiddenBid={forbiddenBid(hand, you, game.rules)}
      waiting={waiting}
      isHost
      error={state.error}
      onBid={(v) => setState((s) => (s ? bid(s, you, v) : s))}
      onPlay={(card) => setState((s) => (s ? play(s, you, card) : s))}
      onReady={() => (showing ? setSeen({ round: round.index, count: hand.tricks.length }) : setState((s) => (s ? nextRound(s) : s)))}
      onLeave={onQuit}
      leaveLabel="Quit"
      leaveQuestion="Quit this practice game?"
    />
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

