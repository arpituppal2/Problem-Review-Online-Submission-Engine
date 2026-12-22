/*
  Workspace administration API — mounted at /api/workspace.

  This is the surviving half of the old /api/tournament router: the routes that
  administer a workspace (join code, role policy, management policy, members,
  deletion lifecycle) rather than run a contest. Tournament hosting, live rounds,
  control rooms and grading are gone from PROSE; these handlers are what the
  Settings → Workspace surface reads and writes.

  Settings/profile/theme/ID-policy writes live in routes/organizations.js and are
  not duplicated here.
*/
import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import {
  DEFAULT_PAGE_ACCESS,
  ROLE_ACTIONS,
  ROLE_PAGE_KEYS,
  PROTECTED_MANAGER_PERMISSIONS,
  canManageWorkspace,
  getCurrentOrganization,
  getOrganizationRolePolicy,
  hasPermission,
  isProseManagerMembership,
  normalizeRolePolicy,
  normalizeRolePolicyHistory,
  roleRank,
  serializeMembership,
  serializeOrganization,
  snapshotRolePolicy,
} from '../lib/organization.js';
import { emailIndex, isErasedEmail, normalizeEmail, readEncrypted } from '../lib/security.js';
import {
  availableTournamentCodeHash,
  readTournamentCodeFromSettings,
  sendTournamentCodeError,
  settingsWithTournamentCode,
} from '../lib/tournamentCodes.js';
import {
  DEFAULT_MANAGEMENT_POLICY,
  getOrganizationManagementPolicy,
  normalizeLeaderboardPoints,
  normalizeManagementHistory,
  normalizeManagementPolicy,
  normalizeSeason,
  normalizeStatusRules,
  normalizeTierRules,
  serializeManagementPolicy,
  snapshotManagementPolicy,
} from '../lib/managementPolicy.js';
import { isActiveAccount, serializeUser } from '../lib/secureRecords.js';
import { archiveExpiredDeletion, DELETION_STATUS } from '../lib/deletionLifecycle.js';
import { assertPlanAllows } from '../lib/billing.js';
import {
  JOIN_LINK_TTL_DAYS,
  joinLinkExpiresAt,
  mintJoinLinkToken,
  settingsWithRotatedJoinLink,
} from '../lib/joinLinks.js';

const router = express.Router();

// The route-level manager gate admits anyone who can manage the workspace;
// privileged actions additionally require the matching special permission.
// PROSE Managers, owners (creator) and any role explicitly granted that
// permission pass through hasPermission.
const requireWorkspacePermission = (permission) => (req, res, next) => {
  if (
    !req.activeMembership ||
    !req.activeOrganization ||
    !hasPermission(req.activeMembership, req.activeOrganization, permission)
  ) {
    return sendError(
      res,
      403,
      'YOU_DO_NOT_HAVE_ACCESS_TO_THIS_ACTION',
      'You do not have access to this action.'
    );
  }
  next();
};

// New-workspace invites are a short onboarding capability, not a permanent
// member-management endpoint. Tokens are single-use, stored only as hashes,
// and expire after seven days.
const WORKSPACE_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const WORKSPACE_INVITE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const WORKSPACE_INVITE_EMAIL_LIMIT = 25;
const hashWorkspaceInviteToken = (token) =>
  createHash('sha256').update(String(token)).digest('hex');
const workspaceInviteAcceptPath = (token) =>
  `/join?invite=${encodeURIComponent(token)}`;
const normalizeInviteEmails = (value) => {
  const values = Array.isArray(value) ? value : [value];
  return [
    ...new Set(
      values
        .flatMap((entry) => String(entry || '').split(/[\s,;]+/))
        .map((entry) => normalizeEmail(entry))
        .filter(Boolean)
    ),
  ];
};
const isInviteEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const currentMembership = async (userId, organizationId) =>
  prisma.organizationMembership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    include: { organization: { include: { themeSettings: true } } },
  });

const serializeMember = (membership, organization) => ({
  ...serializeMembership(membership, organization),
  user: serializeUser(membership.user),
});

