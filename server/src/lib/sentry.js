// Sentry error tracking — env-gated so the app runs unchanged without a DSN.
//   SENTRY_DSN               required to enable (from Sentry → Settings → Client Keys)
//   SENTRY_ENV               optional environment label (defaults to NODE_ENV)
//   SENTRY_TRACES_SAMPLE_RATE  optional float 0..1 (default 0.05)
//
// Alerts: create an Alert Rule in Sentry on error volume / new issue, routed
// to PagerDuty, Slack, or a webhook so a phone is reached (SMS/push) — not an
// inbox. Alert targets: 5xx spike (captured in apiError.sendError), unhandled
// exceptions + rejections (process handlers in index.js).
import * as Sentry from '@sentry/node';

export const sentryEnabled = () => Boolean(process.env.SENTRY_DSN);

export const initSentry = () => {
  if (!sentryEnabled()) return false;
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENV || process.env.NODE_ENV || 'development',
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.05),
    // Never let telemetry change app behavior or block the request path.
    beforeSend(event, hint) {
      const err = hint?.originalException;
      if (err && err.__sentryNoReport) return null;
      return event;
    },
  });
  return true;
};

// Best-effort capture — never throws, never blocks the request path.
export const captureError = (error, extra) => {
  if (!sentryEnabled()) return;
  try {
    Sentry.captureException(error, extra ? { extra } : undefined);
  } catch {
    // ignore — telemetry must never break the app
  }
};

// Capture a structured 5xx from the sendError funnel (no Error object at the
// call site): synthesize one so Sentry gets a code + message + requestId.
export const captureServerError = (status, code, message, details, requestId) => {
  if (!sentryEnabled() || !status || status < 500) return;
  const err = new Error(message || code || 'Server error');
  err.name = code || 'ServerError';
  captureError(err, { status, code, message, details, requestId });
};
