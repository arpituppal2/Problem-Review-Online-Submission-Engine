import { resolveAppSession } from '../lib/sessions.js';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { runRequestInRlsContext } from '../lib/rls.js';
import { runWithActiveOrganization } from '../lib/orgContext.js';

import { canAdministerContent, canManageWorkspace, hasFeatureAccess } from '../lib/organization.js';
import { ensureSupabaseIdentity, supabaseBridgeConfigured } from '../lib/supabase.js';
import {
  archiveExpiredDeletion,
  DELETION_STATUS,
  EXPIRED_TEAM_CODE_MESSAGE,
} from '../lib/deletionLifecycle.js';
import { readWorkspaceAccess, WORKSPACE_ACCESS } from '../lib/workspaceAccess.js';

const DELETION_MESSAGE =
  'THIS TEAM IS PENDING DELETION. IF YOU THINK THIS IS A MISTAKE, WRITE TO SUPPORT OR YOUR PROSE MANAGERS.';

const restrictedWorkspaceResponse = (res, organization) => {
  const access = readWorkspaceAccess(organization?.settings);
  if (access.status === WORKSPACE_ACCESS.PAUSED) {
    return sendError(res, 423, 'WORKSPACE_PAUSED', access.message);
  }
  if (access.status === WORKSPACE_ACCESS.BANNED) {
    return sendError(res, 403, 'WORKSPACE_SOFT_BANNED', access.message);
  }
  return null;
};

// State-changing methods must authenticate via the Authorization header, never
// the cookie. The auth cookie is SameSite=None (cross-site sent), so a forged
// cross-site request could otherwise ride a victim's session without CORS ever
// reading the response — a blind CSRF. Reads keep the cookie fallback.
const MUTATION_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export const getRequestToken = (req) => {
  const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (MUTATION_METHODS.has((req.method || '').toUpperCase())) return bearer || null;
  return bearer || req.cookies?.token || null;
};

// ── Production identity self-heal ───────────────────────────────────────────
// An app JWT is only usable in production once the account resolves to a
// Supabase identity, because that subject is what RLS enforces. Accounts whose
// identity was never linked — created while the service-role key was missing,
// or bridged before the link existed — therefore used to see a permanent
// "Invalid token": every request 401'd, the client read that as a dead session
// and signed the person out, and the next sign-in minted another token that
// failed the same way. Users described the result as "it keeps kicking me out".
//
// The token itself already proves the account: it is minted only after a
// password, OTP or passkey ceremony. So the first authenticated request links
// the missing identity instead of rejecting it. Only a link that genuinely
// fails (Supabase unreachable, service-role key absent) is refused, and then
// with a code that names the ACCOUNT problem rather than the session, so the
// client keeps the session, shows a real message, and can retry.
const BRIDGE_RETRY_MS = 15 * 1000;
const bridgeInFlight = new Map(); // userId -> Promise<link id | null>
const bridgeFailedAt = new Map(); // userId -> epoch ms of the last failed link

export const clearBridgeFailure = (userId) => {
  if (userId) bridgeFailedAt.delete(userId);
};

const linkSupabaseIdentity = (identity) => {
  const running = bridgeInFlight.get(identity.userId);
  if (running) return running;

  const attempt = ensureSupabaseIdentity(
    prisma,
    {
      id: identity.userId,
      email: identity.bridgeEmail,
      emailCiphertext: null,
      emailVerifiedAt: identity.emailVerified ? new Date() : null,
    },
    null,
    { email: identity.bridgeEmail }
  )
    .then((linked) => linked?.id || null)
    .catch((error) => {
      console.warn(`[auth] Supabase link failed for ${identity.userId}: ${error?.message || error}`);
      return null;
    })
    .then((linkedId) => {
      if (linkedId) bridgeFailedAt.delete(identity.userId);
      else bridgeFailedAt.set(identity.userId, Date.now());
      bridgeInFlight.delete(identity.userId);
      return linkedId;
    });
  bridgeInFlight.set(identity.userId, attempt);
  return attempt;
};

