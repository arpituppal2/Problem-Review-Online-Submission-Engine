-- Account email verification (OTP). Additive and nullable-safe: existing
-- users get NULL emailVerifiedAt (unverified) until they opt in; no backfill
-- needed because verification is non-blocking and only affects new signups.
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "emailVerifiedAt" TIMESTAMP(3);

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "emailVerificationCodeHash" TEXT;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "emailVerificationCodeExpiresAt" TIMESTAMP(3);
