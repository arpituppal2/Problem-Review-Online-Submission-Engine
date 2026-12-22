import React, { Component, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import ErrorScreen from './ErrorScreen.jsx';
import { isMarketingPath } from '../utils/teamPaths.js';
import { reportError } from '../lib/sentry.js';
import api, { purgeSession } from '../utils/api';
import { Button } from './ui/Button';

/* ── Cold-start preview — shown when the serverless backend is spinning up ──
   Auto-recovers via the api.js poll, but if the backend never comes up we
   stop claiming "starting up" after a hard timeout and offer clear actions
   instead of a forever-spinner. */
const COLD_START_TIMEOUT_MS = 25_000;

/* A hashed lazy chunk can disappear between page loads after a rebuild or a
   deploy. React caches the rejected import, so the boundary's Retry only
   re-renders the same failure and the 500 screen becomes permanent. A fresh
   document is the only way to pick up the new asset graph; guard it with a
   short cooldown so a genuinely missing chunk cannot reload forever. */
const CHUNK_RELOAD_KEY = 'prose:chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export const isChunkLoadError = (error) => {
  const message = String(error?.message || '');
  return (
    /dynamically imported module/i.test(message) ||
    /loading chunk \d+ failed/i.test(message) ||
    /importing a module script failed/i.test(message)
  );
};

export const reloadForStaleChunk = (force = false, reload = () => window.location.reload()) => {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
    if (!force && Date.now() - last < CHUNK_RELOAD_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Blocked storage must not block the recovery.
  }
  reload();
  return true;
};

