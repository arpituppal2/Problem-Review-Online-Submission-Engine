/**
 * One global budget for the upstream model.
 *
 * The provider allows 40 requests per minute for the whole workspace. Exceeding
 * it does not just fail a request: the account gets a 429 and can be soft-banned
 * for hours. So no route may call the provider directly — every call takes a
 * slot from this bucket first.
 *
 * Why 34 RPM and a burst of 4:
 *
 *   worst one-minute window = burst + rpm = 38 requests, under the 40 ceiling
 *   with two slots left for retries and health checks.
 *
 * When the bucket is empty a caller waits its turn in a FIFO queue. That is the
 * point: a burst is smoothed, not rejected. Only when the queue itself is full
 * (24 waiting) or the wait would exceed 15 seconds does the caller get a 503
 * `AI_BUSY`, which is recoverable and honest — far better than tripping the
 * provider's long ban.
 *
 * A provider 429 sets a short cooldown. While it is active no request leaves
 * the process, including the fallback model (both share the same account
 * quota). The cooldown is bounded to 5 minutes and is shortened by the
 * provider's own Retry-After when given, so a single bad minute cannot become
 * an afternoon.
 */

export const AI_BUDGET_RPM = 34;
export const AI_BUDGET_BURST = 4;
export const AI_BUDGET_MAX_QUEUE = 24;
export const AI_BUDGET_MAX_WAIT_MS = 15_000;
export const AI_BUDGET_MAX_COOLDOWN_MS = 5 * 60_000;

export class AiBudgetError extends Error {
  constructor(message, { retryAfterMs = 1000, code = 'AI_BUSY' } = {}) {
    super(message);
    this.name = 'AiBudgetError';
    this.code = code;
    this.status = 503;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Injectable factory, so the queue and cooldown can be tested on a fake clock
 * without sleeping for real minutes.
 */
export function createAiBudget({
  rpm = AI_BUDGET_RPM,
  burst = AI_BUDGET_BURST,
  maxQueue = AI_BUDGET_MAX_QUEUE,
  maxWaitMs = AI_BUDGET_MAX_WAIT_MS,
  maxCooldownMs = AI_BUDGET_MAX_COOLDOWN_MS,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const rate = Math.max(1, Number(rpm) || AI_BUDGET_RPM);
  const capacity = Math.max(1, Number(burst) || AI_BUDGET_BURST);
  const queueLimit = Math.max(0, Number(maxQueue) || 0);
  const waitLimit = Math.max(0, Number(maxWaitMs) || 0);
  const cooldownLimit = Math.max(0, Number(maxCooldownMs) || 0);

  let tokens = capacity;
  let lastRefill = now();
  let cooldownUntil = 0;
  // Waiters are a real queue, not a set of pollers: only the head may take a
  // token, so arrival order is the order requests leave the process.
  const queue = [];

  const refill = () => {
    const t = now();
    if (t > lastRefill) {
      tokens = Math.min(capacity, tokens + ((t - lastRefill) * rate) / 60_000);
      lastRefill = t;
    }
  };

  const cooldownRemaining = () => Math.max(0, cooldownUntil - now());

  const noteProviderRateLimit = (retryAfterMs = 60_000) => {
    const asked = Number(retryAfterMs);
    const bounded = Math.max(1_000, Math.min(cooldownLimit, Number.isFinite(asked) ? asked : 60_000));
    cooldownUntil = Math.max(cooldownUntil, now() + bounded);
    return cooldownRemaining();
  };

  /**
   * Wait for one request slot. Resolves to the wait in milliseconds (0 when a
   * token was already available). Rejects with AiBudgetError when the queue is
   * full or the wait would exceed the caller's patience.
   */
  const acquire = async ({ timeoutMs = waitLimit } = {}) => {
    const deadline = now() + Math.max(0, Number(timeoutMs) || 0);
    const started = now();

    if (queue.length >= queueLimit) {
      throw new AiBudgetError('The model is at capacity. Try again shortly.', {
        code: 'AI_BUSY',
        retryAfterMs: 2_000,
      });
    }

    const ticket = { deadline };
    queue.push(ticket);

    try {
      for (;;) {
        refill();

        const cooldown = cooldownRemaining();
        if (cooldown > 0) {
          if (now() + cooldown > deadline) {
            throw new AiBudgetError('The model is cooling down after a rate limit. Try again shortly.', {
              code: 'AI_COOLING_DOWN',
              retryAfterMs: cooldown,
            });
          }
          await sleep(Math.min(cooldown, 250));
          continue;
        }

        // Later arrivals may not overtake the head of the queue, even if they
        // wake first and a token happens to be available. Check the available
        // token BEFORE the deadline so an immediate request (timeoutMs: 0)
        // succeeds when a slot is free and only fails when none is ready.
        if (queue[0] !== ticket) {
          if (now() >= deadline) {
            throw new AiBudgetError('The model is at capacity. Try again shortly.', {
              code: 'AI_BUSY',
              retryAfterMs: 1_000,
            });
          }
          await sleep(25);
          continue;
        }

        if (tokens >= 1) {
          tokens -= 1;
          queue.shift();
          return now() - started;
        }

        if (now() >= deadline) {
          throw new AiBudgetError('The model is at capacity. Try again shortly.', {
            code: 'AI_BUSY',
            retryAfterMs: 1_000,
          });
        }

        const needMs = Math.ceil(((1 - tokens) * 60_000) / rate);
        if (now() + needMs > deadline) {
          throw new AiBudgetError('The model is at capacity. Try again shortly.', {
            code: 'AI_BUSY',
            retryAfterMs: Math.max(needMs, 1_000),
          });
        }
        await sleep(Math.min(250, Math.max(25, needMs)));
      }
    } finally {
      const index = queue.indexOf(ticket);
      if (index !== -1) queue.splice(index, 1);
    }
  };

  /**
   * Reserve a slot before entering a long-lived RLS transaction. The caller
   * either consumes the reservation for the provider request or releases it
   * when the turn never needs the model (a refusal, a capability answer or a
   * tool-only reply). Releasing puts the token back so policy-only turns do not
   * spend the provider quota.
   */
  const reserve = async (options) => {
    const waitMs = await acquire(options);
    let state = 'reserved';
    return {
      waitMs,
      get used() {
        return state === 'used';
      },
      use() {
        if (state !== 'reserved') return false;
        state = 'used';
        return true;
      },
      release() {
        if (state !== 'reserved') return false;
        state = 'released';
        refill();
        tokens = Math.min(capacity, tokens + 1);
        return true;
      },
    };
  };

  const snapshot = () => {
    refill();
    return {
      rpm: rate,
      burst: capacity,
      tokens: Math.round(tokens * 100) / 100,
      waiting: queue.length,
      cooldownMs: cooldownRemaining(),
    };
  };

  return { acquire, reserve, noteProviderRateLimit, cooldownRemaining, snapshot };
}

/** Process-wide budget. Every provider request goes through this instance. */
export let aiBudget = createAiBudget();

export const acquireAiSlot = (options) => aiBudget.acquire(options);
export const reserveAiSlot = (options) => aiBudget.reserve(options);
export const noteProviderRateLimit = (retryAfterMs) => aiBudget.noteProviderRateLimit(retryAfterMs);
export const aiBudgetSnapshot = () => aiBudget.snapshot();

/** Tests only: give each file a fresh bucket and cooldown. */
export const resetAiBudgetForTests = () => {
  aiBudget = createAiBudget();
};

export default aiBudget;
