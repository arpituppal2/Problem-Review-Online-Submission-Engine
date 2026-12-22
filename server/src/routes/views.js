/*
  Saved views — a named filter over the workspace's own content.

    GET    /api/views          personal + shared, by surface then name
    POST   /api/views          create (creator owns it)
    PATCH  /api/views/:id      rename / re-share / refilter — creator only
    DELETE /api/views/:id      delete — creator only

  The rules live in lib/savedViews.js (pure, unit-tested); this file is the
  HTTP and database half. The tenant boundary and self-owner writes are the
  RLS policies on "SavedView" (prisma/migrations/20260922000000_saved_view_rls
  plus the final RLS audit migration), while "personal unless shared" reads
  remain a product rule in this file that can change without a migration.
*/

import express from 'express';
import { sendError, badRequest, notFound, forbidden } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate, loadActiveMembership } from '../middleware/auth.js';
import { getCurrentOrganization } from '../lib/organization.js';
import {
  canEditView,
  normalizeViewName,
  normalizeViewSurface,
  sanitizeViewFilters,
  serializeView,
} from '../lib/savedViews.js';

const router = express.Router();

const CREATOR_SELECT = { select: { id: true, initials: true } };

router.get('/', authenticate, loadActiveMembership, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');

    const views = await prisma.savedView.findMany({
      where: {
        organizationId: organization.id,
        OR: [{ createdById: req.userId }, { isShared: true }],
      },
      include: { createdBy: CREATOR_SELECT },
      orderBy: [{ surface: 'asc' }, { name: 'asc' }],
    });

    res.json({ views: views.map((view) => serializeView(view, req.userId)) });
  } catch (error) {
    console.error('Saved views fetch error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_VIEWS', 'Failed to load saved views.');
  }
});

router.post('/', authenticate, loadActiveMembership, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');

    const name = normalizeViewName(req.body?.name);
    if (!name) return badRequest(res, 'VIEW_NAME_REQUIRED', 'A view needs a name.');

    const created = await prisma.savedView.create({
      data: {
        organizationId: organization.id,
        createdById: req.userId,
        name,
        surface: normalizeViewSurface(req.body?.surface),
        filters: sanitizeViewFilters(req.body?.filters),
        isShared: req.body?.isShared === true,
      },
      include: { createdBy: CREATOR_SELECT },
    });

    res.status(201).json(serializeView(created, req.userId));
  } catch (error) {
    console.error('Saved view create error:', error);
    sendError(res, 500, 'FAILED_TO_CREATE_VIEW', 'Failed to save the view.');
  }
});

router.patch('/:id', authenticate, loadActiveMembership, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');

    const existing = await prisma.savedView.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
    });
    if (!existing) return notFound(res, 'VIEW_NOT_FOUND', 'Saved view not found.');
    // Renaming or deleting someone else's personal view is not a permission
    // this product has yet, and defaulting to "managers can" would make a
    // personal object not personal.
    if (!canEditView(existing, req.userId)) {
      return forbidden(res, 'VIEW_NOT_OWNED', 'Only the person who saved this view can change it.');
    }

    const data = {};
    if ('name' in (req.body || {})) {
      const name = normalizeViewName(req.body.name);
      if (!name) return badRequest(res, 'VIEW_NAME_REQUIRED', 'A view needs a name.');
      data.name = name;
    }
    if ('isShared' in (req.body || {})) data.isShared = req.body.isShared === true;
    if ('filters' in (req.body || {})) data.filters = sanitizeViewFilters(req.body.filters);
    if ('surface' in (req.body || {})) data.surface = normalizeViewSurface(req.body.surface);

    const updated = await prisma.savedView.update({
      where: { id: existing.id },
      data,
      include: { createdBy: CREATOR_SELECT },
    });

    res.json(serializeView(updated, req.userId));
  } catch (error) {
    console.error('Saved view update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_VIEW', 'Failed to update the view.');
  }
});

router.delete('/:id', authenticate, loadActiveMembership, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) return notFound(res, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');

    const existing = await prisma.savedView.findFirst({
      where: { id: req.params.id, organizationId: organization.id },
    });
    if (!existing) return notFound(res, 'VIEW_NOT_FOUND', 'Saved view not found.');
    if (!canEditView(existing, req.userId)) {
      return forbidden(res, 'VIEW_NOT_OWNED', 'Only the person who saved this view can delete it.');
    }

    await prisma.savedView.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Saved view delete error:', error);
    sendError(res, 500, 'FAILED_TO_DELETE_VIEW', 'Failed to delete the view.');
  }
});

export default router;
