import { rankLabel, type Card } from '../cards/deck';
import { SUIT_NAME, SUIT_SYMBOL, suitColorClass } from './suits';

/** How a card on the table is marked. */
export type CardMark = 'winning' | 'won' | 'cancelled';

const MARK_WORD: Record<CardMark, string> = { winning: 'winning', won: 'won the trick', cancelled: 'cancelled' };

export function cardName(card: Card): string {
  return `${rankLabel(card.rank)} of ${SUIT_NAME[card.suit]}`;
}

export function PlayingCard({
  card,
  onClick,
  disabled,
  dim,
  label,
  mark,
}: {
  card: Card;
  onClick?: () => void;
  disabled?: boolean;
  dim?: boolean;
  label?: string;
  mark?: CardMark;
}) {
  const content = (
    <>
      <span className="pc-rank">{rankLabel(card.rank)}</span>
      <span className="pc-suit">{SUIT_SYMBOL[card.suit]}</span>
      {mark === 'cancelled' && <span className="pc-strike" aria-hidden="true" />}
    </>
  );
  const name = label ?? (mark ? `${cardName(card)}, ${MARK_WORD[mark]}` : cardName(card));
  const cls = `playing-card ${suitColorClass(card.suit)} ${dim ? 'dim' : ''} ${mark ? `mark-${mark}` : ''}`;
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

/** Face-down cards for another player's hand: a few backs and the count. */
export function CardBacks({ count }: { count: number }) {
  return (
    <span className="card-backs" aria-label={`${count} card${count === 1 ? '' : 's'} left`}>
      <span className="backs" aria-hidden="true">
        {Array.from({ length: Math.min(count, 3) }, (_, i) => (
          <span key={i} className="card-back" />
        ))}
      </span>
      <span className="backs-count" aria-hidden="true">
        {count}
      </span>
    </span>
  );
}
