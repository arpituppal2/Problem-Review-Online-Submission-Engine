-- Hidden technique tags for workspace problems.
-- Public topics stay broad (Algebra, Geometry, ...); hiddenTags store the
-- formulas/theorems Scout uses internally. The public problem serializer strips
-- this column; Scout tools select it explicitly.
ALTER TABLE "Problem"
  ADD COLUMN IF NOT EXISTS "hiddenTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX IF NOT EXISTS "Problem_hiddenTags_gin_idx"
  ON "Problem" USING GIN ("hiddenTags");