const rolePolicyPayload = (organization) => ({
  rolePolicy: snapshotRolePolicy(getOrganizationRolePolicy(organization)),
  history: normalizeRolePolicyHistory(organization.settings?.rolePolicyHistory),
  permissionCatalog: ROLE_ACTIONS,
  pageKeys: ROLE_PAGE_KEYS,
  protectedPermissions: PROTECTED_MANAGER_PERMISSIONS,
});

const writeRolePolicy = async ({ organization, rolePolicy, userId }) => {
  const settings = organization.settings || {};
  const currentPolicy = getOrganizationRolePolicy(organization);
  const nextPolicy = normalizeRolePolicy(rolePolicy);
  const assignedRoles = await prisma.organizationMembership.findMany({
    where: { organizationId: organization.id },
    select: { role: true },
    distinct: ['role'],
  });
  const nextRoleIds = new Set(nextPolicy.roles.map((role) => role.id));
  const removedAssignedRole = assignedRoles.find(
    (entry) =>
      entry.role &&
      !['member', 'newbie', 'contributor', 'admin', 'prose_manager'].includes(entry.role) &&
      !nextRoleIds.has(entry.role)
  );
  if (removedAssignedRole) {
    const error = new Error(
      `Role "${removedAssignedRole.role}" is assigned to users. Reassign those users before deleting it.`
    );
    error.statusCode = 400;
    throw error;
  }
  const history = normalizeRolePolicyHistory(settings.rolePolicyHistory);
  const now = new Date().toISOString();
  const nextSettings = {
    ...settings,
    rolePolicy: {
      ...snapshotRolePolicy(nextPolicy),
      updatedAt: now,
      updatedBy: userId,
    },
    rolePolicyHistory: [
      {
        id: randomUUID(),
        savedAt: now,
        savedBy: userId,
        rolePolicy: snapshotRolePolicy(currentPolicy),
      },
      ...history,
    ].slice(0, 12),
  };
  return prisma.organization.update({
    where: { id: organization.id },
    data: { settings: nextSettings },
    include: { themeSettings: true },
  });
};

const writeManagementPolicy = async ({ organization, policy, userId, minimumAcceptedProblems }) => {
  const settings = organization.settings || {};
  const currentPolicy = getOrganizationManagementPolicy(organization);
  const history = normalizeManagementHistory(settings.managementPolicyHistory);
  const now = new Date().toISOString();
  const nextSettings = {
    ...settings,
    managementPolicy: {
      ...snapshotManagementPolicy(policy),
      updatedAt: now,
      updatedBy: userId,
    },
    managementPolicyHistory: [
      {
        id: randomUUID(),
        savedAt: now,
        savedBy: userId,
        policy: snapshotManagementPolicy(currentPolicy),
      },
      ...history,
    ].slice(0, 12),
  };
  const data = { settings: nextSettings };
  if (minimumAcceptedProblems !== undefined) {
    data.minimumAcceptedProblems = Math.max(0, parseInt(minimumAcceptedProblems, 10) || 0);
  }
  return prisma.organization.update({
    where: { id: organization.id },
    data,
    include: { themeSettings: true },
  });
};

const approvedManagerCount = (organizationId) =>
  prisma.organizationMembership.count({
    where: { organizationId, role: 'prose_manager', status: 'approved' },
  });

const ensureLastManagerSafe = async (existing, data) => {
  if (existing.role !== 'prose_manager' || existing.status !== 'approved') return;
  const nextRole = data.role !== undefined ? data.role : existing.role;
  const nextStatus = data.status !== undefined ? data.status : existing.status;
  if (nextRole === 'prose_manager' && nextStatus === 'approved') return;
  const managerCount = await approvedManagerCount(existing.organizationId);
  if (managerCount <= 1) {
    const error = new Error('You cannot remove or disable the last approved PROSE Manager.');
    error.statusCode = 400;
    throw error;
  }
};

