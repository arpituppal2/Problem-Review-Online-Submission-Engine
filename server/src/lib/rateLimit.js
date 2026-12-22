/*
 * E5 — per-student rate limiter for live event ingestion.
 *
 * 1000+ students each heartbeat every ~5s; a client that floods (buggy or
 * malicious) must not be able to burn the free-tier quota mid-exam. This is a
 * per-competitor sliding window, NOT a per-request limiter: every event from a
 * given student counts against that student's budget regardless of which HTTP
 * request carried it (clients batch events into one POST per flush).
 *
 * In-memory is sufficient for the single-service architecture; events are
 * keyed by competitorId so a bursty student only hurts themselves.
 */

const DEFAULT_WINDOW_MS = 10_000;
const DEFAULT_MAX_EVENTS = 40; // 4 events/sec averaged over the window

const state = new Map(); // competitorId -> { windowStart, count }

const now = () => Date.now();

/**
 * @param {string} key   competitorId (or `${competitorId}:${channel}`)
 * @param {object} opts  { windowMs, maxEvents }
 * @returns {{ allowed: boolean, remaining: number, resetMs: number }}
 */
export const checkRate = (key, opts = {}) => {
  const windowMs = opts.windowMs || DEFAULT_WINDOW_MS;
  const maxEvents = opts.maxEvents || DEFAULT_MAX_EVENTS;
  const t = now();
  const entry = state.get(key);

  if (!entry || t - entry.windowStart >= windowMs) {
    state.set(key, { windowStart: t, count: 1 });
    return { allowed: true, remaining: maxEvents - 1, resetMs: windowMs };
  }

  entry.count += 1;
  if (entry.count > maxEvents) {
    return { allowed: false, remaining: 0, resetMs: windowMs - (t - entry.windowStart) };
  }
  return { allowed: true, remaining: maxEvents - entry.count, resetMs: windowMs - (t - entry.windowStart) };
};

/**
 * Prune stale windows so the map doesn't grow unbounded over a long exam.
 * Called periodically (or on each check via a cheap size guard).
 */
export const pruneRateState = (olderThanMs = 60_000) => {
  const cutoff = now() - olderThanMs;
  for (const [key, entry] of state.entries()) {
    if (entry.windowStart < cutoff) state.delete(key);
  }
};

export const rateStateSize = () => state.size;

/** Reset a specific student's budget (e.g. when a session restarts). */
export const clearRate = (key) => {
  state.delete(key);
};

export const __resetRateState = () => {
  state.clear();
};
