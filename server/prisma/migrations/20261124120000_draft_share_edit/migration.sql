-- Draft shares now distinguish a reader from an editor. View remains the
-- default so existing grants keep their current read-only behaviour.
ALTER TABLE "DraftShare"
  ADD COLUMN IF NOT EXISTS "canEdit" BOOLEAN NOT NULL DEFAULT false;
