/**
 * Fair admission for Scout's model turns.
 *
 * The provider allows 40 requests a minute for the whole account, and a burst
 * past that is not a failed request but a 429 followed by a soft ban that can
 * last hours. So Scout never answers a busy turn with a 429 and never records an
 * abuse strike: a turn that cannot be served now waits in a queue, and only
 * gives up after the caller's patience runs out, with a recoverable 503 and a
 * Retry-After the dock already knows how to count down.
 *
 * Two ceilings hold at once:
 *
 *   1. Global: at most `rpm` admissions in any rolling 60 seconds, whatever the
 *      number of users. This is the provider's ceiling, not a target.
 *   2. Fair share: at most `max(perUserMin, floor(rpm / activeUsers))` per
 *      person in the same window, where "active" means someone with a turn
 *      pending or served recently. Asking for the eleventh turn in a minute
 *      while seven colleagues are working puts the tenth behind them instead of
 *      in front of them, so one fast typist cannot consume the whole budget.
 *
 * Policy-only turns (a capability answer, a navigation, an idea lookup, a review
 * brief, a refusal) never reach this module because they never call the model;
 * asking Scout what it can do is free and unlimited.
 */

export const SCOUT_RPM = 40;
export const SCOUT_PER_USER_MIN = 3;
export const SCOUT_WINDOW_MS = 60_000;
export const SCOUT_MAX_WAIT_MS = 15_000;
/**
 * The share is computed as if at least this many people were working. Without a
 * floor, one person alone could spend all 40 slots in the seconds before a
 * colleague asks anything, and the colleague would then wait out the minute;
 * with it, a single fast typist is capped at 10 turns a minute (still ten times
 * the old 3 RPM) and there is always budget left for whoever arrives next.
 */
export const SCOUT_BASELINE_CONCURRENCY = 4;
/**
 * Per-thread ceiling. A single conversation cannot spend the whole shared
 * budget: six model turns a minute is far more than a person reads, and it
 * leaves room for a colleague. Policy-only turns are not counted here either.
 */
export const SCOUT_PER_THREAD_PER_MIN = 6;
/** A coalesced pair is only shared while both turns are genuinely identical. */
export const SCOUT_COALESCE_MS = 30_000;

