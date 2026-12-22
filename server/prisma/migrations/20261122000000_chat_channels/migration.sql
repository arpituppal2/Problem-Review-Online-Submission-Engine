-- Live chat scope: NULL is the workspace-wide room; a path is the
-- page-level conversation for that exact route.
ALTER TABLE "DiscussionPost"
  ADD COLUMN IF NOT EXISTS "channelPath" TEXT;

CREATE INDEX IF NOT EXISTS "DiscussionPost_channelPath_idx"
  ON "DiscussionPost"("channelPath");