-- RLS audit fixes: private reads and member writes.
--
-- This migration runs after the schema-specific RLS files and is idempotent:
-- db-setup.js re-applies SQL files on each boot. It:
--   1. Removes peer reads from "User" for the Supabase data API and exposes
--      safe display fields through the narrow app_user_directory view. The
--      server RLS role keeps peer reads for Prisma relation joins.
--   2. Restricts conversation/message reads to conversation members and adds
--      the missing UPDATE policies plus manager moderation branches.
--   3. Restricts workspace invites/password resets and compiled exam PDFs.
--   4. Allows members to write their own saved views, review attempts, Elo
--      appeals, votes, reactions, and support messages within the target org.
--
-- rls_* helpers are SECURITY DEFINER to avoid policy recursion, and are locked
-- to the policy-evaluating roles.

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EloAppeal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionComment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionVote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionReaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionConversation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionConversationMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscussionMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupportTicketMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_resets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReviewAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SavedView" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompiledPdf" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkspaceInvite" ENABLE ROW LEVEL SECURITY;

-- True when the current app user is a member of this conversation.
CREATE OR REPLACE FUNCTION rls_conversation_member(conversation_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "DiscussionConversationMember" m
    WHERE m."conversationId" = conversation_id
      AND m."userId" = app_current_user_id()
  );
$$;

