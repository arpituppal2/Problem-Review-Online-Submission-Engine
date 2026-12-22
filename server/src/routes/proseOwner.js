import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { invalidateMaintenanceFlag, loadMaintenanceFlag } from '../middleware/maintenance.js';
import {
  BUILT_IN_ANSWER_TYPES,
  BUILT_IN_ROUND_TYPES,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  DEFAULT_PAGE_ACCESS,
  DEFAULT_WORKSPACE_TOPICS,
  upsertThemeSettingsPrivileged,
} from '../lib/organization.js';
import crypto from 'crypto';
import { runKeyCorruptionAudit } from '../lib/keyCorruptionAudit.js';
import {
  domainIndex,
  emailIdentityFilters,
  emailIndex,
  encryptedJsonWrite,
  isOwnerEmail,
  loadOwnerCodeOverride,
  normalizeEmail,
  readEncrypted,
  readEncryptedJson,
  setOwnerCodeOverride,
} from '../lib/security.js';
import {
  availableTournamentCodeHash,
  sendTournamentCodeError,
  settingsWithTournamentCode,
} from '../lib/tournamentCodes.js';
import { isActiveAccount, serializeUser } from '../lib/secureRecords.js';
import { notifyWorkspaceStaff } from '../lib/mail.js';
import { archiveExpiredDeletion, DELETION_STATUS } from '../lib/deletionLifecycle.js';
import { purgeAccountDeletion } from '../lib/accountDeletionLifecycle.js';
import {
  isWorkspaceAccessStatus,
  readWorkspaceAccess,
  WORKSPACE_ACCESS,
  writeWorkspaceAccess,
} from '../lib/workspaceAccess.js';
import {
  assertPlanAllows,
  billingFromSettings,
  getOrganizationUsage,
  getPlatformPricing,
  getPlanFromPricing,
  trialBillingSettings,
  writePlatformPricing,
} from '../lib/billing.js';
import {
  RESET_TOKEN_TTL_MS,
  buildResetUrl,
  createRawResetToken,
  hashResetToken,
  requestIp,
  requestSessionHash,
  writeSecurityAudit,
} from '../lib/passwordResets.js';
import { createRateLimiter, ipKeyGenerator } from '../middleware/rateLimit.js';
import { logSecurityAudit } from '../lib/auditLogger.js';
import { getAllAbuseRecords, resetUserStrike } from '../lib/aiAbuseTracker.js';
import { getAiAuditLogs } from '../lib/aiAuditLogger.js';
import { resetAllElo } from '../lib/eloReset.js';

const router = express.Router();

const memberRecoveryLinkLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 12,
  message: 'Too many member recovery links were issued. Try again later.',
  keyGenerator: (req) => req.userId || ipKeyGenerator(req),
});
const OWNER_RECOVERY_FLOW = 'owner_account_recovery';
const OWNER_RECOVERY_LINK_TTL_MS = 60 * 60 * 1000;

// D6: owner tournament code rotation. A fresh 8-char code avoids lookalike
// characters (0/O, 1/I/L) for manual entry.
const OWNER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const generateOwnerCode = () => {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (const byte of bytes) code += OWNER_CODE_ALPHABET[byte % OWNER_CODE_ALPHABET.length];
  return code;
};

const USER_EMAIL_SELECT = {
  id: true,
  email: true,
  emailCiphertext: true,
  accountDeletionStatus: true,
};

const WORKSPACE_INCLUDE = {
  memberships: {
    include: { user: { select: USER_EMAIL_SELECT } },
  },
};

const requireOwner = async (req, res, next) => {
  if (!req.ownerMode)
    return sendError(res, 403, 'OWNER_CONTROL_PANEL_REQUIRED', 'Owner control panel required.');
  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { email: true, emailCiphertext: true },
  });
  const safe = serializeUser(user);
  if (!isOwnerEmail(safe?.email))
    return sendError(res, 403, 'OWNER_CONTROL_PANEL_REQUIRED', 'Owner control panel required.');
  next();
};

const safeManagers = (organization) =>
  (organization.memberships || [])
    .filter((membership) => membership.role === 'prose_manager' && isActiveAccount(membership.user))
    .map((membership) => {
      const safeUser = serializeUser(membership.user);
      return {
        membershipId: membership.id,
        email: safeUser?.email || '',
        status: membership.status,
        approvedAt: membership.approvedAt,
      };
    })
    .filter((manager) => manager.email)
    .sort((a, b) => a.email.localeCompare(b.email));

const safeWorkspace = (organization, usage = null) => {
  const managers = safeManagers(organization);
  return {
    id: organization.id,
    slug: organization.slug,
    name: organization.name,
    shortName: organization.shortName,
    logoUrl: organization.logoUrl,
    tournamentCodeConfigured: Boolean(organization.tournamentCodeHash),
    deletionStatus: organization.deletionStatus,
    deletionRequestedAt: organization.deletionRequestedAt,
    deletionApprovedAt: organization.deletionApprovedAt,
    deletionReversibleUntil: organization.deletionReversibleUntil,
    creationSource: organization.settings?.creationSource || 'owner_created',
    setupStatus: organization.settings?.setupStatus || null,
    allowedEmailDomains: readEncryptedJson(
      organization.allowedEmailDomainsCiphertext,
      organization.allowedEmailDomains || []
    ),
    minimumAcceptedProblems: organization.minimumAcceptedProblems,
    billing: billingFromSettings(organization),
    createdAt: organization.createdAt,
    updatedAt: organization.updatedAt,
    managerCount: managers.length,
    // Owner-controlled access. Members see only the message; this desk sees
    // the reason and when it was last changed.
    access: readWorkspaceAccess(organization.settings),
    // Accurate member, problem, and exam counts via getOrganizationUsage.
    // Fallback must match its semantics: approved memberships only — counting
    // pending/declined rows inflates the member count shown in the panel.
    memberCount:
      usage?.members ??
      (organization.memberships || []).filter((m) => m.status === 'approved').length,
    problemCount: usage?.problems ?? 0,
    examCount: usage?.exams ?? 0,
    usage: usage || null,
    managers,
  };
};

const refreshWorkspace = (id) =>
  prisma.organization.findUnique({
    where: { id },
    include: WORKSPACE_INCLUDE,
  });

