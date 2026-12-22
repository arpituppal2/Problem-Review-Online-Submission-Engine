-- Durable Scout turns and user-reported replies.
--
-- ScoutTurn keeps the message/reply the user already saw plus event names, the
-- server-resolved problem id and a page category. ScoutReport snapshots one of
-- the caller's own turns for owner review; it is a log entry only and has no
-- effect on proposals, ratings or review state.
CREATE TABLE IF NOT EXISTS "ScoutTurn" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "problemId" TEXT,
  "pageKind" TEXT NOT NULL DEFAULT 'unknown',
  "message" TEXT NOT NULL,
  "reply" TEXT,
  "refusalCode" TEXT,
  "events" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ScoutTurn_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ScoutTurn_userId_createdAt_idx"
  ON "ScoutTurn"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "ScoutTurn_organizationId_createdAt_idx"
  ON "ScoutTurn"("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "ScoutTurn_problemId_idx"
  ON "ScoutTurn"("problemId");

CREATE TABLE IF NOT EXISTS "ScoutReport" (
  "id" TEXT NOT NULL,
  "turnId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "problemId" TEXT,
  "pageKind" TEXT NOT NULL DEFAULT 'unknown',
  "message" TEXT NOT NULL,
  "reply" TEXT,
  "refusalCode" TEXT,
  "events" JSONB NOT NULL DEFAULT '{}',
  "reason" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ScoutReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ScoutReport_turnId_userId_key"
  ON "ScoutReport"("turnId", "userId");

CREATE INDEX IF NOT EXISTS "ScoutReport_organizationId_createdAt_idx"
  ON "ScoutReport"("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "ScoutReport_userId_createdAt_idx"
  ON "ScoutReport"("userId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutTurn_userId_fkey'
  ) THEN
    ALTER TABLE "ScoutTurn"
      ADD CONSTRAINT "ScoutTurn_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutTurn_organizationId_fkey'
  ) THEN
    ALTER TABLE "ScoutTurn"
      ADD CONSTRAINT "ScoutTurn_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutReport_turnId_fkey'
  ) THEN
    ALTER TABLE "ScoutReport"
      ADD CONSTRAINT "ScoutReport_turnId_fkey"
      FOREIGN KEY ("turnId") REFERENCES "ScoutTurn"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutReport_userId_fkey'
  ) THEN
    ALTER TABLE "ScoutReport"
      ADD CONSTRAINT "ScoutReport_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutReport_organizationId_fkey'
  ) THEN
    ALTER TABLE "ScoutReport"
      ADD CONSTRAINT "ScoutReport_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
