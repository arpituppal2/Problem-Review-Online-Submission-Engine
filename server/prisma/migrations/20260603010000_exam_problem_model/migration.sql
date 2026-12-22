-- AlterTable: Test — add lifecycle + sections, drop old status/versionLabel/readiness
ALTER TABLE "Test" ADD COLUMN IF NOT EXISTS "lifecycle" TEXT NOT NULL DEFAULT 'Draft';
ALTER TABLE "Test" ADD COLUMN IF NOT EXISTS "sections" JSONB NOT NULL DEFAULT '[]';

-- Drop old status fields that are replaced by lifecycle
ALTER TABLE "Test" DROP COLUMN IF EXISTS "status";
ALTER TABLE "Test" DROP COLUMN IF EXISTS "versionLabel";
ALTER TABLE "Test" DROP COLUMN IF EXISTS "readiness";

-- CreateTable: ExamProblem
CREATE TABLE IF NOT EXISTS "ExamProblem" (
    "id"               TEXT NOT NULL,
    "examId"           TEXT NOT NULL,
    "problemId"        TEXT NOT NULL,
    "sectionIndex"     INTEGER NOT NULL,
    "slotIndex"        INTEGER NOT NULL,
    "pinnedRevisionId" TEXT,
    "pinnedContent"    JSONB,
    "pinnedVersion"    INTEGER,
    "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExamProblem_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX IF NOT EXISTS "ExamProblem_examId_idx" ON "ExamProblem"("examId");
CREATE INDEX IF NOT EXISTS "ExamProblem_examId_sectionIndex_slotIndex_idx" ON "ExamProblem"("examId", "sectionIndex", "slotIndex");
CREATE INDEX IF NOT EXISTS "ExamProblem_problemId_idx" ON "ExamProblem"("problemId");

-- Foreign keys (idempotent)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamProblem_examId_fkey') THEN
        ALTER TABLE "ExamProblem"
            ADD CONSTRAINT "ExamProblem_examId_fkey"
            FOREIGN KEY ("examId") REFERENCES "Test"(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamProblem_problemId_fkey') THEN
        ALTER TABLE "ExamProblem"
            ADD CONSTRAINT "ExamProblem_problemId_fkey"
            FOREIGN KEY ("problemId") REFERENCES "Problem"(id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExamProblem_pinnedRevisionId_fkey') THEN
        ALTER TABLE "ExamProblem"
            ADD CONSTRAINT "ExamProblem_pinnedRevisionId_fkey"
            FOREIGN KEY ("pinnedRevisionId") REFERENCES "ProblemRevision"(id);
    END IF;
END $$;
