import express from 'express';
import bcrypt from 'bcryptjs';
import prisma from '../../lib/db.js';
import { sendError } from '../../lib/apiError.js';
import {
  ensureSupabaseIdentity,
  supabaseConfigured,
  updateSupabasePassword,
} from '../../lib/supabase.js';
import {
  emailIdentityFilters,
  normalizeEmail,
  normalizeTournamentCode,
  passwordInput,
  readEncrypted,
  shouldUsePepperedPasswords,
} from '../../lib/security.js';
import {
  availableTournamentCodeHash,
  settingsWithTournamentCode,
} from '../../lib/tournamentCodes.js';
import {
  createRawResetToken,
  hashResetToken,
  requestIp,
  requestSessionHash,
  writeSecurityAudit,
} from '../../lib/passwordResets.js';
import {
  generateOtpCode,
  hashOtp,
  OTP_TTL_MS,
  otpResendWaitMs,
  otpRetryAfterSeconds,
  verifyOtp,
} from '../../lib/otp.js';
import { mailConfigured, sendTransactionalEmail } from '../../lib/mail.js';
import { createRateLimiter, ipKeyGenerator } from '../../middleware/rateLimit.js';

const router = express.Router();

const OWNER_RECOVERY_FLOW = 'owner_account_recovery';
const OWNER_RECOVERY_LINK_TTL_MS = 60 * 60 * 1000;
const VERIFIED_SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 10;

const requestCodeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many recovery code requests. Wait a few minutes and try again.',
  keyGenerator: ipKeyGenerator,
});
const verifyCodeLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'Too many recovery verification attempts. Wait a few minutes and try again.',
  keyGenerator: ipKeyGenerator,
});

const recoveryError = (statusCode, code, message) =>
  Object.assign(new Error(message), { statusCode, publicCode: code });

const sendRecoveryError = (res, error) => {
  if (error?.statusCode) {
    return sendError(res, error.statusCode, error.publicCode || 'ACCOUNT_RECOVERY_FAILED', error.message);
  }
  console.error('Owner account recovery error:', error);
  return sendError(res, 500, 'ACCOUNT_RECOVERY_FAILED', 'Could not complete account recovery. Try again.');
};

const maskedEmail = (email) => {
  const [local, domain] = String(email || '').split('@');
  if (!local || !domain) return '';
  return `${local.slice(0, 1)}${'•'.repeat(Math.min(Math.max(local.length - 1, 2), 5))}@${domain}`;
};

const readRecovery = async (rawToken) => {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  const reset = await prisma.passwordReset.findUnique({
    where: { tokenHash: hashResetToken(token) },
    include: {
      targetUser: {
        select: {
          id: true,
          email: true,
          emailCiphertext: true,
          emailHash: true,
          supabaseUserId: true,
          disabled: true,
          accountDeletionStatus: true,
        },
      },
      organization: {
        select: { id: true, name: true, deletionStatus: true, tournamentCodeHash: true, inviteCode: true, settings: true },
      },
    },
  });
  if (
    !reset ||
    reset.flowType !== OWNER_RECOVERY_FLOW ||
    reset.isUsed ||
    reset.completedAt ||
    reset.expiresAt <= new Date() ||
    !reset.targetUser ||
    reset.targetUser.disabled ||
    (reset.targetUser.accountDeletionStatus && reset.targetUser.accountDeletionStatus !== 'active') ||
    reset.organization.deletionStatus !== 'active'
  ) {
    return null;
  }
  const membership = await prisma.organizationMembership.findUnique({
    where: {
      userId_organizationId: {
        userId: reset.targetUserId,
        organizationId: reset.organizationId,
      },
    },
    select: { status: true },
  });
  return membership?.status === 'approved' ? reset : null;
};

router.post('/account-recovery/inspect', async (req, res) => {
  try {
    const reset = await readRecovery(req.body?.token);
    if (!reset) return sendError(res, 400, 'INVALID_RECOVERY_LINK', 'This recovery link is invalid or expired.');
    const email = readEncrypted(reset.targetUser, 'email', 'emailCiphertext', '');
    if (!email || email === '__encrypted__') {
      return sendError(res, 400, 'INVALID_RECOVERY_LINK', 'This recovery link is invalid or expired.');
    }
    res.json({
      valid: true,
      workspaceName: reset.organization.name,
      emailHint: maskedEmail(email),
      expiresAt: reset.expiresAt,
    });
  } catch (error) {
    return sendRecoveryError(res, error);
  }
});

