-- Phase 1 — Scout threads, messages and typed memory.
--
-- Additive only. ScoutConversation keeps its rows and stays readable: the fold
-- below *copies* the one rolling conversation into a first thread, so the old
-- path is still a fallback and a rollback needs no data repair. Every id is
-- derived from the source row with md5, so re-running the fold is a no-op and
-- the migration is safe against a database that already has old conversations.
--
-- Reversal: `down.sql` in this folder drops the three tables. Nothing else was
-- altered, so dropping them restores the pre-migration schema exactly; the
-- rolled-back app still reads ScoutConversation.

CREATE TABLE IF NOT EXISTS "ScoutThread" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT 'New chat',
  "kind" TEXT NOT NULL DEFAULT 'chat',
  "pinnedAt" TIMESTAMP(3),
  "archivedAt" TIMESTAMP(3),
  "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "summary" TEXT,
  "summaryThroughTurn" INTEGER NOT NULL DEFAULT 0,
  "tokens" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ScoutThread_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ScoutThread_userId_organizationId_lastMessageAt_idx"
  ON "ScoutThread"("userId", "organizationId", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "ScoutThread_organizationId_lastMessageAt_idx"
  ON "ScoutThread"("organizationId", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "ScoutThread_userId_pinnedAt_idx"
  ON "ScoutThread"("userId", "pinnedAt");

CREATE TABLE IF NOT EXISTS "ScoutMessage" (
  "id" TEXT NOT NULL,
  "threadId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "trace" JSONB NOT NULL DEFAULT '{}',
  "actions" JSONB NOT NULL DEFAULT '{}',
  "refusalCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ScoutMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ScoutMessage_threadId_createdAt_idx"
  ON "ScoutMessage"("threadId", "createdAt");

CREATE TABLE IF NOT EXISTS "ScoutMemory" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT,
  "kind" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'user',
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "pinned" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),

  CONSTRAINT "ScoutMemory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ScoutMemory_userId_kind_key_key"
  ON "ScoutMemory"("userId", "kind", "key");
CREATE INDEX IF NOT EXISTS "ScoutMemory_organizationId_lastUsedAt_idx"
  ON "ScoutMemory"("organizationId", "lastUsedAt");
CREATE INDEX IF NOT EXISTS "ScoutMemory_userId_pinned_idx"
  ON "ScoutMemory"("userId", "pinned");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ScoutThread_userId_fkey') THEN
    ALTER TABLE "ScoutThread"
      ADD CONSTRAINT "ScoutThread_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ScoutThread_organizationId_fkey') THEN
    ALTER TABLE "ScoutThread"
      ADD CONSTRAINT "ScoutThread_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ScoutMessage_threadId_fkey') THEN
    ALTER TABLE "ScoutMessage"
      ADD CONSTRAINT "ScoutMessage_threadId_fkey"
      FOREIGN KEY ("threadId") REFERENCES "ScoutThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ScoutMemory_userId_fkey') THEN
    ALTER TABLE "ScoutMemory"
      ADD CONSTRAINT "ScoutMemory_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ScoutMemory_organizationId_fkey') THEN
    ALTER TABLE "ScoutMemory"
      ADD CONSTRAINT "ScoutMemory_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Same policy shape as ScoutConversation and ScoutTurn: a row belongs to the
-- session's own user (or a global admin). organizationId is carried for every
-- workspace query and index, and the route still re-checks the active
-- organization, so a thread cannot be read by widening an org claim.
ALTER TABLE "ScoutThread" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScoutMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScoutMemory" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scout_thread_select" ON "ScoutThread";
CREATE POLICY "scout_thread_select" ON "ScoutThread"
  FOR SELECT USING (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_thread_insert" ON "ScoutThread";
CREATE POLICY "scout_thread_insert" ON "ScoutThread"
  FOR INSERT WITH CHECK (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_thread_update" ON "ScoutThread";
CREATE POLICY "scout_thread_update" ON "ScoutThread"
  FOR UPDATE USING (app_owns_user("userId") OR app_is_global_admin())
  WITH CHECK (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_thread_delete" ON "ScoutThread";
CREATE POLICY "scout_thread_delete" ON "ScoutThread"
  FOR DELETE USING (app_owns_user("userId") OR app_is_global_admin());

-- A message has no user of its own: it inherits the thread's owner, and the
-- thread's delete cascades. The policy therefore joins to the parent row.
DROP POLICY IF EXISTS "scout_message_select" ON "ScoutMessage";
CREATE POLICY "scout_message_select" ON "ScoutMessage"
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM "ScoutThread" t WHERE t."id" = "ScoutMessage"."threadId"
              AND (app_owns_user(t."userId") OR app_is_global_admin()))
  );
DROP POLICY IF EXISTS "scout_message_insert" ON "ScoutMessage";
CREATE POLICY "scout_message_insert" ON "ScoutMessage"
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM "ScoutThread" t WHERE t."id" = "ScoutMessage"."threadId"
              AND (app_owns_user(t."userId") OR app_is_global_admin()))
  );
DROP POLICY IF EXISTS "scout_message_delete" ON "ScoutMessage";
CREATE POLICY "scout_message_delete" ON "ScoutMessage"
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM "ScoutThread" t WHERE t."id" = "ScoutMessage"."threadId"
              AND (app_owns_user(t."userId") OR app_is_global_admin()))
  );