// Every API session is an app JWT tied to the current account generation.
const authenticateWithToken = async (token) => {
  const identity = await resolveAppSession(prisma, token);
  if (!identity) return null;
  // No Supabase identity needed (owner mode, legacy dev account) — nothing to
  // heal.
  if (!identity.needsSupabaseBridge) return identity;
  // A failed link is not retried on every request: a workspace whose Supabase
  // admin credentials are wrong would otherwise pay an outbound call per
  // request. Five minutes is short enough that a repaired deployment heals on
  // the next page load.
  const recentlyFailed = Date.now() - (bridgeFailedAt.get(identity.userId) || 0) < BRIDGE_RETRY_MS;
  if (supabaseBridgeConfigured() && !recentlyFailed) {
    const linkedId = await linkSupabaseIdentity(identity);
    if (linkedId) return { ...identity, supabaseUserId: linkedId };
  }
  // Production runs every query under RLS, and RLS keys off the Supabase
  // subject — an unlinked account cannot be served there, so it is refused
  // with an account-level code (never 401, which told the client to throw the
  // session away). Everywhere else RLS is not enforced, so the request
  // continues privileged: a missing or rotated service key must lock nobody
  // out of local development, and it must not hide a linking failure either —
  // linkSupabaseIdentity already logged why it failed.
  if (process.env.NODE_ENV === 'production') {
    return { unlinked: true, userId: identity.userId };
  }
  return identity;
};

