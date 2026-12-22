import express from 'express';
import { randomUUID } from 'node:crypto';
import { sendError, badRequest } from '../../lib/apiError.js';
import { scoutAccountOptedIn } from '../../lib/v2/capabilities.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import prisma, { privilegedDb } from '../../lib/db.js';
import { createWelcomeNotification } from '../../lib/notificationInbox.js';
import { notifyPendingMemberApproval } from '../../lib/memberApprovalNotifications.js';
import {
  deletionState,
  requestAccountDeletion,
  restoreAccountDeletion,
} from '../../lib/accountDeletionLifecycle.js';
import { mintSessionToken, resolveAppSession } from '../../lib/sessions.js';
import {
  supabaseConfigured,
  supabaseBridgeConfigured,
  bridgeLoginToSupabase,
  ensureSupabaseIdentity,
  sendSupabasePasswordResetEmail,
  updateSupabaseEmail,
  updateSupabasePassword,
  verifyPasswordWithSupabase,
  verifySupabaseToken,
} from '../../lib/supabase.js';
import {
  authenticate,
  authenticateAllowingPendingLink,
  clearBridgeFailure,
  decodeOptionalUser,
} from '../../middleware/auth.js';
import {
  BUILT_IN_ANSWER_TYPES,
  BUILT_IN_ROUND_TYPES,
  canAdministerContent,
  canManageWorkspace,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  DEFAULT_PAGE_ACCESS,
  DEFAULT_WORKSPACE_TOPICS,
  serializeMembership,
  serializeOrganization,
  snapshotRolePolicy,
  upsertThemeSettingsPrivileged,
  DEFAULT_ROLE_POLICY,
} from '../../lib/organization.js';
import {
  domainIndex,
  emailIdentityFilters,
  emailIndex,
  encryptedJsonWrite,
  isOwnerEmail,
  isOwnerTournamentCode,
  normalizeDomain,
  normalizeEmail,
  normalizeTournamentCode,
  passwordInput,
  publicEmailPlaceholder,
  readEncrypted,
  readEncryptedJson,
  shouldUsePepperedPasswords,
  tournamentCodeHash,
} from '../../lib/security.js';
import {
  serializeUser,
  supportMessageSecureData,
  supportTicketSecureData,
  userSecureData,
} from '../../lib/secureRecords.js';
import {
  createOwnerSecurityAlert,
  createRawResetToken,
  hashResetToken,
  requestIp,
  requestSessionHash,
  sameNetwork,
  writeSecurityAudit,
} from '../../lib/passwordResets.js';
import {
  archiveExpiredDeletion,
  DELETION_STATUS,
  EXPIRED_TEAM_CODE_MESSAGE,
} from '../../lib/deletionLifecycle.js';
import {
  availableTournamentCodeHash,
  sendTournamentCodeError,
  settingsWithTournamentCode,
} from '../../lib/tournamentCodes.js';
import {
  joinLinkMatchesOrganization,
  readJoinLinkToken,
} from '../../lib/joinLinks.js';
import { signupTrialBillingSettings } from '../../lib/billing.js';
import { mailConfigured, sendTransactionalEmail } from '../../lib/mail.js';
import {
  generateOtpCode,
  hashOtp,
  OTP_TTL_MS,
  otpResendWaitMs,
  otpRetryAfterSeconds,
  verifyOtp,
} from '../../lib/otp.js';
import { resetIdentityAttemptsExhausted } from '../../lib/authEdgeCases.js';
import {
  buildAuthenticationOptions,
  buildRegistrationOptions,
  peekChallenge,
  deviceLabelFromUserAgent,
  evictOldestIfNeeded,
  getUserCredentials,
  verifyAuthenticationResponse as verifyPasskeyAuthentication,
  verifyRegistrationResponse as verifyPasskeyRegistration,
} from '../../lib/passkey.js';


// Deliberately a SESSION cookie (no maxAge). The signed-in state is meant to
// live for exactly one document — the client holds the token in memory and
// clears this cookie on every load (see client/src/utils/api.js). A 7-day
// maxAge here was the second half of "still signed in as the last workspace"
// after a browser restart.
const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'none',
  secure: true,
  path: '/',
};