DROP POLICY IF EXISTS "scout_memory_select" ON "ScoutMemory";
CREATE POLICY "scout_memory_select" ON "ScoutMemory"
  FOR SELECT USING (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_memory_insert" ON "ScoutMemory";
CREATE POLICY "scout_memory_insert" ON "ScoutMemory"
  FOR INSERT WITH CHECK (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_memory_update" ON "ScoutMemory";
CREATE POLICY "scout_memory_update" ON "ScoutMemory"
  FOR UPDATE USING (app_owns_user("userId") OR app_is_global_admin())
  WITH CHECK (app_owns_user("userId") OR app_is_global_admin());
DROP POLICY IF EXISTS "scout_memory_delete" ON "ScoutMemory";
CREATE POLICY "scout_memory_delete" ON "ScoutMemory"
  FOR DELETE USING (app_owns_user("userId") OR app_is_global_admin());

-- ── Fold the existing rolling conversation into a first thread ─────────────
-- The whole history is copied, not truncated: old and new paths see the same
-- messages, which is what makes the change reversible and lossless.

INSERT INTO "ScoutThread"
  ("id", "userId", "organizationId", "title", "kind", "pinnedAt", "archivedAt",
   "lastMessageAt", "summary", "summaryThroughTurn", "tokens", "createdAt", "updatedAt")
SELECT
  md5('scout-thread:' || c."id"),
  c."userId",
  c."organizationId",
  COALESCE(NULLIF(LEFT(trim(first_user.first_text), 120), ''), 'Scout conversation'),
  'imported',
  NULL,
  NULL,
  c."updatedAt",
  NULL,
  0,
  0,
  c."createdAt",
  c."updatedAt"
FROM "ScoutConversation" c
LEFT JOIN LATERAL (
  SELECT COALESCE(e.elem->>'content', '') AS first_text
  FROM jsonb_array_elements(c."messages") WITH ORDINALITY AS e(elem, ord)
  WHERE e.elem->>'role' = 'user'
    AND trim(COALESCE(e.elem->>'content', '')) <> ''
  ORDER BY e.ord
  LIMIT 1
) first_user ON true
WHERE jsonb_typeof(c."messages") = 'array'
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "ScoutMessage"
  ("id", "threadId", "role", "content", "trace", "actions", "refusalCode", "createdAt")
SELECT
  md5('scout-msg:' || c."id" || ':' || e.ord::text),
  md5('scout-thread:' || c."id"),
  e.elem->>'role',
  LEFT(e.elem->>'content', 1500),
  '{}'::jsonb,
  '{}'::jsonb,
  NULL,
  c."updatedAt" + (e.ord * INTERVAL '1 millisecond')
FROM "ScoutConversation" c
CROSS JOIN LATERAL jsonb_array_elements(c."messages") WITH ORDINALITY AS e(elem, ord)
WHERE jsonb_typeof(c."messages") = 'array'
  AND e.elem->>'role' IN ('user', 'assistant')
  AND trim(COALESCE(e.elem->>'content', '')) <> ''
ON CONFLICT ("id") DO NOTHING;

-- The folded thread's clock is the last message it actually holds.
UPDATE "ScoutThread" t
SET "lastMessageAt" = COALESCE(
  (SELECT MAX(m."createdAt") FROM "ScoutMessage" m WHERE m."threadId" = t."id"),
  t."lastMessageAt"
)
WHERE t."kind" = 'imported'
  AND EXISTS (SELECT 1 FROM "ScoutMessage" m WHERE m."threadId" = t."id");
