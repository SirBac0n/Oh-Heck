export type MainView = 'play' | 'online' | 'practice' | 'history' | 'players';

interface Props {
  current: MainView;
  onNavigate: (view: MainView) => void;
  /** Label for the play tab ("New game", or "Back to game" while one is running). */
  playLabel: string;
  /** You're in an online room: mark the Online tab so you can find your way back. */
  onlineLive?: boolean;
}

const TABS: { view: MainView; label?: string }[] = [
  { view: 'play' },
  { view: 'online', label: 'Online' },
  { view: 'practice', label: 'Practice' },
  { view: 'history', label: 'History' },
  { view: 'players', label: 'Players' },
];

export function NavBar({ current, onNavigate, playLabel, onlineLive = false }: Props) {
  return (
    <nav className="nav-bar" aria-label="Main">
      <span className="nav-title">
        Oh <span className="accent">Heck</span>
      </span>
      <div className="nav-tabs">
        {TABS.map(({ view, label }) => (
          <button
            key={view}
            type="button"
            className={`nav-tab ${current === view ? 'selected' : ''}`}
            aria-current={current === view ? 'page' : undefined}
            aria-label={view === 'online' && onlineLive && current !== 'online' ? 'Online (game in progress)' : undefined}
            onClick={() => onNavigate(view)}
          >
            {label ?? playLabel}
            {view === 'online' && onlineLive && current !== 'online' && (
              <span className="live-dot" aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
    </nav>
  );
}