-- Feature-page access for same-org reads (compiled PDFs mirror /api/pdf's
-- requireWorkspaceAccess('exams') without granting every org member access).
CREATE OR REPLACE FUNCTION rls_page_access(org_id text, page_key text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  DECLARE
    uid text := app_current_user_id();
    mem record;
    role_def jsonb;
    val boolean;
  BEGIN
    IF uid IS NULL THEN RETURN false; END IF;
    SELECT om."role" AS role,
           om."pageAccess" AS page_access,
           om."manualOverride" AS manual_override,
           o."defaultPageAccess" AS default_pages,
           o."settings" AS settings
      INTO mem
      FROM "OrganizationMembership" om
      JOIN "Organization" o ON o.id = om."organizationId"
     WHERE om."userId" = uid
       AND om."organizationId" = org_id
       AND om.status = 'approved'
     LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF mem.role IN ('prose_manager', 'admin', 'owner') THEN RETURN true; END IF;
    IF mem.page_access IS NOT NULL AND (mem.page_access ? page_key) THEN
      RETURN COALESCE((mem.page_access ->> page_key)::boolean, false);
    END IF;
    IF mem.manual_override AND page_key IN ('feedback','exams','discussions','archive','hallOfFame','leaderboard') THEN
      RETURN true;
    END IF;
    IF mem.settings IS NOT NULL THEN
      SELECT r INTO role_def
        FROM jsonb_array_elements(COALESCE(mem.settings -> 'rolePolicy' -> 'roles', '[]'::jsonb)) r
       WHERE r ->> 'id' = mem.role
       LIMIT 1;
      IF role_def IS NOT NULL AND (role_def -> 'permissions' -> 'pages' ? page_key) THEN
        RETURN COALESCE((role_def -> 'permissions' -> 'pages' ->> page_key)::boolean, false);
      END IF;
    END IF;
    IF mem.default_pages IS NOT NULL AND (mem.default_pages ? page_key) THEN
      RETURN COALESCE((mem.default_pages ->> page_key)::boolean, false);
    END IF;
    val := CASE page_key
      WHEN 'dashboard' THEN true
      WHEN 'write' THEN true
      WHEN 'inventory' THEN true
      WHEN 'discussions' THEN true
      WHEN 'leaderboard' THEN true
      ELSE false
    END;
    RETURN val;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;
$$;

DO $do$
BEGIN
  REVOKE ALL ON FUNCTION public.rls_conversation_member(text) FROM public;
  REVOKE ALL ON FUNCTION public.rls_page_access(text, text) FROM public;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.rls_conversation_member(text) FROM anon;
    REVOKE ALL ON FUNCTION public.rls_page_access(text, text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.rls_conversation_member(text) FROM authenticated;
    REVOKE ALL ON FUNCTION public.rls_page_access(text, text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT EXECUTE ON FUNCTION public.rls_conversation_member(text) TO app_user;
    GRANT EXECUTE ON FUNCTION public.rls_page_access(text, text) TO app_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_test') THEN
    GRANT EXECUTE ON FUNCTION public.rls_conversation_member(text) TO rls_test;
    GRANT EXECUTE ON FUNCTION public.rls_page_access(text, text) TO rls_test;
  END IF;
END $do$;

-- ── User: self/admin only; peers use the narrow directory view ──────────
DROP POLICY IF EXISTS "user_select_self" ON "User";
CREATE POLICY "user_select_self" ON "User"
  FOR SELECT USING (
    app_owns_user(id::text)
    OR app_is_global_admin()
  );

DO $do$
DECLARE
  peer_roles text := '';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    peer_roles := 'app_user';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_test') THEN
    peer_roles := concat_ws(', ', nullif(peer_roles, ''), 'rls_test');
  END IF;
  IF peer_roles <> '' THEN
    EXECUTE 'DROP POLICY IF EXISTS "user_select_server_peer" ON "User"';
    EXECUTE format(
      'CREATE POLICY "user_select_server_peer" ON "User" FOR SELECT TO %s USING (app_org_peer(id::text))',
      peer_roles
    );
  END IF;
END $do$;

DROP VIEW IF EXISTS public.app_user_directory;
CREATE VIEW public.app_user_directory WITH (security_barrier = true) AS
  SELECT u.id, u."firstName", u."lastName", u.initials, u."photoUrl"
  FROM "User" u
  WHERE app_owns_user(u.id::text)
     OR app_org_peer(u.id::text)
     OR app_is_global_admin();

DO $do$
BEGIN
  REVOKE ALL ON public.app_user_directory FROM public;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.app_user_directory FROM anon;
    REVOKE SELECT ON "User" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE SELECT ON "User" FROM authenticated;
    GRANT SELECT ON public.app_user_directory TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT ON public.app_user_directory TO app_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_test') THEN
    GRANT SELECT ON public.app_user_directory TO rls_test;
  END IF;
END $do$;

-- ── EloAppeal: requester or manager/admin ───────────────────────────────
DROP POLICY IF EXISTS "eloappeal_insert" ON "EloAppeal";
CREATE POLICY "eloappeal_insert" ON "EloAppeal"
  FOR INSERT WITH CHECK (
    (
      app_owns_user("requestedById"::text)
      AND app_org_access((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    )
    OR app_org_write((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "eloappeal_update" ON "EloAppeal";
CREATE POLICY "eloappeal_update" ON "EloAppeal"
  FOR UPDATE USING (
    (
      app_owns_user("requestedById"::text)
      AND app_org_access((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    )
    OR app_org_write((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    OR app_is_global_admin()
  )
  WITH CHECK (
    (
      app_owns_user("requestedById"::text)
      AND app_org_access((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    )
    OR app_org_write((SELECT "organizationId" FROM "Problem" p WHERE p.id = "EloAppeal"."problemId"))
    OR app_is_global_admin()
  );

-- ── Discussion comments: author or manager moderation ───────────────────
DROP POLICY IF EXISTS "dcomment_update" ON "DiscussionComment";
CREATE POLICY "dcomment_update" ON "DiscussionComment"
  FOR UPDATE USING (
    app_owns_user("authorId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionPost" p WHERE p.id = "DiscussionComment"."postId"))
    OR app_is_global_admin()
  )
  WITH CHECK (
    app_owns_user("authorId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionPost" p WHERE p.id = "DiscussionComment"."postId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dcomment_delete" ON "DiscussionComment";
CREATE POLICY "dcomment_delete" ON "DiscussionComment"
  FOR DELETE USING (
    app_owns_user("authorId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionPost" p WHERE p.id = "DiscussionComment"."postId"))
    OR app_is_global_admin()
  );

-- ── Votes/reactions: self AND target row in the caller's workspace ──────
DROP POLICY IF EXISTS "dvote_insert" ON "DiscussionVote";
CREATE POLICY "dvote_insert" ON "DiscussionVote"
  FOR INSERT WITH CHECK (
    app_owns_user("userId"::text)
    AND (
      ("postId" IS NOT NULL AND app_org_access((SELECT "organizationId" FROM "DiscussionPost" p WHERE p.id = "DiscussionVote"."postId")))
      OR (
        "commentId" IS NOT NULL
        AND app_org_access((SELECT p."organizationId" FROM "DiscussionComment" c JOIN "DiscussionPost" p ON p.id = c."postId" WHERE c.id = "DiscussionVote"."commentId"))
      )
    )
  );

DROP POLICY IF EXISTS "dreact_insert" ON "DiscussionReaction";
CREATE POLICY "dreact_insert" ON "DiscussionReaction"
  FOR INSERT WITH CHECK (
    app_owns_user("userId"::text)
    AND (
      ("postId" IS NOT NULL AND app_org_access((SELECT "organizationId" FROM "DiscussionPost" p WHERE p.id = "DiscussionReaction"."postId")))
      OR (
        "commentId" IS NOT NULL
        AND app_org_access((SELECT p."organizationId" FROM "DiscussionComment" c JOIN "DiscussionPost" p ON p.id = c."postId" WHERE c.id = "DiscussionReaction"."commentId"))
      )
    )
  );

-- ── Conversations: members read/write; creator or manager deletes ───────
DROP POLICY IF EXISTS "dconv_select" ON "DiscussionConversation";
CREATE POLICY "dconv_select" ON "DiscussionConversation"
  FOR SELECT USING (
    rls_conversation_member(id::text)
    OR app_owns_user("createdById"::text)
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconv_insert" ON "DiscussionConversation";
CREATE POLICY "dconv_insert" ON "DiscussionConversation"
  FOR INSERT WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconv_update" ON "DiscussionConversation";
CREATE POLICY "dconv_update" ON "DiscussionConversation"
  FOR UPDATE USING (
    rls_conversation_member(id::text)
    OR app_owns_user("createdById"::text)
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  )
  WITH CHECK (
    rls_conversation_member(id::text)
    OR app_owns_user("createdById"::text)
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconv_delete" ON "DiscussionConversation";
CREATE POLICY "dconv_delete" ON "DiscussionConversation"
  FOR DELETE USING (
    app_owns_user("createdById"::text)
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconvmember_select" ON "DiscussionConversationMember";
CREATE POLICY "dconvmember_select" ON "DiscussionConversationMember"
  FOR SELECT USING (
    app_owns_user("userId"::text)
    OR rls_conversation_member("conversationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconvmember_insert" ON "DiscussionConversationMember";
CREATE POLICY "dconvmember_insert" ON "DiscussionConversationMember"
  FOR INSERT WITH CHECK (
    (app_owns_user("userId"::text) OR app_org_peer("userId"::text))
    AND EXISTS (
      SELECT 1 FROM "DiscussionConversation" c
      WHERE c.id = "DiscussionConversationMember"."conversationId"
        AND app_org_access(c."organizationId")
        AND (
          app_owns_user(c."createdById"::text)
          OR rls_conversation_member(c.id::text)
          OR app_org_write(c."organizationId")
        )
    )
  );

DROP POLICY IF EXISTS "dconvmember_update" ON "DiscussionConversationMember";
CREATE POLICY "dconvmember_update" ON "DiscussionConversationMember"
  FOR UPDATE USING (
    app_owns_user("userId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionConversationMember"."conversationId"))
    OR app_is_global_admin()
  )
  WITH CHECK (
    app_owns_user("userId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionConversationMember"."conversationId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dconvmember_delete" ON "DiscussionConversationMember";
CREATE POLICY "dconvmember_delete" ON "DiscussionConversationMember"
  FOR DELETE USING (
    app_owns_user("userId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionConversationMember"."conversationId"))
    OR app_is_global_admin()
  );

-- ── Messages: conversation-member reads; sender/manager updates ----------
DROP POLICY IF EXISTS "dmessage_select" ON "DiscussionMessage";
CREATE POLICY "dmessage_select" ON "DiscussionMessage"
  FOR SELECT USING (
    rls_conversation_member("conversationId")
    OR app_owns_user((SELECT c."createdById" FROM "DiscussionConversation" c WHERE c.id = "DiscussionMessage"."conversationId")::text)
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dmessage_insert" ON "DiscussionMessage";
CREATE POLICY "dmessage_insert" ON "DiscussionMessage"
  FOR INSERT WITH CHECK (
    (
      rls_conversation_member("conversationId")
      OR app_owns_user((SELECT c."createdById" FROM "DiscussionConversation" c WHERE c.id = "DiscussionMessage"."conversationId")::text)
    )
    AND app_owns_user("senderId"::text)
  );

DROP POLICY IF EXISTS "dmessage_update" ON "DiscussionMessage";
CREATE POLICY "dmessage_update" ON "DiscussionMessage"
  FOR UPDATE USING (
    (rls_conversation_member("conversationId") AND app_owns_user("senderId"::text))
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionMessage"."conversationId"))
    OR app_is_global_admin()
  )
  WITH CHECK (
    (rls_conversation_member("conversationId") AND app_owns_user("senderId"::text))
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionMessage"."conversationId"))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "dmessage_delete" ON "DiscussionMessage";
CREATE POLICY "dmessage_delete" ON "DiscussionMessage"
  FOR DELETE USING (
    app_owns_user("senderId"::text)
    OR app_org_write((SELECT "organizationId" FROM "DiscussionConversation" c WHERE c.id = "DiscussionMessage"."conversationId"))
    OR app_is_global_admin()
  );

-- ── Support messages: author must own the ticket's workspace/user ───────
DROP POLICY IF EXISTS "ticketmsg_insert" ON "SupportTicketMessage";
CREATE POLICY "ticketmsg_insert" ON "SupportTicketMessage"
  FOR INSERT WITH CHECK (
    (
      app_owns_user("authorId"::text)
      AND EXISTS (
        SELECT 1 FROM "SupportTicket" t
        WHERE t.id = "SupportTicketMessage"."ticketId"
          AND (
            (t."organizationId" IS NOT NULL AND app_org_access(t."organizationId"))
            OR app_owns_user(t."userId"::text)
          )
      )
    )
    OR EXISTS (
      SELECT 1 FROM "SupportTicket" t
      WHERE t.id = "SupportTicketMessage"."ticketId"
        AND t."organizationId" IS NOT NULL
        AND app_org_write(t."organizationId")
    )
    OR app_is_global_admin()
  );

-- ── Password resets: target user or workspace managers only ─────────────
DROP POLICY IF EXISTS "pr_select" ON "password_resets";
CREATE POLICY "pr_select" ON "password_resets"
  FOR SELECT USING (
    app_owns_user("target_user_id"::text)
    OR app_org_write("organization_id")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "pr_insert" ON "password_resets";
CREATE POLICY "pr_insert" ON "password_resets"
  FOR INSERT WITH CHECK (
    app_owns_user("target_user_id"::text)
    OR app_org_write("organization_id")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "pr_update" ON "password_resets";
CREATE POLICY "pr_update" ON "password_resets"
  FOR UPDATE USING (
    app_owns_user("target_user_id"::text)
    OR app_org_write("organization_id")
    OR app_is_global_admin()
  )
  WITH CHECK (
    app_owns_user("target_user_id"::text)
    OR app_org_write("organization_id")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "pr_delete" ON "password_resets";
CREATE POLICY "pr_delete" ON "password_resets"
  FOR DELETE USING (app_org_write("organization_id") OR app_is_global_admin());

-- ── Review attempts: owner writes, owner or manager deletes ─────────────
DROP POLICY IF EXISTS "review_attempt_insert" ON "ReviewAttempt";
CREATE POLICY "review_attempt_insert" ON "ReviewAttempt"
  FOR INSERT WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("userId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "review_attempt_update" ON "ReviewAttempt";
CREATE POLICY "review_attempt_update" ON "ReviewAttempt"
  FOR UPDATE USING (
    (app_org_access("organizationId") AND app_owns_user("userId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  )
  WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("userId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "review_attempt_delete" ON "ReviewAttempt";
CREATE POLICY "review_attempt_delete" ON "ReviewAttempt"
  FOR DELETE USING (
    (app_org_access("organizationId") AND app_owns_user("userId"::text))
    OR app_org_write("organizationId")
    OR app_is_global_admin()
  );

-- ── Saved views: creator owns writes inside an approved workspace ───────
DROP POLICY IF EXISTS "savedview_select" ON "SavedView";
CREATE POLICY "savedview_select" ON "SavedView"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "savedview_insert" ON "SavedView";
CREATE POLICY "savedview_insert" ON "SavedView"
  FOR INSERT WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "savedview_update" ON "SavedView";
CREATE POLICY "savedview_update" ON "SavedView"
  FOR UPDATE USING (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  )
  WITH CHECK (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "savedview_delete" ON "SavedView";
CREATE POLICY "savedview_delete" ON "SavedView"
  FOR DELETE USING (
    (app_org_access("organizationId") AND app_owns_user("createdById"::text))
    OR app_is_global_admin()
  );

-- ── Compiled exam PDFs: owner or same-org exams-page access ─────────────
DROP POLICY IF EXISTS "compiledpdf_select" ON "CompiledPdf";
CREATE POLICY "compiledpdf_select" ON "CompiledPdf"
  FOR SELECT USING (
    app_current_user_id() = "ownerId"
    OR (
      "organizationId" IS NOT NULL
      AND app_org_access("organizationId")
      AND rls_page_access("organizationId", 'exams')
    )
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "compiledpdf_insert" ON "CompiledPdf";
CREATE POLICY "compiledpdf_insert" ON "CompiledPdf"
  FOR INSERT WITH CHECK (
    (
      app_current_user_id() = "ownerId"
      AND ("organizationId" IS NULL OR app_org_access("organizationId"))
    )
    OR app_is_global_admin()
  );

DROP POLICY IF EXISTS "compiledpdf_update" ON "CompiledPdf";
CREATE POLICY "compiledpdf_update" ON "CompiledPdf"
  FOR UPDATE USING (app_current_user_id() = "ownerId" OR app_is_global_admin())
  WITH CHECK (app_current_user_id() = "ownerId" OR app_is_global_admin());

DROP POLICY IF EXISTS "compiledpdf_delete" ON "CompiledPdf";
CREATE POLICY "compiledpdf_delete" ON "CompiledPdf"
  FOR DELETE USING (app_current_user_id() = "ownerId" OR app_is_global_admin());

-- ── Workspace invites: managers/global admins only ──────────────────────
DROP POLICY IF EXISTS "workspace_invite_select" ON "WorkspaceInvite";
CREATE POLICY "workspace_invite_select" ON "WorkspaceInvite"
  FOR SELECT USING (app_org_write("organizationId") OR app_is_global_admin());
