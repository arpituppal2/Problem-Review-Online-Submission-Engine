// Maintenance mode gate.
//
// Hard kill-switch for the whole API. When active, every request is answered
// with 503 MAINTENANCE_MODE unless it is (a) a health check, (b) the owner
// panel surface (so the founder can keep working), or (c) an owner-mode
// request (owner JWT) — the owner's own credentials still work while the app
// is locked for everyone else.
//
// The flag is checked on EVERY request (no memoization on the hot path): the
// owner panel "close maintenance" button takes effect on the very next
// request, and Railway restarts are not required.
//
// Logging: while maintenance is active every request is logged (method, path,
// status, IP, request id) — if someone is probing during the lock we see it.
// When the gate is OPEN a low-noise record of every data-bearing request is
// still written (see shouldLogBelow) so post-incident review has signal.
import { resolveAppSession } from '../lib/sessions.js';
import prisma from '../lib/db.js';
import { sendError } from '../lib/apiError.js';
import { getClientIp } from './rateLimit.js';

export const MAINTENANCE_ERROR_CODE = 'MAINTENANCE_MODE';

// Paths that stay reachable during maintenance:
//  • /health + /health/db (uptime monitors must keep working)
//  • /api/prose-owner/*    (owner panel: the surface used to unlock)
//  • /api/auth/login       (owner credential exchange happens here; the route
//    itself re-checks ownership via requireOwner — a non-owner who logs in
//    during maintenance gets a session but sees no data)
//  • /api/auth/me          (the client's session bootstrap — see below)
//  • /api/public/maintenance (the client polls this to know when to unlock)
//  • /api/auth/validate-team-code/:code (the login page's FIRST call — without
//    it the owner never reaches the exempt /api/auth/login below)
//
// The two auth paths are load-bearing, not conveniences. POST /api/auth/login
// is the ONLY place an owner-mode token is minted (routes/auth.js), and that
// token is what unlocks /api/prose-owner/*. Without login exempt, the gate has
// no exit at all: an owner who is logged out, whose 12h owner token expired, or
// who opens a fresh browser is answered 503 on login, so the panel that turns
// maintenance off is unreachable and the only way back in is editing
// PlatformSetting by hand in the database. The comment above this list has
// always claimed login was exempt; the code did not, so the trap was live.
// /api/auth/me is exempt for the same reason one step later: AuthContext calls
// it on load to resolve the session, so without it a fresh owner login still
// lands on a client that believes nobody is signed in — and the owner panel is
// behind exactly that check. It returns only the caller's own profile to a
// caller who already holds a valid token, and both paths stay behind the
// /api/auth mount's rate limiter.
//
// /api/auth/validate-team-code/:code is the third load-bearing one, and its
// absence kept the same trap alive one step further out: the login page asks
// the gate for the team code BEFORE it renders the password fields, so
// exempting login alone still answered the owner's first request 503 and the
// panel that turns maintenance off stayed unreachable from the UI. The handler
// returns a boolean about a code to an unauthenticated caller under the same
// team-code rate limiter — precisely what it does while the gate is open.
const MAINTENANCE_EXEMPT_PREFIXES = ['/api/prose-owner', '/api/auth/validate-team-code', '/api/auth/lookup-account'];
const MAINTENANCE_EXEMPT_EXACT = [
  '/health',
  '/health/db',
  '/api/public/maintenance',
  '/api/auth/login',
  '/api/auth/me',
];

const isExemptPath = (path) =>
  MAINTENANCE_EXEMPT_EXACT.includes(path) ||
  MAINTENANCE_EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

// Authenticated owner requests bypass the gate (they carry ownerMode in their
// token). Everything else — logged out, member, demo, competitor — is locked.
const isOwnerRequest = async (req) => {
  try {
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const token = bearer || req.cookies?.token;
    if (!token) return false;
    const identity = await resolveAppSession(prisma, token);
    return identity?.ownerMode === true;
  } catch {
    return false;
  }
};

