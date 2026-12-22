-- Lightweight first-party funnel telemetry for the onboarding wizard.
-- Rows are immutable: SELECT + INSERT only (no UPDATE/DELETE policies).

CREATE TABLE IF NOT EXISTS "FunnelEvent" (
  "id"             TEXT NOT NULL,
  "eventName"      TEXT NOT NULL,
  "organizationId" TEXT,
  "userId"         TEXT,
  "metadata"       JSONB NOT NULL DEFAULT '{}',
  "ipAddress"      TEXT,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FunnelEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "FunnelEvent_eventName_createdAt_idx"
  ON "FunnelEvent"("eventName", "createdAt");
CREATE INDEX IF NOT EXISTS "FunnelEvent_organizationId_idx"
  ON "FunnelEvent"("organizationId");
CREATE INDEX IF NOT EXISTS "FunnelEvent_userId_idx"
  ON "FunnelEvent"("userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FunnelEvent_organizationId_fkey') THEN
    ALTER TABLE "FunnelEvent"
      ADD CONSTRAINT "FunnelEvent_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FunnelEvent_userId_fkey') THEN
    ALTER TABLE "FunnelEvent"
      ADD CONSTRAINT "FunnelEvent_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "FunnelEvent" ENABLE ROW LEVEL SECURITY;

-- Org members and global admins can read their org's funnel data.
DROP POLICY IF EXISTS "funnellevent_select" ON "FunnelEvent";
CREATE POLICY "funnellevent_select" ON "FunnelEvent"
  FOR SELECT USING (
    (app_org_access("organizationId") OR "userId" IS NOT NULL AND app_owns_user("userId"::text))
    OR app_is_global_admin()
  );

-- Anyone with an app session can record an event; rows are immutable
-- (no UPDATE/DELETE policies), so telemetry cannot be tampered with.
DROP POLICY IF EXISTS "funnellevent_insert" ON "FunnelEvent";
CREATE POLICY "funnellevent_insert" ON "FunnelEvent"
  FOR INSERT WITH CHECK (
    app_owns_user("userId"::text)
    OR ("organizationId" IS NOT NULL AND app_org_write("organizationId"))
    OR app_is_global_admin()
  );