const ensureMemberMutationAllowed = ({
  requester,
  existing,
  organization,
  statusChanged,
  roleChanged,
  accessChanged,
}) => {
  if (roleChanged && !isProseManagerMembership(requester)) {
    const error = new Error('Only PROSE Managers can change roles.');
    error.statusCode = 403;
    throw error;
  }
  if (canManageWorkspace(requester, organization)) return;
  const requesterRank = roleRank(requester?.role, organization);
  const targetRank = roleRank(existing?.role, organization);
  if (targetRank >= requesterRank) {
    const error = new Error('You can only manage users below your role.');
    error.statusCode = 403;
    throw error;
  }
  if (statusChanged) {
    const canApprove = hasPermission(requester, organization, 'members.approve');
    const canDisable = hasPermission(requester, organization, 'members.disable');
    if (!canApprove && !canDisable) {
      const error = new Error('You cannot change access status.');
      error.statusCode = 403;
      throw error;
    }
  }
  if (accessChanged && !hasPermission(requester, organization, 'members.assignBelow')) {
    const error = new Error('You cannot edit per-user access overrides.');
    error.statusCode = 403;
    throw error;
  }
};

/* ── Management policy ─────────────────────────────────────────────── */

router.get('/management', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    res.json({
      managementPolicy: serializeManagementPolicy(organization.settings || {}),
      minimumAcceptedProblems: organization.minimumAcceptedProblems || 0,
      history: normalizeManagementHistory(organization.settings?.managementPolicyHistory),
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_MANAGEMENT_POLICY', 'Failed to load management policy.');
  }
});

router.patch('/management', authenticate, requireWorkspacePermission('workspace.managementPolicy'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const minimumAcceptedProblems =
      req.body?.minimumAcceptedProblems !== undefined
        ? req.body.minimumAcceptedProblems
        : req.body?.managementPolicy?.minimumAcceptedProblems;
    // Section-level merge: a save that only mentions statusRules must not
    // reset leaderboardPoints or tierRules to defaults (and vice versa).
    const stored = getOrganizationManagementPolicy(organization);
    const incoming = req.body?.managementPolicy || req.body || {};
    const merged = normalizeManagementPolicy({
      leaderboardPoints:
        incoming.leaderboardPoints !== undefined
          ? normalizeLeaderboardPoints(incoming.leaderboardPoints)
          : stored.leaderboardPoints,
      statusRules:
        incoming.statusRules !== undefined
          ? normalizeStatusRules(incoming.statusRules)
          : stored.statusRules,
      tierRules:
        incoming.tierRules !== undefined ? normalizeTierRules(incoming.tierRules) : stored.tierRules,
      season: incoming.season !== undefined ? normalizeSeason(incoming.season) : stored.season,
    });
    const updated = await writeManagementPolicy({
      organization,
      policy: merged,
      userId: req.userId,
      minimumAcceptedProblems,
    });
    res.json({
      organization: serializeOrganization(updated, { canManage: true }),
      managementPolicy: serializeManagementPolicy(updated.settings || {}),
      minimumAcceptedProblems: updated.minimumAcceptedProblems,
      history: normalizeManagementHistory(updated.settings?.managementPolicyHistory),
    });
  } catch (error) {
    console.error('Workspace management update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_MANAGEMENT_POLICY', 'Failed to update management policy.');
  }
});

router.post('/management/reset', authenticate, requireWorkspacePermission('workspace.managementPolicy'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const updated = await writeManagementPolicy({
      organization,
      policy: DEFAULT_MANAGEMENT_POLICY,
      userId: req.userId,
    });
    res.json({
      organization: serializeOrganization(updated, { canManage: true }),
      managementPolicy: serializeManagementPolicy(updated.settings || {}),
      history: normalizeManagementHistory(updated.settings?.managementPolicyHistory),
    });
  } catch (error) {
    console.error('Workspace management reset error:', error);
    sendError(res, 500, 'FAILED_TO_RESET_MANAGEMENT_POLICY', 'Failed to reset management policy.');
  }
});

router.post('/management/restore', authenticate, requireWorkspacePermission('workspace.managementPolicy'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const history = normalizeManagementHistory(organization.settings?.managementPolicyHistory);
    const entry = history.find((item) => item.id === req.body?.historyId);
    if (!entry) return sendError(res, 404, 'SAVED_POLICY_NOT_FOUND', 'Saved policy not found.');
    const updated = await writeManagementPolicy({
      organization,
      policy: entry.policy,
      userId: req.userId,
    });
    res.json({
      organization: serializeOrganization(updated, { canManage: true }),
      managementPolicy: serializeManagementPolicy(updated.settings || {}),
      history: normalizeManagementHistory(updated.settings?.managementPolicyHistory),
    });
  } catch (error) {
    console.error('Workspace management restore error:', error);
    sendError(res, 500, 'FAILED_TO_RESTORE_MANAGEMENT_POLICY', 'Failed to restore management policy.');
  }
});

