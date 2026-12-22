import express from 'express';
import { sendError, badRequest, jwt, prisma, privilegedDb, requestAccountDeletion, restoreAccountDeletion, mintSessionToken, authenticate, authenticateAllowingPendingLink, serializeOrganization, readEncrypted, userSecureData, archiveExpiredDeletion, mailConfigured, verifyOtp, COOKIE_OPTS, CLEAR_COOKIE_OPTS, USER_SELECT_BASE, USER_SELECT, safeUserPayload, issueEmailVerification, sendVerificationThrottled, activeMembershipFor } from './shared.js';

const router = express.Router();

router.delete('/account', authenticate, async (req, res) => {
  try {
    if (String(req.body?.confirmation ?? '') !== 'DELETE') {
      return sendError(
        res,
        400,
        'CONFIRMATION_MISMATCH',
        'Type DELETE exactly to confirm account deletion.'
      );
    }

    const result = await requestAccountDeletion(privilegedDb, {
      userId: req.userId,
      actorUserId: req.userId,
      ipAddress: req.ip,
    });

    // Purpose-bound and account-bound. A stolen restore token restores only
    // the account it was minted for, and only while that account is pending.
    const restoreToken = jwt.sign(
      { purpose: 'account-restore', userId: req.userId },
      process.env.JWT_SECRET,
      { expiresIn: '14d', algorithm: 'HS256' }
    );

    // The sessionVersion increment already killed this token; clear it so the
    // browser does not keep presenting a revoked credential.
    res.clearCookie('token', CLEAR_COOKIE_OPTS);
    return res.json({
      deletionStatus: 'pending',
      deletionScheduledFor: result.scheduledFor,
      daysRemaining: result.state.daysRemaining,
      restoreToken,
      message: `Your account is scheduled for deletion in ${result.state.daysRemaining} days. You can restore it until then.`,
    });
  } catch (error) {
    if (error?.statusCode) {
      return sendError(res, error.statusCode, error.code || 'ACCOUNT_DELETION_FAILED', error.message);
    }
    console.error('Self-service account deletion request error:', error);
    return sendError(
      res,
      500,
      'ACCOUNT_DELETION_FAILED',
      'We could not schedule account deletion. Try again; if this keeps happening, contact support.'
    );
  }
});

// Restore a pending deletion. This is deliberately unauthenticated: requesting
// deletion revoked the session. The signed restore token is the proof, and it
// is scoped to exactly one user id. Deadline enforcement is server-side.
router.post('/account/restore', async (req, res) => {
  try {
    const restoreToken = String(req.body?.restoreToken || '');
    if (!restoreToken) {
      return sendError(res, 400, 'RESTORE_TOKEN_REQUIRED', 'A restore token is required.');
    }

    let payload;
    try {
      payload = jwt.verify(restoreToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return sendError(
        res,
        400,
        'RESTORE_TOKEN_INVALID',
        'This restore link is invalid or has expired. Contact support if you still need help.'
      );
    }
    if (payload?.purpose !== 'account-restore' || typeof payload.userId !== 'string') {
      return sendError(res, 400, 'RESTORE_TOKEN_INVALID', 'This restore link is invalid or has expired.');
    }

    await restoreAccountDeletion(privilegedDb, {
      userId: payload.userId,
      actorUserId: payload.userId,
      ipAddress: req.ip,
    });

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: USER_SELECT,
    });
    if (!user) {
      return sendError(res, 404, 'USER_NOT_FOUND', 'Account not found.');
    }
    const organization = user.activeOrganizationId
      ? await prisma.organization.findUnique({
          where: { id: user.activeOrganizationId },
          include: { themeSettings: true },
        })
      : null;
    const membership = activeMembershipFor(user);
    const token = mintSessionToken(user);
    res.cookie('token', token, COOKIE_OPTS);
    return res.json({
      token,
      authMode: 'app',
      user: safeUserPayload(user, { membership, organization }),
      organization: organization ? serializeOrganization(organization) : null,
      message: 'Account restored.',
    });
  } catch (error) {
    if (error?.statusCode) {
      return sendError(res, error.statusCode, error.code || 'ACCOUNT_RESTORE_FAILED', error.message);
    }
    console.error('Account restore error:', error);
    return sendError(
      res,
      500,
      'ACCOUNT_RESTORE_FAILED',
      'We could not restore your account. Try again; if this keeps happening, contact support.'
    );
  }
});

// Confirm the account email with a 6-digit code. Non-blocking: verification
// is a trust signal, not an access gate (manager approval already gates the
// workspace).
router.post('/verify-email', authenticate, async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim();
    if (!code) return sendError(res, 400, 'CODE_REQUIRED', 'Verification code is required.');
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        emailVerifiedAt: true,
        emailVerificationCodeHash: true,
        emailVerificationCodeExpiresAt: true,
      },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.emailVerifiedAt) return res.json({ emailVerified: true });
    if (
      !user.emailVerificationCodeHash ||
      !user.emailVerificationCodeExpiresAt ||
      user.emailVerificationCodeExpiresAt <= new Date()
    ) {
      return sendError(res, 400, 'CODE_EXPIRED', 'Verification code has expired. Request a new one.');
    }
    if (!verifyOtp(code, user.emailVerificationCodeHash)) {
      return sendError(res, 400, 'INVALID_CODE', 'Invalid verification code.');
    }
    await prisma.user.update({
      where: { id: req.userId },
      data: {
        emailVerifiedAt: new Date(),
        emailVerificationCodeHash: null,
        emailVerificationCodeExpiresAt: null,
      },
    });
    res.json({ emailVerified: true });
  } catch (error) {
    console.error('Email verification error:', error);
    sendError(res, 500, 'VERIFICATION_FAILED', 'Failed to verify email.');
  }
});

