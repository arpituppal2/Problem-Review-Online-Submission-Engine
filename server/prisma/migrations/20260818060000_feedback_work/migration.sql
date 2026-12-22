-- Reviewer "work" was required on the client but never stored server-side
-- (the create handler dropped it), so the review record was incomplete and
-- ProblemDetail could not show it. Add the encrypted columns.
ALTER TABLE "Feedback" ADD COLUMN "work" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Feedback" ADD COLUMN "workCiphertext" TEXT;
