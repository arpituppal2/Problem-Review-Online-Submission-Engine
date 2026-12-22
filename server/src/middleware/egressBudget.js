// Per-user egress budget (CSO 8f2927d7).
//
// Post-breach hardening capped page sizes, but pagination alone only slows a
// bulk harvest: an approved member (or a stolen session) can still page-walk
// the entire workspace. This middleware bounds *data volume per user per
// hour*: every authenticated response adds its byte size to the caller's
// window; once the budget is exhausted, further GETs return 429 with a
// retry-after hint. Bans expire with the window — legitimate users are far
// below the ceiling, and the "Access" header tells them when they can resume.
//
// Scope: GETs on the content-bearing mounts only (problems, feedback,
// exams, search, registry, stats, discussions). Mutations and auth flows are
// untouched. In-memory single-instance accounting matches the app's other
// in-process state (presence, demo sandbox, double-submit guard).

const WINDOW_MS = 60 * 60 * 1000; // 1 hour
// 25 MB/hour/user. The heaviest legitimate page (inventory page of 200 with
// feedback threads) is ~1–2 MB; a full-day interactive session stays under
// ~20 MB. A workspace harvest trips this in minutes.
const DEFAULT_BUDGET_BYTES = 25 * 1024 * 1024;
const SOFT_WARN_FRACTION = 0.8;

const buckets = new Map(); // userId -> { windowStart, bytes, warned }

const prune = (now) => {
  if (buckets.size < 5000) return;
  for (const [key, b] of buckets) {
    if (now - b.windowStart >= WINDOW_MS) buckets.delete(key);
  }
};

const resBytes = (res) => {
  const len = Number(res.getHeader('content-length'));
  if (Number.isFinite(len) && len > 0) return len;
  // Chunked responses: approximate from accumulated chunks.
  return Number(res.__egressBytes || 0);
};

const chunkBytes = (chunk) => {
  if (!chunk || typeof chunk === 'function') return 0;
  if (typeof chunk === 'string') return Buffer.byteLength(chunk);
  if (Buffer.isBuffer(chunk)) return chunk.length;
  if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
  return 0;
};

const pathnameOf = (req) => {
  const raw = String(req.originalUrl || req.url || '');
  try {
    return new URL(raw, 'http://localhost').pathname;
  } catch {
    return raw.split(/[?#]/)[0];
  }
};

/** Mount-level guard: reject early when this user's budget is exhausted. */
export const egressGuard = (req, res, next) => {
  if ((req.method || '').toUpperCase() !== 'GET') return next();
  const userId = String(req.userId || '');
  if (!userId) return next();
  const now = Date.now();
  prune(now);
  const b = buckets.get(userId);
  if (b && now - b.windowStart < WINDOW_MS && b.bytes >= DEFAULT_BUDGET_BYTES) {
    const retryAfter = Math.max(1, Math.ceil((b.windowStart + WINDOW_MS - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: {
        code: 'EGRESS_BUDGET_EXCEEDED',
        message: 'Data limit reached for this hour. Try again later or contact support if this is unexpected.',
      },
    });
  }
  next();
};

/**
 * Response tap: record byte volume against the caller's window.
 *
 * This middleware can run before authentication (the app mounts it at the
 * top of the stack), so req.userId may be empty when it starts. It records the
 * bytes at response finish, after auth middleware has attached the caller.
 */
export const egressMeter = (req, res, next) => {
  if ((req.method || '').toUpperCase() !== 'GET') return next();
  const pathname = pathnameOf(req);
  if (
    req.headers.accept === 'text/event-stream' ||
    String(req.path || '').endsWith('/stream') ||
    pathname.endsWith('/stream')
  ) {
    return next();
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    const userId = String(req.userId || '');
    if (!userId) return;
    const bytes = resBytes(res);
    if (!bytes) return;
    const now = Date.now();
    let b = buckets.get(userId);
    if (!b || now - b.windowStart >= WINDOW_MS) {
      b = { windowStart: now, bytes: 0, warned: false };
      buckets.set(userId, b);
    }
    b.bytes += bytes;
    if (!b.warned && b.bytes >= DEFAULT_BUDGET_BYTES * SOFT_WARN_FRACTION) {
      b.warned = true;
      console.warn(
        `[EGRESS] user=${userId} crossed 80% of hourly budget (${Math.round(b.bytes / 1024)} KiB)`
      );
    }
  };
  res.write = (...args) => {
    res.__egressBytes = (res.__egressBytes || 0) + chunkBytes(args[0]);
    return origWrite(...args);
  };
  res.end = (...args) => {
    res.__egressBytes = (res.__egressBytes || 0) + chunkBytes(args[0]);
    return origEnd(...args);
  };
  res.once('finish', record);
  res.once('close', record);
  next();
};

export const resetEgressBudgetsForTests = () => buckets.clear();