const maybeArchiveWorkspace = (organization) =>
  archiveExpiredDeletion(prisma, organization, WORKSPACE_INCLUDE);

const normalizeWorkspaceSlug = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

const assignManagers = async ({ organizationId, emails, ownerId }) => {
  const uniqueEmails = [
    ...new Set(
      (Array.isArray(emails) ? emails : [])
        .map((email) =>
          String(email || '')
            .trim()
            .toLowerCase()
        )
        .filter(Boolean)
    ),
  ];
  const results = [];
  for (const email of uniqueEmails) {
    const organization = await prisma.organization.findUnique({ where: { id: organizationId } });
    const user = await prisma.user.findFirst({
      where: { OR: [{ emailHash: emailIndex(email) }, { email }] },
    });
    if (!user) {
      results.push({ email, status: 'missing_account' });
      continue;
    }
    const existingMembership = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: user.id, organizationId } },
    });
    if (organization && existingMembership?.status !== 'approved') {
      await assertPlanAllows(prisma, organization, 'members');
    }
    await prisma.organizationMembership.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId } },
      update: {
        role: 'prose_manager',
        status: 'approved',
        manualOverride: true,
        onboardingComplete: false,
        approvedAt: new Date(),
        approvedById: ownerId,
      },
      create: {
        userId: user.id,
        organizationId,
        role: 'prose_manager',
        status: 'approved',
        manualOverride: true,
        onboardingComplete: false,
        approvedAt: new Date(),
        approvedById: ownerId,
      },
    });
    results.push({ email, status: 'assigned' });
  }
  return results;
};


/* The desk used to ask for three counts per workspace in parallel — 3N queries
   for one screen. On the production pool that saturated every connection, so
   the desk's own reads timed out while the rest of the API crawled. One
   grouped count per table answers the same numbers in three queries. */
