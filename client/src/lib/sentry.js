// Sentry error tracking (browser) — env-gated so the app runs unchanged
// without a DSN. Set VITE_SENTRY_DSN in client/.env to enable.
//   VITE_SENTRY_DSN              required to enable
//   VITE_ENV                     optional environment label (defaults to Vite mode)
//
// Alerts: same project as the server — one Sentry project covers both. Alert
// rules on error volume route to PagerDuty/Slack/webhook for phone delivery.
//
// The SDK is imported dynamically. A build without a DSN therefore ships no
// Sentry code in the entry chunk and never requests it; a configured build
// loads it once, in parallel with the app, and queues reports behind init.
export const clientSentryConfigured = () => Boolean(import.meta.env.VITE_SENTRY_DSN);

let sentryLoad = null;

const loadSentry = () => {
  if (!clientSentryConfigured()) return null;
  if (!sentryLoad) {
    sentryLoad = import('@sentry/react')
      .then((Sentry) => {
        Sentry.init({
          dsn: import.meta.env.VITE_SENTRY_DSN,
          environment: import.meta.env.VITE_ENV || import.meta.env.MODE || 'development',
          tracesSampleRate: 0.05,
          // Don't send noisy URL/console breadcrumbs for every keystroke.
          maxBreadcrumbs: 50,
        });
        return Sentry;
      })
      .catch(() => {
        sentryLoad = null;
        return null;
      });
  }
  return sentryLoad;
};

// Starts the lazy load when a DSN is configured. Returns whether a load was
// started, preserving the old boolean contract for callers.
export const initClientSentry = () => Boolean(loadSentry());

// Best-effort report — never throws, never blocks the UI.
export const reportError = (error, extra) => {
  const sentry = loadSentry();
  if (!sentry) return;
  void sentry
    .then((Sentry) => {
      try {
        Sentry?.captureException(error, extra ? { extra } : undefined);
      } catch {
        // ignore — telemetry must never break the app
      }
    })
    .catch(() => {
      // ignore — telemetry must never break the app
    });
};