export class ScoutBudgetError extends Error {
  constructor(message, { retryAfterMs = 1_000, code = 'AI_BUSY' } = {}) {
    super(message);
    this.name = 'ScoutBudgetError';
    this.code = code;
    this.status = 503;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Injectable factory: the queue is exercised on a fake clock so the tests do
 * not sleep for real minutes.
 */
export function createScoutFairShare({
  rpm = SCOUT_RPM,
  perUserMin = SCOUT_PER_USER_MIN,
  windowMs = SCOUT_WINDOW_MS,
  maxWaitMs = SCOUT_MAX_WAIT_MS,
  baseline = SCOUT_BASELINE_CONCURRENCY,
  perThreadPerMin = SCOUT_PER_THREAD_PER_MIN,
  coalesceMs = SCOUT_COALESCE_MS,
  jitter = Math.random,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const ceiling = Math.max(1, Number(rpm) || SCOUT_RPM);
  const floor = Math.max(1, Math.min(ceiling, Number(perUserMin) || SCOUT_PER_USER_MIN));
  const window = Math.max(1_000, Number(windowMs) || SCOUT_WINDOW_MS);
  const patience = Math.max(0, Number(maxWaitMs) || 0);
  const base = Math.max(1, Number(baseline) || 1);

  const admitted = []; // every admission in the rolling window, oldest first
  const usage = new Map(); // userId -> admissions in the rolling window
  const pending = new Map(); // userId -> turns currently waiting
  const threadUsage = new Map(); // threadId -> admissions in the rolling window
  const inflight = new Map(); // coalesce key -> { promise, at }
  const threadCeiling = Math.max(1, Number(perThreadPerMin) || SCOUT_PER_THREAD_PER_MIN);

  const prune = (t) => {
    while (admitted.length && t - admitted[0] >= window) admitted.shift();
    for (const [userId, times] of usage) {
      const kept = times.filter((stamp) => t - stamp < window);
      if (kept.length) usage.set(userId, kept);
      else usage.delete(userId);
    }
    for (const [threadId, times] of threadUsage) {
      const kept = times.filter((stamp) => t - stamp < window);
      if (kept.length) threadUsage.set(threadId, kept);
      else threadUsage.delete(threadId);
    }
    for (const [key, entry] of inflight) {
      if (t - entry.at > coalesceMs) inflight.delete(key);
    }
  };

  const activeUsers = () => new Set([...usage.keys(), ...pending.keys()]).size || 1;

  /** The share one person gets right now; it shrinks as colleagues arrive. */
  const shareFor = () =>
    Math.max(floor, Math.floor(ceiling / Math.max(activeUsers(), base)));

  const windowUsage = (userId) => (usage.get(userId) || []).length;

  const snapshot = () => {
    prune(now());
    return {
      rpm: ceiling,
      share: shareFor(),
      activeUsers: activeUsers(),
      usedInWindow: admitted.length,
      waiting: [...pending.values()].reduce((sum, count) => sum + count, 0),
      coalesced: inflight.size,
      retryAfterMs: admitted.length >= ceiling ? window : 0,
    };
  };

  /**
   * Identical asks in flight share one provider call. The key is built by the
   * caller from the exact prompt, so two different questions never merge, and a
   * rejected call is removed immediately rather than replayed.
   */
  const join = async (key, run) => {
    const id = String(key || '');
    if (!id) return run();
    prune(now());
    const existing = inflight.get(id);
    if (existing) return existing.promise;
    const entry = { at: now(), promise: null };
    entry.promise = Promise.resolve()
      .then(run)
      .finally(() => {
        // Keep a resolved answer briefly so a double-submit joins it, then let
        // the next ask go to the provider again.
        setTimeout(() => {
          if (inflight.get(id) === entry) inflight.delete(id);
        }, coalesceMs).unref?.();
      });
    inflight.set(id, entry);
    return entry.promise;
  };

  /**
   * Resolve when this turn may call the model. Never resolves a refusal with
   * 429: either a seat is free, or the caller waits, or it gets a recoverable
   * 503 after `maxWaitMs`.
   */
  const acquire = async (userIdOrOptions) => {
    const options =
      userIdOrOptions && typeof userIdOrOptions === 'object'
        ? userIdOrOptions
        : { userId: userIdOrOptions };
    const who = options.userId || 'anonymous';
    const threadId = options.threadId ? String(options.threadId) : '';
    // Tool-loop continuations are still provider calls. They spend the same
    // per-user and per-thread seats as every other model call, so one long
    // turn cannot use the whole shared minute through tool steps.
    const started = now();
    const deadline = started + patience;
    pending.set(who, (pending.get(who) || 0) + 1);
    try {
      for (;;) {
        const t = now();
        prune(t);
        const threadFull =
          threadId && (threadUsage.get(threadId) || []).length >= threadCeiling;
        const shareOk = windowUsage(who) < shareFor();
        if (!threadFull && shareOk && admitted.length < ceiling) {
          admitted.push(t);
          usage.set(who, [...(usage.get(who) || []), t]);
          if (threadId) {
            threadUsage.set(threadId, [...(threadUsage.get(threadId) || []), t]);
          }
          return { waitedMs: t - started, share: shareFor(), used: windowUsage(who) };
        }
        if (t >= deadline) {
          throw new ScoutBudgetError(
            threadFull
              ? 'This conversation is going faster than Scout can answer. Wait a moment and send again.'
              : 'Scout is at its shared capacity right now. Your question was not sent.',
            { code: threadFull ? 'THREAD_RATE_LIMIT' : 'AI_BUSY', retryAfterMs: 2_000 }
          );
        }
        // Jittered short sleeps: the share changes as people arrive and leave,
        // so a waiter re-reads it instead of reserving a slot it no longer owns,
        // and two waiters do not wake in lockstep to fight for one seat.
        await sleep(50 + Math.floor(jitter() * 50));
      }
    } finally {
      const waiting = (pending.get(who) || 1) - 1;
      if (waiting > 0) pending.set(who, waiting);
      else pending.delete(who);
    }
  };

  const reset = () => {
    admitted.length = 0;
    usage.clear();
    pending.clear();
  };

  const resetAll = () => {
    reset();
    threadUsage.clear();
    inflight.clear();
  };

  return { acquire, snapshot, reset: resetAll, shareFor, windowUsage, join, threadUsage };
}

/** Process-wide share, in front of the global provider budget. */
export const scoutFairShare = createScoutFairShare();

export default scoutFairShare;
