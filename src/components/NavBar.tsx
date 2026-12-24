export type MainView = 'play' | 'online' | 'practice' | 'history' | 'players';

interface Props {
  current: MainView;
  onNavigate: (view: MainView) => void;
  /** Label for the play tab ("New game", or "Back to game" while one is running). */
  playLabel: string;
}

const TABS: { view: MainView; label?: string }[] = [
  { view: 'play' },
  { view: 'online', label: 'Online' },
  { view: 'practice', label: 'Practice' },
  { view: 'history', label: 'History' },
  { view: 'players', label: 'Players' },
];

export function NavBar({ current, onNavigate, playLabel }: Props) {
  return (
    <nav className="nav-bar" aria-label="Main">
      <span className="nav-title">
        Oh Heck <span className="accent">Companion</span>
      </span>
      <div className="nav-tabs">
        {TABS.map(({ view, label }) => (
          <button
            key={view}
            type="button"
            className={`nav-tab ${current === view ? 'selected' : ''}`}
            aria-current={current === view ? 'page' : undefined}
            onClick={() => onNavigate(view)}
          >
            {label ?? playLabel}
          </button>
        ))}
      </div>
    </nav>
  );
}
