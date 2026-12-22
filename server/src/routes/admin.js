import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate, clearBridgeFailure, requireAdmin, requireManager } from '../middleware/auth.js';
import { GUEST_EMAIL } from '../config/env.js';
import {
  DEFAULT_PAGE_ACCESS,
  canManageWorkspace,
  getCurrentOrganization,
  getOrganizationRolePolicy,
  hasPermission,
  isProseManagerMembership,
  roleRank,
  serializeMembership,
  serializeOrganization,
} from '../lib/organization.js';
import { assertPlanAllows } from '../lib/billing.js';
import { getOrganizationManagementPolicy } from '../lib/managementPolicy.js';
import { isActiveAccount, serializeTournament, serializeUser, tournamentSecureData } from '../lib/secureRecords.js';
import { assertCanEraseAccount, eraseUserAccount } from '../lib/accountErasure.js';
import { isErasedEmail, isOwnerEmail } from '../lib/security.js';
import { ensureSupabaseIdentity } from '../lib/supabase.js';
import { regenerateProblemDisplayIds } from '../lib/problemIds.js';
import { scoutAuditResetFields } from '../lib/scoutProblemAudit.js';
import { executeTwoPassEloBackfill } from '../lib/backfillEloEngine.js';
import {
  RESET_TOKEN_TTL_MS,
  buildResetUrl,
  createRawResetToken,
  hashResetToken,
  requestIp,
  requestSessionHash,
  writeSecurityAudit,
} from '../lib/passwordResets.js';

const router = express.Router();

const approvedManagerCount = (organizationId) =>
  prisma.organizationMembership.count({
    where: { organizationId, role: { in: ['prose_manager', 'admin', 'owner'] }, status: 'approved' },
  });


const ensureLastManagerSafe = async (existing, data = {}) => {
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

const USER_SELECT = {
  id: true,
  email: true,
  emailCiphertext: true,
  emailHash: true,
  firstName: true,
  firstNameCiphertext: true,
  lastName: true,
  lastNameCiphertext: true,
  initials: true,
  mathExp: true,
  mathExpCiphertext: true,
  isAdmin: true,
  disabled: true,
  accountDeletionStatus: true,
  pageAccess: true,
  createdAt: true,
  _count: { select: { problems: true, feedbacks: true } },
};

// ── GET /api/admin/users ─────────────────────────────────────
router.get('/users', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const memberships = await prisma.organizationMembership.findMany({
      where: { organizationId: organization.id },
      include: { user: { select: USER_SELECT } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    res.json(
      // A deleted account keeps its User row (authored work still resolves to
      // it) but is nobody: it cannot sign in, every action on it refuses, and
      // its membership is supposed to be gone with it. If a membership does
      // survive an erasure — an older deletion, or a cleanup that could not
      // complete — the tombstone must not be listed as a teammate the manager
      // cannot remove. Roster listing is the second half of that guarantee;
      // purge-erased-memberships removes the row.
      memberships
        .filter(
          (membership) =>
            isActiveAccount(membership.user) &&
            !isErasedEmail(serializeUser(membership.user)?.email)
        )
        .map((membership) => ({
          ...serializeUser(membership.user),
          membership: serializeMembership(membership, organization),
          role: membership.role,
          status: membership.status,
          disabled: membership.status === 'disabled' || !!membership.user.disabled,
          pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(membership.pageAccess || {}) },
          manualOverride: membership.manualOverride,
          acceptedProblemCount: membership.acceptedProblemCount,
        }))
    );
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_FETCH_USERS', 'Failed to fetch users');
  }
});

// ════════════════════════════════════════════════════════════
// TOURNAMENTS (organizer event directory)
// ════════════════════════════════════════════════════════════

// V2 organizes day-to-day work through Exams, but historical organizers and
// the archived admin surface still read their event directory here. Keep the
// contract real and org-scoped rather than returning an empty placeholder.
router.get('/tournaments', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const tournaments = await prisma.tournament.findMany({
      where: { organizationId: organization.id },
      orderBy: { name: 'asc' },
      include: { rounds: { orderBy: { name: 'asc' } } },
    });
    res.json(tournaments.map(serializeTournament));
  } catch (err) {
    console.error('Fetch events error:', err);
    sendError(res, 500, 'FAILED_TO_FETCH_EVENTS', 'Failed to fetch events');
  }
});