// Clearing must repeat the attributes the cookie was set with, or the browser
// leaves the original in place.
const CLEAR_COOKIE_OPTS = { httpOnly: true, sameSite: 'none', secure: true, path: '/' };

// Session tokens are ALWAYS the app's own 7-day JWT. Supabase access tokens
// expire in ~1 hour and the client stores one opaque token with no refresh
// flow, so issuing a Supabase access token as the session token logged users
// out mid-session — the "Invalid token" reports. Supabase remains the
// identity provider (bridge column + RLS); it is just no longer the session
// transport.
const USER_SELECT_BASE = {
  id: true,
  email: true,
  emailCiphertext: true,
  emailHash: true,
  supabaseUserId: true,
  password: true,
  passwordVersion: true,
  sessionVersion: true,
  firstName: true,
  firstNameCiphertext: true,
  lastName: true,
  lastNameCiphertext: true,
  initials: true,
  mathExp: true,
  mathExpCiphertext: true,
  photoUrl: true,
  isAdmin: true,
  disabled: true,
  accountDeletionStatus: true,
  accountDeletionRequestedAt: true,
  accountDeletionScheduledFor: true,
  accountDeletionRestoredAt: true,
  accountDeletionPurgedAt: true,
  pageAccess: true,
  preferences: true,
  activeOrganizationId: true,
  emailVerifiedAt: true,
  emailVerificationCodeHash: true,
  emailVerificationCodeExpiresAt: true,
  organizationMemberships: {
    include: { organization: { include: { themeSettings: true } } },
  },
};

const USER_SELECT = {
  ...USER_SELECT_BASE,
  solverElo: true,
  authorElo: true,
  eloHistory: true,
};

const pendingMembershipPayload = (membership) => ({
  id: membership?.id || null,
  status: membership?.status || 'pending',
  role: 'pending',
  pageAccess: { dashboard: true },
  manualOverride: false,
  acceptedProblemCount: 0,
  onboardingComplete: !!membership?.onboardingComplete,
  approvedAt: null,
  createdAt: membership?.createdAt,
  updatedAt: membership?.updatedAt,
  featureAccess: {
    dashboard: true,
    write: false,
    inventory: false,
    feedback: false,
    exams: false,
    archive: false,
    hallOfFame: false,
    leaderboard: false,
    admin: false,
    tournamentSettings: false,
  },
});

const safeUserPayload = (user, { ownerMode = false, membership = null, organization = null } = {}) => {
  const safe = serializeUser(user);
  const accountDeletion = deletionState(user);
  const approved = membership?.status === 'approved';
  // F6 — every approved workspace the user can switch to, for the sidebar
  // org switcher. Lightweight (id/slug/name only); full per-org config rides
  // the active membership/organization objects.
  const memberships = (user?.organizationMemberships || [])
    .filter((m) => m.status === 'approved')
    .map((m) => ({
      id: m.id,
      organizationId: m.organizationId,
      slug: m.organization?.slug || '',
      name: m.organization?.name || 'Workspace',
      shortName: m.organization?.shortName || '',
      role: m.role || 'contributor',
    }));
  return {
    ...safe,
    ...accountDeletion,
    emailVerified: !!user.emailVerifiedAt,
    isOwner: ownerMode,
    ownerMode,
    // Top-level role mirrors membership so client RBAC (settings nav, etc.)
    // does not fall back to "contributor" when only membership.role is set.
    role: approved
      ? membership?.role || 'contributor'
      : ownerMode
        ? 'owner'
        : membership?.role || safe.role || 'contributor',
    membership: membership
      ? approved
        ? serializeMembership(membership, organization)
        : pendingMembershipPayload(membership)
      : null,
    organization: approved && organization ? serializeOrganization(organization) : null,
    memberships,
    isAdmin:
      ownerMode ||
      canAdministerContent(membership, organization) ||
      canManageWorkspace(membership, organization),
    // Scout is on by default for every member. The member's own account
    // preference is the only off switch; /api/ai/scout re-checks it.
    scoutEnabled: !!membership && scoutAccountOptedIn(user?.preferences),
  };
};

