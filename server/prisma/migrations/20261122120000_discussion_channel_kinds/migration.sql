-- Channel type is a presentation and posting rule, not a separate channel model.
ALTER TABLE "DiscussionBoard"
  ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'text';

ALTER TABLE "DiscussionBoardRequest"
  ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'text';

ALTER TABLE "DiscussionConversation"
  ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'text';
