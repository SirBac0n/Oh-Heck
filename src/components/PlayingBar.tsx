import { leader, sumKnown, type Game, type Round } from '../engine';
import type { Action } from '../state/gameReducer';
import { SUIT_NAME, SUIT_SYMBOL, suitColorClass } from './suits';

interface Props {
  game: Game;
  dispatch: (a: Action) => void;
}

/** Compact round info shown above the full-size scoreboard while a hand is being played. */
export function PlayingBar({ game, dispatch }: Props) {
  const round = game.rounds[game.currentRound] as Round;
  const n = game.players.length;
  const total = sumKnown(round.bids);
  const diff = total - round.handSize;
  const balance = diff === 0 ? 'even' : diff > 0 ? `overbid by ${diff}` : `underbid by ${-diff}`;

  return (
    <section className="playing-bar" aria-label="Hand in progress">
      <div className={`trump-display compact ${suitColorClass(round.trump)}`} aria-label={`Trump: ${round.trump ? SUIT_NAME[round.trump] : 'not set'}`}>
        <span className="trump-symbol">{round.trump ? SUIT_SYMBOL[round.trump] : '?'}</span>
        <span className="trump-label">Trump</span>
      </div>
      <div className="playing-info">
        <div className="round-title">
          Round {round.index + 1} <span className="muted">of {game.rounds.length}</span>
          <span className="playing-cards">
            · {round.handSize} card{round.handSize === 1 ? '' : 's'}
          </span>
        </div>
        <div className="playing-facts">
          <span>
            Dealer <strong>{game.players[round.dealer]}</strong>
          </span>
          <span>
            Leads <strong>{game.players[leader(round.dealer, n)]}</strong>
          </span>
          <span>
            Bids <strong>{total}</strong> / {round.handSize} <span className="muted">— {balance}</span>
          </span>
        </div>
      </div>
      <div className="playing-actions">
        <button type="button" className="secondary" onClick={() => dispatch({ type: 'BACK_TO_BIDS' })}>
          ← Change bids
        </button>
        <button type="button" className="primary large" onClick={() => dispatch({ type: 'HAND_DONE' })}>
          Hand done — enter tricks
        </button>
      </div>
    </section>
  );
}
