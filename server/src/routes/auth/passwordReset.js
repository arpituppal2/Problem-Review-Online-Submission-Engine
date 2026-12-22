import express from 'express';
import { sendError, bcrypt, jwt, prisma, supabaseConfigured, sendSupabasePasswordResetEmail, decodeOptionalUser, emailIndex, isOwnerEmail, isOwnerTournamentCode, normalizeEmail, normalizeTournamentCode, passwordInput, shouldUsePepperedPasswords, tournamentCodeHash, serializeUser, supportMessageSecureData, supportTicketSecureData, createOwnerSecurityAlert, createRawResetToken, hashResetToken, requestIp, requestSessionHash, sameNetwork, writeSecurityAudit, mailConfigured, sendTransactionalEmail, generateOtpCode, hashOtp, OTP_TTL_MS, otpResendWaitMs, verifyOtp, resetIdentityAttemptsExhausted, USER_SELECT, findUserByEmail, resolveJoinLinkOrganization, invalidResetLinkMessage, invalidResetCredentialsMessage, otpRequestLimiter, otpVerifyLimiter } from './shared.js';
import { syncSupabasePassword } from '../../lib/supabase.js';
import { buildOtpResetUrl, clientBaseUrl } from '../../lib/passwordResets.js';

const router = express.Router();

