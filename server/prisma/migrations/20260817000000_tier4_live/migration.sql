-- Tier 4 (adjacent gaps): per-competitor accommodations, live-test roster,
-- and portal appeal messages. All additive and nullable-safe.

-- T4-2: per-competitor extended-time override (null = inherit exam duration).
ALTER TABLE "LiveCompetitor"
  ADD COLUMN IF NOT EXISTS "durationMinutes" INTEGER;

-- T4-4: authoritative roster for reconciliation (JSON array of
-- [{ externalId, name }]); null = no roster uploaded yet.
ALTER TABLE "LiveTest"
  ADD COLUMN IF NOT EXISTS "roster" JSONB;

-- T4-3: appeal messages on the portal thread ("message" | "appeal") + the
-- problem/slot being appealed.
ALTER TABLE "PortalMessage"
  ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'message';
ALTER TABLE "PortalMessage"
  ADD COLUMN IF NOT EXISTS "problemRef" TEXT;
