import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Last line of defence: if a screen crashes, show what happened and a way out instead of a
 * blank page. (Saved games and history are kept; reloading usually recovers.)
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Oh Heck Companion crashed:', error, info.componentStack);
  }

  private startOver = () => {
    const url = new URL(window.location.href);
    url.search = '';
    window.location.assign(url.toString());
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="page narrow" role="alert">
        <h1>Something went wrong</h1>
        <p className="muted">Your saved games and history are safe. Reloading usually fixes it.</p>
        <pre className="error-details">{this.state.error.message}</pre>
        <div className="button-row start">
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className="secondary" onClick={this.startOver}>
            Go to the start
          </button>
        </div>
      </main>
    );
  }
}
