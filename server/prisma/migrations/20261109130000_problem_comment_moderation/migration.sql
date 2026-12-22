-- Problem comments keep their row after deletion so activity can show who
-- removed a message, and record when an author last edited one. Additive only.

ALTER TABLE "ProblemComment" ADD COLUMN IF NOT EXISTS "editedAt" TIMESTAMP(3);
ALTER TABLE "ProblemComment" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "ProblemComment" ADD COLUMN IF NOT EXISTS "deletedById" TEXT;
