import express from 'express';
import { sendError, badRequest, notFound } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate, loadActiveMembership, requireAdmin } from '../middleware/auth.js';
import { canAdministerContent, getCurrentOrganization } from '../lib/organization.js';
import { readEncrypted } from '../lib/security.js';
import { canManageSubteam, serializeSubteam } from '../lib/subteams.js';

const router = express.Router();

const SUBTEAM_SELECT = {
  id: true,
  organizationId: true,
  name: true,
  description: true,
  color: true,
  createdAt: true,
  updatedAt: true,
  members: {
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
          email: true,
          emailCiphertext: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
};

const normalizeName = (value) => (typeof value === 'string' ? value.trim().slice(0, 80) : '');

// 0b (phase-2 brief): member mutation responses carry no raw email field —
// the caller of these admin-gated routes is staff, so the decrypted email is
// the only form that may appear, never the placeholder/ciphertext columns.
const serializeMemberResponse = (m, viewerCanAdmin) => ({
  id: m.id,
  subteamId: m.subteamId,
  userId: m.userId,
  role: m.role,
  createdAt: m.createdAt,
  user: m.user
    ? {
        id: m.user.id,
        firstName: readEncrypted(m.user, 'firstName', 'firstNameCiphertext', m.user.firstName || ''),
        lastName: readEncrypted(m.user, 'lastName', 'lastNameCiphertext', m.user.lastName || ''),
        initials: m.user.initials,
        email: viewerCanAdmin ? readEncrypted(m.user, 'email', 'emailCiphertext', m.user.email || '') : null,
      }
    : null,
});

// GET /api/subteams — all subteams in the active org (approved members).
router.get('/', authenticate, loadActiveMembership, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');
    const subteams = await prisma.subteam.findMany({
      where: { organizationId: organization.id },
      include: { members: SUBTEAM_SELECT.members },
      orderBy: { name: 'asc' },
    });
    const viewerCanAdmin = canAdministerContent(req.activeMembership, organization);
    res.json({
      subteams: subteams.map((s) => serializeSubteam(s, organization, req.userId, viewerCanAdmin)),
    });
  } catch (error) {
    console.error('Subteam list error:', error);
    sendError(res, 500, 'SUBTEAM_LIST_FAILED', 'Failed to load subteams.');
  }
});

// POST /api/subteams — create (content-admin or manager).
router.post('/', authenticate, loadActiveMembership, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');
    const name = normalizeName(req.body?.name);
    if (!name) return badRequest(res, 'SUBTEAM_NAME_REQUIRED', 'Subteam name is required.');
    const description = typeof req.body?.description === 'string' ? req.body.description.slice(0, 500) : '';
    const color = typeof req.body?.color === 'string' ? req.body.color.slice(0, 32) : null;

    const subteam = await prisma.subteam.create({
      data: { organizationId: organization.id, name, description, color },
      include: { members: SUBTEAM_SELECT.members },
    });
    const viewerCanAdmin = canAdministerContent(req.activeMembership, organization);
    res.status(201).json({ subteam: serializeSubteam(subteam, organization, req.userId, viewerCanAdmin) });
  } catch (error) {
    if (error?.code === 'P2002') {
      return sendError(res, 409, 'SUBTEAM_NAME_TAKEN', 'A subteam with that name already exists.');
    }
    console.error('Subteam create error:', error);
    sendError(res, 500, 'SUBTEAM_CREATE_FAILED', 'Failed to create subteam.');
  }
});

// PATCH /api/subteams/:id — rename / edit description / color (content-admin).
router.patch('/:id', authenticate, loadActiveMembership, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const subteam = await prisma.subteam.findUnique({ where: { id: req.params.id } });
    if (!subteam) return notFound(res, 'SUBTEAM_NOT_FOUND', 'Subteam not found.');
    if (subteam.organizationId !== organization?.id)
      return sendError(res, 403, 'SUBTEAM_ORG_MISMATCH', 'Subteam does not belong to this workspace.');
    if (!canManageSubteam(req.activeMembership, organization))
      return sendError(
        res,
        403,
        'SUBTEAM_MANAGE_FORBIDDEN',
        'You do not have permission to manage subteams.'
      );

    const data = {};
    if (req.body?.name !== undefined) {
      const name = normalizeName(req.body.name);
      if (!name) return badRequest(res, 'SUBTEAM_NAME_REQUIRED', 'Subteam name is required.');
      data.name = name;
    }
    if (req.body?.description !== undefined) {
      data.description = typeof req.body.description === 'string' ? req.body.description.slice(0, 500) : '';
    }
    if (req.body?.color !== undefined) {
      data.color = typeof req.body.color === 'string' ? req.body.color.slice(0, 32) : null;
    }

    const updated = await prisma.subteam.update({
      where: { id: subteam.id },
      data,
      include: { members: SUBTEAM_SELECT.members },
    });
    const viewerCanAdmin = canAdministerContent(req.activeMembership, organization);
    res.json({ subteam: serializeSubteam(updated, organization, req.userId, viewerCanAdmin) });
  } catch (error) {
    if (error?.code === 'P2002') {
      return sendError(res, 409, 'SUBTEAM_NAME_TAKEN', 'A subteam with that name already exists.');
    }
    console.error('Subteam update error:', error);
    sendError(res, 500, 'SUBTEAM_UPDATE_FAILED', 'Failed to update subteam.');
  }
});