/* ── Roles & permissions ───────────────────────────────────────────── */

router.get('/roles', authenticate, requireWorkspacePermission('roles.manage'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    res.json(rolePolicyPayload(organization));
  } catch (error) {
    console.error('Workspace role policy load error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_ROLES_AND_PERMISSIONS', 'Failed to load roles and permissions.');
  }
});

router.patch('/roles', authenticate, requireWorkspacePermission('roles.manage'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const updated = await writeRolePolicy({
      organization,
      rolePolicy: req.body?.rolePolicy || req.body || {},
      userId: req.userId,
    });
    res.json(rolePolicyPayload(updated));
  } catch (error) {
    console.error('Workspace role policy update error:', error);
    sendError(
      res,
      error.statusCode || 500,
      'ROLE_POLICY_UPDATE_FAILED',
      error.message || 'Failed to update roles and permissions.'
    );
  }
});

router.post('/roles/restore', authenticate, requireWorkspacePermission('roles.manage'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const history = normalizeRolePolicyHistory(organization.settings?.rolePolicyHistory);
    const entry = history.find((item) => item.id === req.body?.historyId);
    if (!entry) return sendError(res, 404, 'SAVED_ROLE_POLICY_NOT_FOUND', 'Saved role policy not found.');
    const updated = await writeRolePolicy({
      organization,
      rolePolicy: entry.rolePolicy,
      userId: req.userId,
    });
    res.json(rolePolicyPayload(updated));
  } catch (error) {
    console.error('Workspace role policy restore error:', error);
    sendError(
      res,
      error.statusCode || 500,
      'ROLE_POLICY_RESTORE_FAILED',
      error.message || 'Failed to restore roles and permissions.'
    );
  }
});

/* ── Team code ─────────────────────────────────────────────────────── */

router.get('/code', authenticate, requireWorkspacePermission('workspace.teamCode'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    res.json({ tournamentCode: readTournamentCodeFromSettings(organization) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_TEAM_CODE', 'Failed to load team code.');
  }
});

router.post('/code/rotate', authenticate, requireWorkspacePermission('workspace.teamCode'), async (req, res) => {
  try {
    const { tournamentCode } = req.body;
    const organization = await getCurrentOrganization(prisma, req.userId);
    const nextCodeHash = await availableTournamentCodeHash(prisma, tournamentCode, {
      excludeOrganizationId: organization.id,
    });
    const updated = await prisma.organization.update({
      where: { id: organization.id },
      data: {
        tournamentCodeHash: nextCodeHash,
        inviteCode: null,
        settings: settingsWithTournamentCode(organization.settings || {}, tournamentCode),
      },
      include: { themeSettings: true },
    });
    res.json({
      ok: true,
      tournamentCode: readTournamentCodeFromSettings(updated),
      organization: serializeOrganization(updated, { canManage: true }),
    });
  } catch (error) {
    if (sendTournamentCodeError(res, error)) return;
    console.error('Team code rotate error:', error);
    sendError(res, 500, 'FAILED_TO_ROTATE_TEAM_CODE', 'Failed to rotate team code.');
  }
});

/* ── Join links ────────────────────────────────────────────────────── */

router.get('/join-link', authenticate, requireWorkspacePermission('members.invite'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    res.set('Cache-Control', 'private, no-store');
    res.json({
      token: mintJoinLinkToken(organization),
      expiresAt: joinLinkExpiresAt(),
      ttlDays: JOIN_LINK_TTL_DAYS,
    });
  } catch (error) {
    console.error('Join link load error:', error);
    sendError(res, 500, 'FAILED_TO_CREATE_JOIN_LINK', 'Failed to create a join link.');
  }
});