// Deliberately era-agnostic: blind index, legacy plaintext column and the
// post-encryption placeholder all match, so a pre-migration account is never
// invisible to login. See emailIdentityFilters.
const findUserByEmail = async (email) => {
  const normalized = normalizeEmail(email);
  try {
    return await prisma.user.findFirst({
      where: { OR: emailIdentityFilters(normalized) },
      select: USER_SELECT,
    });
  } catch (err) {
    if (err?.code === 'P2022' || err?.message?.includes('solverElo')) {
      return prisma.user.findFirst({
        where: { OR: emailIdentityFilters(normalized) },
        select: USER_SELECT_BASE,
      });
    }
    throw err;
  }
};

// Generate a 6-digit OTP, store its hash with a 10-minute expiry, and email
// the code. Returns { sent, throttled, retryAfterMs }.
//
// Issuance is idempotent inside OTP_RESEND_COOLDOWN_MS: the previous code is
// still sitting in the inbox and still valid, so a repeated click on Resend
// must not send a second email and must not replace the code the person is
// about to type. Callers either surface `throttled` to the client as a 429 or
// treat it as "the code is already on its way" — never as a provider failure.
const issueEmailVerification = async (prisma, user, email) => {
  const query = prisma.user?.findUnique ? prisma.user.findUnique.bind(prisma.user) : prisma.user?.findFirst?.bind(prisma.user);
  const current = query
    ? await query({
        where: { id: user.id },
        select: { emailVerificationCodeExpiresAt: true },
      })
    : null;
  const retryAfterMs = otpResendWaitMs(current?.emailVerificationCodeExpiresAt);
  if (retryAfterMs > 0) return { sent: false, throttled: true, retryAfterMs };

  const code = generateOtpCode();
  await prisma.user.update({
    where: { id: user.id },
    data: {
      emailVerificationCodeHash: hashOtp(code),
      emailVerificationCodeExpiresAt: new Date(Date.now() + OTP_TTL_MS),
    },
  });
  const sent = await sendTransactionalEmail({
    to: email,
    subject: 'Verify your P.R.O.S.E email',
    text: `Your P.R.O.S.E verification code is ${code}. It expires in 10 minutes.`,
  });
  if (!sent) {
    await prisma.user
      .update({
        where: { id: user.id },
        data: {
          emailVerificationCodeHash: null,
          emailVerificationCodeExpiresAt: null,
        },
      })
      .catch(() => {});
    return { sent: false, throttled: false, retryAfterMs: 0 };
  }
  return { sent: true, throttled: false, retryAfterMs: 0 };
};

// One-time verification challenge issuance/consumption. Every challenge is
// bound to the user, purpose, target organization, and current session
// generation. The JWT id is claimed through a unique SecurityAuditLog row so
// a challenge cannot be replayed even when it is issued before verification.
const VERIFICATION_CHALLENGE_PREFIX = 'verification-challenge:';

const issueVerificationChallenge = (user, { purpose, organizationId = null } = {}) => {
  const sessionVersion = Number(user?.sessionVersion || 0);
  return jwt.sign(
    {
      purpose,
      userId: user.id,
      organizationId: organizationId || undefined,
      sessionVersion,
      jti: randomUUID(),
    },
    process.env.JWT_SECRET,
    { expiresIn: '30m' }
  );
};