const usageByOrganization = async (ids) => {
  const empty = new Map(ids.map((id) => [id, { members: 0, problems: 0, exams: 0 }]));
  if (!ids.length) return empty;
  const [members, problems, exams] = await Promise.all([
    prisma.organizationMembership.groupBy({
      by: ['organizationId'],
      where: { organizationId: { in: ids }, status: 'approved' },
      _count: { _all: true },
    }),
    prisma.problem.groupBy({
      by: ['organizationId'],
      where: { organizationId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.exam.groupBy({
      by: ['organizationId'],
      where: { organizationId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  for (const row of members) empty.get(row.organizationId).members = row._count._all;
  for (const row of problems) empty.get(row.organizationId).problems = row._count._all;
  for (const row of exams) empty.get(row.organizationId).exams = row._count._all;
  return empty;
};

router.get('/workspaces', authenticate, requireOwner, async (req, res) => {
  try {
    const workspaces = await prisma.organization.findMany({
      where: { deletionStatus: { not: DELETION_STATUS.ARCHIVED } },
      include: WORKSPACE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const current = await Promise.all(workspaces.map(maybeArchiveWorkspace));
    const active = current.filter((workspace) => workspace.deletionStatus !== DELETION_STATUS.ARCHIVED);
    const usageById = await usageByOrganization(active.map((workspace) => workspace.id)).catch(
      () => new Map()
    );
    const results = active.map((workspace) =>
      safeWorkspace(workspace, usageById.get(workspace.id))
    );
    res.json(results);
  } catch (error) {
    console.error('Owner workspace list error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_WORKSPACES', 'Failed to load workspaces.');
  }
});

// Platform Users management for Owner Desk
router.get('/users', authenticate, requireOwner, async (req, res) => {
  try {
    const search = String(req.query.search || req.query.query || '').trim().toLowerCase();
    const privilegedDb = prisma.$privileged || prisma;
    const users = await privilegedDb.user.findMany({
      where: {
        accountDeletionStatus: { not: 'purged' },
      },
      include: {
        memberships: {
          where: { status: 'approved' },
          include: {
            organization: {
              select: { id: true, name: true, slug: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const serialized = users.map((u) => {
      const first =
        u.firstName && u.firstName !== '__encrypted__'
          ? u.firstName
          : readEncrypted(u, 'firstName', 'firstNameCiphertext', '');
      const last =
        u.lastName && u.lastName !== '__encrypted__'
          ? u.lastName
          : readEncrypted(u, 'lastName', 'lastNameCiphertext', '');
      const email =
        u.email && u.email !== '__encrypted__'
          ? u.email
          : readEncrypted(u, 'email', 'emailCiphertext', '');
      const name = `${first} ${last}`.trim() || u.initials || email || 'User';

      const workspaces = (u.memberships || []).map((m) => ({
        id: m.organization?.id,
        name: m.organization?.name,
        slug: m.organization?.slug,
        role: m.role,
      }));

      return {
        id: u.id,
        name,
        email,
        initials: u.initials || (first ? first[0] : 'U'),
        isAdmin: Boolean(u.isAdmin),
        disabled: u.disabled === true,
        sessionVersion: u.sessionVersion || 0,
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt,
        workspaces,
      };
    });

    const filtered = search
      ? serialized.filter(
          (u) =>
            u.name.toLowerCase().includes(search) ||
            u.email.toLowerCase().includes(search) ||
            u.workspaces.some((w) => w.name?.toLowerCase().includes(search) || w.slug?.toLowerCase().includes(search))
        )
      : serialized;

    res.json(filtered);
  } catch (error) {
    console.error('Owner user list error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_USERS', 'Failed to load users.');
  }
});

router.post(
  '/workspaces/:id/account-recovery-link',
  authenticate,
  requireOwner,
  memberRecoveryLinkLimiter,
  async (req, res) => {
    try {
      const email = normalizeEmail(req.body?.email);
      if (!email) {
        return sendError(res, 400, 'MEMBER_EMAIL_REQUIRED', 'Enter the member’s registered email address.');
      }

      const db = prisma.$privileged || prisma;
      const user = await db.user.findFirst({
        where: { OR: emailIdentityFilters(email) },
        select: {
          id: true,
          email: true,
          emailCiphertext: true,
          disabled: true,
          accountDeletionStatus: true,
        },
      });
      const registeredEmail = readEncrypted(user, 'email', 'emailCiphertext', '');
      if (
        !user ||
        !registeredEmail ||
        registeredEmail === '__encrypted__' ||
        normalizeEmail(registeredEmail) !== email ||
        isOwnerEmail(registeredEmail) ||
        user.disabled ||
        (user.accountDeletionStatus && user.accountDeletionStatus !== 'active')
      ) {
        return sendError(res, 404, 'ACTIVE_MEMBER_NOT_FOUND', 'No active approved member matches that registered email in this workspace.');
      }

      const [workspace, membership] = await Promise.all([
        prisma.organization.findUnique({
          where: { id: req.params.id },
          select: { id: true, name: true, deletionStatus: true },
        }),
        prisma.organizationMembership.findUnique({
          where: { userId_organizationId: { userId: user.id, organizationId: req.params.id } },
          select: { status: true },
        }),
      ]);
      if (!workspace || workspace.deletionStatus !== DELETION_STATUS.ACTIVE) {
        return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'This workspace is not available for account recovery.');
      }
      if (membership?.status !== 'approved') {
        return sendError(res, 404, 'ACTIVE_MEMBER_NOT_FOUND', 'No active approved member matches that registered email in this workspace.');
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + OWNER_RECOVERY_LINK_TTL_MS);
      await prisma.passwordReset.updateMany({
        where: {
          targetUserId: user.id,
          organizationId: workspace.id,
          flowType: OWNER_RECOVERY_FLOW,
          isUsed: false,
          completedAt: null,
          expiresAt: { gt: now },
        },
        data: { isUsed: true, usedAt: now, completedAt: now },
      });

      const rawToken = createRawResetToken();
      const reset = await prisma.passwordReset.create({
        data: {
          tokenHash: hashResetToken(rawToken),
          targetUserId: user.id,
          organizationId: workspace.id,
          generatedById: req.userId,
          flowType: OWNER_RECOVERY_FLOW,
          expiresAt,
          requesterIp: requestIp(req),
          requesterSessionId: requestSessionHash(req),
        },
      });
      await writeSecurityAudit(prisma, {
        organizationId: workspace.id,
        actorUserId: req.userId,
        targetUserId: user.id,
        severity: 'warning',
        eventType: 'owner_account_recovery.link_generated',
        message: `Owner issued a one-hour account recovery link for a member of ${workspace.name}.`,
        metadata: { resetId: reset.id, expiresAt: expiresAt.toISOString() },
        ipAddress: requestIp(req),
      });

      const resetUrl = new URL(buildResetUrl(req, rawToken));
      resetUrl.searchParams.set('recovery', 'owner');
      res.json({
        resetUrl: resetUrl.toString(),
        expiresAt,
        message: 'Recovery link created. It expires in one hour; the member must verify their registered email.',
      });
    } catch (error) {
      console.error('Owner member recovery link error:', error);
      sendError(res, 500, 'FAILED_TO_GENERATE_RECOVERY_LINK', 'Failed to generate an account recovery link.');
    }
  }
);

router.post('/users/:id/reset-password', authenticate, requireOwner, async (req, res) => {
  try {
    const privilegedDb = prisma.$privileged || prisma;
    const user = await privilegedDb.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        email: true,
        emailCiphertext: true,
        firstName: true,
        firstNameCiphertext: true,
        activeOrganizationId: true,
      },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    let organizationId = user.activeOrganizationId || null;
    if (organizationId) {
      const organization = await privilegedDb.organization?.findUnique?.({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!organization) organizationId = null;
    }
    if (!organizationId) {
      const membership = await privilegedDb.organizationMembership?.findFirst?.({
        where: { userId: user.id, status: 'approved' },
        select: { organizationId: true },
        orderBy: { createdAt: 'asc' },
      });
      organizationId = membership?.organizationId || null;
    }

    if (!organizationId) {
      return sendError(
        res,
        400,
        'NO_APPROVED_WORKSPACE',
        'This user has no approved workspace, so a password reset link cannot be created. Revoke their sessions instead.'
      );
    }
    const rawToken = createRawResetToken();
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    const resetUrl = buildResetUrl(req, rawToken);

    const updated = await privilegedDb.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: req.params.id },
        data: {
          passwordVersion: { increment: 1 },
          sessionVersion: { increment: 1 },
        },
        select: { id: true, sessionVersion: true },
      });
      await tx.passkeyCredential.deleteMany({ where: { userId: user.id } });
      if (rawToken && organizationId) {
        await tx.passwordReset.create({
          data: {
            tokenHash: hashResetToken(rawToken),
            targetUserId: user.id,
            organizationId,
            generatedById: req.userId,
            flowType: 'password_reset',
            expiresAt,
            requesterIp: requestIp(req),
            requesterSessionId: requestSessionHash(req),
          },
        });
      }
      return next;
    });

    const email = user.email !== '__encrypted__' ? user.email : readEncrypted(user, 'email', 'emailCiphertext', '');

    await logSecurityAudit({
      actorUserId: req.userId,
      targetUserId: user.id,
      severity: 'warn',
      eventType: 'auth.password_reset',
      message: `Owner issued a one-use password reset link for ${email || user.id}. All sessions and passkeys were revoked.`,
      metadata: {
        targetUserId: user.id,
        targetEmail: email,
        sessionVersion: updated.sessionVersion,
        resetLinkIssued: Boolean(resetUrl),
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
      },
      ipAddress: requestIp(req),
    });

    res.json({
      ok: true,
      resetUrl,
      expiresAt,
      sessionVersion: updated.sessionVersion,
      message: `Password reset link created for ${email}. Sessions and passkeys have been revoked.`,
    });
  } catch (error) {
    console.error('Owner reset password error:', error);
    sendError(res, 500, 'FAILED_TO_RESET_PASSWORD', 'Failed to reset user password.');
  }
});

router.post('/users/:id/revoke-sessions', authenticate, requireOwner, async (req, res) => {
  try {
    const privilegedDb = prisma.$privileged || prisma;
    const user = await privilegedDb.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, email: true, emailCiphertext: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const updated = await privilegedDb.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: req.params.id },
        data: { sessionVersion: { increment: 1 } },
        select: { id: true, sessionVersion: true },
      });
      await tx.passkeyCredential.deleteMany({ where: { userId: user.id } });
      return next;
    });

    const email = user.email !== '__encrypted__' ? user.email : readEncrypted(user, 'email', 'emailCiphertext', '');

    await logSecurityAudit({
      actorUserId: req.userId,
      targetUserId: user.id,
      severity: 'info',
      eventType: 'auth.sessions_revoked',
      message: `All active sessions and passkeys revoked by owner for ${email || user.id} (sessionVersion ${updated.sessionVersion}).`,
      metadata: { targetUserId: user.id, targetEmail: email, sessionVersion: updated.sessionVersion },
      ipAddress: requestIp(req),
    });

    res.json({ ok: true, sessionVersion: updated.sessionVersion, message: `All active sessions and passkeys revoked for ${email}.` });
  } catch (error) {
    console.error('Owner revoke sessions error:', error);
    sendError(res, 500, 'FAILED_TO_REVOKE_SESSIONS', 'Failed to revoke user sessions.');
  }
});

router.post('/users/:id/status', authenticate, requireOwner, async (req, res) => {
  try {
    const { disabled, reason } = req.body;
    const privilegedDb = prisma.$privileged || prisma;
    const user = await privilegedDb.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, email: true, emailCiphertext: true, disabled: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const nextDisabled = disabled !== undefined ? Boolean(disabled) : !user.disabled;
    const updateData = { disabled: nextDisabled };
    if (nextDisabled) {
      updateData.sessionVersion = { increment: 1 };
    }

    const updated = await privilegedDb.user.update({
      where: { id: req.params.id },
      data: updateData,
      select: { id: true, disabled: true, sessionVersion: true },
    });

    const email = user.email !== '__encrypted__' ? user.email : readEncrypted(user, 'email', 'emailCiphertext', '');

    await logSecurityAudit({
      actorUserId: req.userId,
      targetUserId: user.id,
      severity: nextDisabled ? 'warn' : 'info',
      eventType: 'owner.user_status_changed',
      message: `User ${email || user.id} was ${nextDisabled ? 'suspended' : 'activated'} by owner.${reason ? ` Reason: ${reason}` : ''}`,
      metadata: { targetUserId: user.id, targetEmail: email, disabled: nextDisabled, reason },
      ipAddress: req.ip || req.headers['x-forwarded-for'],
    });

    res.json({ ok: true, user: updated, message: `User ${email} ${nextDisabled ? 'suspended' : 'activated'}.` });
  } catch (error) {
    console.error('Owner update user status error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_USER_STATUS', 'Failed to update user status.');
  }
});

router.post('/workspaces', authenticate, requireOwner, async (req, res) => {
  try {
    const {
      name,
      shortName,
      slug,
      tournamentCode,
      allowedEmailDomains = [],
      customEmails = [],
      managerEmails = [],
      minimumAcceptedProblems = 0,
    } = req.body;
    if (!name?.trim() || !shortName?.trim() || !slug?.trim() || !tournamentCode?.trim()) {
      return sendError(
        res,
        400,
        'NAME_SHORT_NAME_SLUG_AND_TEAM_CODE_ARE_REQUIRED',
        'Name, short name, slug, and team code are required.'
      );
    }
    const normalizedSlug = normalizeWorkspaceSlug(slug);
    if (!normalizedSlug) {
      return sendError(res, 400, 'SLUG_IS_REQUIRED', 'Slug is required.');
    }
    const domainList = Array.isArray(allowedEmailDomains)
      ? allowedEmailDomains.map((d) => String(d).trim().replace(/^@/, '').toLowerCase()).filter(Boolean)
      : [];
    const customEmailList = Array.isArray(customEmails)
      ? customEmails.map((email) => String(email).trim().toLowerCase()).filter(Boolean)
      : [];
    const encryptedDomains = encryptedJsonWrite(domainList);
    const encryptedEmails = encryptedJsonWrite(customEmailList);
    const nextCodeHash = await availableTournamentCodeHash(prisma, tournamentCode);
    const workspace = await prisma.organization.create({
      data: {
        slug: normalizedSlug,
        name: String(name).trim(),
        shortName: String(shortName).trim(),
        allowedEmailDomains: encryptedDomains.ciphertext ? [] : domainList,
        allowedEmailDomainHashes: domainList.map(domainIndex),
        allowedEmailDomainsCiphertext: encryptedDomains.ciphertext,
        customEmailHashes: customEmailList.map(emailIndex),
        customEmailsCiphertext: encryptedEmails.ciphertext,
        tournamentCodeHash: nextCodeHash,
        topics: DEFAULT_WORKSPACE_TOPICS,
        roundTypes: BUILT_IN_ROUND_TYPES,
        answerTypes: BUILT_IN_ANSWER_TYPES,
        tagGroups: {
          subject: DEFAULT_WORKSPACE_TOPICS,
          round: BUILT_IN_ROUND_TYPES.map((round) => round.value),
          team: ['Writing', 'Review', 'Logistics', 'Design', 'Engineering', 'Outreach'],
          workflow: ['Draft', 'Review', 'Validate', 'Final', 'Archive'],
        },
        theme: DEFAULT_LIGHT_THEME,
        lightTheme: DEFAULT_LIGHT_THEME,
        darkTheme: DEFAULT_DARK_THEME,
        defaultPageAccess: DEFAULT_PAGE_ACCESS,
        minimumAcceptedProblems: Number(minimumAcceptedProblems) || 0,
        settings: settingsWithTournamentCode(
          // H: owner-created workspaces also auto-start the 30-day Pro trial.
          { sharpCorners: true, billing: trialBillingSettings() },
          tournamentCode
        ),
      },
    });
    // See auth.js: ThemeSettings write goes through the privileged client —
    // under an RLS request the manager membership isn't visible to the SQL
    // policy yet, and the nested create dies with 42501.
    await upsertThemeSettingsPrivileged(workspace.id, {
      primaryColor: DEFAULT_LIGHT_THEME.primaryColor,
      accentColor: DEFAULT_LIGHT_THEME.accentColor,
      sidebarColor: DEFAULT_LIGHT_THEME.sidebarColor,
      ctaColor: DEFAULT_LIGHT_THEME.ctaColor,
      ctaTextColor: DEFAULT_LIGHT_THEME.ctaTextColor,
      lightTheme: DEFAULT_LIGHT_THEME,
      darkTheme: DEFAULT_DARK_THEME,
    });
    const managerResults = await assignManagers({
      organizationId: workspace.id,
      emails: managerEmails,
      ownerId: req.userId,
    });
    const refreshed = await prisma.organization.findUnique({
      where: { id: workspace.id },
      include: WORKSPACE_INCLUDE,
    });
    res.json({ ...safeWorkspace(refreshed), managerResults });
  } catch (error) {
    if (sendTournamentCodeError(res, error)) return;
    console.error('Owner workspace create error:', error);
    sendError(res, 500, 'WORKSPACE_CREATE_FAILED', 'Failed to create workspace.');
  }
});

router.post('/workspaces/:id/managers', authenticate, requireOwner, async (req, res) => {
  try {
    const workspace = await prisma.organization.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!workspace) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    const emails = req.body.emails || [req.body.email];
    const results = await assignManagers({ organizationId: req.params.id, emails, ownerId: req.userId });
    const refreshed = await prisma.organization.findUnique({
      where: { id: req.params.id },
      include: WORKSPACE_INCLUDE,
    });
    res.json({ results, workspace: safeWorkspace(refreshed) });
  } catch (error) {
    console.error('Owner assign manager error:', error);
    sendError(res, 500, 'FAILED_TO_ASSIGN_PROSE_MANAGER', 'Failed to assign PROSE Manager.');
  }
});

// Owner → team messaging. Creates an in-app Notification for each approved
// PROSE Manager of the workspace so the founder can reach a team directly from
// the owner panel (surfaced via the notification bell + Settings → Notifications).
router.post('/workspaces/:id/message', authenticate, requireOwner, async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) {
      return sendError(res, 400, 'MESSAGE_IS_REQUIRED', 'Message is required.');
    }
    if (message.length > 2000) {
      return sendError(res, 400, 'MESSAGE_TOO_LONG', 'Message must be 2,000 characters or fewer.');
    }
    const workspace = await prisma.organization.findUnique({
      where: { id: req.params.id },
      include: {
        memberships: {
          where: { role: 'prose_manager', status: 'approved' },
          select: { userId: true },
        },
      },
    });
    if (!workspace) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    const managerIds = workspace.memberships.map((m) => m.userId);
    if (!managerIds.length) {
      return sendError(res, 400, 'NO_PROSE_MANAGERS', 'This workspace has no approved PROSE Managers.');
    }
    await prisma.notification.createMany({
      data: managerIds.map((userId) => ({
        userId,
        organizationId: workspace.id,
        type: 'owner_message',
        title: `Message from PROSE for ${workspace.name}`,
        actionPath: '/settings?section=workspace',
        message: `Message from PROSE (${workspace.name}): ${message}`,
        isRead: false,
      })),
    });
    // Also email the managers so the founder's message is not missed out-of-app.
    notifyWorkspaceStaff(prisma, workspace.id, {
      subject: `Message from PROSE (${workspace.name})`,
      text: message,
    }).catch(() => {});
    await writeSecurityAudit(prisma, {
      actorUserId: req.userId,
      organizationId: workspace.id,
      severity: 'info',
      eventType: 'owner.workspace.message',
      message: `Owner messaged ${managerIds.length} manager(s) of ${workspace.name}.`,
      // metadata.workspaceId is kept for existing readers; organizationId is
      // the queryable attribution (and what an org-scoped audit view needs).
      metadata: { workspaceId: workspace.id, workspaceName: workspace.name },
    });
    res.json({ delivered: managerIds.length });
  } catch (error) {
    console.error('Owner workspace message error:', error);
    sendError(res, 500, 'FAILED_TO_MESSAGE_WORKSPACE', 'Failed to message workspace.');
  }
});

// D6: owner audit log — recent platform-level actions and SCOUT AI prompt logs.
// Supports ?category=all|owner|ai|auth|compile|errors and ?search=<query>. Newest first, capped.
router.get('/audit-log', authenticate, requireOwner, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 300);
    const category = req.query.category || 'all';
    const search = (req.query.search || '').trim();

    let whereClause = {};
    if (category === 'ai') {
      whereClause.eventType = { startsWith: 'ai.' };
    } else if (category === 'errors' || category === 'error') {
      whereClause.eventType = { startsWith: 'error.' };
    } else if (category === 'auth') {
      whereClause.OR = [
        { eventType: { startsWith: 'auth.' } },
        { eventType: { startsWith: 'user.login' } },
        { eventType: { startsWith: 'session.' } },
      ];
    } else if (category === 'compile' || category === 'tex') {
      whereClause.OR = [
        { eventType: { startsWith: 'tex.' } },
        { eventType: { startsWith: 'compile.' } },
      ];
    } else if (category === 'owner') {
      whereClause.eventType = { startsWith: 'owner.' };
    }

    if (search) {
      const searchCondition = {
        OR: [
          { message: { contains: search, mode: 'insensitive' } },
          { eventType: { contains: search, mode: 'insensitive' } },
        ],
      };
      whereClause = whereClause.OR
        ? { AND: [whereClause, searchCondition] }
        : { ...whereClause, ...searchCondition };
    }

    const entries = await prisma.securityAuditLog.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        actorUser: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            email: true,
          },
        },
      },
    });
    const actorNames = new Map();
    const serialized = entries.map((entry) => {
      const actor = entry.actorUser;
      let actorName = 'User';
      if (actor) {
        if (!actorNames.has(actor.id)) {
          const first =
            actor.firstName && actor.firstName !== '__encrypted__'
              ? actor.firstName
              : readEncrypted(actor, 'firstName', 'firstNameCiphertext', '');
          const last =
            actor.lastName && actor.lastName !== '__encrypted__'
              ? actor.lastName
              : readEncrypted(actor, 'lastName', 'lastNameCiphertext', '');
          actorNames.set(actor.id, `${first} ${last}`.trim() || actor.initials || actor.email || 'User');
        }
        actorName = actorNames.get(actor.id);
      }
      return {
        id: entry.id,
        eventType: entry.eventType,
        message: entry.message,
        severity: entry.severity,
        actorName,
        createdAt: entry.createdAt,
        metadata: entry.metadata || {},
      };
    });
    res.json({ entries: serialized });
  } catch (error) {
    console.error('Owner audit log error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_AUDIT_LOG', 'Failed to load audit log.');
  }
});

