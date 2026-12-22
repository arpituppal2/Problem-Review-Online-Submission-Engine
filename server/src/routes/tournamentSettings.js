import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import {
  getCurrentOrganization,
  requireManagerUser,
  serializeOrganization,
} from '../lib/organization.js';

const router = express.Router();

// Compatibility home for organizer configuration that predates the V2
// workspace routes. Tag groups still drive every topic dropdown, so a manager
// edit must land on the canonical Organization row and be visible from
// /api/config immediately.
router.patch('/settings', authenticate, async (req, res) => {
  try {
    if (!(await requireManagerUser(prisma, req.userId, 'workspace.formats'))) {
      return sendError(
        res,
        403,
        'YOU_DO_NOT_HAVE_ACCESS_TO_THIS_ACTION',
        'You do not have access to this action.'
      );
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const data = {};
    if (req.body?.tagGroups !== undefined) data.tagGroups = req.body.tagGroups || {};
    if (req.body?.topics !== undefined) {
      data.topics = Array.isArray(req.body.topics)
        ? req.body.topics.map((topic) => String(topic).trim()).filter(Boolean)
        : [];
    }
    const updated = await prisma.organization.update({
      where: { id: organization.id },
      data,
      include: { themeSettings: true },
    });
    res.json(serializeOrganization(updated));
  } catch (error) {
    console.error('PATCH /tournament/settings error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_ORGANIZATION_SETTINGS', 'Failed to update organization settings.');
  }
});

export default router;
