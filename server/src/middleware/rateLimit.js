import rateLimit from 'express-rate-limit';

/**
 * Helper to get client IP considering proxies.
 *
 * Honors Express's `trust proxy` setting (index.js sets it to 1) by reading
 * `req.ip`, which derives the client IP from X-Forwarded-For only when the
 * request arrived via a trusted proxy. Reading the raw X-Forwarded-For[0]
 * header is spoofable: an attacker connecting directly can rotate fake IPs to
 * get a fresh rate-limit budget on every auth attempt.
 */
export const getClientIp = (req) => req.ip || req.socket?.remoteAddress || 'unknown';

/**
 * Custom key generator that uses IP from headers if behind proxy
 */
export const ipKeyGenerator = (req) => getClientIp(req);

/**
 * Generic IP-based rate limiter with sliding window
 */
export const createRateLimiter = ({
  windowMs = 15 * 60 * 1000, // 15 minutes
  max = 100, // limit each IP to 100 requests per windowMs
  message = 'Too many requests from this IP, please try again later.',
  statusCode = 429,
  keyGenerator = ipKeyGenerator,
  handler,
  skipSuccessfulRequests = false,
  skipFailedRequests = false,
  standardHeaders = true,
  legacyHeaders = false,
  skip = () => false,
} = {}) => {
  return rateLimit({
    windowMs,
    max,
    message: { error: message, code: 'RATE_LIMIT_EXCEEDED' },
    statusCode,
    keyGenerator,
    handler,
    skipSuccessfulRequests,
    skipFailedRequests,
    standardHeaders,
    legacyHeaders,
    skip,
  });
};

/**
 * Strict rate limiter for auth-sensitive endpoints
 * More restrictive limits for login, register, password reset
 * Skipped for GET /me since that fires on every page load
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 60, // 60 attempts per 15 minutes
  message: 'Too many authentication attempts, please try again later.',
  skip: (req) =>
    req.path === '/me' ||
    req.path.startsWith('/me/') ||
    req.path === '/verify-create-org' ||
    req.path === '/resend-create-org' ||
    req.path === '/verify-registration',
});

/**
 * Rate limiter for session checks (GET /auth/me) — generous limit
 * since this endpoint fires on every page load for authenticated users
 */
export const meRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 120, // 120 requests per 15 minutes = ~8 per minute, ~1 per 7.5s
  message: 'Too many session check requests, please try again later.',
});

/**
 * Organization creation - strict to prevent abuse
 */
export const orgCreateRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // 3 orgs per hour per IP
  message: 'Too many organization creation attempts, please try again later.',
});

/**
 * General API rate limiter for authenticated endpoints
 */
export const apiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // 300 requests per 15 minutes per IP
  message: 'Too many requests, please try again later.',
});

/**
 * Authenticated user rate limiter - based on user ID instead of IP
 */
export const userRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1200, // 1200 requests per 15 minutes per user (~80/min to accommodate active chat polling)
  keyGenerator: (req) => req.userId || getClientIp(req),
  skip: (req) =>
    !req.userId ||
    req.path === '/presence' ||
    req.originalUrl?.includes('/discussions/presence'),
});

/**
 * Search/heavy endpoints - stricter limits
 */
export const searchRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  max: 30, // 30 searches per minute
  message: 'Too many search requests, please slow down.',
  keyGenerator: (req) => req.userId || getClientIp(req),
});

export const compileRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many compile requests, please try again shortly.',
});

export const publicBillingRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many checkout requests, please try again shortly.',
});

/**
 * Burst protection - very short window to prevent burst attacks.
 *
 * Bearer-authenticated traffic bypasses it: those requests are attributable
 * and individually capped elsewhere (userRateLimiter), so the anonymous burst
 * budget stays for unauthenticated traffic — where the attack protection
 * matters (login/register/public/demo).
 */
export const burstRateLimiter = createRateLimiter({
  windowMs: 1000, // 1 second
  max: 20, // 20 anonymous requests per second per IP
  message: 'Request rate too high, please slow down.',
  skip: (req) => Boolean(req.headers.authorization),
});

/**
 * Test-only helper: clear an IP's burst budget so integration suites that
 * legitimately fire many requests in <1s don't flake on the global burst
 * limiter. No-op in production (never called).
 */
export const resetBurstBudget = (ip = '::ffff:127.0.0.1') => {
  if (typeof burstRateLimiter.resetKey === 'function') {
    burstRateLimiter.resetKey(ip);
  }
};

/**
 * Create a rate limiter with custom key from header (e.g., API key, user ID)
 */
export const createCustomKeyRateLimiter = (headerName, options = {}) => {
  return createRateLimiter({
    ...options,
    keyGenerator: (req) => req.headers[headerName.toLowerCase()] || getClientIp(req),
  });
};

/**
 * Skip rate limiting for health checks and static assets
 */
export const skipHealthChecks = (req) => {
  return req.path === '/health' || req.path === '/health/db' || req.path.startsWith('/api/public/');
};

/**
 * Middleware to track and log rate limit hits for monitoring
 */
export const rateLimitLogger = (req, res, next) => {
  const originalSend = res.send;
  res.send = function (body) {
    if (res.statusCode === 429) {
      const ip = getClientIp(req);
      const userId = req.userId || 'anonymous';
      console.warn(`[RATE_LIMIT] IP: ${ip}, User: ${userId}, Path: ${req.path}, Method: ${req.method}`);

      // Future: log to database for persistent tracking if needed
      // Note: SecurityAuditLog model exists in Prisma schema — use that when ready
    }
    return originalSend.call(this, body);
  };
  next();
};
