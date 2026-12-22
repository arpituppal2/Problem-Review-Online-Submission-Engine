ALTER TABLE "DiscussionPost"
  ADD COLUMN "isPinned" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pinnedById" TEXT,
  ADD COLUMN "pinnedAt" TIMESTAMP(3);

ALTER TABLE "DiscussionComment"
  ADD COLUMN "isPinned" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pinnedById" TEXT,
  ADD COLUMN "pinnedAt" TIMESTAMP(3);

ALTER TABLE "DiscussionMessage"
  ADD COLUMN "isPinned" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pinnedById" TEXT,
  ADD COLUMN "pinnedAt" TIMESTAMP(3);

CREATE INDEX "DiscussionPost_isPinned_idx" ON "DiscussionPost"("isPinned");
CREATE INDEX "DiscussionComment_isPinned_idx" ON "DiscussionComment"("isPinned");
CREATE INDEX "DiscussionMessage_isPinned_idx" ON "DiscussionMessage"("isPinned");
