-- Team chat: a compact Discussions extension surfaced as a global workspace
-- drawer. isTeamChat marks a post as a dashboard-chat thread; tournamentCode
-- is an optional label (not a privacy boundary — visibility stays workspace-wide).

ALTER TABLE "DiscussionPost"
  ADD COLUMN IF NOT EXISTS "isTeamChat" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "DiscussionPost"
  ADD COLUMN IF NOT EXISTS "tournamentCode" TEXT;

CREATE INDEX IF NOT EXISTS "DiscussionPost_isTeamChat_idx" ON "DiscussionPost"("isTeamChat");
CREATE INDEX IF NOT EXISTS "DiscussionPost_tournamentCode_idx" ON "DiscussionPost"("tournamentCode");
