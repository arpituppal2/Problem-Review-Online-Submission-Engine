-- Structured verdict + amendable history on Feedback.
ALTER TABLE "Feedback" ADD COLUMN "rubric" JSONB;
ALTER TABLE "Feedback" ADD COLUMN "previousComment" TEXT;
ALTER TABLE "Feedback" ADD COLUMN "previousCommentCiphertext" TEXT;

-- Exact-duplicate detection on Problem.
ALTER TABLE "Problem" ADD COLUMN "canonicalHash" TEXT;
CREATE INDEX "Problem_organizationId_canonicalHash_idx" ON "Problem"("organizationId", "canonicalHash");