const authenticateRequest = async (req, res, next, { allowPendingLink = false, deferRls = false } = {}) => {
  // Idempotent per request.
  //
  // Every content mount in index.js applies `authenticate`, and the route
  // files it mounts (exams, stats, user, ...) repeat it on each route as well,
  // so a request to a defined route ran this twice: two token verifications,
  // two presence stamps, two membership loads. That is invisible locally and
  // expensive in production, where verification is a network call to the
  // Supabase auth server — one extra round trip on every authenticated
  // request, and twice the blast radius the day that service is slow.
  //
  // The work is already done and the identity is on the request, so a second
  // pass is pure duplication. Nothing user-supplied reaches req.userId before
  // this point (the token is the only input, and the first pass consumed it),
  // so short-circuiting cannot let an unauthenticated request through.
  if (req.userId) return next();
  try {
    const token = getRequestToken(req);
    if (!token) {
      return sendError(res, 401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
    }
    const identity = await authenticateWithToken(token);
    if (!identity) {
      return sendError(res, 401, 'INVALID_TOKEN', 'Invalid token');
    }
    // The session is valid; the account is missing its Supabase identity and
    // the link could not be made. Deliberately not 401: that is what told the
    // client to throw the session away. 403 keeps the session and names the
    // real problem, which is fixable without signing in again.
    //
    // Identity-only reads (GET /auth/me) pass allowPendingLink and are served
    // anyway: the token proves the account and the answer is scoped to
    // req.userId alone. Refusing that one call was what broke a COLD LOAD —
    // the client had no user to render, its guards read "no user" as "signed
    // out", and it bounced straight back to /login. Workspace content keeps
    // the 403: RLS cannot scope it without the Supabase subject.
    if (identity.unlinked && !allowPendingLink) {
      return sendError(
        res,
        403,
        'ACCOUNT_LINK_PENDING',
        'This account is not linked to its sign-in identity yet. Please try again in a moment, or ask your PROSE manager to refresh your account.'
      );
    }
    if (identity.unlinked) req.accountLinkPending = true;
    req.userId = identity.userId;
    req.ownerMode = identity.ownerMode;
    req.authMode = identity.authMode;
    req.emailVerified = identity.emailVerified;
    req.supabaseUserId = identity.supabaseUserId || null;
    // V: throttled last-active touch — one conditional update at most every 5
    // minutes per user, fire-and-forget so it never slows the request path.
    // The session lookup already reads lastActiveAt, so a recently active
    // person costs no UPDATE at all; the SQL condition still guards races.
    touchLastActive(identity.userId, identity.lastActiveAt);
    // E2: make RLS actually enforce. When the caller has a Supabase identity,
    // the remainder of the request (downstream middleware + route) runs inside
    // a transaction whose connection carries request.jwt.claim.sub, so the
    // row-level policies filter every query. Owner-mode and legacy app-JWT
    // (dev/test) requests keep the privileged connection.
    if (identity.supabaseUserId) {
      // Scout defers this deliberately: its global model wait can be up to 15
      // seconds, and holding an RLS transaction for that whole wait exhausts
      // Prisma's transaction pool under a burst. The route reserves the model
      // slot first, then calls enterRlsContext so every workspace query and
      // write still runs inside the caller's tenant-scoped transaction.
      if (deferRls) return next();
      req.rlsActive = true;
      return runRequestInRlsContext(identity.supabaseUserId, req, res, next);
    }
    next();
  } catch (error) {
    return sendError(res, 401, 'INVALID_TOKEN', 'Invalid token');
  }
};

export const authenticate = (req, res, next) => authenticateRequest(req, res, next);

// Authenticate without opening the request-wide RLS transaction yet. Only for
// a route that has a documented reason to wait before touching workspace data;
// it MUST call enterRlsContext before any route/middleware query runs.
export const authenticateDeferredRls = (req, res, next) =>
  authenticateRequest(req, res, next, { deferRls: true });

// Enter the deferred RLS transaction. Idempotent, and a no-op for owner-mode,
// legacy dev sessions and deployments without an RLS connection. The
// transaction then lives until the response finishes, exactly as authenticate
// normally does, so downstream middleware and the handler stay tenant-scoped.
export const enterRlsContext = (req, res, next) => {
  if (req.rlsActive) return next();
  req.rlsActive = true;
  if (!req.supabaseUserId) return next();
  return runRequestInRlsContext(req.supabaseUserId, req, res, next);
};

// Same rules, except an account whose Supabase link is still pending is served
// instead of refused — for identity-only reads. See authenticateRequest.
export const authenticateAllowingPendingLink = (req, res, next) =>
  authenticateRequest(req, res, next, { allowPendingLink: true });

const LAST_ACTIVE_INTERVAL_MS = 5 * 60 * 1000;

// Conditional updateMany: no-op when the user was touched within the window,
// so the hot path pays one cheap indexed query only when the timestamp is
// actually stale. Errors are swallowed — presence tracking must never break
// authentication.
export const touchLastActive = (userId, lastActiveAt = null) => {
  const lastActiveMs = lastActiveAt ? new Date(lastActiveAt).getTime() : NaN;
  if (Number.isFinite(lastActiveMs) && Date.now() - lastActiveMs < LAST_ACTIVE_INTERVAL_MS) {
    return Promise.resolve();
  }
  const cutoff = new Date(Date.now() - LAST_ACTIVE_INTERVAL_MS);
  return prisma.user
    .updateMany({
      where: {
        id: userId,
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: cutoff } }],
      },
      data: { lastActiveAt: new Date() },
    })
    .catch(() => {});
};

export const loadActiveMembership = async (req, res, next) => {
  try {
    if (!req.userId) return sendError(res, 401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
    if (req.ownerMode) {
      req.activeMembership = null;
      req.activeOrganization = null;
      return next();
    }
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        activeOrganizationId: true,
        organizationMemberships: {
          include: { organization: { include: { themeSettings: true } } },
        },
        subteamMemberships: {
          select: { subteam: { select: { id: true, organizationId: true } } },
        },
      },
    });
    const membership = user?.organizationMemberships?.find(
      (entry) => entry.organizationId === user.activeOrganizationId
    );
    let organization = membership?.organization || null;
    if (organization) {
      organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
    }
    // Exam access grants can target a subteam. Resolve the caller's team ids
    // once here so every exam ACL check in this request can use them without
    // another query (and without trusting a client-supplied team id).
    const subteamIds = (Array.isArray(user?.subteamMemberships) ? user.subteamMemberships : [])
      .filter((entry) => entry?.subteam?.organizationId === user.activeOrganizationId)
      .map((entry) => entry.subteam.id)
      .filter(Boolean);
    const active = membership ? { ...membership, organization, subteamIds } : null;
    req.activeMembership = active;
    req.activeOrganization = organization;
    // Publish the resolved organization for the rest of the request so the
    // ~140 `getCurrentOrganization(prisma, req.userId)` call sites in the route
    // files do not resolve it a second time. Only an approved membership may be
    // published — see lib/orgContext.js for why that boundary is the security
    // property, not an optimization detail.
    if (organization && active?.status === 'approved') {
      return runWithActiveOrganization(req.userId, organization, next);
    }
    next();
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_TEAM_ACCESS', 'Failed to load team access.');
  }
};