// DELETE /api/subteams/:id (content-admin).
router.delete('/:id', authenticate, loadActiveMembership, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const subteam = await prisma.subteam.findUnique({ where: { id: req.params.id } });
    if (!subteam) return notFound(res, 'SUBTEAM_NOT_FOUND', 'Subteam not found.');
    if (subteam.organizationId !== organization?.id)
      return sendError(res, 403, 'SUBTEAM_ORG_MISMATCH', 'Subteam does not belong to this workspace.');
    if (!canManageSubteam(req.activeMembership, organization))
      return sendError(
        res,
        403,
        'SUBTEAM_MANAGE_FORBIDDEN',
        'You do not have permission to manage subteams.'
      );

    await prisma.subteam.delete({ where: { id: subteam.id } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Subteam delete error:', error);
    sendError(res, 500, 'SUBTEAM_DELETE_FAILED', 'Failed to delete subteam.');
  }
});

// POST /api/subteams/:id/members — add a member with a role from the org
// role policy (content-admin manages; self-join restricted to approved org
// members via canAdministerContent check on target membership).
router.post('/:id/members', authenticate, loadActiveMembership, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const subteam = await prisma.subteam.findUnique({ where: { id: req.params.id } });
    if (!subteam) return notFound(res, 'SUBTEAM_NOT_FOUND', 'Subteam not found.');
    if (subteam.organizationId !== organization?.id)
      return sendError(res, 403, 'SUBTEAM_ORG_MISMATCH', 'Subteam does not belong to this workspace.');
    if (!canManageSubteam(req.activeMembership, organization))
      return sendError(
        res,
        403,
        'SUBTEAM_MANAGE_FORBIDDEN',
        'You do not have permission to manage subteams.'
      );

    const userId = req.body?.userId;
    if (!userId) return badRequest(res, 'SUBTEAM_MEMBER_REQUIRED', 'userId is required.');
    const role =
      typeof req.body?.role === 'string' && req.body.role.trim() ? req.body.role.trim() : 'contributor';

    // Target must be an approved member of this org (subteams are org-scoped).
    const targetMembership = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId: organization.id } },
    });
    if (!targetMembership || targetMembership.status !== 'approved')
      return sendError(res, 400, 'SUBTEAM_MEMBER_NOT_APPROVED', 'User must be an approved workspace member.');

    const member = await prisma.subteamMember.create({
      data: { subteamId: subteam.id, userId, role },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            email: true,
            emailCiphertext: true,
          },
        },
      },
    });
    res.status(201).json({
      member: serializeMemberResponse(member, canAdministerContent(req.activeMembership, organization)),
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      return sendError(res, 409, 'SUBTEAM_MEMBER_EXISTS', 'User is already in this subteam.');
    }
    console.error('Subteam member add error:', error);
    sendError(res, 500, 'SUBTEAM_MEMBER_ADD_FAILED', 'Failed to add subteam member.');
  }
});

// PATCH /api/subteams/:id/members/:memberId — change role (content-admin).
router.patch('/:id/members/:memberId', authenticate, loadActiveMembership, requireAdmin, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const subteam = await prisma.subteam.findUnique({ where: { id: req.params.id } });
    if (!subteam) return notFound(res, 'SUBTEAM_NOT_FOUND', 'Subteam not found.');
    if (subteam.organizationId !== organization?.id)
      return sendError(res, 403, 'SUBTEAM_ORG_MISMATCH', 'Subteam does not belong to this workspace.');
    if (!canManageSubteam(req.activeMembership, organization))
      return sendError(
        res,
        403,
        'SUBTEAM_MANAGE_FORBIDDEN',
        'You do not have permission to manage subteams.'
      );

    const role = req.body?.role;
    if (typeof role !== 'string' || !role.trim())
      return badRequest(res, 'SUBTEAM_ROLE_REQUIRED', 'role is required.');

    const existingMember = await prisma.subteamMember.findFirst({
      where: { id: req.params.memberId, subteamId: subteam.id },
      select: { id: true },
    });
    if (!existingMember) return notFound(res, 'SUBTEAM_MEMBER_NOT_FOUND', 'Subteam member not found.');

    const member = await prisma.subteamMember.update({
      where: { id: existingMember.id },
      data: { role: role.trim() },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            email: true,
            emailCiphertext: true,
          },
        },
      },
    });
    res.json({
      member: serializeMemberResponse(member, canAdministerContent(req.activeMembership, organization)),
    });
  } catch (error) {
    console.error('Subteam member role update error:', error);
    sendError(res, 500, 'SUBTEAM_MEMBER_UPDATE_FAILED', 'Failed to update subteam member.');
  }
});

// DELETE /api/subteams/:id/members/:memberId (content-admin).
router.delete(
  '/:id/members/:memberId',
  authenticate,
  loadActiveMembership,
  requireAdmin,
  async (req, res) => {
    try {
      const organization = await getCurrentOrganization(prisma, req.userId);
      const subteam = await prisma.subteam.findUnique({ where: { id: req.params.id } });
      if (!subteam) return notFound(res, 'SUBTEAM_NOT_FOUND', 'Subteam not found.');
      if (subteam.organizationId !== organization?.id)
        return sendError(res, 403, 'SUBTEAM_ORG_MISMATCH', 'Subteam does not belong to this workspace.');
      if (!canManageSubteam(req.activeMembership, organization))
        return sendError(
          res,
          403,
          'SUBTEAM_MANAGE_FORBIDDEN',
          'You do not have permission to manage subteams.'
        );

      const deleted = await prisma.subteamMember.deleteMany({
        where: { id: req.params.memberId, subteamId: subteam.id },
      });
      if (deleted.count === 0) return notFound(res, 'SUBTEAM_MEMBER_NOT_FOUND', 'Subteam member not found.');
      res.json({ ok: true });
    } catch (error) {
      console.error('Subteam member remove error:', error);
      sendError(
        res,
        500,
        'SUBTEAM_MEMBER_REMOVE_FAILED',
        error.message || 'Failed to remove subteam member.'
      );
    }
  }
);

export default router;
