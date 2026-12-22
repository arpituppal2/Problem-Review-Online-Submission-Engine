-- Link each round-scoped LiveCompetitor to the persistent TournamentCompetitor.
-- The column is nullable so historical live rows remain readable during the
-- migration window; new portal/live joins populate it going forward.

ALTER TABLE "LiveCompetitor"
  ADD COLUMN IF NOT EXISTS "tournamentCompetitorId" TEXT;

CREATE INDEX IF NOT EXISTS "LiveCompetitor_tournamentCompetitorId_idx"
  ON "LiveCompetitor"("tournamentCompetitorId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'LiveCompetitor_tournamentCompetitorId_fkey'
  ) THEN
    ALTER TABLE "LiveCompetitor"
      ADD CONSTRAINT "LiveCompetitor_tournamentCompetitorId_fkey"
      FOREIGN KEY ("tournamentCompetitorId") REFERENCES "TournamentCompetitor"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
