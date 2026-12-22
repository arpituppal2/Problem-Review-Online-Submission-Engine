import { Router } from 'express';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { readDiscordGoToken } from '../lib/discordLinks.js';
import { tournamentCodeHash } from '../lib/security.js';
import { problemSecureData } from '../lib/secureRecords.js';
import { createProblemWithUniqueDisplayId } from '../lib/problemIds.js';
import { ensureOrganizationTopics } from '../lib/organization.js';
import { sendError } from '../lib/apiError.js';

const router = Router();

// Resolve a signed Discord "Go" button. The token names the workspace the
// notification belongs to; a signed-in account from another workspace gets
// an explicit organization mismatch error instead of the destination page.
router.get('/discord/go', authenticate, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const payload = readDiscordGoToken(req.query?.token);
    if (!payload) {
      return sendError(
        res,
        400,
        'DISCORD_LINK_INVALID',
        'This Discord link is invalid or has expired.'
      );
    }

    const targetName = payload.name || 'that organization';
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        activeOrganizationId: true,
        organizationMemberships: {
          where: { organizationId: payload.org },
          select: {
            status: true,
            role: true,
            organization: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!user) {
      return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'Sign in again to open this link.');
    }

    const membership = user.organizationMemberships?.[0];
    if (!membership || membership.status !== 'approved') {
      return sendError(
        res,
        403,
        'ORGANIZATION_MISMATCH',
        `This link belongs to ${targetName}. Your account does not have approved access to that organization.`,
        { organizationName: targetName }
      );
    }

    if (user.activeOrganizationId !== payload.org) {
      await prisma.user.update({
        where: { id: user.id },
        data: { activeOrganizationId: payload.org },
      });
    }

    return res.json({
      ok: true,
      organization: {
        id: membership.organization?.id || payload.org,
        name: membership.organization?.name || targetName,
      },
      path: payload.path,
    });
  } catch (error) {
    console.error('[discord-go] resolve error:', error);
    return sendError(res, 500, 'DISCORD_LINK_RESOLVE_FAILED', 'Could not open this Discord link right now.');
  }
});

// Discord Inbound Webhook / Bot Draft Ingestion (Phase 2 Delight Engine)
// Accepts raw LaTeX posted from Discord channels and ports it into a PROSE draft.
router.post('/discord/inbound', async (req, res) => {
  try {
    const { text, authorTag, tournamentCode, secret } = req.body;
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return sendError(res, 400, 'TEXT_REQUIRED', 'Problem content (text) is required.');
    }
    if (!tournamentCode) {
      return sendError(res, 400, 'TOURNAMENT_CODE_REQUIRED', 'Tournament code is required.');
    }

    // Optional shared secret verification if DISCORD_WEBHOOK_SECRET is set
    const expectedSecret = process.env.DISCORD_WEBHOOK_SECRET;
    if (expectedSecret && secret !== expectedSecret) {
      return sendError(res, 401, 'INVALID_SECRET', 'Invalid webhook secret.');
    }

    const organization = await prisma.organization.findUnique({
      where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
      include: { themeSettings: true },
    });
    if (!organization) {
      return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', 'This tournament code does not exist.');
    }

    // Assign author to the first admin/manager of the workspace, or creator
    const leadMembership = await prisma.organizationMembership.findFirst({
      where: {
        organizationId: organization.id,
        role: { in: ['manager', 'admin', 'prose_manager'] },
        status: 'approved',
      },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });

    const authorUser = leadMembership?.user || (await prisma.user.findFirst({
      where: { organizationMemberships: { some: { organizationId: organization.id } } },
    }));

    if (!authorUser) {
      return sendError(res, 400, 'NO_ACTIVE_USERS', 'No members found in this workspace to author drafts.');
    }

    const normalizedTopics = ['Discord Ingestion', 'Uncategorized'];
    await ensureOrganizationTopics(prisma, organization, normalizedTopics);

    const authorNote = authorTag ? `Imported from Discord by @${authorTag}` : 'Imported from Discord webhook';

    const problem = await createProblemWithUniqueDisplayId(prisma, {
      organization,
      user: authorUser,
      topics: normalizedTopics,
      data: {
        organizationId: organization.id,
        authorId: authorUser.id,
        ...problemSecureData({
          latex: cleanText,
          solution: '',
          answer: '',
          notes: '',
          sourceNotes: authorNote,
        }),
        topics: normalizedTopics,
        difficulty: '5',
        stage: 'Idea',
        examType: 'Numerical Response',
        subtasks: [],
      },
    });

    return res.json({
      success: true,
      problemId: problem.id,
      displayId: problem.displayId,
      message: `Draft created as ${problem.displayId || problem.id}.`,
      webUrl: `/problem/${problem.id}`,
    });
  } catch (error) {
    console.error('[discord-inbound] error creating problem:', error);
    return sendError(res, 500, 'DISCORD_INGESTION_FAILED', 'Failed to ingest problem from Discord.');
  }
});

export default router;
