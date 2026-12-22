-- Discussion DMs use the same private attachment store as threads and replies.
ALTER TABLE "DiscussionMessage"
  ADD COLUMN IF NOT EXISTS "attachment" JSONB;