router.post('/tournaments', authenticate, requireAdmin, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return sendError(res, 400, 'EVENT_NAME_IS_REQUIRED', 'Event name is required.');
    const organization = await getCurrentOrganization(prisma, req.userId);
    const tournament = await prisma.tournament.create({
      data: {
        ...tournamentSecureData({ name, description: req.body?.description?.trim() || null }),
        organizationId: organization.id,
      },
      include: { rounds: true },
    });
    res.json(serializeTournament(tournament));
  } catch (err) {
    console.error('Create event error:', err);
    sendError(res, 500, 'FAILED_TO_CREATE_EVENT', 'Failed to create event');
  }
});

// ── GET /api/admin/users/:id ────────────────────────────────
router.get('/users/:id', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: USER_SELECT } },
    });
    if (!membership) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
    res.json({
      ...serializeUser(membership.user),
      membership: serializeMembership(membership, organization),
      role: membership.role,
      status: membership.status,
      disabled: membership.status === 'disabled' || !!membership.user.disabled,
      pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(membership.pageAccess || {}) },
      manualOverride: membership.manualOverride,
      acceptedProblemCount: membership.acceptedProblemCount,
    });
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_FETCH_USER', 'Failed to fetch user');
  }
});

// ── PATCH /api/admin/users/:id ──────────────────────────────
router.patch('/users/:id', authenticate, requireAdmin, async (req, res) => {
  try {
    const {
      disabled,
      pageAccess,
      role,
      status,
      manualOverride,
      acceptedProblemCount,
      badge,
      badgeColor,
      initials,
    } = req.body;
    const organization = await getCurrentOrganization(prisma, req.userId);
    const requester = await prisma.organizationMembership.findFirst({
      where: { userId: req.userId, organizationId: organization.id },
    });
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: USER_SELECT } },
    });
    if (!membership) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');

    const data = {};
    let nextDisabled;
    const validRoles = new Set(
      getOrganizationRolePolicy(organization).roles.map((roleOption) => roleOption.id)
    );
    const requestedRole =
      role !== undefined ? (role === 'member' ? 'contributor' : String(role)) : membership.role;
    if (pageAccess !== undefined) data.pageAccess = { ...DEFAULT_PAGE_ACCESS, ...(pageAccess || {}) };
    if (role !== undefined) {
      if (!validRoles.has(requestedRole)) {
        return sendError(res, 400, 'UNKNOWN_ROLE', 'Unknown role.');
      }
      data.role = requestedRole;
      // A hand-assigned role is a manager override: it exempts the member
      // from newcomer-tier auto-conversion unless explicitly cleared.
      if (manualOverride === undefined) data.manualOverride = true;
    }
    if (disabled !== undefined) {
      data.status = disabled ? 'disabled' : 'approved';
      nextDisabled = Boolean(disabled);
      if (!disabled) {
        data.approvedAt = membership.approvedAt || new Date();
        data.approvedById = req.userId;
      }
    }
    if (status !== undefined) {
      data.status = ['pending', 'approved', 'disabled'].includes(status) ? status : membership.status;
      if (data.status === 'approved' && membership.status !== 'approved') {
        // Check member limit before approving
        await assertPlanAllows(prisma, organization, 'members');
        data.approvedAt = new Date();
        data.approvedById = req.userId;
        nextDisabled = false;
        // Newcomer tiers: fresh approvals land in Newbie when the workspace
        // runs tier rules — unless the approver assigned a role explicitly or
        // the member was already hand-placed above the join default.
        if (
          role === undefined &&
          !membership.manualOverride &&
          (membership.role === 'contributor' || membership.role === 'member') &&
          getOrganizationManagementPolicy(organization)?.tierRules?.enabled
        ) {
          data.role = 'newbie';
        }
      } else if (data.status === 'disabled') {
        nextDisabled = true;
      }
    }
    if (manualOverride !== undefined) data.manualOverride = !!manualOverride;
    if (acceptedProblemCount !== undefined)
      data.acceptedProblemCount = Math.max(0, parseInt(acceptedProblemCount) || 0);
    // W: commemorative badge + username color (admins/managers only).
    if (badge !== undefined) data.badge = String(badge).trim().slice(0, 40) || null;
    if (badgeColor !== undefined)
      data.badgeColor = /^#[0-9a-fA-F]{3,8}$/.test(String(badgeColor).trim())
        ? String(badgeColor).trim()
        : null;
    ensureMemberMutationAllowed({
      requester,
      existing: membership,
      organization,
      statusChanged: data.status !== undefined && data.status !== membership.status,
      roleChanged: data.role !== undefined && data.role !== membership.role,
      accessChanged: pageAccess !== undefined || manualOverride !== undefined,
    });
    await ensureLastManagerSafe(membership, data);
    if (
      (data.role !== undefined && data.role !== membership.role) ||
      (data.status === 'approved' && membership.status !== 'approved') ||
      pageAccess !== undefined ||
      manualOverride !== undefined
    ) {
      data.onboardingComplete = false;
    }

    // Author codes live on User; RLS only allows self-update, so managers
    // must write through the privileged client after route-level authz.
    let nextInitials = membership.user?.initials || null;
    let initialsCollisionWarning = null;
    if (initials !== undefined) {
      const clean = String(initials || '')
        .trim()
        .toUpperCase()
        .slice(0, 4);
      if (clean.length < 1) {
        return sendError(res, 400, 'INVALID_INITIALS', 'Author code must be 1 to 4 characters.');
      }
      nextInitials = clean;

      // Check if another member in this workspace shares the same author code
      const duplicateMember = await prisma.user.findFirst({
        where: {
          initials: clean,
          id: { not: req.params.id },
          organizationMemberships: {
            some: { organizationId: organization.id, status: 'approved' },
          },
        },
        select: { id: true, firstName: true, lastName: true },
      });
      if (duplicateMember) {
        const otherName = `${duplicateMember.firstName || ''} ${duplicateMember.lastName || ''}`.trim() || 'another member';
        initialsCollisionWarning = `Note: Author code "${clean}" is also assigned to ${otherName}.`;
      }

      await privilegedDb.user.update({
        where: { id: req.params.id },
        data: { initials: clean },
      });

      // Rekey problem display IDs so problems by this author reflect the updated initials
      await regenerateProblemDisplayIds(prisma, { organization }).catch((e) =>
        console.warn('regenerateProblemDisplayIds after initials update failed:', e?.message || e)
      );
    }

    // All rank/permission/last-manager and input validation has succeeded.
    // Never commit a privileged disable while a later check can reject it.
    if (nextDisabled !== undefined) {
      await privilegedDb.user.update({
        where: { id: req.params.id },
        data: { disabled: nextDisabled, ...(nextDisabled ? { sessionVersion: { increment: 1 } } : {}) },
      });
    }
    const updatedMembership = await prisma.organizationMembership.update({
      where: { id: membership.id },
      data,
      include: { user: { select: USER_SELECT } },
    });
    const userPayload = {
      ...serializeUser(updatedMembership.user),
      initials: nextInitials || updatedMembership.user?.initials,
      initialsCollisionWarning,
    };
    res.json({
      ...userPayload,
      membership: serializeMembership(updatedMembership, organization),
      role: updatedMembership.role,
      status: updatedMembership.status,
      disabled: updatedMembership.status === 'disabled' || !!updatedMembership.user.disabled,
      pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(updatedMembership.pageAccess || {}) },
      manualOverride: updatedMembership.manualOverride,
      acceptedProblemCount: updatedMembership.acceptedProblemCount,
      badge: updatedMembership.badge,
      badgeColor: updatedMembership.badgeColor,
    });
  } catch (err) {
    console.error(err);
    sendError(res, err.statusCode || 500, 'USER_UPDATE_FAILED', err.message || 'Failed to update user');
  }
});