const ColdStartScreen = () => {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), COLD_START_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100dvh',
        background: 'var(--color-bg)',
        padding: '2rem',
      }}
    >
      <div style={{ textAlign: 'center', maxWidth: '420px' }}>
        {!timedOut && (
          <div
            style={{
              width: '28px',
              height: '28px',
              margin: '0 auto 1.5rem',
              border: '2px solid var(--color-border)',
              borderTopColor: 'var(--color-accent)',
              borderRadius: '50%',
              animation: 'spin 1.2s linear infinite',
            }}
          />
        )}
        <p
          style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--color-text-muted)',
            lineHeight: 1.7,
            fontFamily: 'var(--font-body)',
          }}
        >
          {timedOut
            ? 'We could not reach the P.R.O.S.E. server.'
            : 'Server instance is starting up. Please wait here.'}
        </p>
        <div
          style={{
            marginTop: '1rem',
            display: 'flex',
            gap: '0.75rem',
            justifyContent: 'center',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="v2-coldstart-btn v2-coldstart-btn--primary"
          >
            {timedOut ? 'Try again' : 'Reload now'}
          </button>
          <a href="/" className="v2-coldstart-btn v2-coldstart-btn--outline">
            Back to homepage
          </a>
          {/* A signed-in owner whose desk is failing bounces from / back here,
              and this screen replaces the app shell, so it carries the only
              way out: a real sign-out. */}
          <button
            type="button"
            onClick={() => {
              purgeSession();
              window.location.assign('/login');
            }}
            className="v2-coldstart-btn v2-coldstart-btn--outline"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};

const SoftCrash = ({ error, onRetry }) => (
  <div className="prose-soft-crash" role="alert">
    <p>This block failed to render.</p>
    {error?.message ? <p className="prose-soft-crash__detail">{error.message}</p> : null}
    {onRetry ? (
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        Retry
      </Button>
    ) : null}
  </div>
);

// Classifies a caught error as a true cold-start / gateway error.
// We deliberately do NOT read window.__proseServerColdStart here — that flag is
// set by api.js interceptors and is sticky across client-side navigations. Reading
// it synchronously on mount would cause the overlay to appear on healthy pages
// simply because a previous route had a failed request.
function isColdStartError(error) {
  if (!error) return false;
  const msg = error.message || '';
  // Lazy-route / Vite chunk failures are client asset problems — never the
  // "server is starting" screen. reloadForStaleChunk() is the recovery path.
  if (isChunkLoadError(error)) return false;
  // Axios attaches the HTTP status to error.response.status
  const status = error.response?.status || error.status || 0;
  if (new Set([502, 503, 504]).has(status)) return true;
  // Network-level failures that reach the error boundary as thrown errors
  if (/failed to fetch/i.test(msg) && !/module/i.test(msg)) return true;
  if (/networkerror/i.test(msg)) return true;
  // Safari uses bare "Load failed" for both network and chunks — prefer ErrorPage
  // over locking the whole app behind the cold-start wait screen.
  return false;
}

/** Clears sticky boundary state on client-side navigations (pushState). */
export function ErrorBoundaryRouteReset() {
  const location = useLocation();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('prose:route-change', { detail: { path: location.pathname } }));
  }, [location.pathname]);
  return null;
}

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    // Do NOT pre-seed coldStart from window.__proseServerColdStart — that flag
    // persists across navigations and would show the overlay on healthy pages.
    this.state = { hasError: false, error: null, coldStart: false };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidMount() {
    // isolate: local KaTeX/content boundaries must never steal the full-app
    // cold-start screen when an unrelated API blip fires prose:cold-start.
    if (this.props.isolate) return;

    this._onColdStart = () => this.setState({ coldStart: true });
    this._onWarm = () => this.setState({ coldStart: false, hasError: false, error: null });
    this._onRouteChange = () => {
      if (this.state.hasError || this.state.coldStart) {
        this.setState({ hasError: false, error: null, coldStart: false });
      }
    };
    window.addEventListener('prose:cold-start', this._onColdStart);
    window.addEventListener('prose:server-warm', this._onWarm);
    window.addEventListener('prose:route-change', this._onRouteChange);
    // Auto-clear the error when the user navigates with browser back/forward.
    this._onPopState = () => {
      if (this.state.hasError || this.state.coldStart) {
        this.setState({ hasError: false, error: null, coldStart: false });
      }
    };
    window.addEventListener('popstate', this._onPopState);
  }

  componentDidCatch(error, info) {
    console.warn('[ErrorBoundary] Caught:', error?.message || error);
    if (info?.componentStack) {
      console.warn('[ErrorBoundary] Component stack:', info.componentStack);
    }
    // Report render crashes to Sentry (no-op without VITE_SENTRY_DSN).
    reportError(error, {
      componentStack: info?.componentStack,
      isolate: !!this.props.isolate,
      route: typeof window !== 'undefined' ? window.location.pathname : '',
    });

    // Send crash telemetry to PROSE server to appear in Owner Panel Audit Log
    try {
      api.post('/events/client-error', {
        name: error?.name || 'Error',
        message: error?.message || String(error),
        componentStack: info?.componentStack || '',
        url: typeof window !== 'undefined' ? window.location.href : '',
      }).catch(() => {});
    } catch {}

    if (!this.props.isolate && isChunkLoadError(error)) {
      reloadForStaleChunk();
    }
  }

  componentWillUnmount() {
    if (this.props.isolate) return;
    window.removeEventListener('prose:cold-start', this._onColdStart);
    window.removeEventListener('prose:server-warm', this._onWarm);
    window.removeEventListener('prose:route-change', this._onRouteChange);
    window.removeEventListener('popstate', this._onPopState);
  }

  handleRetry = () => {
    // Retrying a stale chunk re-renders the cached rejected import, so the
    // user-triggered retry must always request the current build.
    if (isChunkLoadError(this.state.error)) {
      reloadForStaleChunk(true);
      return;
    }
    this.setState({ hasError: false, error: null, coldStart: false });
  };

  render() {
    // Public marketing/auth pages must never be replaced by the cold-start
    // block — they render their own content and degrade gracefully while the
    // backend warms up. Only app surfaces (dashboard, exams, live, …) may show
    // the waiting screen, and only after a genuine prose:cold-start event
    // (dispatched by api.js after retries are exhausted on 502/503/504).
    const isMarketing = typeof window !== 'undefined' && isMarketingPath(window.location.pathname);
    const isOwnerDesk = typeof window !== 'undefined' && /^\/(?:prose-owner|owner)\/?$/.test(window.location.pathname);
    const isolate = !!this.props.isolate;

    if (!isolate && this.state.coldStart && !isMarketing && !isOwnerDesk) {
      return <ColdStartScreen />;
    }

    if (this.state.hasError) {
      if (isolate) {
        return <SoftCrash error={this.state.error} onRetry={this.handleRetry} />;
      }
      // Classify the caught error — only show the cold-start screen for genuine
      // gateway / network failures, not for 4xx or application errors.
      if (isColdStartError(this.state.error) && !isMarketing) {
        return <ColdStartScreen />;
      }
      return (
        <ErrorScreen
          code="500"
          label="500"
          title="Internal server error"
          help="Try again in a moment."
          onRetry={this.handleRetry}
          home={
            <a className="ghost" href="/">
              Go home
            </a>
          }
        />
      );
    }

    return this.props.children;
  }
}
