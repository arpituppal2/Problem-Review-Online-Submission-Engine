-- Exam leads are a team, not one scalar owner. Keep leadId as the legacy
-- primary lead and backfill the new ordered list from it.
ALTER TABLE "tests" ADD COLUMN "leadIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "tests"
SET "leadIds" = ARRAY["leadId"]::TEXT[]
WHERE "leadId" IS NOT NULL AND cardinality("leadIds") = 0;