router.post('/join-link/rotate', authenticate, requireWorkspacePermission('members.invite'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return sendError(res, 404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
    const updated = await prisma.organization.update({
      where: { id: organization.id },
      data: { settings: settingsWithRotatedJoinLink(organization.settings || {}) },
      include: { themeSettings: true },
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({
      ok: true,
      token: mintJoinLinkToken(updated),
      expiresAt: joinLinkExpiresAt(),
      ttlDays: JOIN_LINK_TTL_DAYS,
      organization: serializeOrganization(updated, { canManage: true }),
    });
  } catch (error) {
    console.error('Join link rotate error:', error);
    sendError(res, 500, 'FAILED_TO_ROTATE_JOIN_LINK', 'Failed to create a new join link.');
  }
});

/* ── Members ───────────────────────────────────────────────────────── */

router.post('/managers', authenticate, requireWorkspacePermission('workspace.managers'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const emails = [
      ...new Set(
        (Array.isArray(req.body.emails) ? req.body.emails : [req.body.email])
          .map((email) => String(email || '').trim().toLowerCase())
          .filter(Boolean)
      ),
    ];
    if (emails.length === 0)
      return sendError(
        res,
        400,
        'AT_LEAST_ONE_MANAGER_EMAIL_IS_REQUIRED',
        'At least one manager email is required.'
      );
    const results = [];
    for (const email of emails) {
      const user = await prisma.user.findFirst({
        where: { OR: [{ emailHash: emailIndex(email) }, { email }] },
      });
      if (!user) {
        results.push({ email, status: 'missing_account' });
        continue;
      }
      const existingMembership = await prisma.organizationMembership.findUnique({
        where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
      });
      if (existingMembership?.status !== 'approved') {
        await assertPlanAllows(prisma, organization, 'members');
      }
      await prisma.organizationMembership.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
        update: {
          role: 'prose_manager',
          status: 'approved',
          manualOverride: true,
          approvedAt: new Date(),
          approvedById: req.userId,
        },
        create: {
          userId: user.id,
          organizationId: organization.id,
          role: 'prose_manager',
          status: 'approved',
          manualOverride: true,
          approvedAt: new Date(),
          approvedById: req.userId,
        },
      });
      results.push({ email, status: 'assigned' });
    }
    res.json({ results });
  } catch (error) {
    console.error('Manager assign error:', error);
    sendError(res, 500, 'FAILED_TO_ASSIGN_PROSE_MANAGERS', 'Failed to assign PROSE Managers.');
  }
});

