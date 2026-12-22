ALTER TABLE "password_resets"
  ADD COLUMN IF NOT EXISTS "flow_type" TEXT NOT NULL DEFAULT 'password_reset',
  ADD COLUMN IF NOT EXISTS "recovery_otp_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "recovery_otp_expires_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "recovery_otp_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "recovery_verified_at" TIMESTAMP(3);