// ── DELETE /api/admin/users/:id ─────────────────────────────
// Removes access to this workspace only. It never deletes the global account.
router.delete('/users/:id', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: { activeOrganizationId: true } } },
    });
    if (!membership) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
    const requester = await prisma.organizationMembership.findFirst({
      where: { userId: req.userId, organizationId: organization.id },
    });
    ensureMemberMutationAllowed({
      requester,
      existing: membership,
      organization,
      statusChanged: true,
      roleChanged: false,
      accessChanged: false,
    });
    await ensureLastManagerSafe(membership, { status: 'disabled' });

    await prisma.organizationMembership.delete({ where: { id: membership.id } });
    if (membership.user?.activeOrganizationId === organization.id) {
      await prisma.user.update({
        where: { id: req.params.id },
        data: { activeOrganizationId: null },
      });
    }
    res.json({ message: 'Team access removed.' });
  } catch (err) {
    console.error(err);
    sendError(
      res,
      err.statusCode || 500,
      'TEAM_ACCESS_REMOVE_FAILED',
      err.message || 'Failed to remove team access'
    );
  }
});

// ── DELETE /api/admin/users/:id/account ─────────────────────
// Permanently erases the ACCOUNT (not just workspace access): Supabase auth
// identity deleted, email/name/avatar/password destroyed, memberships and
// personal rows cleared. Authored problems, exams, posts, comments and revision
// history stay in the workspace attributed to a "Deleted user" tombstone, so the
// team never loses work and no required relation blocks the delete.
//
// Policy: PROSE Managers may erase contributors and below, never themselves, the
// last approved manager, the workspace owner, or a peer manager (owner-only).
router.delete('/users/:id/account', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const requester = await prisma.organizationMembership.findFirst({
      where: { userId: req.userId, organizationId: organization.id },
      include: { user: { select: { email: true, emailCiphertext: true } } },
    });
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: { id: true, email: true, emailCiphertext: true } } },
    });
    if (!membership) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');

    const targetUser = membership.user;
    try {
      assertCanEraseAccount({
        requester: {
          userId: req.userId,
          role: requester?.role,
          status: requester?.status,
          user: requester?.user,
        },
        requesterIsPlatformOwner: isOwnerEmail(serializeUser(requester?.user)?.email),
        target: {
          userId: req.params.id,
          role: membership.role,
          status: membership.status,
          isErased: isErasedEmail(serializeUser(targetUser)?.email),
        },
        targetIsWorkspaceOwner: organization.settings?.creatorUserId === req.params.id,
        organization,
        isProseManager: isProseManagerMembership,
        approvedManagerCount: await approvedManagerCount(organization.id),
      });
    } catch (err) {
      return sendError(res, err.statusCode || 403, err.code || 'ACCOUNT_DELETE_FORBIDDEN', err.message);
    }

    // Content disposition for the departing member's problems in THIS
    // workspace: keep (tombstoned to Deleted user, the default), transfer to
    // one approved member, or delete the questions outright.
    const disposition = String(req.body?.contentDisposition || 'keep').toLowerCase();
    if (!['keep', 'transfer', 'delete'].includes(disposition)) {
      return sendError(res, 400, 'UNKNOWN_DISPOSITION', 'Choose keep, transfer, or delete for their problems.');
    }
    let contentSummary = '';
    if (disposition === 'transfer') {
      const toUserId = String(req.body?.transferToUserId || '');
      if (!toUserId || toUserId === req.params.id) {
        return sendError(res, 400, 'RECIPIENT_REQUIRED', 'Choose an approved member to receive these problems.');
      }
      const recipient = await prisma.organizationMembership.findFirst({
        where: { userId: toUserId, organizationId: organization.id, status: 'approved' },
        include: { user: { select: { id: true, disabled: true } } },
      });
      if (!recipient || !recipient.user || recipient.user.disabled) {
        return sendError(res, 400, 'RECIPIENT_NOT_A_MEMBER', 'The recipient must be an approved member of this workspace.');
      }
      const moved = await privilegedDb.problem.updateMany({
        where: { authorId: req.params.id, organizationId: organization.id },
        data: {
          authorId: recipient.user.id,
          lastEditedById: req.userId,
          lastEditedAt: new Date(),
          ...scoutAuditResetFields(),
        },
      });
      contentSummary = `${moved.count} problem${moved.count === 1 ? '' : 's'} transferred. `;
    } else if (disposition === 'delete') {
      const owned = await privilegedDb.problem.findMany({
        where: { authorId: req.params.id, organizationId: organization.id },
        select: {
          id: true,
          stage: true,
          archiveStatus: true,
          officialPlacements: { select: { id: true } },
          examProblemAssignments: {
            select: {
              id: true,
              pinnedRevisionId: true,
              pinnedContent: true,
              pinnedVersion: true,
              exam: { select: { lifecycle: true, publishedAt: true } },
            },
          },
        },
      });
      // Published work is protected: problems placed in exams (or frozen as
      // Hall of Fame) survive account deletion. Removing them takes them out
      // of the published record — that requires unpublishing the exam plus a
      // deliberate per-problem delete, never a bulk side effect. A slot in a
      // published exam or a slot carrying a pinned/frozen snapshot also counts.
      const isPublished = (p) => {
        if (
          (p.officialPlacements || []).length > 0 ||
          p.stage === 'Published' ||
          p.stage === 'Hall of Fame' ||
          p.archiveStatus === 'Published' ||
          p.archiveStatus === 'Hall of Fame' ||
          p.archiveStatus === 'Officially used'
        ) {
          return true;
        }
        return (p.examProblemAssignments || []).some((slot) => {
          const exam = slot.exam || {};
          return (
            exam.lifecycle === 'Published' ||
            Boolean(exam.publishedAt) ||
            slot.pinnedRevisionId != null ||
            slot.pinnedContent != null ||
            slot.pinnedVersion != null
          );
        });
      };
      const protectedProblems = owned.filter(isPublished);
      const problemIds = owned.filter((p) => !isPublished(p)).map((p) => p.id);
      if (problemIds.length > 0) {
        await privilegedDb.$transaction(async (tx) => {
          // Free only draft/unfrozen exam slots: published and frozen slots were
          // excluded above. Feedbacks, comments, revisions, placements, and
          // notifications cascade off Problem; mentions null out.
          await tx.examProblem.deleteMany({ where: { problemId: { in: problemIds } } });
          await tx.problem.deleteMany({ where: { id: { in: problemIds } } });
        });
      }
      contentSummary =
        `${problemIds.length} problem${problemIds.length === 1 ? '' : 's'} deleted with their feedback. ` +
        (protectedProblems.length > 0
          ? `${protectedProblems.length} published problem${protectedProblems.length === 1 ? '' : 's'} kept — remove from the published exam and delete manually. `
          : '');
    }

    const result = await eraseUserAccount(privilegedDb, {
      userId: req.params.id,
      organizationId: organization.id,
      actorUserId: req.userId,
      ipAddress: requestIp(req),
    });
    res.json({
      message:
        contentSummary +
        (result.supabaseIdentityDeleted
          ? 'Account permanently deleted. Remaining authored work stays in the workspace as “Deleted user”.'
          : 'Account data erased, but the sign-in identity could not be removed — check the server logs.'),
      supabaseIdentityDeleted: result.supabaseIdentityDeleted,
      deleted: result.deleted,
    });
  } catch (err) {
    console.error(err);
    sendError(
      res,
      err.statusCode || 500,
      err.code || 'ACCOUNT_DELETE_FAILED',
      err.message || 'Failed to delete account'
    );
  }
});