// AI Prompt Telemetry & Abuse Log for Owner Panel
// ── GET /api/prose-owner/data-integrity ─────────────────────
// Read-only sweep for problems carrying another problem's answer and solution.
// It reads every problem and revision on the platform, so a repeat request
// inside a minute is served from the previous result; `?refresh=1` forces a new
// pass. No solution text is returned — ids, lengths and actors only.
let integrityCache = { at: 0, report: null };
router.get('/data-integrity', authenticate, requireOwner, async (req, res) => {
  try {
    const refresh = String(req.query.refresh || '') === '1';
    const cached = integrityCache.report && Date.now() - integrityCache.at < 60_000;
    if (!refresh && cached) {
      return res.json({ ...integrityCache.report, cached: true });
    }
    const report = await runKeyCorruptionAudit(prisma);
    integrityCache = { at: Date.now(), report };
    res.json({ ...report, cached: false });
  } catch (error) {
    sendError(res, 500, 'INTEGRITY_AUDIT_FAILED', 'Could not run the integrity sweep', error);
  }
});

router.get('/ai-audit', authenticate, requireOwner, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const entries = await getAiAuditLogs({ limit });
    const activeSuspensions = getAllAbuseRecords();
    // Reported Scout replies are a separate log from prompt telemetry: the
    // owner sees what the user saw, never a hidden prompt or context payload.
    // The owner panel is email-gated rather than org-scoped, so this read uses
    // the privileged client; RLS keeps these rows self-only for everyone else.
    const reportsDb = prisma.$privileged || privilegedDb;
    const scoutReports = reportsDb?.scoutReport
      ? await reportsDb.scoutReport.findMany({
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: {
            id: true,
            turnId: true,
            userId: true,
            organizationId: true,
            problemId: true,
            pageKind: true,
            message: true,
            reply: true,
            refusalCode: true,
            events: true,
            reason: true,
            note: true,
            createdAt: true,
          },
        })
      : [];
    res.json({
      entries,
      activeSuspensions,
      scoutReports,
    });
  } catch (error) {
    console.error('Owner AI audit error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_AI_AUDIT', 'Failed to load AI audit log.');
  }
});

