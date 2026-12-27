import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: err?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(err: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', err, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleGoHome = (): void => {
    this.setState({ hasError: false, message: '' });
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        style={{
          minBlockSize: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: 20,
          background: 'var(--bg-canvas, #f1f1f1)',
          color: 'var(--text-primary, #212121)',
        }}
      >
        <section
          role="alert"
          style={{
            maxInlineSize: 480,
            inlineSize: '100%',
            background: '#ffffff',
            border: '1px solid #dcdcdc',
            borderRadius: 8,
            padding: 24,
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.12)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              aria-hidden="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                inlineSize: 32,
                blockSize: 32,
                borderRadius: 5,
                background: '#dd4b39',
                color: '#ffffff',
                fontWeight: 700,
              }}
            >
              g+
            </span>
            <h1 style={{ margin: 0, fontSize: '1.25rem' }}>Something went wrong</h1>
          </div>
          <p style={{ margin: 0, color: '#555555', fontSize: '0.94rem' }}>
            Google+ ran into an unexpected hiccup while rendering this view. Your saved posts and
            Circles are safe—try reloading the page.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              onClick={this.handleReload}
              className="gplus-btn gplus-btn--primary"
            >
              Reload page
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="gplus-btn"
            >
              Return Home
            </button>
          </div>
        </section>
      </main>
    );
  }
}
