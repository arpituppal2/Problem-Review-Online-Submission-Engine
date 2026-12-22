-- ScoutMessage actions are mutable: PATCH /api/ai/scout/messages/:id/actions
-- records proposal decisions and POST /api/ai/scout/turns/:id/feedback records
-- thumbs up/down on the same JSON column. The original scout_threads migration
-- enabled RLS with SELECT, INSERT and DELETE policies only, so an RLS-enforced
-- deploy rejected every UPDATE with a 500 ("Could not record that decision.").
-- Idempotent: db-setup.js re-runs every file on each deploy/boot.
ALTER TABLE "ScoutMessage" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scout_message_update" ON "ScoutMessage";
CREATE POLICY "scout_message_update" ON "ScoutMessage"
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM "ScoutThread" t WHERE t."id" = "ScoutMessage"."threadId"
              AND (app_owns_user(t."userId") OR app_is_global_admin()))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM "ScoutThread" t WHERE t."id" = "ScoutMessage"."threadId"
              AND (app_owns_user(t."userId") OR app_is_global_admin()))
  );