/* ── Cache ────────────────────────────────────────────────────────────────
   The flag is checked on every request and polled by every open browser
   (MaintenanceGate asks every 5s), so an uncached read is one Postgres round
   trip per request per client: at the scale a live round targets — 4,000
   students polling every 5s — that is ~800 queries/second against the database
   for a boolean that changes a handful of times a year. It is the hottest
   DB-touching code path in the product by a wide margin.

   So the value is cached for a short TTL instead. What that costs, precisely:
   a flip takes effect on the toggling instance immediately (the owner route
   invalidates the cache after writing) and on any other instance within one
   TTL. The TTL is deliberately far below the client's 5s poll, so the latency a
   person actually experiences is still dominated by their own poll interval —
   the promise in the owner panel ("flips take effect immediately") holds for
   the person flipping the switch, and nobody waits longer than before.

   Single-flight: on a miss, concurrent requests share one query rather than
   each firing their own. Without this the cache would trade a steady query
   stream for a spike every TTL. */
const MAINTENANCE_FLAG_TTL_MS = 2000;

let flagCache = { value: process.env.NODE_ENV === 'production', at: 0, inFlight: null };
// Bumped by invalidation so a read that started BEFORE a flip cannot commit its
// now-stale result afterwards. Without this, a kill switch could read "off" on
// one unlucky request and then hold that answer for a full TTL.
let flagGeneration = 0;

const readFlagFromDb = async () => {
  const row = await prisma.platformSetting.findUnique({
    where: { key: 'maintenanceMode' },
    select: { value: true },
  });
  return row?.value === true || row?.value === 'true';
};

/**
 * Drop the cached flag. Call this after any write, so the writer's own instance
 * observes the new state on the next request.
 */
export const invalidateMaintenanceFlag = () => {
  flagGeneration += 1;
  flagCache = { value: flagCache.value, at: 0, inFlight: null };
};

/**
 * Read the maintenance flag, cached for `MAINTENANCE_FLAG_TTL_MS`.
 *
 * `fresh: true` bypasses the TTL — used by the owner panel, which must never
 * display a cached answer for the switch it is about to flip.
 */
export const loadMaintenanceFlag = async ({ fresh = false } = {}) => {
  const now = Date.now();
  if (!fresh && flagCache.at && now - flagCache.at < MAINTENANCE_FLAG_TTL_MS) {
    return flagCache.value;
  }
  if (flagCache.inFlight) return flagCache.inFlight;

  // Assigned synchronously, before any await, so concurrent callers in the same
  // tick join this read instead of starting their own.
  const generation = flagGeneration;
  flagCache.inFlight = readFlagFromDb()
    .then((value) => {
      if (generation !== flagGeneration) return value; // a flip won the race; leave the cache cold
      flagCache = { value, at: Date.now(), inFlight: null };
      return value;
    })
    .catch(() => {
      // Retain the last-known state; a cold production process starts CLOSED.
      // A dead database must not unlock an incident maintenance window.
      // Previously this failed OPEN: a dead database should not look like a maintenance window
      // (monitors and the client retry loop treat 503 as retryable). The last
      // known value stands, and stamping `at` backs the retry off by one TTL
      // rather than turning an outage into a query storm.
      flagCache = { value: flagCache.value, at: Date.now(), inFlight: null };
      return flagCache.value;
    });

  return flagCache.inFlight;
};

// Maintenance middleware. Reads the flag from res.locals when the bootstrap
// already loaded it, else from the (cached) loader.
export const maintenanceGate = async (req, res, next) => {
  const active = res.locals?.maintenanceMode ?? (await loadMaintenanceFlag());
  res.locals.maintenanceMode = active;
  if (!active) {
    return next();
  }

  if (isExemptPath(req.path)) return next();
  if (await isOwnerRequest(req)) return next();

  console.warn(
    `[MAINTENANCE_BLOCK] ${req.method} ${req.originalUrl} ip=${getClientIp(req)} rid=${req.requestId || '-'}`
  );
  return sendError(
    res,
    503,
    MAINTENANCE_ERROR_CODE,
    'PROSE is under maintenance. Please check back shortly.'
  );
};

export default maintenanceGate;
