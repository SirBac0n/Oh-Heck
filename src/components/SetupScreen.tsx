import { useState } from 'react';
import {
  HOUSE_RULES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PRESETS,
  maxAllowedHandSize,
  validateSetup,
  type HouseRules,
  type MissScoring,
  type RoundSequence,
} from '../engine';
import type { PlayerProfile } from '../history/types';

interface Props {
  initialPlayers?: string[];
  /** Which of the initial players are guests (no saved profile). */
  initialGuests?: boolean[];
  initialRules?: HouseRules;
  /** Saved players to pick from (already filtered to active ones). */
  savedPlayers?: PlayerProfile[];
  /** `guests[i]` is true when seat i plays without a saved profile. */
  onStart: (players: string[], firstDealer: number, rules: HouseRules, guests: boolean[]) => void;
}

const SEQUENCES: { value: RoundSequence; label: string }[] = [
  { value: 'down', label: 'Max down to 1' },
  { value: 'up', label: '1 up to max' },
  { value: 'down-up', label: 'Down then back up' },
  { value: 'up-down', label: 'Up then back down' },
];

const MISS: { value: MissScoring; label: string }[] = [
  { value: 'zero', label: '0 points' },
  { value: 'minus-difference', label: 'Minus tricks off' },
  { value: 'minus-per-trick', label: 'Minus N per trick off' },
];

