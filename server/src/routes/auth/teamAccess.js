import express from 'express';
import { sendError, prisma, authenticate, DEFAULT_PAGE_ACCESS, isOwnerEmail, isOwnerTournamentCode, normalizeEmail, readEncrypted, tournamentCodeHash, DELETION_STATUS, findUserByEmail, emailAllowedForOrganization, resolveJoinLinkOrganization, normalizeWorkspaceSlug, teamCodeValidateLimiter } from './shared.js';
import { privilegedDb } from './shared.js';
import { notifyPendingMemberApproval } from '../../lib/memberApprovalNotifications.js';

const router = express.Router();

router.get('/validate-team-code/:code', teamCodeValidateLimiter, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!code) {
      return res.json({
        valid: false,
        message: 'Team code is required.',
      });
    }

    if (await isOwnerTournamentCode(prisma, code)) {
      return res.json({
        valid: true,
        isOwner: true,
      });
    }

    const organization = await prisma.organization.findUnique({
      where: { tournamentCodeHash: tournamentCodeHash(code) },
      select: { id: true, deletionStatus: true },
    });

    if (organization && organization.deletionStatus !== DELETION_STATUS.ARCHIVED) {
      return res.json({
        valid: true,
        type: 'team',
      });
    }

    return res.json({
      valid: false,
      code: 'TEAM_CODE_NOT_FOUND',
      message: 'This code does not exist.',
    });
  } catch (error) {
    console.error('Validate code error:', error);
    res.json({
      valid: false,
      message: 'Unable to validate code right now. Try again.',
    });
  }
});

// Public join-link resolution. The token is encrypted and carries no team
// code, so naming the workspace here gives away nothing that the link itself
// does not already authorize.
router.get('/join-link/:token', teamCodeValidateLimiter, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const organization = await resolveJoinLinkOrganization(req.params.token);
    if (!organization) {
      return sendError(res, 404, 'JOIN_LINK_INVALID', 'This join link is invalid or has expired.');
    }
    return res.json({
      valid: true,
      organization: {
        name: organization.name || '',
        slug: organization.slug || '',
      },
    });
  } catch (error) {
    console.error('Resolve join link error:', error);
    return sendError(res, 500, 'JOIN_LINK_LOOKUP_FAILED', 'Unable to open this join link right now.');
  }
});

router.post('/join-link/accept', authenticate, async (req, res) => {
  try {
    const organization = await resolveJoinLinkOrganization(req.body?.token);
    if (!organization) {
      return sendError(res, 404, 'JOIN_LINK_INVALID', 'This join link is invalid or has expired.');
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, email: true, emailCiphertext: true, firstName: true, firstNameCiphertext: true, lastName: true, lastNameCiphertext: true },
    });
    if (!user) return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'Sign in again to join this workspace.');

    const userEmail = normalizeEmail(readEncrypted(user, 'email', 'emailCiphertext', user.email || ''));
    if (!emailAllowedForOrganization(organization, userEmail)) {
      return sendError(
        res,
        403,
        'JOIN_EMAIL_NOT_ALLOWED',
        'That email address is not approved for this workspace.'
      );
    }

    const membership = await prisma.organizationMembership.upsert({
      where: { userId_organizationId: { userId: req.userId, organizationId: organization.id } },
      update: {},
      create: {
        userId: req.userId,
        organizationId: organization.id,
        role: 'contributor',
        status: 'pending',
        pageAccess: organization.defaultPageAccess || DEFAULT_PAGE_ACCESS,
        onboardingComplete: false,
      },
    });
    if (membership.status === 'disabled') {
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'Account access is disabled.');
    }

    await prisma.user.update({
      where: { id: req.userId },
      data: {
        activeOrganizationId: organization.id,
      },
    });

    if (membership.status === 'pending') {

      await notifyPendingMemberApproval(privilegedDb, { organization, pendingUser: user }).catch(() => {});

    }


    return res.json({
      ok: true,
      organizationId: organization.id,
      organizationName: organization.name || '',
      status: membership.status,
      role: membership.role,
    });
  } catch (error) {
    console.error('Accept join link error:', error);
    return sendError(res, 500, 'JOIN_LINK_ACCEPT_FAILED', 'Could not join this workspace right now.');
  }
});

router.post('/lookup-account', teamCodeValidateLimiter, async (req, res) => {
  try {
    const { email, tournamentCode } = req.body || {};
    const code = String(tournamentCode || '').trim().toUpperCase();
    const normalizedEmail = normalizeEmail(email);

    if (!code) {
      return sendError(res, 400, 'TEAM_CODE_REQUIRED', 'Team code is required.');
    }
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return sendError(res, 400, 'EMAIL_REQUIRED', 'Please enter a valid email address.');
    }

    if (await isOwnerTournamentCode(prisma, code)) {
      if (!isOwnerEmail(normalizedEmail)) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No owner account found with this email.');
      }
      return res.json({
        exists: true,
        isOwner: true,
      });
    }

    const organization = await prisma.organization.findUnique({
      where: { tournamentCodeHash: tournamentCodeHash(code) },
      select: { id: true, deletionStatus: true },
    });

    if (!organization || organization.deletionStatus === DELETION_STATUS.ARCHIVED) {
      return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', 'This code does not exist.');
    }

    const user = await findUserByEmail(normalizedEmail);
    if (!user) {
      return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No account found with this email.');
    }

    return res.json({
      exists: true,
      isOwner: false,
    });
  } catch (error) {
    console.error('Lookup account error:', error);
    return sendError(res, 500, 'LOOKUP_FAILED', 'Unable to check account details right now. Try again.');
  }
});

// Public slug availability for the signup rail (slugs ride in workspace
// URLs, so they are not secret — no auth needed, failures stay ambiguous).
router.get('/slug-available', async (req, res) => {
  try {
    const normalizedSlug = normalizeWorkspaceSlug(req.query.slug || '');
    if (!normalizedSlug) return res.json({ available: false });
    const existing = await prisma.organization.findUnique({
      where: { slug: normalizedSlug },
      select: { id: true },
    });
    return res.json({ available: !existing, slug: normalizedSlug });
  } catch (error) {
    return res.json({ available: true });
  }
});

// Self-serve team creation: create or verify the creator account, then make
// that account the first approved PROSE Manager for the new private workspace.

export default router;