// Re-issue a verification code to the authenticated user's real email.
router.post('/resend-verification', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, email: true, emailCiphertext: true, emailVerifiedAt: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (user.emailVerifiedAt) return res.json({ emailVerified: true });
    if (!mailConfigured()) {
      if (process.env.NODE_ENV === 'production') {
        return sendError(res, 503, 'VERIFICATION_TEMPORARILY_UNAVAILABLE', 'Email verification is temporarily unavailable.');
      }
      // Explicit local development fallback; never a production trust proof.
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
      });
      return res.json({ emailVerified: true });
    }
    const email = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');
    const issued = await issueEmailVerification(prisma, user, email);
    if (issued.throttled) return sendVerificationThrottled(res, issued.retryAfterMs);
    res.json({ emailVerified: false, sent: !!issued.sent });
  } catch (error) {
    console.error('Resend verification error:', error);
    sendError(res, 500, 'RESEND_VERIFICATION_FAILED', 'Failed to resend verification code.');
  }
});

// Identity read for the signed-in account. Deliberately the pending-link
// variant: this is the call the client makes on every cold load to learn who
// it is, and answering it with 403 left the client with no user to render —
// its guards read that as "signed out" and bounced the session back to
// /login even though the token was healthy (the reported "instant kickout").
// Nothing else widens: the answer is scoped to req.userId, and every
// workspace route still refuses an unlinked account until the bridge is made.
router.get('/me', authenticateAllowingPendingLink, async (req, res) => {
  try {
    let user;
    try {
      user = await prisma.user.findUnique({
        where: { id: req.userId },
        select: USER_SELECT,
      });
    } catch (err) {
      if (err?.code === 'P2022' || err?.message?.includes('solverElo')) {
        user = await prisma.user.findUnique({
          where: { id: req.userId },
          select: USER_SELECT_BASE,
        });
      } else {
        throw err;
      }
    }
    if (!user) return res.json({ user: null });
    if (req.ownerMode) {
      return res.json({ user: safeUserPayload(user, { ownerMode: true }) });
    }
    let membership = activeMembershipFor(user);
    let organization = membership?.organization || null;
    if (organization) {
      organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
      membership = { ...membership, organization };
    }
    res.json({
      user: safeUserPayload(user, {
        membership,
        organization,
      }),
      // Lets the client show the "still linking" state from the first render
      // instead of only after another call 403s.
      accountLinkPending: req.accountLinkPending === true,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_USER', 'Failed to fetch user');
  }
});

router.patch('/me', authenticate, async (req, res) => {
  try {
    const { mathExp } = req.body;
    const data = userSecureData({ mathExp });
    const updated = await prisma.user.update({
      where: { id: req.userId },
      data,
      select: USER_SELECT,
    });
    res.json({
      user: safeUserPayload(updated, {
        membership: activeMembershipFor(updated),
        organization: activeMembershipFor(updated)?.organization,
      }),
    });
  } catch (error) {
    console.error('Update profile error:', error);
    sendError(res, 500, 'PROFILE_UPDATE_FAILED', 'Failed to update profile.');
  }
});

router.patch('/onboarding', authenticate, async (req, res) => {
  try {
    if (req.ownerMode) {
      const owner = await prisma.user.findUnique({
        where: { id: req.userId },
        select: USER_SELECT,
      });
      return res.json({ user: safeUserPayload(owner, { ownerMode: true }) });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const membership = activeMembershipFor(user);
    if (!membership) return sendError(res, 400, 'NO_ACTIVE_TEAM_MEMBERSHIP', 'No active team membership.');

    await prisma.organizationMembership.update({
      where: { id: membership.id },
      data: { onboardingComplete: true },
    });

    const updated = await prisma.user.findUnique({
      where: { id: req.userId },
      select: USER_SELECT,
    });
    const updatedMembership = activeMembershipFor(updated);
    res.json({
      user: safeUserPayload(updated, {
        membership: updatedMembership,
        organization: updatedMembership?.organization || null,
      }),
    });
  } catch (error) {
    console.error('Complete onboarding error:', error);
    sendError(res, 500, 'ONBOARDING_COMPLETE_FAILED', 'Failed to complete onboarding.');
  }
});

// F6 — switch the active workspace. The user must be an approved member of
// the target org (no cross-org switching); owner-mode has no workspace.
router.patch('/active-org', authenticate, async (req, res) => {
  try {
    if (req.ownerMode) {
      return sendError(res, 400, 'OWNER_HAS_NO_WORKSPACE', 'Owner mode has no active workspace.');
    }
    const orgId = String(req.body?.organizationId || '');
    if (!orgId) return badRequest(res, 'ORG_REQUIRED', 'organizationId is required.');
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    const membership = user.organizationMemberships.find((m) => m.organizationId === orgId);
    if (!membership || membership.status !== 'approved') {
      return sendError(res, 403, 'NOT_A_MEMBER', 'You are not an approved member of that workspace.');
    }
    await prisma.user.update({
      where: { id: req.userId },
      data: { activeOrganizationId: orgId },
    });
    const updated = await prisma.user.findUnique({
      where: { id: req.userId },
      select: USER_SELECT,
    });
    const active = activeMembershipFor(updated);
    let organization = active?.organization || null;
    if (organization) {
      organization = await archiveExpiredDeletion(prisma, organization, { themeSettings: true });
    }
    res.json({
      user: safeUserPayload(updated, {
        membership: active ? { ...active, organization } : null,
        organization,
      }),
    });
  } catch (error) {
    console.error('Switch active org error:', error);
    sendError(res, 500, 'SWITCH_ORG_FAILED', 'Failed to switch workspace.');
  }
});


export default router;
