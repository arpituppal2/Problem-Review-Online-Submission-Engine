import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canManageWorkspace, getCurrentOrganization } from '../lib/organization.js';

const router = express.Router();
const SETUP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const setupItem = (key, label, done, href, note) => ({
  key,
  label,
  done: Boolean(done),
  href,
  ...(note ? { note } : {}),
});

router.get('/', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    // requireWorkspaceAccess has already loaded this membership under RLS.
    // Reuse it so the setup checklist does not repeat the same remote query.
    const membershipPromise =
      req.activeMembership?.organizationId === organization.id
        ? Promise.resolve(req.activeMembership)
        : prisma.organizationMembership.findUnique({
            where: { userId_organizationId: { userId: req.userId, organizationId: organization.id } },
          });
    const [membership, user, approvedMembers, pendingInvites] = await Promise.all([
      membershipPromise,
      prisma.user.findUnique({ where: { id: req.userId }, select: { preferences: true } }),
      prisma.organizationMembership.count({
        where: { organizationId: organization.id, status: 'approved' },
      }),
      prisma.workspaceInvite.count({
        where: {
          organizationId: organization.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      }),
    ]);

    const createdAt = organization?.createdAt ? new Date(organization.createdAt).getTime() : NaN;
    const withinWindow = Number.isFinite(createdAt) && Date.now() - createdAt < SETUP_WINDOW_MS;
    const manager = Boolean(membership?.status === 'approved' && canManageWorkspace(membership, organization));
    const hidden = user?.preferences?.setupHidden === true;
    const items = [
      setupItem(
        'inviteTeam',
        'Invite your team',
        approvedMembers > 1 || pendingInvites > 0,
        '/onboarding/invite'
      ),
      setupItem(
        'topics',
        'Choose topics',
        Array.isArray(organization.topics) && organization.topics.length > 0,
        '/settings?section=Workspace'
      ),
      setupItem(
        'problemCode',
        'Set problem code format',
        organization.problemIdPolicy !== 'initials_sequence' || organization.problemIdPrefix !== 'P',
        '/settings?section=Workspace'
      ),
      setupItem(
        'reviewRules',
        'Set review rules',
        Number(organization.minimumAcceptedProblems) > 0,
        '/settings?section=Workspace'
      ),
      setupItem(
        'discord',
        'Connect Discord',
        Boolean(organization.settings?.discord?.webhookUrl),
        '/settings?section=Integrations',
        'optional'
      ),
    ];

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      setup: {
        visible: manager && withinWindow && !hidden && items.some((item) => !item.done),
        hidden,
        eligible: manager && withinWindow,
        items,
      },
    });
  } catch (error) {
    console.error('GET /api/home error:', error);
    return sendError(res, 500, 'FAILED_TO_LOAD_HOME', 'Could not load the workspace setup.');
  }
});

export default router;