router.post('/password-help', async (req, res) => {
  const submittedMessage = 'Request submitted. Your team P.R.O.S.E Managers will handle it.';
  try {
    const { email, tournamentCode, body } = req.body;
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || !tournamentCode) {
      return sendError(res, 400, 'EMAIL_AND_TEAM_CODE_ARE_REQUIRED', 'Email and team code are required.');
    }

    if (await isOwnerTournamentCode(prisma, tournamentCode)) {
      if (!isOwnerEmail(normalizedEmail)) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No owner account found with this email.');
      }
      return res.json({ message: submittedMessage });
    }

    const organization = await prisma.organization.findUnique({
      where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
      select: { id: true, shortName: true },
    });

    if (!organization) {
      return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', 'This code does not exist.');
    }

    const user = await findUserByEmail(normalizedEmail);
    if (!user) {
      return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No account exists with this email address.');
    }

    // Real email recovery first: Supabase emails the user a reset link when
    // its SMTP provider is configured (OTP-style). On success we never create
    // a support ticket — the user self-serves. On failure (unconfigured,
    // rate-limited, or a pre-migration account with no Supabase identity) we
    // fall through to the manager support-ticket flow below.
    if (user) {
      let emailed = false;
      try {
        const redirectTo = `${clientBaseUrl()}/login`;
        emailed = await sendSupabasePasswordResetEmail(normalizedEmail, redirectTo);
      } catch {
        emailed = false;
      }
      if (emailed) {
        return res.json({
          message: 'If an account matches this team code, a password-reset link has been emailed to you.',
        });
      }
    }

    const note = String(body || '').trim();
    const ticketBody = [
      `Requester email: ${normalizedEmail}`,
      user ? 'Account match: yes' : 'Account match: no',
      note ? `Notes: ${note}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    await prisma.supportTicket.create({
      data: {
        organizationId: organization.id,
        userId: user?.id || null,
        category: 'password',
        currentPath: '/forgot-password',
        ...supportTicketSecureData({ subject: `Password help: ${normalizedEmail}`, body: ticketBody }),
        messages: {
          create: {
            authorId: user?.id || null,
            authorRole: 'user',
            ...supportMessageSecureData(ticketBody),
          },
        },
      },
    });

    res.json({ message: submittedMessage });
  } catch (error) {
    console.error('Password help request error:', error);
    sendError(res, 500, 'FAILED_TO_SUBMIT_PASSWORD_HELP_REQUEST', 'Failed to submit password help request.');
  }
});

router.get('/password-reset/consume', async (req, res) => {
  try {
    const rawToken = String(req.query.token || '').trim();
    if (!rawToken) return sendError(res, 400, 'INVALIDRESETLINKMESSAGE', invalidResetLinkMessage);
    const reset = await prisma.passwordReset.findUnique({
      where: { tokenHash: hashResetToken(rawToken) },
      include: {
        targetUser: { select: { id: true } },
        organization: { select: { id: true } },
      },
    });
    if (!reset || reset.flowType !== 'password_reset' || reset.isUsed || reset.completedAt || reset.expiresAt <= new Date()) {
      return sendError(res, 400, 'INVALIDRESETLINKMESSAGE', invalidResetLinkMessage);
    }

    const decoded = await decodeOptionalUser(req);
    if (decoded?.userId && decoded.userId !== reset.targetUserId) {
      await prisma.passwordReset.update({
        where: { id: reset.id },
        data: {
          isUsed: true,
          usedAt: new Date(),
          completedAt: new Date(),
          consumerIp: requestIp(req),
          consumerSessionId: requestSessionHash(req),
        },
      });
      await writeSecurityAudit(prisma, {
        organizationId: reset.organizationId,
        actorUserId: decoded.userId,
        targetUserId: reset.targetUserId,
        severity: 'high',
        eventType: 'password_reset_link_opened_by_other_session',
        message: 'Password reset link was opened while authenticated as a different user.',
        metadata: { resetId: reset.id },
        ipAddress: requestIp(req),
      });
      return sendError(res, 400, 'INVALIDRESETLINKMESSAGE', invalidResetLinkMessage);
    }

    const resetSessionToken = createRawResetToken();
    await prisma.passwordReset.update({
      where: { id: reset.id },
      data: {
        isUsed: true,
        usedAt: new Date(),
        resetSessionHash: hashResetToken(resetSessionToken),
        consumerIp: requestIp(req),
        consumerSessionId: requestSessionHash(req),
      },
    });
    await writeSecurityAudit(prisma, {
      organizationId: reset.organizationId,
      targetUserId: reset.targetUserId,
      severity: 'info',
      eventType: 'password_reset_link_consumed',
      message: 'Password reset link was consumed and the verification form was opened.',
      metadata: { resetId: reset.id },
      ipAddress: requestIp(req),
    });
    res.json({
      resetSessionToken,
      expiresAt: reset.expiresAt,
      message: 'Reset session ready.',
    });
  } catch (error) {
    console.error('Password reset consume error:', error);
    sendError(res, 500, 'FAILED_TO_VALIDATE_RESET_LINK', 'Failed to validate reset link.');
  }
});

router.post('/password-reset/complete', async (req, res) => {
  try {
    const { resetSessionToken, email, initials, tournamentCode, newPassword, confirmPassword } = req.body;
    if (!resetSessionToken || !email || !initials || !tournamentCode || !newPassword || !confirmPassword) {
      return sendError(res, 400, 'ALL_FIELDS_ARE_REQUIRED', 'All fields are required.');
    }
    if (newPassword !== confirmPassword) {
      return sendError(res, 400, 'PASSWORDS_DO_NOT_MATCH', 'Passwords do not match.');
    }
    if (String(newPassword).length < 8) {
      return sendError(
        res,
        400,
        'NEW_PASSWORD_MUST_BE_AT_LEAST_8_CHARACTERS',
        'New password must be at least 8 characters.'
      );
    }

    const reset = await prisma.passwordReset.findUnique({
      where: { resetSessionHash: hashResetToken(resetSessionToken) },
      include: {
        targetUser: {
          select: {
            id: true,
            email: true,
            emailCiphertext: true,
            emailHash: true,
            initials: true,
            supabaseUserId: true,
          },
        },
        organization: {
          select: {
            id: true,
            tournamentCodeHash: true,
            inviteCode: true,
          },
        },
      },
    });
    if (!reset || reset.flowType !== 'password_reset' || !reset.isUsed || reset.completedAt || reset.expiresAt <= new Date()) {
      return sendError(res, 400, 'INVALIDRESETLINKMESSAGE', invalidResetLinkMessage);
    }
    const decoded = await decodeOptionalUser(req);
    const currentSessionHash = requestSessionHash(req);
    if (
      (decoded?.userId && decoded.userId !== reset.targetUserId) ||
      (reset.consumerSessionId && reset.consumerSessionId !== currentSessionHash)
    ) {
      await prisma.passwordReset.update({
        where: { id: reset.id },
        data: {
          resetSessionHash: null,
          completedAt: new Date(),
          consumerIp: requestIp(req),
          consumerSessionId: currentSessionHash,
        },
      });
      await writeSecurityAudit(prisma, {
        organizationId: reset.organizationId,
        actorUserId: decoded?.userId || null,
        targetUserId: reset.targetUserId,
        severity: 'high',
        eventType: 'password_reset_session_mismatch',
        message: 'Password reset completion was blocked because the authenticated session changed.',
        metadata: { resetId: reset.id },
        ipAddress: requestIp(req),
      });
      return sendError(res, 400, 'INVALIDRESETLINKMESSAGE', invalidResetLinkMessage);
    }

    const safeUser = serializeUser(reset.targetUser);
    const emailOk = reset.targetUser.emailHash
      ? reset.targetUser.emailHash === emailIndex(email)
      : normalizeEmail(safeUser.email) === normalizeEmail(email);
    const initialsOk =
      String(reset.targetUser.initials || '')
        .trim()
        .toUpperCase() ===
      String(initials || '')
        .trim()
        .toUpperCase();
    const codeOk = reset.organization.tournamentCodeHash
      ? reset.organization.tournamentCodeHash === tournamentCodeHash(tournamentCode)
      : normalizeTournamentCode(reset.organization.inviteCode) === normalizeTournamentCode(tournamentCode);

    if (!emailOk || !initialsOk || !codeOk) {
      // One typo must not force a restart: keep the reset session alive for
      // a few identity retries, burning it only at the attempt cap so the
      // triple cannot be brute-forced inside the link TTL.
      const attempts = (reset.failedAttempts || 0) + 1;
      const exhausted = resetIdentityAttemptsExhausted(attempts);
      await prisma.passwordReset.update({
        where: { id: reset.id },
        data: exhausted
          ? {
              resetSessionHash: null,
              completedAt: new Date(),
              failedAttempts: { increment: 1 },
            }
          : { failedAttempts: { increment: 1 } },
      });
      await writeSecurityAudit(prisma, {
        organizationId: reset.organizationId,
        targetUserId: reset.targetUserId,
        severity: 'medium',
        eventType: 'password_reset_identity_failed',
        message: 'Password reset verification failed.',
        metadata: { resetId: reset.id },
        ipAddress: requestIp(req),
      });
      return sendError(res, 400, 'INVALIDRESETCREDENTIALSMESSAGE', invalidResetCredentialsMessage);
    }

    if (reset.targetUser.supabaseUserId || supabaseConfigured()) {
      const synced = await syncSupabasePassword(prisma, reset.targetUser, newPassword);
      if (!synced.user) {
        return sendError(res, 503, 'PASSWORD_SYNC_FAILED', 'Password update is temporarily unavailable. Try again.');
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: reset.targetUserId },
        data: {
          sessionVersion: { increment: 1 },
          password: await bcrypt.hash(
            shouldUsePepperedPasswords() ? passwordInput(newPassword) : newPassword,
            10
          ),
          passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
        },
      });

      // E1: keep the Supabase credential in sync so the dual-mode login doesn't
      // drift to the app-JWT fallback after a manager-generated reset.
      await tx.passkeyCredential.deleteMany({ where: { userId: reset.targetUserId } });

      await tx.passwordReset.update({
        where: { id: reset.id },
        data: {
          resetSessionHash: null,
          completedAt: new Date(),
          consumerIp: requestIp(req),
          consumerSessionId: requestSessionHash(req),
        },
      });
    });
    const ipMatchesManager = sameNetwork(reset.requesterIp, requestIp(req));
    await writeSecurityAudit(prisma, {
      organizationId: reset.organizationId,
      actorUserId: reset.generatedById,
      targetUserId: reset.targetUserId,
      severity: ipMatchesManager ? 'high' : 'info',
      eventType: ipMatchesManager ? 'password_reset_manager_takeover_suspected' : 'password_reset_completed',
      message: ipMatchesManager
        ? 'High Severity: Potential Manager Account Takeover Attempt.'
        : 'Password reset completed after link and identity verification.',
      metadata: {
        resetId: reset.id,
        requesterIp: reset.requesterIp,
        consumerIp: requestIp(req),
        sameNetwork: ipMatchesManager,
      },
      ipAddress: requestIp(req),
    });
    if (ipMatchesManager) {
      const body = [
        'High Severity: Potential Manager Account Takeover Attempt.',
        `Organization: ${reset.organizationId}`,
        `Reset ID: ${reset.id}`,
        `Manager user ID: ${reset.generatedById || 'unknown'}`,
        `Target user ID: ${reset.targetUserId}`,
        `Manager IP: ${reset.requesterIp || 'unknown'}`,
        `Reset IP: ${requestIp(req) || 'unknown'}`,
      ].join('\n');
      await createOwnerSecurityAlert(prisma, {
        organizationId: reset.organizationId,
        actorUserId: reset.generatedById,
        targetUserId: reset.targetUserId,
        subject: 'High Severity: Potential Manager Account Takeover Attempt',
        body,
      });
      console.warn(body);
    }

    res.json({ message: 'Password reset complete. You can now log in.' });
  } catch (error) {
    console.error('Password reset complete error:', error);
    sendError(res, 500, 'FAILED_TO_RESET_PASSWORD', 'Failed to reset password.');
  }
});

// ── V2 6-Digit OTP Password Reset Flow ────────────────────────────────────────
router.post('/password-reset/otp/request', otpRequestLimiter, async (req, res) => {
  try {
    const { email, tournamentCode, joinToken } = req.body;
    const joinTokenValue = String(joinToken || '').trim();
    const submittedMessage =
      'If an account matches this workspace and email, a 6-digit verification code has been sent.';
    if (!email || (!tournamentCode && !joinTokenValue)) {
      return sendError(
        res,
        400,
        'EMAIL_AND_TEAM_CODE_REQUIRED',
        'Email and workspace access are required.'
      );
    }
    const normalizedEmail = normalizeEmail(email);
    let user;
    let organizationId = null;

    if (joinTokenValue) {
      const organization = await resolveJoinLinkOrganization(joinTokenValue);
      if (!organization) {
        return sendError(res, 404, 'JOIN_LINK_INVALID', 'This join link is invalid or has expired.');
      }
      user = await findUserByEmail(normalizedEmail);
      if (!user) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No account exists with this email address.');
      }
      organizationId = organization.id;
    } else if (await isOwnerTournamentCode(prisma, tournamentCode)) {
      if (!isOwnerEmail(normalizedEmail)) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No owner account found with this email.');
      }
      user = await findUserByEmail(normalizedEmail);
      if (!user) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No owner account found with this email.');
      }
    } else {
      const organization = await prisma.organization.findUnique({
        where: { tournamentCodeHash: tournamentCodeHash(tournamentCode) },
        select: { id: true, shortName: true },
      });
      if (!organization) {
        return sendError(res, 404, 'TEAM_CODE_NOT_FOUND', 'This code does not exist.');
      }

      user = await findUserByEmail(normalizedEmail);
      if (!user) {
        return sendError(res, 404, 'ACCOUNT_NOT_FOUND', 'No account exists with this email address.');
      }
      organizationId = organization.id;
    }

    // Idempotent like the account-verification resends, but silent: this
    // response is deliberately generic for unknown addresses, so answering 429
    // would leak that the address exists. A code issued moments ago stays live
    // and no second email goes out; the challenge is re-signed either way so
    // the verify step keeps working.
    const resendWaitMs = otpResendWaitMs(user.emailVerificationCodeExpiresAt);
    const code = resendWaitMs > 0 ? null : generateOtpCode();
    if (code) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerificationCodeHash: hashOtp(code),
          emailVerificationCodeExpiresAt: new Date(Date.now() + OTP_TTL_MS),
        },
      });
    }

    const resetChallenge = jwt.sign(
      {
        purpose: 'password-reset-otp',
        userId: user.id,
        organizationId: organizationId || user.activeOrganizationId || undefined,
        email: normalizedEmail,
      },
      process.env.JWT_SECRET,
      { expiresIn: '15m' }
    );
    const resetLink = code ? buildOtpResetUrl(req, resetChallenge, code) : null;

    if (code && mailConfigured()) {
      await sendTransactionalEmail({
        to: normalizedEmail,
        subject: 'P.R.O.S.E: Your password reset code',
        text: `Your 6-digit P.R.O.S.E password reset code is: ${code}\n\nOpen this link to choose a new password: ${resetLink}\n\nThis code and link expire in 10 minutes. If you did not request a password reset, you can safely ignore this email.`,
        html: `<p>Your 6-digit P.R.O.S.E password reset code is: <strong style="font-size:18px;letter-spacing:4px;">${code}</strong></p><p><a href="${resetLink.replace(/&/g, '&amp;')}">Choose a new password</a></p><p>This code and link expire in 10 minutes. If you did not request a password reset, you can safely ignore this email.</p>`,
      });
    }

    return res.json({
      challenge: resetChallenge,
      email: normalizedEmail,
      message: submittedMessage,
    });
  } catch (error) {
    console.error('Password reset OTP request error:', error);
    sendError(res, 500, 'PASSWORD_RESET_REQUEST_FAILED', 'Failed to process password reset request.');
  }
});

router.post('/password-reset/otp/verify', otpVerifyLimiter, async (req, res) => {
  try {
    const { challenge, code, newPassword, confirmPassword } = req.body;
    if (!challenge || !code || !newPassword || !confirmPassword) {
      return sendError(res, 400, 'ALL_FIELDS_ARE_REQUIRED', 'All fields are required.');
    }
    if (newPassword !== confirmPassword) {
      return sendError(res, 400, 'PASSWORDS_DO_NOT_MATCH', 'Passwords do not match.');
    }
    if (String(newPassword).length < 8) {
      return sendError(res, 400, 'PASSWORD_TOO_SHORT', 'Password must be at least 8 characters.');
    }
    let payload;
    try {
      payload = jwt.verify(challenge, process.env.JWT_SECRET);
    } catch {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This reset session has expired. Request a new code.');
    }
    if (payload?.purpose !== 'password-reset-otp') {
      return sendError(res, 400, 'CHALLENGE_EXPIRED', 'This reset session has expired. Request a new code.');
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
    if (
      !user.emailVerificationCodeHash ||
      !user.emailVerificationCodeExpiresAt ||
      user.emailVerificationCodeExpiresAt <= new Date()
    ) {
      return sendError(res, 400, 'CODE_EXPIRED', 'Reset code has expired. Request a new one.');
    }
    if (!verifyOtp(String(code).trim(), user.emailVerificationCodeHash)) {
      return sendError(res, 400, 'INVALID_CODE', 'Invalid reset code.');
    }

    const hashedPassword = await bcrypt.hash(
      shouldUsePepperedPasswords() ? passwordInput(newPassword) : newPassword,
      10
    );

    if (user.supabaseUserId || supabaseConfigured()) {
      const synced = await syncSupabasePassword(prisma, user, newPassword);
      if (!synced.user) {
        return sendError(res, 503, 'PASSWORD_SYNC_FAILED', 'Password update is temporarily unavailable. Try again.');
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          sessionVersion: { increment: 1 },
          password: hashedPassword,
          passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
          emailVerificationCodeHash: null,
          emailVerificationCodeExpiresAt: null,
          emailVerifiedAt: user.emailVerifiedAt || new Date(),
        },
      });

      await tx.passkeyCredential.deleteMany({ where: { userId: user.id } });
    });

    return res.json({ message: 'Password updated successfully. You can now log in.' });
  } catch (error) {
    console.error('Password reset OTP verify error:', error);
    sendError(res, 500, 'PASSWORD_RESET_FAILED', 'Failed to update password.');
  }
});
// ── Legacy User One-Time Email Correction ─────────────────────────────────────

export default router;
