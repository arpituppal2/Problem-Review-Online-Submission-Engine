import { checkRate } from '../lib/rateLimit.js';
import { aiConfig } from '../config/aiConfig.js';
import { checkUserSuspension, recordRateViolation } from '../lib/aiAbuseTracker.js';
import { logAiPromptInteraction } from '../lib/aiAuditLogger.js';

/**
 * Strict 3 RPM per-user sliding window rate limiter with escalating abuse penalties:
 * - Normal: 3 RPM sliding window (429 with Retry-After)
 * - Continual hammering: Escalating strikes:
 *   - Strike 1: 24-hour suspension (403 AI_ACCESS_SUSPENDED)
 *   - Strike 2: 7-day suspension
 *   - Strike 3+: 30-day suspension
 */
export const aiRateLimiter = async (req, res, next) => {
  const userId = req.userId || req.user?.id || 'anonymous';
  const organizationId = req.organizationId || req.user?.activeOrganizationId || null;

  // 1. Check if user is currently under an active suspension
  const suspension = checkUserSuspension(userId);
  if (suspension.suspended) {
    return res.status(403).json({
      error: 'AI_ACCESS_SUSPENDED',
      message: `AI access suspended due to excessive hammering. Re-access unlocked in ${suspension.remainingFormatted} (Strike ${suspension.strike}: ${suspension.durationLabel} suspension). Contact tournament directors or workspace owner if this was an error.`,
      strike: suspension.strike,
      durationLabel: suspension.durationLabel,
      suspendedUntil: suspension.suspendedUntil,
      remainingMs: suspension.remainingMs,
    });
  }

  // 2. Check 3 RPM sliding window
  const key = `ai:rate:${userId}`;
  const verdict = checkRate(key, {
    windowMs: aiConfig.windowMs,
    maxEvents: aiConfig.rpm,
  });

  if (!verdict.allowed) {
    const retryAfterSec = Math.max(1, Math.ceil(verdict.resetMs / 1000));
    res.set('Retry-After', String(retryAfterSec));

    // 3. Record violation and check for continual hammering
    const abuseResult = recordRateViolation(userId, { path: req.originalUrl });

    if (abuseResult?.strikeApplied) {
      // Escalated to a 24-hour or 7-day suspension!
      const endpoint = String(req.path || req.originalUrl || 'ai').replace(/^\/api\/ai\/?/, '') || 'ai';
      await logAiPromptInteraction({
        organizationId,
        userId,
        endpoint,
        status: 'suspended',
        strikeInfo: abuseResult,
        promptSummary: 'Hammered rate-limited AI endpoint multiple times.',
        verdictSummary: `Suspension triggered: Strike ${abuseResult.strike} (${abuseResult.durationLabel}).`,
        ipAddress: req.ip,
      }).catch(() => {});

      return res.status(403).json({
        error: 'AI_ACCESS_SUSPENDED',
        message: `Continual hammering detected. AI access disabled for ${abuseResult.durationLabel} (Strike ${abuseResult.strike}). Re-access unlocked in ${abuseResult.remainingFormatted}. Contact tournament directors or workspace owner if this was an error.`,
        strike: abuseResult.strike,
        durationLabel: abuseResult.durationLabel,
        suspendedUntil: abuseResult.suspendedUntil,
        remainingMs: abuseResult.remainingMs,
      });
    }

    return res.status(429).json({
      error: 'RATE_LIMITED',
      message: `AI rate limit: 3 requests per minute. Please wait ${retryAfterSec} seconds.`,
      retryAfter: retryAfterSec,
    });
  }

  next();
};

export default aiRateLimiter;
