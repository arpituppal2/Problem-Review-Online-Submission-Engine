import crypto from 'crypto';

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_LENGTH = 6;

// How long a freshly issued code counts as "already in the inbox". Without
// this, every impatient second click sent another email and invalidated the
// code the person was looking at.
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

// Remaining wait before another code may be issued. The issue time is derived
// from the stored expiry (issued at = expiresAt - OTP_TTL_MS), so idempotence
// costs no column and no extra bookkeeping. 0 means "send now".
export const otpResendWaitMs = (expiresAt, now = Date.now()) => {
  if (!expiresAt) return 0;
  const issuedAt = new Date(expiresAt).getTime() - OTP_TTL_MS;
  if (!Number.isFinite(issuedAt)) return 0;
  return Math.max(0, issuedAt + OTP_RESEND_COOLDOWN_MS - now);
};

// Seconds to ask the caller to wait, rounded up so the copy never says 0s.
export const otpRetryAfterSeconds = (waitMs) => Math.ceil(Math.max(0, waitMs) / 1000);

// Crypto-random 6-digit code, zero-padded to a fixed width.
export const generateOtpCode = () => String(crypto.randomInt(0, 1000000)).padStart(OTP_LENGTH, '0');

// sha256 hex of the code. Only the hash is stored, never the raw code.
export const hashOtp = (code) =>
  crypto
    .createHash('sha256')
    .update(String(code || ''), 'utf8')
    .digest('hex');

// Constant-time compare so timing does not leak code length/prefix.
export const verifyOtp = (code, expectedHash) => {
  if (!code || !expectedHash) return false;
  const a = Buffer.from(hashOtp(code), 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};