router.post('/account-recovery/request-code', requestCodeLimiter, async (req, res) => {
  try {
    const reset = await readRecovery(req.body?.token);
    if (!reset) return sendError(res, 400, 'INVALID_RECOVERY_LINK', 'This recovery link is invalid or expired.');

    const retryAfterMs = otpResendWaitMs(reset.recoveryOtpExpiresAt);
    if (retryAfterMs > 0 && reset.recoveryOtpHash) {
      return res.json({
        sent: true,
        retryAfterSeconds: otpRetryAfterSeconds(retryAfterMs),
        emailHint: maskedEmail(readEncrypted(reset.targetUser, 'email', 'emailCiphertext', '')),
        message: 'A recovery code was recently sent. Check the registered email inbox.',
      });
    }

    const email = readEncrypted(reset.targetUser, 'email', 'emailCiphertext', '');
    if (!email || email === '__encrypted__' || !email.includes('@')) {
      return sendError(res, 503, 'RECOVERY_EMAIL_UNAVAILABLE', 'The registered email could not be reached. Contact support.');
    }
    if (!mailConfigured()) {
      return sendError(res, 503, 'RECOVERY_EMAIL_UNAVAILABLE', 'Email delivery is temporarily unavailable. Contact support.');
    }

    const code = generateOtpCode();
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);
    await prisma.passwordReset.update({
      where: { id: reset.id },
      data: {
        recoveryOtpHash: hashOtp(code),
        recoveryOtpExpiresAt: expiresAt,
        recoveryOtpAttempts: 0,
        recoveryVerifiedAt: null,
        resetSessionHash: null,
      },
    });

    const sent = await sendTransactionalEmail({
      to: email,
      subject: `P.R.O.S.E: ${reset.organization.name} account recovery code`,
      text: `Your 6-digit account recovery code is ${code}. It expires in 10 minutes. If you did not request account recovery, you can ignore this email.`,
    });
    if (!sent) {
      await prisma.passwordReset.update({
        where: { id: reset.id },
        data: { recoveryOtpHash: null, recoveryOtpExpiresAt: null },
      }).catch(() => {});
      return sendError(res, 503, 'RECOVERY_EMAIL_UNAVAILABLE', 'Email delivery is temporarily unavailable. Try again later.');
    }

    res.json({
      sent: true,
      emailHint: maskedEmail(email),
      message: 'A recovery code was sent to the registered email address.',
    });
  } catch (error) {
    return sendRecoveryError(res, error);
  }
});

router.post('/account-recovery/verify-code', verifyCodeLimiter, async (req, res) => {
  try {
    const reset = await readRecovery(req.body?.token);
    if (!reset) return sendError(res, 400, 'INVALID_RECOVERY_LINK', 'This recovery link is invalid or expired.');
    const now = new Date();
    if (
      !reset.recoveryOtpHash ||
      !reset.recoveryOtpExpiresAt ||
      reset.recoveryOtpExpiresAt <= now ||
      reset.recoveryOtpAttempts >= MAX_OTP_ATTEMPTS
    ) {
      return sendError(res, 400, 'RECOVERY_CODE_EXPIRED', 'This recovery code has expired. Request a new code.');
    }

    if (!verifyOtp(String(req.body?.code || '').trim(), reset.recoveryOtpHash)) {
      const updated = await prisma.passwordReset.updateMany({
        where: {
          id: reset.id,
          flowType: OWNER_RECOVERY_FLOW,
          recoveryOtpHash: reset.recoveryOtpHash,
          recoveryOtpAttempts: { lt: MAX_OTP_ATTEMPTS },
          recoveryOtpExpiresAt: { gt: now },
          isUsed: false,
          completedAt: null,
        },
        data: { recoveryOtpAttempts: { increment: 1 } },
      });
      if (!updated.count) {
        return sendError(res, 400, 'RECOVERY_CODE_EXPIRED', 'This recovery code has expired. Request a new code.');
      }
      return sendError(res, 400, 'INVALID_RECOVERY_CODE', 'That recovery code is incorrect. Try again.');
    }

    const recoverySessionToken = createRawResetToken();
    const verified = await prisma.passwordReset.updateMany({
      where: {
        id: reset.id,
        flowType: OWNER_RECOVERY_FLOW,
        recoveryOtpHash: reset.recoveryOtpHash,
        recoveryOtpExpiresAt: { gt: now },
        recoveryOtpAttempts: { lt: MAX_OTP_ATTEMPTS },
        isUsed: false,
        completedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        recoveryOtpHash: null,
        recoveryOtpExpiresAt: null,
        recoveryVerifiedAt: now,
        resetSessionHash: hashResetToken(recoverySessionToken),
      },
    });
    if (!verified.count) {
      return sendError(res, 400, 'RECOVERY_CODE_EXPIRED', 'This recovery code has expired. Request a new code.');
    }

    await writeSecurityAudit(prisma, {
      organizationId: reset.organizationId,
      actorUserId: reset.targetUserId,
      targetUserId: reset.targetUserId,
      severity: 'info',
      eventType: 'owner_account_recovery.email_verified',
      message: 'A member verified their registered email for owner-issued account recovery.',
      metadata: { resetId: reset.id },
      ipAddress: requestIp(req),
    });
    res.json({ recoverySessionToken, message: 'Email verified. Choose a new password and team code.' });
  } catch (error) {
    return sendRecoveryError(res, error);
  }
});