const consumeVerificationChallenge = async (
  payload,
  { userId, purpose, organizationId = null, sessionVersion = 0 } = {}
) => {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.purpose !== purpose) return false;
  if (payload.userId !== userId) return false;
  if (!payload.jti || typeof payload.jti !== 'string') return false;
  if (Number(payload.sessionVersion) !== Number(sessionVersion)) return false;
  if (organizationId && payload.organizationId && payload.organizationId !== organizationId) return false;

  const auditModel = privilegedDb?.securityAuditLog || prisma.securityAuditLog;
  if (!auditModel?.create) return false;
  try {
    await auditModel.create({
      data: {
        id: `${VERIFICATION_CHALLENGE_PREFIX}${payload.jti}`,
        organizationId: payload.organizationId || null,
        actorUserId: userId,
        targetUserId: userId,
        severity: 'info',
        eventType: 'auth.verification_challenge_consumed',
        message: 'Email verification challenge consumed.',
        metadata: { purpose, organizationId: payload.organizationId || null },
        ipAddress: null,
      },
    });
  } catch (error) {
    if (error?.code === 'P2002') return false;
    throw error;
  }
  return true;
};

// One answer for every "send me another code" endpoint, so a double-click
// reads as "check your inbox" instead of quietly arriving as five emails.
const sendVerificationThrottled = (res, retryAfterMs) => {
  const retryAfterSeconds = otpRetryAfterSeconds(retryAfterMs);
  return sendError(
    res,
    429,
    'VERIFICATION_CODE_ALREADY_SENT',
    `A verification code was already sent. Check your inbox, then wait ${retryAfterSeconds}s before requesting another.`,
    { retryAfterSeconds }
  );
};

const comparePassword = async (user, password) => {
  if (user.passwordVersion >= 2) {
    const pepperOk = await bcrypt.compare(passwordInput(password), user.password);
    if (pepperOk) return true;
    // Fallback: try raw unpeppered password in case of pepper rotation
    const rawOk = await bcrypt.compare(password, user.password);
    if (rawOk && shouldUsePepperedPasswords()) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          password: await bcrypt.hash(passwordInput(password), 10),
          passwordVersion: 2,
        },
      });
      return true;
    }
    return rawOk;
  }
  const legacyOk = await bcrypt.compare(password, user.password);
  if (legacyOk && shouldUsePepperedPasswords()) {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(passwordInput(password), 10),
        passwordVersion: 2,
      },
    });
  }
  return legacyOk;
};

