-- Exam front page (WS7.9): a custom cover image/PDF attached to the compiled
-- printout. Stored as { key, name, size, kind } — the bytes live in
-- storage/disk, never in the row.

ALTER TABLE "Exam"
  ADD COLUMN IF NOT EXISTS "frontPage" JSONB;
