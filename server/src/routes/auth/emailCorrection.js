import express from 'express';
import { sendError, bcrypt, prisma, authenticate, emailIdentityFilters, emailIndex, normalizeEmail, passwordInput, publicEmailPlaceholder, readEncrypted, shouldUsePepperedPasswords, userSecureData, mailConfigured, sendTransactionalEmail, generateOtpCode, hashOtp, OTP_TTL_MS, USER_SELECT, issueEmailVerification, sendVerificationThrottled } from './shared.js';

const router = express.Router();

router.post('/email/correction', authenticate, async (req, res) => {
  try {
    const { keepCurrent, currentPassword, newEmail, confirmEmail } = req.body;
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: USER_SELECT,
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    if (keepCurrent) {
      const email = readEncrypted(user, 'email', 'emailCiphertext', user.email || '');
      const issued = await issueEmailVerification(prisma, user, email);
      if (issued.throttled) return sendVerificationThrottled(res, issued.retryAfterMs);
      return res.json({
        message: 'Verification code sent to your current email address.',
        sent: !!issued.sent,
      });
    }

    if (!currentPassword || !newEmail || !confirmEmail) {
      return sendError(
        res,
        400,
        'ALL_FIELDS_REQUIRED',
        'Current password, new email, and confirmation are required.'
      );
    }
    if (newEmail.trim().toLowerCase() !== confirmEmail.trim().toLowerCase()) {
      return sendError(res, 400, 'EMAILS_DO_NOT_MATCH', 'New email and confirmation do not match.');
    }

    const peppered = shouldUsePepperedPasswords();
    const candidate = peppered ? passwordInput(currentPassword) : currentPassword;
    const validPassword = await bcrypt.compare(candidate, user.password);
    if (!validPassword) {
      return sendError(res, 400, 'CURRENT_PASSWORD_INCORRECT', 'Current password is incorrect.');
    }

    const normalized = normalizeEmail(newEmail);
    const newHash = emailIndex(normalized);
    const existing = await prisma.user.findFirst({
      where: { id: { not: req.userId }, OR: emailIdentityFilters(normalized) },
      select: { id: true },
    });
    if (existing) return sendError(res, 409, 'EMAIL_IN_USE', 'That email is already in use.');

    const secure = userSecureData({ email: normalized });
    const code = generateOtpCode();

    await prisma.user.update({
      where: { id: req.userId },
      data: {
        email: secure.email === normalized ? normalized : publicEmailPlaceholder(normalized),
        emailCiphertext: secure.emailCiphertext,
        emailHash: newHash,
        emailVerifiedAt: null,
        emailVerificationCodeHash: hashOtp(code),
        emailVerificationCodeExpiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    });

    if (mailConfigured()) {
      await sendTransactionalEmail({
        to: normalized,
        subject: 'P.R.O.S.E: Verify your new email address',
        text: `Your 6-digit P.R.O.S.E email verification code is: ${code}\n\nThis code expires in 10 minutes.`,
        html: `<p>Your 6-digit P.R.O.S.E email verification code is: <strong style="font-size:18px;letter-spacing:4px;">${code}</strong></p><p>This code expires in 10 minutes.</p>`,
      });
    }

    res.json({ message: 'Email updated. Please enter the verification code sent to your new address.' });
  } catch (error) {
    console.error('Email correction error:', error);
    sendError(res, 500, 'EMAIL_CORRECTION_FAILED', 'Failed to update email.');
  }
});

// ── Passkey express login ("Trust this device") ────────────────────────────

export default router;