const emailAllowedForOrganization = (organization, email) => {
  if (!organization || !email) return false;
  const normalized = normalizeEmail(email);
  const domain = normalizeDomain(normalized.split('@')[1] || '');
  if (!domain) return false;

  // Decrypt allowed email domains (fallback to plaintext array)
  const allowedDomains = readEncryptedJson(
    organization.allowedEmailDomainsCiphertext,
    organization.allowedEmailDomains || []
  )
    .map(normalizeDomain)
    .filter(Boolean);

  // Decrypt custom individual emails (fallback to plaintext array if any)
  const customEmails = readEncryptedJson(
    organization.customEmailsCiphertext,
    organization.customEmails || []
  )
    .map(normalizeEmail)
    .filter(Boolean);

  const hasEmailRules = (organization.customEmailHashes || []).length > 0 || customEmails.length > 0;
  const hasDomainRules = (organization.allowedEmailDomainHashes || []).length > 0 || allowedDomains.length > 0;

  // If no email or domain whitelist is configured on this organization, open to all emails
  if (!hasEmailRules && !hasDomainRules) {
    return true;
  }

  // 1. Check individual email whitelist (by blind index hash or decrypted address)
  if (hasEmailRules) {
    if (organization.customEmailHashes?.includes(emailIndex(normalized))) return true;
    if (customEmails.includes(normalized)) return true;
  }

  // 2. Check domain whitelist:
  // - Blind index hash check for exact domain
  // - Decrypted domain list for exact domain
  // - Subdomain match: e.g. allowing 'usc.edu' allows 'student.usc.edu', 'alumni.usc.edu'
  // - Institutional alias equivalence (e.g. g.ucla.edu and ucla.edu)
  if (hasDomainRules) {
    if (organization.allowedEmailDomainHashes?.includes(domainIndex(domain))) return true;
    if (allowedDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;

    // Check alias domains (e.g. g.ucla.edu vs ucla.edu)
    const baseDomain = domain.replace(/^[a-z0-9-]+\.(?=.*\.)/i, '');
    if (baseDomain && baseDomain !== domain) {
      if (organization.allowedEmailDomainHashes?.includes(domainIndex(baseDomain))) return true;
      if (allowedDomains.some((d) => baseDomain === d || baseDomain.endsWith(`.${d}`))) return true;
    }
  }

  return false;
};

/**
 * Login/register used to diverge: register would create a pending membership for
 * an existing password-valid user, but login returned NO_USER_FOR_TEAM_CODE when
 * membership was missing. That breaks anyone who corrected a typo'd email (or
 * signed in via Google) and lost / never got an OrganizationMembership row —
 * they see "user not found" even though the User row is fine.
 *
 * Heal path:
 *  - prior authored content in this org → approved contributor (was clearly a member)
 *  - otherwise, if the email is allowed for the org → pending (same as register)
 */
const resolveJoinLinkOrganization = async (token) => {
  const payload = readJoinLinkToken(token);
  if (!payload) return null;

  const organization = await prisma.organization.findUnique({
    where: { id: payload.org },
    include: { themeSettings: true },
  });
  if (!organization || organization.deletionStatus === DELETION_STATUS.ARCHIVED) return null;
  if (!joinLinkMatchesOrganization(payload, organization)) return null;
  return organization;
};

const ensureMembershipForTeamAccess = async (user, organization, email) => {
  let membership = await prisma.organizationMembership.findUnique({
    where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
    include: { organization: { include: { themeSettings: true } } },
  });
  // Eligibility permits a join request, never overrides a manager's decision.
  if (membership) return membership;
  if (!emailAllowedForOrganization(organization, email)) return null;

  membership = await prisma.organizationMembership.create({
    data: {
      userId: user.id,
      organizationId: organization.id,
      role: 'contributor',
      status: 'pending',
      pageAccess: organization.defaultPageAccess || DEFAULT_PAGE_ACCESS,
      onboardingComplete: false,
    },
    include: { organization: { include: { themeSettings: true } } },
  });
  // This is the first point an OAuth-created account has a workspace to
  // receive mail in. The helper is idempotent, so a later approval or retry
  // cannot add a second welcome row.
  await createWelcomeNotification(privilegedDb, {
    userId: user.id,
    organizationId: organization.id,
  }).catch(() => {});
  await notifyPendingMemberApproval(privilegedDb, { organization, pendingUser: user }).catch(() => {});
  return membership;
};

const activeMembershipFor = (user) =>
  user?.organizationMemberships?.find((entry) => entry.organizationId === user.activeOrganizationId) || null;

const genericTournamentAccessError =
  'Unable to create account for that team. Check the code or contact your team manager.';
const teamCodeMissingMessage = 'This code does not exist.';
const noUserForTeamCodeMessage = 'No account found with this email.';
const invalidLoginMessage = 'Login details are incorrect.';
const pendingAccessMessage = 'please ask your team manager to enable your account.';
const invalidResetLinkMessage = 'Invalid or expired link.';
const invalidResetCredentialsMessage = 'Invalid credentials.';

const normalizeWorkspaceSlug = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

const normalizeList = (value, mapper = (entry) => entry) => {
  const source = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(source.map((entry) => mapper(String(entry || '').trim())).filter(Boolean))];
};

// Author code: user-chosen 1-3 alphanumeric characters, uppercased. The
// Allows 1-4 alphanumeric characters for author code to accommodate longer
// initials and eliminate collisions within the workspace.
const normalizeAuthorCode = (value, { firstName = '', lastName = '' } = {}) =>
  String(value || `${firstName[0] || ''}${lastName[0] || ''}`)
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);

const fullManagerPageAccess = Object.keys(DEFAULT_PAGE_ACCESS).reduce(
  (next, key) => ({
    ...next,
    [key]: true,
  }),
  {}
);

