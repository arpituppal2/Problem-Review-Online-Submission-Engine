-- Discussion attachments (WS13.18): posts and replies can carry one file
-- (image/PDF, 5 MB cap enforced at the route). Stored as { key, name, size,
-- kind } — the bytes live in storage/disk, never in the row.

ALTER TABLE "DiscussionPost"
  ADD COLUMN IF NOT EXISTS "attachment" JSONB;
ALTER TABLE "DiscussionComment"
  ADD COLUMN IF NOT EXISTS "attachment" JSONB;
