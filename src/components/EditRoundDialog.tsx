import { useState } from 'react';
import { validateBids, validateTricks, type Game, type Round, type Suit } from '../engine';
import type { Action } from '../state/gameReducer';
import { SUITS, SUIT_NAME, SUIT_SYMBOL } from './suits';

interface Props {
  game: Game;
  roundIndex: number;
  dispatch: (a: Action) => void;
  onClose: () => void;
}

export function EditRoundDialog({ game, roundIndex, dispatch, onClose }: Props) {
  const original = game.rounds[roundIndex] as Round;
  const [bids, setBids] = useState(original.bids.map((b) => b ?? 0));
  const [tricks, setTricks] = useState(original.tricks.map((t) => t ?? 0));
  const [deadTricks, setDeadTricks] = useState(original.deadTricks);
  const [trump, setTrump] = useState<Suit | null>(original.trump);

  const draft: Round = { ...original, bids, tricks, deadTricks, trump };
  const errors = [...validateBids(draft, game.rules).errors, ...validateTricks(draft).errors];
  const range = Array.from({ length: original.handSize + 1 }, (_, v) => v);

  const save = () => {
    dispatch({ type: 'EDIT_ROUND', roundIndex, bids, tricks, deadTricks, trump });
    onClose();
  };

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="edit-title">
          Edit round {roundIndex + 1} <span className="muted">· {original.handSize} cards</span>
        </h2>
        <table className="edit-table">
          <thead>
            <tr>
              <th>Player</th>
              <th>Bid</th>
              <th>Took</th>
            </tr>
          </thead>
          <tbody>
            {game.players.map((name, seat) => (
              <tr key={seat}>
                <td>{name}</td>
                <td>
                  <select
                    aria-label={`${name} bid`}
                    value={bids[seat]}
                    onChange={(e) => setBids(bids.map((b, i) => (i === seat ? Number(e.target.value) : b)))}
                  >
                    {range.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    aria-label={`${name} tricks`}
                    value={tricks[seat]}
                    onChange={(e) => setTricks(tricks.map((t, i) => (i === seat ? Number(e.target.value) : t)))}
                  >
                    {range.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="edit-extra">
          <label className="field">
            <span>Dead tricks</span>
            <select aria-label="Dead tricks" value={deadTricks} onChange={(e) => setDeadTricks(Number(e.target.value))}>
              {range.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Trump</span>
            <select aria-label="Trump" value={trump ?? ''} onChange={(e) => setTrump((e.target.value || null) as Suit | null)}>
              {[...SUITS, 'none' as const].map((s) => (
                <option key={s} value={s}>
                  {SUIT_SYMBOL[s]} {SUIT_NAME[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
        {errors.length > 0 && (
          <p className="error-text" role="alert">
            {errors[0]}
          </p>
        )}
        <div className="button-row">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={errors.length > 0} onClick={save}>
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}
