-- Exam workspace: per-exam access, uploaded figures, external assessment
-- links/results, and full-document revision snapshots. All additive and
-- nullable so existing exams retain their current workspace-visible behavior.
ALTER TABLE "tests" ADD COLUMN "access" JSONB;
ALTER TABLE "tests" ADD COLUMN "assets" JSONB;
ALTER TABLE "tests" ADD COLUMN "externalTestsolve" JSONB;
ALTER TABLE "tests" ADD COLUMN "externalAttempts" JSONB;

ALTER TABLE "ExamRevision" ADD COLUMN "snapshot" JSONB;