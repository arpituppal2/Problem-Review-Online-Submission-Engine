CREATE TABLE IF NOT EXISTS "password_resets" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "token" TEXT NOT NULL,
  "resetSessionHash" TEXT,
  "target_user_id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "generated_by_id" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "is_used" BOOLEAN NOT NULL DEFAULT false,
  "used_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "requester_ip" TEXT,
  "consumer_ip" TEXT,
  "requester_session_id" TEXT,
  "consumer_session_id" TEXT,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "password_resets_token_key" ON "password_resets"("token");
CREATE UNIQUE INDEX IF NOT EXISTS "password_resets_resetSessionHash_key" ON "password_resets"("resetSessionHash");
CREATE INDEX IF NOT EXISTS "password_resets_target_user_id_idx" ON "password_resets"("target_user_id");
CREATE INDEX IF NOT EXISTS "password_resets_organization_id_idx" ON "password_resets"("organization_id");
CREATE INDEX IF NOT EXISTS "password_resets_generated_by_id_idx" ON "password_resets"("generated_by_id");
CREATE INDEX IF NOT EXISTS "password_resets_expires_at_idx" ON "password_resets"("expires_at");

DO $$ BEGIN
  ALTER TABLE "password_resets"
    ADD CONSTRAINT "password_resets_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "password_resets"
    ADD CONSTRAINT "password_resets_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "password_resets"
    ADD CONSTRAINT "password_resets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "SecurityAuditLog" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT,
  "actorUserId" TEXT,
  "targetUserId" TEXT,
  "severity" TEXT NOT NULL DEFAULT 'info',
  "eventType" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "ipAddress" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SecurityAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SecurityAuditLog_organizationId_idx" ON "SecurityAuditLog"("organizationId");
CREATE INDEX IF NOT EXISTS "SecurityAuditLog_actorUserId_idx" ON "SecurityAuditLog"("actorUserId");
CREATE INDEX IF NOT EXISTS "SecurityAuditLog_targetUserId_idx" ON "SecurityAuditLog"("targetUserId");
CREATE INDEX IF NOT EXISTS "SecurityAuditLog_severity_idx" ON "SecurityAuditLog"("severity");
CREATE INDEX IF NOT EXISTS "SecurityAuditLog_eventType_idx" ON "SecurityAuditLog"("eventType");
CREATE INDEX IF NOT EXISTS "SecurityAuditLog_createdAt_idx" ON "SecurityAuditLog"("createdAt");

DO $$ BEGIN
  ALTER TABLE "SecurityAuditLog"
    ADD CONSTRAINT "SecurityAuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "SecurityAuditLog"
    ADD CONSTRAINT "SecurityAuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "SecurityAuditLog"
    ADD CONSTRAINT "SecurityAuditLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
