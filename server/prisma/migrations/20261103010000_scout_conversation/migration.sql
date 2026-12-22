-- Scout server-side conversation history (V2 §9.3). One rolling row per
-- member/workspace; the scout-cleanup job removes rows older than 30 days.
CREATE TABLE IF NOT EXISTS "ScoutConversation" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "messages" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ScoutConversation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ScoutConversation_userId_organizationId_key"
  ON "ScoutConversation"("userId", "organizationId");
CREATE INDEX IF NOT EXISTS "ScoutConversation_organizationId_updatedAt_idx"
  ON "ScoutConversation"("organizationId", "updatedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutConversation_userId_fkey'
  ) THEN
    ALTER TABLE "ScoutConversation"
      ADD CONSTRAINT "ScoutConversation_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ScoutConversation_organizationId_fkey'
  ) THEN
    ALTER TABLE "ScoutConversation"
      ADD CONSTRAINT "ScoutConversation_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "ScoutConversation" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scout_conversation_select" ON "ScoutConversation";
CREATE POLICY "scout_conversation_select" ON "ScoutConversation"
  FOR SELECT USING (app_owns_user("userId") OR app_is_global_admin());

DROP POLICY IF EXISTS "scout_conversation_insert" ON "ScoutConversation";
CREATE POLICY "scout_conversation_insert" ON "ScoutConversation"
  FOR INSERT WITH CHECK (app_owns_user("userId") OR app_is_global_admin());

DROP POLICY IF EXISTS "scout_conversation_update" ON "ScoutConversation";
CREATE POLICY "scout_conversation_update" ON "ScoutConversation"
  FOR UPDATE USING (app_owns_user("userId") OR app_is_global_admin())
  WITH CHECK (app_owns_user("userId") OR app_is_global_admin());

DROP POLICY IF EXISTS "scout_conversation_delete" ON "ScoutConversation";
CREATE POLICY "scout_conversation_delete" ON "ScoutConversation"
  FOR DELETE USING (app_owns_user("userId") OR app_is_global_admin());
