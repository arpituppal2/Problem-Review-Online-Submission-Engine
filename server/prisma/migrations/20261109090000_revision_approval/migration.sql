-- Revision-bound approval (docs/v2/APPROVAL-CONTRACT.md) and encrypted
-- revision snapshots (docs/v2/REVISION-CONTRACT.md). Additive only.

ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "revisionId" TEXT;
ALTER TABLE "Problem" ADD COLUMN IF NOT EXISTS "approvedRevisionId" TEXT;
ALTER TABLE "Problem" ADD COLUMN IF NOT EXISTS "approvedFeedbackId" TEXT;
ALTER TABLE "ProblemRevision" ADD COLUMN IF NOT EXISTS "snapshot" JSONB;
ALTER TABLE "ProblemRevision" ADD COLUMN IF NOT EXISTS "contentHash" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Feedback_revisionId_fkey') THEN
    ALTER TABLE "Feedback"
      ADD CONSTRAINT "Feedback_revisionId_fkey"
      FOREIGN KEY ("revisionId") REFERENCES "ProblemRevision"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Problem_approvedRevisionId_fkey') THEN
    ALTER TABLE "Problem"
      ADD CONSTRAINT "Problem_approvedRevisionId_fkey"
      FOREIGN KEY ("approvedRevisionId") REFERENCES "ProblemRevision"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Problem_approvedFeedbackId_fkey') THEN
    ALTER TABLE "Problem"
      ADD CONSTRAINT "Problem_approvedFeedbackId_fkey"
      FOREIGN KEY ("approvedFeedbackId") REFERENCES "Feedback"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Feedback_revisionId_idx" ON "Feedback"("revisionId");
CREATE INDEX IF NOT EXISTS "Problem_approvedRevisionId_idx" ON "Problem"("approvedRevisionId");
CREATE INDEX IF NOT EXISTS "Problem_approvedFeedbackId_idx" ON "Problem"("approvedFeedbackId");

-- A reasoned, audited exception to revision-bound exam pinning.
CREATE TABLE IF NOT EXISTS "ExamPinException" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "examId" TEXT NOT NULL,
  "problemId" TEXT NOT NULL,
  "revisionId" TEXT,
  "actorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExamPinException_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamPinException_examId_fkey') THEN
    ALTER TABLE "ExamPinException"
      ADD CONSTRAINT "ExamPinException_examId_fkey"
      FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamPinException_problemId_fkey') THEN
    ALTER TABLE "ExamPinException"
      ADD CONSTRAINT "ExamPinException_problemId_fkey"
      FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamPinException_revisionId_fkey') THEN
    ALTER TABLE "ExamPinException"
      ADD CONSTRAINT "ExamPinException_revisionId_fkey"
      FOREIGN KEY ("revisionId") REFERENCES "ProblemRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamPinException_actorId_fkey') THEN
    ALTER TABLE "ExamPinException"
      ADD CONSTRAINT "ExamPinException_actorId_fkey"
      FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "ExamPinException" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS "ExamPinException_examId_idx" ON "ExamPinException"("examId");
CREATE INDEX IF NOT EXISTS "ExamPinException_problemId_idx" ON "ExamPinException"("problemId");
CREATE INDEX IF NOT EXISTS "ExamPinException_organizationId_idx" ON "ExamPinException"("organizationId");