// Instant team code validation for the step 1 entry gate
// ── SECURITY: OTP attempt throttling ─────────────────────────────────────────
// These OTP endpoints are on the authRateLimiter skip list (by design, so the
// client's verify step is never locked out), but a 6-digit code has only 10^6
// combinations against a 10-minute TTL — unthrottled, the reset and
// registration OTP checks are brute-forceable, giving a full account takeover
// of ANY account with no team code. Tight per-IP limits restore the math:
// 10 attempts per 10 minutes makes a successful guess ~1-in-100k per window.
import { createRateLimiter, ipKeyGenerator } from '../../middleware/rateLimit.js';
const otpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many code requests. Wait a few minutes and try again.',
  keyGenerator: ipKeyGenerator,
});
const otpVerifyLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'Too many verification attempts. Wait a few minutes and try again.',
  keyGenerator: ipKeyGenerator,
});

// Team-code gate: unauthenticated by design (it is step 1 of login), so it
// gets its own tight budget. Responses stay generic — existence alone gates
// the wizard, never org-identifying payload — so bulk probing buys nothing.
const teamCodeValidateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many code checks. Wait a few minutes and try again.',
  keyGenerator: ipKeyGenerator,
});

export { express, sendError, badRequest, bcrypt, jwt, prisma, privilegedDb, deletionState, requestAccountDeletion, restoreAccountDeletion, mintSessionToken, resolveAppSession, supabaseConfigured, supabaseBridgeConfigured, bridgeLoginToSupabase, ensureSupabaseIdentity, sendSupabasePasswordResetEmail, updateSupabaseEmail, updateSupabasePassword, verifyPasswordWithSupabase, verifySupabaseToken, authenticate, authenticateAllowingPendingLink, clearBridgeFailure, decodeOptionalUser, BUILT_IN_ANSWER_TYPES, BUILT_IN_ROUND_TYPES, canAdministerContent, canManageWorkspace, DEFAULT_DARK_THEME, DEFAULT_LIGHT_THEME, DEFAULT_PAGE_ACCESS, DEFAULT_WORKSPACE_TOPICS, serializeMembership, serializeOrganization, snapshotRolePolicy, upsertThemeSettingsPrivileged, DEFAULT_ROLE_POLICY, domainIndex, emailIdentityFilters, emailIndex, encryptedJsonWrite, isOwnerEmail, isOwnerTournamentCode, normalizeDomain, normalizeEmail, normalizeTournamentCode, passwordInput, publicEmailPlaceholder, readEncrypted, readEncryptedJson, shouldUsePepperedPasswords, tournamentCodeHash, serializeUser, supportMessageSecureData, supportTicketSecureData, userSecureData, createOwnerSecurityAlert, createRawResetToken, hashResetToken, requestIp, requestSessionHash, sameNetwork, writeSecurityAudit, archiveExpiredDeletion, DELETION_STATUS, EXPIRED_TEAM_CODE_MESSAGE, availableTournamentCodeHash, sendTournamentCodeError, settingsWithTournamentCode, joinLinkMatchesOrganization, readJoinLinkToken, signupTrialBillingSettings, mailConfigured, sendTransactionalEmail, generateOtpCode, hashOtp, OTP_TTL_MS, otpResendWaitMs, otpRetryAfterSeconds, verifyOtp, resetIdentityAttemptsExhausted, buildAuthenticationOptions, buildRegistrationOptions, peekChallenge, deviceLabelFromUserAgent, evictOldestIfNeeded, getUserCredentials, verifyPasskeyAuthentication, verifyPasskeyRegistration, COOKIE_OPTS, CLEAR_COOKIE_OPTS, USER_SELECT_BASE, USER_SELECT, pendingMembershipPayload, safeUserPayload, findUserByEmail, issueEmailVerification, issueVerificationChallenge, consumeVerificationChallenge, sendVerificationThrottled, comparePassword, emailAllowedForOrganization, resolveJoinLinkOrganization, ensureMembershipForTeamAccess, activeMembershipFor, genericTournamentAccessError, teamCodeMissingMessage, noUserForTeamCodeMessage, invalidLoginMessage, pendingAccessMessage, invalidResetLinkMessage, invalidResetCredentialsMessage, normalizeWorkspaceSlug, normalizeList, normalizeAuthorCode, fullManagerPageAccess, createRateLimiter, ipKeyGenerator, otpRequestLimiter, otpVerifyLimiter, teamCodeValidateLimiter };
