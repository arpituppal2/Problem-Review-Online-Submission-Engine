/**
 * AI Abuse Tracker & Escalating Suspension Engine.
 * - Hammering a rate-limited AI endpoint: Fibonacci backoff in minutes (1, 1, 2, 3, 5, 8, 13, ...).
 * - Content-policy strikes (applyStrike): 24 hours, then 7 days, then 30 days.
 */

const fibonacciMinutes = (n) => {
  let a = 1;
  let b = 1;
  for (let i = 1; i < n; i += 1) [a, b] = [b, a + b];
  return a;
};

const SUSPENSION_DURATIONS_MS = {
  1: 24 * 60 * 60 * 1000,        // 24 hours
  2: 7 * 24 * 60 * 60 * 1000,    // 7 days
  3: 30 * 24 * 60 * 60 * 1000,   // 30 days
};

const HAMMERING_THRESHOLD = 3; // 3 violations within rolling window triggers strike
const HAMMERING_WINDOW_MS = 2 * 60 * 1000; // 2 minutes

// In-memory state: userId -> { strikes: number, suspendedUntil: number, violations: number[], lastViolationAt: number }
const userAbuseState = new Map();

/**
 * Formats milliseconds into a clean human-readable countdown string.
 * E.g. "23 hours, 45 minutes" or "6 days, 22 hours" or "45 seconds".
 */
export function formatTimeRemaining(ms) {
  if (ms <= 0) return '0 seconds';
  const totalSeconds = Math.ceil(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours > 0) parts.push(`${hours} hour${hours === 1 ? '' : 's'}`);
  if (minutes > 0 && days === 0) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`);
  if (parts.length === 0 || (days === 0 && hours === 0 && minutes === 0)) {
    parts.push(`${seconds} second${seconds === 1 ? '' : 's'}`);
  }
  return parts.slice(0, 2).join(', ');
}

/**
 * Checks if a user is currently under an active suspension.
 */
export function checkUserSuspension(userId) {
  if (!userId) return { suspended: false };
  const state = userAbuseState.get(String(userId));
  if (!state || !state.suspendedUntil) {
    return { suspended: false };
  }

  const now = Date.now();
  if (now < state.suspendedUntil) {
    const remainingMs = state.suspendedUntil - now;
    return {
      suspended: true,
      strike: state.strikes,
      suspendedUntil: new Date(state.suspendedUntil).toISOString(),
      remainingMs,
      remainingFormatted: formatTimeRemaining(remainingMs),
      durationLabel: state.durationLabel,
    };
  }

  // Suspension expired
  state.suspendedUntil = null;
  return { suspended: false };
}

/**
 * Records a rate limit violation (e.g. request made when user was already rate-limited).
 * If violations exceed HAMMERING_THRESHOLD within HAMMERING_WINDOW_MS, escalates to next strike.
 */
export function recordRateViolation(userId) {
  if (!userId) return null;
  const idStr = String(userId);
  const now = Date.now();

  let state = userAbuseState.get(idStr);
  if (!state) {
    state = { strikes: 0, suspendedUntil: null, violations: [], lastViolationAt: now };
    userAbuseState.set(idStr, state);
  }

  // Clean older violations outside rolling window
  state.violations = state.violations.filter((t) => now - t < HAMMERING_WINDOW_MS);
  state.violations.push(now);
  state.lastViolationAt = now;

  // Check if hammering threshold exceeded
  if (state.violations.length >= HAMMERING_THRESHOLD) {
    state.strikes += 1;
    // ponytail: strikes never decay while the process lives; add a quiet-period reset if repeat offenders hit hour-long waits
    const durationMs = fibonacciMinutes(state.strikes) * 60 * 1000;
    state.suspendedUntil = now + durationMs;
    state.durationLabel = formatTimeRemaining(durationMs);
    state.violations = []; // reset violation counter after strike applied

    return {
      strikeApplied: true,
      strike: state.strikes,
      suspendedUntil: new Date(state.suspendedUntil).toISOString(),
      remainingMs: durationMs,
      remainingFormatted: formatTimeRemaining(durationMs),
      durationLabel: state.durationLabel,
      reason: `Continual hammering: exceeded rate limits ${HAMMERING_THRESHOLD} times in rapid succession.`,
    };
  }

  return {
    strikeApplied: false,
    strike: state.strikes,
    violationsCount: state.violations.length,
    violationsRemainingBeforeStrike: HAMMERING_THRESHOLD - state.violations.length,
  };
}

/**
 * Directly applies a suspension strike (e.g. manually triggered or severe exploit attempt).
 */
export function applyStrike(userId, options = {}) {
  const idStr = String(userId);
  const now = Date.now();
  let state = userAbuseState.get(idStr);
  if (!state) {
    state = { strikes: 0, suspendedUntil: null, violations: [], lastViolationAt: now };
    userAbuseState.set(idStr, state);
  }

  state.strikes += 1;
  const strikeTier = Math.min(state.strikes, 3);
  const durationMs = options.customDurationMs || SUSPENSION_DURATIONS_MS[strikeTier];
  state.suspendedUntil = now + durationMs;
  state.durationLabel = strikeTier === 1 ? '24 hours' : strikeTier === 2 ? '7 days' : '30 days';
  state.violations = [];

  return {
    strike: state.strikes,
    suspendedUntil: new Date(state.suspendedUntil).toISOString(),
    remainingMs: durationMs,
    remainingFormatted: formatTimeRemaining(durationMs),
    durationLabel: state.durationLabel,
  };
}

/**
 * Resets strikes and lifts suspension for a given user (Owner Panel action).
 */
export function resetUserStrike(userId) {
  if (!userId) return false;
  const idStr = String(userId);
  const exists = userAbuseState.has(idStr);
  userAbuseState.delete(idStr);
  return exists;
}

/**
 * Lists all users with active suspensions or recorded strikes.
 */
export function getAllAbuseRecords() {
  const now = Date.now();
  const records = [];

  for (const [userId, state] of userAbuseState.entries()) {
    const isSuspended = state.suspendedUntil && state.suspendedUntil > now;
    const remainingMs = isSuspended ? state.suspendedUntil - now : 0;
    records.push({
      userId,
      strikes: state.strikes,
      isSuspended: Boolean(isSuspended),
      suspendedUntil: state.suspendedUntil ? new Date(state.suspendedUntil).toISOString() : null,
      remainingMs,
      remainingFormatted: formatTimeRemaining(remainingMs),
      durationLabel: state.durationLabel,
      lastViolationAt: state.lastViolationAt ? new Date(state.lastViolationAt).toISOString() : null,
    });
  }

  return records;
}

export function __resetAbuseTracker() {
  userAbuseState.clear();
}

export default {
  checkUserSuspension,
  recordRateViolation,
  applyStrike,
  resetUserStrike,
  getAllAbuseRecords,
  formatTimeRemaining,
  __resetAbuseTracker,
};