// Minimal approved-member directory for in-app pickers (problem transfer,
// erase reassignment). Names only — no emails, roles stay server-side.
router.get('/roster', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const memberships = await prisma.organizationMembership.findMany({
      where: { organizationId: organization.id, status: 'approved' },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            disabled: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json(
      memberships
        .filter((m) => m.user && !m.user.disabled)
        .map((m) => {
          const first = readEncrypted(m.user, 'firstName', 'firstNameCiphertext', m.user.firstName || '');
          const last = readEncrypted(m.user, 'lastName', 'lastNameCiphertext', m.user.lastName || '');
          const name = `${first} ${last}`.trim();
          return {
            userId: m.user.id,
            name: name || 'Member',
            initials: m.user.initials || null,
          };
        })
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_ROSTER', 'Failed to load members.');
  }
});

router.get('/members', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const members = await prisma.organizationMembership.findMany({
      where: { organizationId: organization.id },
      include: { user: true },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    // Erased accounts are tombstones, not teammates: see GET /api/admin/users.
    res.json(
      members
        .filter(
          (member) =>
            isActiveAccount(member.user) &&
            !isErasedEmail(serializeUser(member.user)?.email)
        )
        .map((member) => serializeMember(member, organization))
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_MEMBERS', 'Failed to load members.');
  }
});

router.patch('/members/:id', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const requester = await currentMembership(req.userId, organization.id);
    const existing = await prisma.organizationMembership.findUnique({
      where: { id: req.params.id },
      include: { user: true },
    });
    if (!existing || existing.organizationId !== organization.id) {
      return sendError(res, 404, 'MEMBER_NOT_FOUND', 'Member not found.');
    }
    const data = {};
    const validRoles = new Set(getOrganizationRolePolicy(organization).roles.map((role) => role.id));
    const requestedRole =
      req.body.role !== undefined
        ? req.body.role === 'member'
          ? 'contributor'
          : String(req.body.role)
        : existing.role;
    if (req.body.status !== undefined) {
      data.status = ['pending', 'approved', 'disabled'].includes(req.body.status)
        ? req.body.status
        : existing.status;
      if (data.status === 'approved' && existing.status !== 'approved') {
        await assertPlanAllows(prisma, organization, 'members');
        data.approvedAt = new Date();
        data.approvedById = req.userId;
      }
    }
    if (req.body.role !== undefined) {
      if (!validRoles.has(requestedRole)) {
        return sendError(res, 400, 'UNKNOWN_ROLE', 'Unknown role.');
      }
      data.role = requestedRole;
    }
    if (req.body.pageAccess !== undefined)
      data.pageAccess = { ...DEFAULT_PAGE_ACCESS, ...(req.body.pageAccess || {}) };
    if (req.body.manualOverride !== undefined) data.manualOverride = !!req.body.manualOverride;
    if (req.body.acceptedProblemCount !== undefined) {
      data.acceptedProblemCount = Math.max(0, parseInt(req.body.acceptedProblemCount) || 0);
    }
    // Newcomer tiers: fresh approvals land in Newbie when the workspace runs
    // tier rules — unless a role was assigned explicitly. Mirrors the admin
    // approval path; direct adds keep their assigned role.
    if (
      data.status === 'approved' &&
      existing.status !== 'approved' &&
      req.body.role === undefined &&
      !existing.manualOverride &&
      (existing.role === 'contributor' || existing.role === 'member') &&
      getOrganizationManagementPolicy(organization)?.tierRules?.enabled
    ) {
      data.role = 'newbie';
    }
    ensureMemberMutationAllowed({
      requester,
      existing,
      organization,
      statusChanged: data.status !== undefined && data.status !== existing.status,
      roleChanged: data.role !== undefined && data.role !== existing.role,
      accessChanged: req.body.pageAccess !== undefined || req.body.manualOverride !== undefined,
    });
    await ensureLastManagerSafe(existing, data);
    if (
      (data.role !== undefined && data.role !== existing.role) ||
      (data.status === 'approved' && existing.status !== 'approved') ||
      req.body.pageAccess !== undefined ||
      req.body.manualOverride !== undefined
    ) {
      data.onboardingComplete = false;
    }
    const updated = await prisma.organizationMembership.update({
      where: { id: existing.id },
      data,
      include: { user: true },
    });
    // Workspace rights come from this workspace's membership, not from the
    // global User.isAdmin flag. Do not write that flag from a workspace edit.
    res.json(serializeMember(updated, organization));
  } catch (error) {
    console.error('Member update error:', error);
    const status = error.statusCode || 500;
    // Never leak Prisma transaction internals to the UI (a pasted
    // "Transaction already closed" error is what this used to show).
    const message =
      status >= 500
        ? 'Failed to update member.'
        : /transaction.*closed|expired transaction|P2028/i.test(error?.message || '')
          ? 'Saving took too long — try again in a moment.'
          : error.message || 'Failed to update member.';
    sendError(
      res,
      status,
      'MEMBER_UPDATE_FAILED',
      message
    );
  }
});

/* ── New-workspace invitations ────────────────────────────────────── */