router.post('/account-recovery/complete', async (req, res) => {
  try {
    const {
      recoverySessionToken,
      newPassword,
      confirmPassword,
      teamCode,
      confirmTeamCode,
    } = req.body || {};
    if (!recoverySessionToken || !newPassword || !confirmPassword || !teamCode || !confirmTeamCode) {
      return sendError(res, 400, 'ALL_FIELDS_ARE_REQUIRED', 'Enter and confirm the new password and team code.');
    }
    if (String(newPassword) !== String(confirmPassword)) {
      return sendError(res, 400, 'PASSWORDS_DO_NOT_MATCH', 'Passwords do not match.');
    }
    if (String(newPassword).length < 8) {
      return sendError(res, 400, 'PASSWORD_TOO_SHORT', 'Password must be at least 8 characters.');
    }
    const normalizedTeamCode = normalizeTournamentCode(teamCode);
    if (normalizedTeamCode !== normalizeTournamentCode(confirmTeamCode)) {
      return sendError(res, 400, 'TEAM_CODES_DO_NOT_MATCH', 'Team codes do not match.');
    }

    const now = new Date();
    const sessionHash = hashResetToken(recoverySessionToken);
    const reset = await prisma.passwordReset.findUnique({
      where: { resetSessionHash: sessionHash },
      include: {
        targetUser: {
          select: {
            id: true,
            email: true,
            emailCiphertext: true,
            supabaseUserId: true,
            disabled: true,
            accountDeletionStatus: true,
          },
        },
        organization: {
          select: { id: true, name: true, deletionStatus: true, tournamentCodeHash: true, inviteCode: true, settings: true },
        },
      },
    });
    if (
      !reset ||
      reset.flowType !== OWNER_RECOVERY_FLOW ||
      reset.isUsed ||
      reset.completedAt ||
      reset.expiresAt <= now ||
      !reset.recoveryVerifiedAt ||
      now.getTime() - reset.recoveryVerifiedAt.getTime() > VERIFIED_SESSION_TTL_MS
    ) {
      return sendError(res, 400, 'INVALID_RECOVERY_SESSION', 'This recovery session has expired. Open the link and request a new code.');
    }
    if (
      reset.targetUser.disabled ||
      (reset.targetUser.accountDeletionStatus && reset.targetUser.accountDeletionStatus !== 'active') ||
      reset.organization.deletionStatus !== 'active'
    ) {
      return sendError(res, 400, 'INVALID_RECOVERY_SESSION', 'This recovery session is no longer available.');
    }

    const membership = await prisma.organizationMembership.findUnique({
      where: { userId_organizationId: { userId: reset.targetUserId, organizationId: reset.organizationId } },
      select: { status: true },
    });
    if (membership?.status !== 'approved') {
      return sendError(res, 400, 'INVALID_RECOVERY_SESSION', 'This recovery session is no longer available.');
    }

    let nextTeamCodeHash;
    try {
      nextTeamCodeHash = await availableTournamentCodeHash(prisma, normalizedTeamCode, {
        excludeOrganizationId: reset.organizationId,
      });
    } catch (error) {
      if (error?.statusCode) {
        return sendError(res, error.statusCode, error.publicCode || 'TEAM_CODE_UNAVAILABLE', error.message);
      }
      throw error;
    }

    if (reset.targetUser.supabaseUserId && !(await updateSupabasePassword(reset.targetUser.supabaseUserId, newPassword))) {
      return sendError(res, 503, 'PASSWORD_SYNC_FAILED', 'Password update is temporarily unavailable. Try again.');
    }
    if (!reset.targetUser.supabaseUserId && supabaseConfigured() &&
        !(await ensureSupabaseIdentity(prisma, reset.targetUser, newPassword))) {
      return sendError(res, 503, 'PASSWORD_SYNC_FAILED', 'Password update is temporarily unavailable. Try again.');
    }

    const hashedPassword = await bcrypt.hash(
      shouldUsePepperedPasswords() ? passwordInput(newPassword) : newPassword,
      10,
    );
    const nextSettings = settingsWithTournamentCode(reset.organization.settings || {}, normalizedTeamCode);
    await prisma.$transaction(async (tx) => {
      const currentUser = await tx.user.findUnique({
        where: { id: reset.targetUserId },
        select: { disabled: true, accountDeletionStatus: true },
      });
      const currentMembership = await tx.organizationMembership.findUnique({
        where: { userId_organizationId: { userId: reset.targetUserId, organizationId: reset.organizationId } },
        select: { status: true },
      });
      const currentOrganization = await tx.organization.findUnique({
        where: { id: reset.organizationId },
        select: { deletionStatus: true },
      });
      if (
        !currentUser ||
        currentUser.disabled ||
        (currentUser.accountDeletionStatus && currentUser.accountDeletionStatus !== 'active') ||
        currentMembership?.status !== 'approved' ||
        currentOrganization?.deletionStatus !== 'active'
      ) {
        throw recoveryError(400, 'INVALID_RECOVERY_SESSION', 'This recovery session is no longer available.');
      }

      const consumed = await tx.passwordReset.updateMany({
        where: {
          id: reset.id,
          flowType: OWNER_RECOVERY_FLOW,
          resetSessionHash: sessionHash,
          recoveryVerifiedAt: { gte: new Date(Date.now() - VERIFIED_SESSION_TTL_MS) },
          expiresAt: { gt: new Date() },
          isUsed: false,
          completedAt: null,
        },
        data: {
          isUsed: true,
          usedAt: new Date(),
          completedAt: new Date(),
          resetSessionHash: null,
          recoveryOtpHash: null,
          recoveryOtpExpiresAt: null,
        },
      });
      if (!consumed.count) {
        throw recoveryError(400, 'INVALID_RECOVERY_SESSION', 'This recovery session has expired or was already used.');
      }

      await tx.user.update({
        where: { id: reset.targetUserId },
        data: {
          password: hashedPassword,
          passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
          sessionVersion: { increment: 1 },
        },
      });
      await tx.passkeyCredential.deleteMany({ where: { userId: reset.targetUserId } });
      await tx.organization.update({
        where: { id: reset.organizationId },
        data: {
          tournamentCodeHash: nextTeamCodeHash,
          inviteCode: null,
          settings: nextSettings,
        },
      });
      await writeSecurityAudit(tx, {
        organizationId: reset.organizationId,
        actorUserId: reset.targetUserId,
        targetUserId: reset.targetUserId,
        severity: 'warning',
        eventType: 'owner_account_recovery.completed',
        message: 'A member completed owner-issued account recovery and changed the shared team code.',
        metadata: { resetId: reset.id, generatedById: reset.generatedById },
        ipAddress: requestIp(req),
      });
    });

    res.json({
      message: 'Your password and this workspace’s shared team code have been updated. Sign in with both new credentials.',
    });
  } catch (error) {
    return sendRecoveryError(res, error);
  }
});

export {
  OWNER_RECOVERY_FLOW,
  OWNER_RECOVERY_LINK_TTL_MS,
  emailIdentityFilters,
};
export default router;