// ── POST /api/admin/users/:id/refresh ───────────────────────
// Heals and re-syncs an EXISTING member of this workspace:
// 1. Provisions/re-links missing Supabase identity.
// 2. Repairs the existing OrganizationMembership and default page access.
// Never creates a membership, clears global disabled, or switches
// activeOrganizationId; pending approval respects plan seat limits.
router.post('/users/:id/refresh', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    // Only an existing member of this workspace can be refreshed. Never pull
    // an arbitrary platform user into the caller's workspace by id.
    let membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: USER_SELECT } },
    });
    if (!membership?.user) {
      return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    }
    let user = membership.user;

    // Global account disable and an existing active-workspace choice belong to
    // the user/platform owner. A workspace refresh must not silently restore a
    // disabled account or move the user out of another workspace.
    if (user.disabled || membership.status === 'disabled') {
      return sendError(
        res,
        409,
        'ACCOUNT_DISABLED',
        'This account is disabled. Reactivate it through the normal approval flow.'
      );
    }

    // A pending membership may be approved here only when the plan has room;
    // we never create a membership or approve beyond the plan limit.
    if (membership.status !== 'approved') {
      await assertPlanAllows(prisma, organization, 'members');
    }

    // 1. Repair / re-link Supabase identity if unlinked or broken
    let supabaseIdentityLinked = Boolean(user.supabaseUserId);
    if (!user.supabaseUserId) {
      const linked = await ensureSupabaseIdentity(prisma, user, null).catch(() => null);
      if (linked?.id) {
        user = await privilegedDb.user.update({
          where: { id: user.id },
          data: { supabaseUserId: linked.id },
          select: USER_SELECT,
        });
        supabaseIdentityLinked = true;
      }
    }
    clearBridgeFailure(user.id);

    // 2. Repair the existing membership row only. Do not create memberships,
    // clear the global disabled flag, or switch activeOrganizationId.
    if (membership.status !== 'approved') {
      membership = await prisma.organizationMembership.update({
        where: { id: membership.id },
        data: {
          status: 'approved',
          approvedAt: membership.approvedAt || new Date(),
          approvedById: membership.approvedById || req.userId,
          pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(membership.pageAccess || {}) },
        },
      });
    } else if (!membership.pageAccess || Object.keys(membership.pageAccess).length === 0) {
      membership = await prisma.organizationMembership.update({
        where: { id: membership.id },
        data: {
          pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(membership.pageAccess || {}) },
        },
      });
    }

    const refreshedMembership = await prisma.organizationMembership.findUnique({
      where: { id: membership.id },
      include: { user: { select: USER_SELECT } },
    });
    if (!refreshedMembership?.user) {
      return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    // Refresh also re-keys problem display IDs to the current prefix policy
    // (e.g. after an author-code change): alias-preserving and org-wide, the
    // same operation as the Problem IDs tab, so old links keep resolving.
    let rekeyed = 0;
    try {
      const rekey = await regenerateProblemDisplayIds(prisma, { organization });
      rekeyed = rekey.changed || 0;
    } catch (err) {
      console.warn('Refresh rekey notice:', err?.message || err);
    }

    res.json({
      message: `Account refreshed and synced with identity provider.${rekeyed ? ` ${rekeyed} problem ID${rekeyed === 1 ? '' : 's'} updated to current prefixes.` : ''}`,
      supabaseIdentityLinked,
              user: {
          ...serializeUser(refreshedMembership.user),
          membership: serializeMembership(refreshedMembership, organization),
          role: refreshedMembership.role,
          status: refreshedMembership.status,
          disabled: Boolean(refreshedMembership.user.disabled) || refreshedMembership.status === 'disabled',
        pageAccess: { ...DEFAULT_PAGE_ACCESS, ...(refreshedMembership.pageAccess || {}) },
        manualOverride: refreshedMembership.manualOverride,
        acceptedProblemCount: refreshedMembership.acceptedProblemCount,
        badge: refreshedMembership.badge,
        badgeColor: refreshedMembership.badgeColor,
      },
    });
  } catch (err) {
    console.error('Refresh user account error:', err);
    sendError(res, 500, 'USER_REFRESH_FAILED', 'Failed to refresh user account.');
  }
});