router.post('/invites', authenticate, requireWorkspacePermission('members.invite'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const createdAt = organization?.createdAt ? new Date(organization.createdAt).getTime() : NaN;
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > WORKSPACE_INVITE_WINDOW_MS) {
      return sendError(
        res,
        403,
        'INVITE_WINDOW_CLOSED',
        'Team invitations are available during the first 30 days of a new workspace.'
      );
    }

    const emails = normalizeInviteEmails(req.body?.emails ?? req.body?.email);
    if (!emails.length) {
      return sendError(res, 400, 'INVITE_EMAILS_REQUIRED', 'Add at least one email address.');
    }
    if (emails.length > WORKSPACE_INVITE_EMAIL_LIMIT) {
      return sendError(res, 400, 'TOO_MANY_INVITES', 'Invite at most 25 people at a time.');
    }

    const role = String(req.body?.role || 'contributor').trim().toLowerCase();
    const allowedRoles = getOrganizationRolePolicy(organization).roles.map((entry) => entry.id);
    if (!allowedRoles.includes(role) || role === 'prose_manager' || role === 'owner') {
      return sendError(res, 400, 'INVITE_ROLE_NOT_ALLOWED', 'Choose a role this workspace can invite.');
    }

    const results = [];
    for (const email of emails) {
      if (!isInviteEmail(email)) {
        results.push({ email, status: 'invalid_email' });
        continue;
      }

      const user = await prisma.user.findFirst({
        where: { OR: [{ emailHash: emailIndex(email) }, { email }] },
        select: { id: true },
      });
      if (user) {
        const membership = await prisma.organizationMembership.findUnique({
          where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
          select: { status: true },
        });
        if (membership?.status === 'approved') {
          results.push({ email, status: 'already_member' });
          continue;
        }
      }

      const pending = await prisma.workspaceInvite.findFirst({
        where: {
          organizationId: organization.id,
          emailHash: emailIndex(email),
          acceptedAt: null,
          revokedAt: null,
        },
        orderBy: { createdAt: 'desc' },
      });
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashWorkspaceInviteToken(token);
      const expiresAt = new Date(Date.now() + WORKSPACE_INVITE_TTL_MS);

      if (pending) {
        await prisma.workspaceInvite.update({
          where: { id: pending.id },
          data: {
            role,
            tokenHash,
            invitedById: req.userId,
            expiresAt,
            acceptedAt: null,
            acceptedById: null,
          },
        });
        results.push({
          email,
          status: 'already_invited',
          inviteId: pending.id,
          acceptPath: workspaceInviteAcceptPath(token),
          expiresAt,
        });
        continue;
      }

      const created = await prisma.workspaceInvite.create({
        data: {
          organizationId: organization.id,
          email,
          emailHash: emailIndex(email),
          role,
          tokenHash,
          invitedById: req.userId,
          expiresAt,
        },
      });
      results.push({
        email,
        status: 'invited',
        inviteId: created.id,
        acceptPath: workspaceInviteAcceptPath(token),
        expiresAt,
      });
    }

    return res.json({ results, emailSent: false });
  } catch (error) {
    console.error('POST /workspace/invites error:', error);
    return sendError(res, 500, 'FAILED_TO_CREATE_INVITES', 'Could not create the invitations.');
  }
});

router.get('/invites', authenticate, requireWorkspacePermission('members.invite'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const invites = await prisma.workspaceInvite.findMany({
      where: { organizationId: organization.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const now = Date.now();
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      emailSent: false,
      invites: invites.map((invite) => ({
        id: invite.id,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt,
        acceptedAt: invite.acceptedAt,
        revokedAt: invite.revokedAt,
        status: invite.acceptedAt
          ? 'accepted'
          : invite.revokedAt
            ? 'revoked'
            : new Date(invite.expiresAt).getTime() <= now
              ? 'expired'
              : 'pending',
      })),
    });
  } catch (error) {
    console.error('GET /workspace/invites error:', error);
    return sendError(res, 500, 'FAILED_TO_LOAD_INVITES', 'Could not load the invitations.');
  }
});

