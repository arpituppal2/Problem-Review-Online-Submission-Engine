-- A review stays amendable while it is open, so the record has to say when it
-- was amended. Without this stamp a rewritten review is indistinguishable from
-- one written once, which is exactly what a blind-review bank cannot afford.
ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3);