// ── POST /api/admin/users/:id/password-reset-link ───────────
router.post('/users/:id/password-reset-link', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const requester = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: req.userId, organizationId: organization.id } },
    });
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: req.params.id, organizationId: organization.id },
      include: { user: { select: USER_SELECT } },
    });
    if (!membership) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
    if (req.params.id === req.userId) {
      return sendError(
        res,
        400,
        'USE_ACCOUNT_SETTINGS_TO_CHANGE_YOUR_OWN_PASSWORD',
        'Use account settings to change your own password.'
      );
    }
    if (!hasPermission(requester, organization, 'members.passwordReset')) {
      return sendError(
        res,
        403,
        'YOU_DO_NOT_HAVE_ACCESS_TO_THIS_ACTION',
        'You do not have access to this action.'
      );
    }
    await prisma.passwordReset.updateMany({
      where: {
        targetUserId: req.params.id,
        organizationId: organization.id,
        isUsed: false,
        expiresAt: { gt: new Date() },
      },
      data: {
        isUsed: true,
        usedAt: new Date(),
        completedAt: new Date(),
      },
    });
    const rawToken = createRawResetToken();
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    const reset = await prisma.passwordReset.create({
      data: {
        tokenHash: hashResetToken(rawToken),
        targetUserId: req.params.id,
        organizationId: organization.id,
        generatedById: req.userId,
        expiresAt,
        requesterIp: requestIp(req),
        requesterSessionId: requestSessionHash(req),
      },
    });
    await writeSecurityAudit(prisma, {
      organizationId: organization.id,
      actorUserId: req.userId,
      targetUserId: req.params.id,
      severity: 'info',
      eventType: 'password_reset_link_generated',
      message: 'A PROSE Manager generated a one-use password reset link.',
      metadata: { resetId: reset.id, expiresAt: expiresAt.toISOString() },
      ipAddress: requestIp(req),
    });
    res.json({
      resetUrl: buildResetUrl(req, rawToken),
      expiresAt,
      message: 'Reset link generated. It expires in 10 minutes and can be opened once.',
    });
  } catch (err) {
    console.error('Manager password reset link error:', err);
    sendError(res, 500, 'FAILED_TO_GENERATE_RESET_LINK', 'Failed to generate reset link.');
  }
});

