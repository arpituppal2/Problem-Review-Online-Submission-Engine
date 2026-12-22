-- Collaborative editing (Phase 1 of the design spec): monotonic revision
-- bumped on every exam mutation, plus the last writer for display. Additive
-- and nullable-safe — existing rows get revision 0 and NULL updatedBy.
ALTER TABLE "tests"
  ADD COLUMN IF NOT EXISTS "revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "tests"
  ADD COLUMN IF NOT EXISTS "updatedBy" TEXT;