// Reset AI strikes & lift suspension for a user
router.post('/ai-strike-reset', authenticate, requireOwner, async (req, res) => {
  try {
    const { userId } = req.body || {};
    if (!userId) {
      return sendError(res, 400, 'USER_ID_REQUIRED', 'userId is required to reset strikes.');
    }

    resetUserStrike(userId);

    // Audit log this owner action
    await prisma.securityAuditLog.create({
      data: {
        actorUserId: req.userId,
        targetUserId: userId,
        severity: 'info',
        eventType: 'owner.ai_strike_reset',
        message: `Owner reset AI rate limit strikes and lifted suspension for user ${userId}.`,
        metadata: { userId },
      },
    }).catch(() => {});

    res.json({
      success: true,
      message: 'AI strikes reset and suspension lifted successfully.',
      activeSuspensions: getAllAbuseRecords(),
    });
  } catch (error) {
    console.error('Owner AI strike reset error:', error);
    sendError(res, 500, 'FAILED_TO_RESET_STRIKE', 'Failed to reset user AI strikes.');
  }
});

router.get('/pricing', authenticate, requireOwner, async (req, res) => {
  try {
    res.json(await getPlatformPricing(prisma));
  } catch (error) {
    console.error('Owner pricing load error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_PRICING', 'Failed to load pricing.');
  }
});