router.post('/users/:id/password', authenticate, requireManager, async (req, res) => {
  sendError(
    res,
    410,
    'TEMPORARY_PASSWORD_SETTING_IS_DISABLED_GENERATE_A_RESET_LINK_INSTEAD',
    'Temporary password setting is disabled. Generate a reset link instead.'
  );
});

// ── GET /api/admin/guest-content ────────────────────────────
// V: recent-activity feed for the admin panel — who wrote/reviewed/endorsed
// what, plus members who joined/approved, newest first, org-scoped.
router.get('/activity', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
    const orgId = organization.id;
    // Reusable user projection: serializeUser decrypts first/last name when
    // ciphertext is present, so select both forms.
    const userSelect = {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        firstNameCiphertext: true,
        lastNameCiphertext: true,
        initials: true,
      },
    };
    const [recentProblems, recentFeedbacks, recentMembers] = await Promise.all([
      prisma.problem.findMany({
        where: { organizationId: orgId },
        select: { id: true, displayId: true, createdAt: true, author: userSelect },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.feedback.findMany({
        where: { problem: { organizationId: orgId } },
        select: {
          id: true,
          isEndorsement: true,
          createdAt: true,
          problem: { select: { displayId: true } },
          user: userSelect,
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.organizationMembership.findMany({
        where: { organizationId: orgId },
        select: { id: true, status: true, createdAt: true, user: userSelect },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    const safeName = (user) => {
      if (!user) return 'Someone';
      const safe = serializeUser(user);
      const first = safe?.firstName || '';
      const last = safe?.lastName || '';
      return `${first} ${last}`.trim() || safe?.initials || 'Unknown';
    };
    const activity = [
      ...recentProblems.map((p) => ({
        id: `p-${p.id}`,
        type: 'problem',
        userId: p.author?.id,
        name: safeName(p.author),
        label: p.displayId ? `wrote ${p.displayId}` : 'wrote a problem',
        createdAt: p.createdAt,
      })),
      ...recentFeedbacks.map((f) => ({
        id: `f-${f.id}`,
        type: f.isEndorsement ? 'endorsement' : 'feedback',
        userId: f.user?.id || null,
        name: safeName(f.user),
        label: `${f.isEndorsement ? 'endorsed' : 'reviewed'} ${f.problem?.displayId || 'a problem'}`,
        createdAt: f.createdAt,
      })),
      ...recentMembers.map((m) => ({
        id: `m-${m.id}`,
        type: 'member',
        userId: m.user?.id,
        name: safeName(m.user),
        label: m.status === 'approved' ? 'joined the team' : `membership ${m.status}`,
        createdAt: m.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 30);
    res.json({ activity });
  } catch (error) {
    console.error('Admin activity error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_ACTIVITY', 'Failed to load activity.');
  }
});

router.get('/guest-content', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const guest = await prisma.user.findUnique({ where: { email: GUEST_EMAIL } });
    if (!guest)
      return sendError(res, 404, 'GUEST_VALIDATION_ACCOUNT_NOT_FOUND', 'Guest validation account not found.');

    const [problems, feedbacks, memberships] = await Promise.all([
      prisma.problem.findMany({
        where: { authorId: guest.id, organizationId: organization.id },
        select: {
          id: true,
          latex: true,
          answer: true,
          topics: true,
          difficulty: true,
          stage: true,
          examType: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.feedback.findMany({
        where: { userId: guest.id, problem: { organizationId: organization.id } },
        select: {
          id: true,
          problemId: true,
          feedback: true,
          answer: true,
          isEndorsement: true,
          resolved: true,
          createdAt: true,
          problem: { select: { id: true, latex: true, topics: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.organizationMembership.findMany({
        where: { organizationId: organization.id, userId: { not: guest.id } },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              firstNameCiphertext: true,
              lastName: true,
              lastNameCiphertext: true,
              email: true,
              emailCiphertext: true,
              initials: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const users = memberships.map((membership) => serializeUser(membership.user));
    const safeProblems = problems.map((p) => ({
      ...p,
      difficulty: p.difficulty,
      quality: p.difficulty,
    }));
    res.json({ guestId: guest.id, problems: safeProblems, feedbacks, users });
  } catch (error) {
    console.error('guest-content error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_GUEST_CONTENT', 'Failed to load guest content');
  }
});

// POST /api/admin/backfill-elo
// Runs the two-pass AI ELO backfill: all problems first, then every single person.
router.post('/backfill-elo', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const orgId = req.body?.allWorkspaces && req.user?.isAdmin ? null : organization?.id;
    const isDryRun = Boolean(req.body?.dryRun);

    const result = await executeTwoPassEloBackfill({
      targetOrgId: orgId,
      isDryRun,
    });

    res.json({
      success: true,
      message: 'AI two-pass ELO backfill completed successfully.',
      ...result,
    });
  } catch (error) {
    console.error('backfill-elo error:', error);
    sendError(res, 500, 'BACKFILL_ELO_FAILED', 'Failed to run ELO backfill');
  }
});

// GET /api/admin/system-health
router.get('/system-health', authenticate, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const [memberships, problems, tests, feedback, placements] = await Promise.all([
      prisma.organizationMembership.count({ where: { organizationId: organization.id } }),
      prisma.problem.count({ where: { organizationId: organization.id } }),
      prisma.exam.count({ where: { organizationId: organization.id } }),
      prisma.feedback.count({ where: { problem: { organizationId: organization.id } } }),
      prisma.officialPlacement.count({ where: { organizationId: organization.id } }),
    ]);
    res.json({
      status: 'ok',
      backend: 'reachable',
      database: 'reachable',
      generatedAt: new Date().toISOString(),
      apiBase: '/api',
      organization: serializeOrganization(organization),
      counts: { users: memberships, problems, tests, feedback, placements },
    });
  } catch (error) {
    console.error('system-health error:', error);
    res.status(500).json({
      status: 'error',
      backend: 'reachable',
      database: 'error',
      error: 'Failed to inspect system health',
    });
  }
});

export default router;