export const requireWorkspaceAccess =
  (feature = null) =>
  async (req, res, next) => {
    await loadActiveMembership(req, res, () => {
      if (req.ownerMode)
        return sendError(
          res,
          403,
          'OWNER_CONTROL_PANEL_CANNOT_ACCESS_TEAM_CONTENT',
          'Owner control panel cannot access team content.'
        );
      if (!req.emailVerified) {
        return sendError(res, 403, 'EMAIL_VERIFICATION_REQUIRED', 'Verify your email before accessing workspace content.');
      }
      if (!req.activeOrganization || !req.activeMembership) {
        return sendError(
          res,
          403,
          'NO_TEAM_ACCESS_LOG_IN_WITH_A_TEAM_CODE',
          'No team access. Log in with a team code.'
        );
      }
      if (req.activeOrganization.deletionStatus === 'pending_deletion') {
        return sendError(res, 423, 'WORKSPACE_PENDING_DELETION', DELETION_MESSAGE);
      }
      if (req.activeOrganization.deletionStatus === DELETION_STATUS.ARCHIVED) {
        return sendError(res, 410, 'TEAM_CODE_EXPIRED', EXPIRED_TEAM_CODE_MESSAGE);
      }
      if (req.activeMembership.status !== 'approved') {
        return sendError(
          res,
          423,
          'WORKSPACE_ACCESS_PENDING',
          'Your access request is pending approval by this team’s PROSE Managers.'
        );
      }
      const restricted = restrictedWorkspaceResponse(res, req.activeOrganization);
      if (restricted) return restricted;
      if (feature) {
        const allowed = Array.isArray(feature)
          ? feature.some((f) => hasFeatureAccess(req.activeMembership, req.activeOrganization, f))
          : typeof feature === 'function'
          ? feature(req.activeMembership, req.activeOrganization)
          : hasFeatureAccess(req.activeMembership, req.activeOrganization, feature);
        if (!allowed) {
          return sendError(
            res,
            403,
            'FEATURE_LOCKED',
            'This feature is not enabled for your team account yet.'
          );
        }
      }
      return next();
    });
  };

export const requireAdmin = async (req, res, next) => {
  await loadActiveMembership(req, res, () => {
    const restricted = restrictedWorkspaceResponse(res, req.activeOrganization);
    if (restricted) return restricted;
    if (!canAdministerContent(req.activeMembership, req.activeOrganization)) {
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required');
    }
    return next();
  });
};

export const requireManager = async (req, res, next) => {
  await loadActiveMembership(req, res, () => {
    const restricted = restrictedWorkspaceResponse(res, req.activeOrganization);
    if (restricted) return restricted;
    if (!canManageWorkspace(req.activeMembership, req.activeOrganization)) {
      return sendError(
        res,
        403,
        'YOU_DO_NOT_HAVE_ACCESS_TO_THIS_ACTION',
        'You do not have access to this action.'
      );
    }
    return next();
  });
};

export const deletionLockMessage = DELETION_MESSAGE;

// Best-effort identity for non-gated personalization. Returns
// { userId, ownerMode } or null. Never throws; never blocks on errors.
export const decodeOptionalUser = async (req) => {
  try {
    const token = getRequestToken(req);
    if (!token) return null;
    const identity = await authenticateWithToken(token);
    if (!identity || identity.unlinked) return null;
    return { userId: identity.userId, ownerMode: identity.ownerMode };
  } catch {
    return null;
  }
};