router.patch('/pricing', authenticate, requireOwner, async (req, res) => {
  try {
    const pricing = await writePlatformPricing(prisma, req.body || {});
    res.json(pricing);
  } catch (error) {
    console.error('Owner pricing update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_PRICING', 'Failed to update pricing.');
  }
});

router.patch('/workspaces/:id/plan', authenticate, requireOwner, async (req, res) => {
  try {
    const workspace = await prisma.organization.findUnique({
      where: { id: req.params.id },
      include: WORKSPACE_INCLUDE,
    });
    if (!workspace) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    const pricing = await getPlatformPricing(prisma);
    const planId = String(req.body.planId || workspace.settings?.billing?.planId || 'free')
      .trim()
      .toLowerCase();
    const plan = getPlanFromPricing(pricing, planId);
    if (plan.id !== planId) return sendError(res, 400, 'UNKNOWN_PRICING_PLAN', 'Unknown pricing plan.');
    const prevBilling = workspace.settings?.billing || {};
    // Stripe-billed orgs must change through Stripe (portal/dashboard), never
    // here: this endpoint only rewrites our record, so a manual plan change on
    // a Stripe subscription either grants features without charging (upgrade)
    // or locks the app while Stripe keeps billing (downgrade) — both create
    // disputes. Expiry/trial-date edits stay allowed (harmless metadata), and
    // an explicit override exists for repairing broken Stripe state.
    const stripeBilled = Boolean(prevBilling.stripeSubscriptionId);
    const touchesPlanOrStatus =
      Object.prototype.hasOwnProperty.call(req.body, 'planId') ||
      Object.prototype.hasOwnProperty.call(req.body, 'status');
    if (stripeBilled && touchesPlanOrStatus && req.body.overrideStripeGuard !== true) {
      return sendError(
        res,
        409,
        'STRIPE_MANAGED_BILLING',
        'This workspace is billed through Stripe — change the plan or status there. Date edits are still allowed here.'
      );
    }
    const billing = {
      ...(workspace.settings?.billing || {}),
      planId,
      status: req.body.status || workspace.settings?.billing?.status || 'active',
      cycle: req.body.cycle || workspace.settings?.billing?.cycle || 'monthly',
      trialEndsAt: Object.prototype.hasOwnProperty.call(req.body, 'trialEndsAt')
        ? req.body.trialEndsAt || null
        : workspace.settings?.billing?.trialEndsAt || null,
      expiresAt: Object.prototype.hasOwnProperty.call(req.body, 'expiresAt')
        ? req.body.expiresAt || null
        : workspace.settings?.billing?.expiresAt || null,
      ...(Object.prototype.hasOwnProperty.call(req.body, 'complimentary')
        ? { complimentary: req.body.complimentary === true }
        : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: req.userId,
    };
    const planChanged = planId !== (prevBilling.planId || 'free');
    const expiryChanged =
      Object.prototype.hasOwnProperty.call(req.body, 'expiresAt') &&
      (req.body.expiresAt || null) !== (prevBilling.expiresAt || null);
    const statusChanged =
      Object.prototype.hasOwnProperty.call(req.body, 'status') &&
      req.body.status !== prevBilling.status;

    const updated = await prisma.organization.update({
      where: { id: workspace.id },
      data: {
        settings: {
          ...(workspace.settings || {}),
          billing,
        },
      },
      include: WORKSPACE_INCLUDE,
    });
    // Only audit real changes — a no-op plan re-select must not spam the log.
    if (planChanged || expiryChanged || statusChanged) {
      await writeSecurityAudit(prisma, {
        actorUserId: req.userId,
        organizationId: workspace.id,
        severity: 'info',
        eventType: 'owner.workspace.plan',
        message: `Owner set ${workspace.name} to ${planId}.`,
        metadata: { workspaceId: workspace.id, workspaceName: workspace.name, planId },
      });
    }
    res.json(safeWorkspace(updated));
  } catch (error) {
    console.error('Owner workspace plan update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_WORKSPACE_PLAN', 'Failed to update workspace plan.');
  }
});

// Pause or soft-ban a workspace without deleting its data. Both states block
// workspace APIs; the custom message is what members see on /pending and in
// the API error. `active` restores normal access.
router.patch('/workspaces/:id/access', authenticate, requireOwner, async (req, res) => {
  try {
    const requestedStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!isWorkspaceAccessStatus(requestedStatus)) {
      return sendError(
        res,
        400,
        'UNKNOWN_WORKSPACE_ACCESS_STATUS',
        'Access status must be active, paused, or banned.'
      );
    }
    const message = String(req.body?.message || '').trim();
    if (message.length > 500) {
      return sendError(res, 400, 'ACCESS_MESSAGE_TOO_LONG', 'Access message must be 500 characters or fewer.');
    }
    const reason = String(req.body?.reason || '').trim();
    if (reason.length > 500) {
      return sendError(res, 400, 'ACCESS_REASON_TOO_LONG', 'Access reason must be 500 characters or fewer.');
    }
    const workspace = await prisma.organization.findUnique({
      where: { id: req.params.id },
      include: WORKSPACE_INCLUDE,
    });
    if (!workspace) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    const access = readWorkspaceAccess(workspace.settings || {});
    const nextSettings = writeWorkspaceAccess(workspace.settings || {}, {
      status: requestedStatus,
      message,
      reason,
      updatedBy: req.userId,
    });
    const nextAccess = readWorkspaceAccess(nextSettings);
    const updated = await prisma.organization.update({
      where: { id: workspace.id },
      data: { settings: nextSettings },
      include: WORKSPACE_INCLUDE,
    });
    if (
      access.status !== nextAccess.status ||
      access.message !== nextAccess.message ||
      access.reason !== nextAccess.reason
    ) {
      const label =
        requestedStatus === WORKSPACE_ACCESS.ACTIVE
          ? 'restored access to'
          : requestedStatus === WORKSPACE_ACCESS.PAUSED
            ? 'paused'
            : 'soft-banned';
      await writeSecurityAudit(prisma, {
        actorUserId: req.userId,
        organizationId: workspace.id,
        severity: requestedStatus === WORKSPACE_ACCESS.ACTIVE ? 'info' : 'warning',
        eventType: 'owner.workspace.access',
        message: `Owner ${label} ${workspace.name}.`,
        metadata: {
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          status: nextAccess.status,
          message: nextAccess.message,
        },
      });
    }
    res.json(safeWorkspace(updated));
  } catch (error) {
    console.error('Owner workspace access update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_WORKSPACE_ACCESS', 'Failed to update workspace access.');
  }
});

