-- Collaborative editing Phase 4 (this session): exam/packet revision history
-- (ExamRevision, mirroring ProblemRevision) + a per-exam problem shortlist.
-- Additive and nullable-safe — existing exams get an empty shortlist array.

ALTER TABLE "tests"
  ADD COLUMN IF NOT EXISTS "shortlistedProblemIds" TEXT[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS "ExamRevision" (
    "id"        TEXT NOT NULL,
    "examId"    TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "changes"   JSONB NOT NULL,
    "version"   INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExamRevision_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ExamRevision_examId_idx"
    ON "ExamRevision"("examId");

CREATE INDEX IF NOT EXISTS "ExamRevision_examId_version_idx"
    ON "ExamRevision"("examId", "version");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExamRevision_examId_fkey'
    ) THEN
        ALTER TABLE "ExamRevision"
            ADD CONSTRAINT "ExamRevision_examId_fkey"
            FOREIGN KEY ("examId") REFERENCES "tests"(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExamRevision_userId_fkey'
    ) THEN
        ALTER TABLE "ExamRevision"
            ADD CONSTRAINT "ExamRevision_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"(id);
    END IF;
END $$;