export function SetupScreen({ initialPlayers, initialGuests, initialRules = HOUSE_RULES, savedPlayers = [], onStart }: Props) {
  const [players, setPlayers] = useState<string[]>(initialPlayers ?? ['', '', '', '']);
  const [guests, setGuests] = useState<boolean[]>(
    initialGuests ?? (initialPlayers ?? ['', '', '', '']).map(() => false),
  );
  const [firstDealer, setFirstDealer] = useState(0);
  const [rules, setRules] = useState<HouseRules>(initialRules);
  const [showRules, setShowRules] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const validation = validateSetup(players, rules);
  const dealer = Math.min(firstDealer, players.length - 1);

  const setName = (i: number, name: string) =>
    setPlayers((ps) => ps.map((p, j) => (j === i ? name : p)));
  const swap = <T,>(list: T[], i: number, j: number): T[] => {
    const next = [...list];
    [next[i], next[j]] = [next[j] as T, next[i] as T];
    return next;
  };
  const move = (i: number, delta: number) => {
    setPlayers((ps) => swap(ps, i, i + delta));
    setGuests((gs) => swap(gs, i, i + delta));
  };
  const remove = (i: number) => {
    setPlayers((ps) => ps.filter((_, j) => j !== i));
    setGuests((gs) => gs.filter((_, j) => j !== i));
  };
  const add = () => {
    setPlayers((ps) => [...ps, '']);
    setGuests((gs) => [...gs, false]);
  };
  const toggleGuest = (i: number) => setGuests((gs) => gs.map((g, j) => (j === i ? !g : g)));

  const taken = new Set(players.map((p) => p.trim().toLowerCase()));
  const available = savedPlayers.filter((p) => !taken.has(p.name.toLowerCase()));
  const isSaved = (name: string) => savedPlayers.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  /** Put a saved player in the first empty seat, or a new seat at the end. */
  const pick = (name: string) => {
    const empty = players.findIndex((p) => p.trim() === '');
    if (empty >= 0) {
      setName(empty, name);
      setGuests((gs) => gs.map((g, j) => (j === empty ? false : g)));
    } else if (players.length < MAX_PLAYERS) {
      setPlayers((ps) => [...ps, name]);
      setGuests((gs) => [...gs, false]);
    }
  };
  const update = <K extends keyof HouseRules>(key: K, value: HouseRules[K]) =>
    setRules((r) => ({ ...r, [key]: value }));

  const start = () => {
    setSubmitted(true);
    if (validation.ok) onStart(players, dealer, rules, guests);
  };

  const presetKey =
    Object.entries(PRESETS).find(([, p]) => JSON.stringify(p.rules) === JSON.stringify(rules))?.[0] ??
    'custom';

  return (
    <main className="setup">
      <header className="setup-header">
        <h1>New game</h1>
        <p className="muted">Enter players in seat order, going clockwise around the table.</p>
      </header>

      <section className="panel" aria-labelledby="players-heading">
        <h2 id="players-heading">Players</h2>
        {available.length > 0 && (
          <div className="roster" role="group" aria-label="Saved players">
            <span className="muted small-text">Tap to add:</span>
            {available.map((p) => (
              <button key={p.id} type="button" className="chip-button" onClick={() => pick(p.name)}>
                + {p.name}
              </button>
            ))}
          </div>
        )}
        <ol className="player-list">
          {players.map((name, i) => (
            <li key={i} className="player-row">
              <span className="seat-number">{i + 1}</span>
              <input
                aria-label={`Player ${i + 1} name`}
                value={name}
                placeholder={`Player ${i + 1}`}
                onChange={(e) => setName(i, e.target.value)}
                maxLength={16}
              />
              <button
                type="button"
                className={`chip-button guest-toggle ${guests[i] ? 'selected' : ''}`}
                aria-pressed={!!guests[i]}
                aria-label={`${name || `Player ${i + 1}`} is a guest`}
                title={
                  guests[i]
                    ? "Guest: this game won't count toward anyone's stats"
                    : name.trim() && !isSaved(name)
                      ? 'Will be saved as a new player'
                      : 'Saved player'
                }
                onClick={() => toggleGuest(i)}
              >
                {guests[i] ? 'Guest' : !name.trim() ? 'Guest?' : isSaved(name) ? 'Saved' : 'New'}
              </button>
              <button
                type="button"
                className={`chip-button ${dealer === i ? 'selected' : ''}`}
                aria-pressed={dealer === i}
                aria-label={`${name || `Player ${i + 1}`} deals first`}
                onClick={() => setFirstDealer(i)}
              >
                {dealer === i ? (
                  <>
                    <span className="label-long">Deals first</span>
                    <span className="label-short">Dealer</span>
                  </>
                ) : (
                  'Dealer?'
                )}
              </button>
              <button type="button" className="icon-button" aria-label={`Move player ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Move player ${i + 1} down`}
                disabled={i === players.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-button danger"
                aria-label={`Remove player ${i + 1}`}
                disabled={players.length <= MIN_PLAYERS}
                onClick={() => remove(i)}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="secondary" onClick={add} disabled={players.length >= MAX_PLAYERS}>
          + Add player
        </button>
      </section>

      <section className="panel" aria-labelledby="rules-heading">
        <div className="panel-title-row">
          <h2 id="rules-heading">House rules</h2>
          <button type="button" className="link-button" onClick={() => setShowRules((s) => !s)} aria-expanded={showRules}>
            {showRules ? 'Hide' : 'Customize'}
          </button>
        </div>
        <label className="field">
          <span>Preset</span>
          <select
            value={presetKey}
            onChange={(e) => {
              const preset = PRESETS[e.target.value];
              if (preset) setRules(preset.rules);
            }}
          >
            {Object.entries(PRESETS).map(([key, p]) => (
              <option key={key} value={key}>
                {p.label}
              </option>
            ))}
            {presetKey === 'custom' && <option value="custom">Custom</option>}
          </select>
        </label>
        <p className="muted rules-summary">
          {rules.decks} deck{rules.decks > 1 ? 's' : ''} · {rules.maxHandSize} cards{' '}
          {rules.sequence === 'down' ? 'down to 1' : SEQUENCES.find((s) => s.value === rules.sequence)?.label.toLowerCase()} ·
          exact bid = {rules.exactBonus} + {rules.pointsPerTrick === 1 ? '' : `${rules.pointsPerTrick}×`}tricks · miss ={' '}
          {MISS.find((m) => m.value === rules.missScoring)?.label.replace('N', String(rules.missPenaltyPerTrick)).toLowerCase()} · hook rule{' '}
          {rules.hookRule ? 'on' : 'off'}
        </p>

        {showRules && (
          <div className="rules-grid">
            <label className="field">
              <span>Decks</span>
              <select value={rules.decks} onChange={(e) => update('decks', Number(e.target.value) as 1 | 2)}>
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
            </label>
            <label className="field">
              <span>Starting hand (max {maxAllowedHandSize(rules.decks, Math.max(players.length, 1))})</span>
              <input
                type="number"
                min={1}
                value={rules.maxHandSize}
                onChange={(e) => update('maxHandSize', Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Rounds</span>
              <select value={rules.sequence} onChange={(e) => update('sequence', e.target.value as RoundSequence)}>
                {SEQUENCES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Exact bid bonus</span>
              <input type="number" value={rules.exactBonus} onChange={(e) => update('exactBonus', Number(e.target.value))} />
            </label>
            <label className="field">
              <span>Points per trick (exact bid)</span>
              <input type="number" value={rules.pointsPerTrick} onChange={(e) => update('pointsPerTrick', Number(e.target.value))} />
            </label>
            <label className="field">
              <span>Missed bid</span>
              <select value={rules.missScoring} onChange={(e) => update('missScoring', e.target.value as MissScoring)}>
                {MISS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            {rules.missScoring === 'minus-per-trick' && (
              <label className="field">
                <span>Penalty per trick off (N)</span>
                <input
                  type="number"
                  value={rules.missPenaltyPerTrick}
                  onChange={(e) => update('missPenaltyPerTrick', Number(e.target.value))}
                />
              </label>
            )}
            <label className="field checkbox">
              <input type="checkbox" checked={rules.hookRule} onChange={(e) => update('hookRule', e.target.checked)} />
              <span>Hook rule (dealer can't make bids add up to the cards dealt)</span>
            </label>
          </div>
        )}
        <details className="rules-reference">
          <summary>Rules reference</summary>
          <ul>
            <li>The deal rotates clockwise. The player left of the dealer bids first and leads; the dealer bids last.</li>
            <li>After dealing, turn up the next card: its suit is trump for the round.</li>
            <li>Make your bid exactly to score; any other result is a miss.</li>
            <li>Identical cards (possible with two decks) cancel each other out; the highest remaining card wins the trick.</li>
            <li>If every card in a trick is cancelled, it's a dead trick and nobody wins it.</li>
            <li>Ties at the end share the win.</li>
          </ul>
        </details>
      </section>

      {submitted && !validation.ok && (
        <ul className="error-list" role="alert">
          {validation.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      <button type="button" className="primary large" onClick={start}>
        Start game
      </button>
    </main>
  );
}