router.delete('/workspaces/:id/managers/:membershipId', authenticate, requireOwner, async (req, res) => {
  try {
    const membership = await prisma.organizationMembership.findFirst({
      where: {
        id: req.params.membershipId,
        organizationId: req.params.id,
        role: 'prose_manager',
      },
    });
    if (!membership) return sendError(res, 404, 'PROSE_MANAGER_NOT_FOUND', 'PROSE Manager not found.');

    await prisma.organizationMembership.update({
      where: { id: membership.id },
      data: {
        role: 'contributor',
        manualOverride: false,
        onboardingComplete: false,
      },
    });

    const refreshed = await prisma.organization.findUnique({
      where: { id: req.params.id },
      include: WORKSPACE_INCLUDE,
    });
    res.json(safeWorkspace(refreshed));
  } catch (error) {
    console.error('Owner remove manager error:', error);
    sendError(res, 500, 'FAILED_TO_REMOVE_PROSE_MANAGER', 'Failed to remove PROSE Manager.');
  }
});

// Explicit scheduler/owner purge path for a 14-day account deletion. The
// lifecycle itself refuses an open window, so this cannot be used to purge
// early, and a second call is an idempotent no-op.
router.post('/accounts/:id/purge', authenticate, requireOwner, async (req, res) => {
  try {
    const result = await purgeAccountDeletion(privilegedDb, {
      userId: req.params.id,
      actorUserId: req.userId,
      ipAddress: req.ip,
    });
    return res.json({
      accountDeletionStatus: result.state.status,
      deletionPurgedAt: result.state.purgedAt,
      alreadyPurged: result.alreadyPurged,
      message: result.alreadyPurged
        ? 'Account was already purged.'
        : 'Account purged after the recovery window.',
    });
  } catch (error) {
    if (error?.statusCode) {
      return sendError(res, error.statusCode, error.code || 'ACCOUNT_PURGE_FAILED', error.message);
    }
    console.error('Owner account purge error:', error);
    return sendError(res, 500, 'ACCOUNT_PURGE_FAILED', 'Failed to purge account.');
  }
});

router.post('/workspaces/:id/delete-request', authenticate, requireOwner, async (req, res) => {
  try {
    const existing = await maybeArchiveWorkspace(await refreshWorkspace(req.params.id));
    if (!existing) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    if (existing.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 400, 'THIS_WORKSPACE_IS_ALREADY_DELETED', 'This workspace is already deleted.');
    }
    if (existing.deletionStatus !== DELETION_STATUS.ACTIVE) {
      return res.json(safeWorkspace(existing));
    }

    const sevenDays = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const workspace = await prisma.organization.update({
      where: { id: req.params.id },
      data: {
        deletionStatus: DELETION_STATUS.PENDING,
        deletionRequestedAt: new Date(),
        deletionRequestedById: req.userId,
        deletionApprovedAt: new Date(),
        deletionApprovedById: req.userId,
        deletionReversibleUntil: sevenDays,
      },
      include: WORKSPACE_INCLUDE,
    });
    res.json(safeWorkspace(workspace));
  } catch (error) {
    console.error('Owner deletion request error:', error);
    sendError(res, 500, 'FAILED_TO_REQUEST_DELETION', 'Failed to request deletion.');
  }
});

