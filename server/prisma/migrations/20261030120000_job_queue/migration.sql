-- PROSE V2 §10.6 — Postgres-backed job queue for compile / grade / notify / etc.
CREATE TABLE IF NOT EXISTS "Job" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Job_status_runAt_idx" ON "Job"("status", "runAt");

ALTER TABLE "Job" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "job_admin_all" ON "Job";
CREATE POLICY "job_admin_all" ON "Job"
  FOR ALL USING (app_is_global_admin());