router.delete('/invites/:id', authenticate, requireWorkspacePermission('members.invite'), async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const revoked = await prisma.workspaceInvite.updateMany({
      where: {
        id: req.params.id,
        organizationId: organization.id,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) {
      return sendError(res, 404, 'INVITE_NOT_FOUND', 'That pending invitation was not found.');
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error('DELETE /workspace/invites/:id error:', error);
    return sendError(res, 500, 'FAILED_TO_REVOKE_INVITE', 'Could not revoke the invitation.');
  }
});

router.post('/invites/accept', authenticate, async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    if (!token) return sendError(res, 400, 'INVITE_TOKEN_REQUIRED', 'This invitation link is incomplete.');

    const invite = await prisma.workspaceInvite.findFirst({
      where: { tokenHash: hashWorkspaceInviteToken(token) },
      include: { organization: true },
    });
    if (!invite) return sendError(res, 404, 'INVITE_NOT_FOUND', 'This invitation does not exist.');
    if (invite.acceptedAt) return sendError(res, 409, 'INVITE_ALREADY_USED', 'This invitation was already used.');
    if (invite.revokedAt) return sendError(res, 410, 'INVITE_REVOKED', 'This invitation was revoked.');
    if (new Date(invite.expiresAt).getTime() <= Date.now()) {
      return sendError(res, 410, 'INVITE_EXPIRED', 'This invitation has expired.');
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, email: true, emailCiphertext: true },
    });
    if (!user) return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'Sign in again to accept this invitation.');
    const userEmail = normalizeEmail(readEncrypted(user, 'email', 'emailCiphertext', user.email || ''));
    if (emailIndex(userEmail) !== invite.emailHash) {
      return sendError(res, 403, 'INVITE_EMAIL_MISMATCH', 'Sign in with the email that was invited.');
    }

    const existing = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: req.userId, organizationId: invite.organizationId } },
      select: { status: true },
    });
    if (existing?.status === 'approved') {
      return sendError(res, 409, 'ALREADY_A_MEMBER', 'You are already a member of this workspace.');
    }

    await assertPlanAllows(prisma, invite.organization, 'members');
    const acceptedAt = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.workspaceInvite.updateMany({
        where: {
          id: invite.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: acceptedAt },
        },
        data: { acceptedAt, acceptedById: req.userId },
      });
      if (claimed.count !== 1) return { conflict: true };
      const membership = await tx.organizationMembership.upsert({
        where: { userId_organizationId: { userId: req.userId, organizationId: invite.organizationId } },
        update: {
          role: invite.role,
          status: 'approved',
          approvedAt: acceptedAt,
          approvedById: invite.invitedById,
          onboardingComplete: false,
        },
        create: {
          userId: req.userId,
          organizationId: invite.organizationId,
          role: invite.role,
          status: 'approved',
          approvedAt: acceptedAt,
          approvedById: invite.invitedById,
          onboardingComplete: false,
        },
      });
      await tx.user.update({
        where: { id: req.userId },
        data: { activeOrganizationId: invite.organizationId },
      });
      return { membership };
    });

    if (result.conflict) {
      return sendError(res, 409, 'INVITE_ALREADY_USED', 'This invitation was already used.');
    }
    return res.json({ ok: true, organizationId: invite.organizationId, role: invite.role });
  } catch (error) {
    console.error('POST /workspace/invites/accept error:', error);
    return sendError(res, 500, 'FAILED_TO_ACCEPT_INVITE', 'Could not accept the invitation.');
  }
});

/* ── Deletion lifecycle ────────────────────────────────────────────── */

router.post('/deletion/approve', authenticate, requireWorkspacePermission('workspace.deletion'), async (req, res) => {
  try {
    const organization = await archiveExpiredDeletion(
      prisma,
      await getCurrentOrganization(prisma, req.userId),
      { themeSettings: true }
    );
    if (organization.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 400, 'THIS_WORKSPACE_IS_ALREADY_DELETED', 'This workspace is already deleted.');
    }
    if (organization.deletionStatus !== DELETION_STATUS.REQUESTED) {
      return sendError(
        res,
        400,
        'DELETION_HAS_NOT_BEEN_REQUESTED_BY_THE_PROSE_OWNER',
        'Deletion has not been requested by the PROSE owner.'
      );
    }
    const until = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const updated = await prisma.organization.update({
      where: { id: organization.id },
      data: {
        deletionStatus: DELETION_STATUS.PENDING,
        deletionApprovedAt: new Date(),
        deletionApprovedById: req.userId,
        deletionReversibleUntil: until,
      },
      include: { themeSettings: true },
    });
    res.json(serializeOrganization(updated, { canManage: true }));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_APPROVE_DELETION', 'Failed to approve deletion.');
  }
});

router.post('/deletion/cancel', authenticate, requireWorkspacePermission('workspace.deletion'), async (req, res) => {
  try {
    const organization = await archiveExpiredDeletion(
      prisma,
      await getCurrentOrganization(prisma, req.userId),
      { themeSettings: true }
    );
    if (organization.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 400, 'THIS_WORKSPACE_IS_ALREADY_DELETED', 'This workspace is already deleted.');
    }
    const updated = await prisma.organization.update({
      where: { id: organization.id },
      data: {
        deletionStatus: DELETION_STATUS.ACTIVE,
        deletionRequestedAt: null,
        deletionRequestedById: null,
        deletionApprovedAt: null,
        deletionApprovedById: null,
        deletionReversibleUntil: null,
      },
      include: { themeSettings: true },
    });
    res.json(serializeOrganization(updated, { canManage: true }));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CANCEL_DELETION', 'Failed to cancel deletion.');
  }
});

export default router;