router.post('/workspaces/:id/cancel-deletion', authenticate, requireOwner, async (req, res) => {
  try {
    const existing = await maybeArchiveWorkspace(await refreshWorkspace(req.params.id));
    if (!existing) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    if (existing.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 400, 'THIS_WORKSPACE_IS_ALREADY_DELETED', 'This workspace is already deleted.');
    }
    const workspace = await prisma.organization.update({
      where: { id: req.params.id },
      data: {
        deletionStatus: DELETION_STATUS.ACTIVE,
        deletionRequestedAt: null,
        deletionRequestedById: null,
        deletionApprovedAt: null,
        deletionApprovedById: null,
        deletionReversibleUntil: null,
      },
      include: WORKSPACE_INCLUDE,
    });
    res.json(safeWorkspace(workspace));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CANCEL_DELETION', 'Failed to cancel deletion.');
  }
});

// D6: view the current owner code (env fallback or DB override).
router.get('/owner-code', authenticate, requireOwner, async (req, res) => {
  try {
    const override = await loadOwnerCodeOverride(prisma);
    const code = override || process.env.PROSE_OWNER_TOURNAMENT_CODE || '';
    // API-key semantics: never return the full code after it is set — only a
    // last-4 hint so the panel can confirm which code is live. The plaintext
    // is shown exactly once, on rotation.
    res.json({ set: Boolean(code), hint: code ? code.slice(-4) : null });
  } catch (error) {
    console.error('Owner code load error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_OWNER_CODE', 'Failed to load owner code.');
  }
});

// D6: rotate the owner code — persists a DB override so it survives restarts.
// Returns the new code once so the panel can show it exactly once.
router.post('/owner-code/rotate', authenticate, requireOwner, async (req, res) => {
  try {
    const next = generateOwnerCode();
    await setOwnerCodeOverride(prisma, next);
    await writeSecurityAudit(prisma, {
      actorUserId: req.userId,
      severity: 'warning',
      eventType: 'owner.code.rotated',
      message: 'Owner rotated the platform owner code.',
    });
    res.json({ code: next });
  } catch (error) {
    console.error('Owner code rotate error:', error);
    sendError(res, 500, 'FAILED_TO_ROTATE_OWNER_CODE', 'Failed to rotate owner code.');
  }
});

router.get('/me', authenticate, requireOwner, async (req, res) => {
  res.json({ owner: true, visibleTenantContent: false, setupOnly: true });
});

// ── Maintenance mode ──────────────────────────────────────────────────────────
// Platform-wide kill switch, stored in PlatformSetting('maintenanceMode') as
// the string 'true'/'false'. The API gate (middleware/maintenance.js) reads it
// on every request, so flips take effect immediately — no restart. The client
// MaintenanceGate polls /api/public/maintenance to lift the lock screen.
const MAINTENANCE_KEY = 'maintenanceMode';

router.get('/maintenance', authenticate, requireOwner, async (req, res) => {
  try {
    // `fresh` on purpose: the switch must never render a cached answer, because
    // the owner is about to act on what they see.
    const active = await loadMaintenanceFlag({ fresh: true });
    res.json({ active });
  } catch (error) {
    console.error('Owner maintenance status error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_MAINTENANCE_STATUS', 'Failed to load maintenance status.');
  }
});

router.post('/maintenance', authenticate, requireOwner, async (req, res) => {
  try {
    const active = req.body?.active === true;
    await prisma.platformSetting.upsert({
      where: { key: MAINTENANCE_KEY },
      create: { key: MAINTENANCE_KEY, value: active ? 'true' : 'false' },
      update: { value: active ? 'true' : 'false' },
    });
    await writeSecurityAudit(prisma, {
      actorUserId: req.userId,
      severity: 'warning',
      eventType: 'owner.maintenance.' + (active ? 'on' : 'off'),
      message: active
        ? 'Owner ENABLED maintenance mode: the entire platform is now locked.'
        : 'Owner disabled maintenance mode: the platform is open again.',
    });
    // The gate caches the flag for a short TTL to keep it off the hot path, so
    // the writer invalidates explicitly: the owner's own instance sees the new
    // state on the very next request, which is the property the panel promises.
    invalidateMaintenanceFlag();
    console.warn(`[MAINTENANCE] flipped ${active ? 'ON' : 'OFF'} by owner ${req.userId}`);
    res.json({ active });
  } catch (error) {
    console.error('Owner maintenance toggle error:', error);
    sendError(res, 500, 'FAILED_TO_SET_MAINTENANCE', 'Failed to set maintenance mode.');
  }
});

// ── Elo reset ─────────────────────────────────────────────────────────────────
// One button that puts every rating back on the evidence: problem Elo, solver
// Elo and author Elo are rebuilt by replaying every stored problem creation and
// every review in time order on the same engine the live routes use. Nothing is
// blanked, no model is called (the 40 RPM calibration queue is untouched), and
// two runs over the same data give the same numbers. `dryRun` plans the whole
// reset and writes nothing, so the owner can look before they leap.
router.post('/ratings/reset', authenticate, requireOwner, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun === true;
    const result = await resetAllElo({ dryRun });

    if (!dryRun) {
      await writeSecurityAudit(prisma, {
        actorUserId: req.userId,
        severity: 'warning',
        eventType: 'owner.elo_reset',
        message:
          `Owner reset every Elo from stored evidence: ${result.problems} problems and ` +
          `${result.usersUpdated} people rebuilt from ${result.graded} graded reviews ` +
          `(${result.ungraded} ungraded).`,
      });
    }

    console.warn(
      `[ELO] ${dryRun ? 'dry run' : 'reset'} by owner ${req.userId}: ` +
        `${result.problems} problems, ${result.usersUpdated} people, ${result.durationMs}ms`
    );
    res.json(result);
  } catch (error) {
    console.error('Owner Elo reset error:', error);
    sendError(res, 500, 'FAILED_TO_RESET_ELO', 'Failed to reset Elo ratings.');
  }
});

export default router;
