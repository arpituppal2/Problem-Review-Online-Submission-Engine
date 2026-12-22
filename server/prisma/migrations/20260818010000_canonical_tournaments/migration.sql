-- Canonical tournament identity for the V2 journey.
-- Existing public routes still read tournamentCode during the migration window;
-- backfill below links any already-grouped live rounds when a matching
-- tournament code exists.

ALTER TABLE "Tournament"
  ADD COLUMN IF NOT EXISTS "code" TEXT,
  ADD COLUMN IF NOT EXISTS "lifecycle" TEXT NOT NULL DEFAULT 'Draft',
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "Tournament_code_key" ON "Tournament"("code");
CREATE INDEX IF NOT EXISTS "Tournament_lifecycle_idx" ON "Tournament"("lifecycle");

-- Existing tournament rows predate the canonical code. Give each one a stable,
-- human-copyable code instead of leaving the new organizer surface unusable.
-- The TRN- prefix keeps generated legacy codes distinct from six-character
-- live-test codes; the UUID hash makes the value deterministic across deploys.
UPDATE "Tournament"
SET "code" = 'TRN-' || upper(substr(md5("id"), 1, 8))
WHERE "code" IS NULL;

ALTER TABLE "LiveTest"
  ADD COLUMN IF NOT EXISTS "tournamentId" TEXT;

CREATE INDEX IF NOT EXISTS "LiveTest_tournamentId_idx" ON "LiveTest"("tournamentId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LiveTest_tournamentId_fkey'
  ) THEN
    ALTER TABLE "LiveTest"
      ADD CONSTRAINT "LiveTest_tournamentId_fkey"
      FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Safe compatibility backfill: only link rows when a Tournament already uses
-- the same public code. We intentionally do not invent codes for old records;
-- that would make an unknown public identity look canonical.
UPDATE "LiveTest" AS live
SET "tournamentId" = tournament.id
FROM "Tournament" AS tournament
WHERE live."tournamentId" IS NULL
  AND live."tournamentCode" IS NOT NULL
  AND tournament."code" = live."tournamentCode";
