-- Exam workspace management fields.
ALTER TABLE "tests" ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'None';
ALTER TABLE "tests" ADD COLUMN "targetDate" TIMESTAMP(3);
ALTER TABLE "tests" ADD COLUMN "leadId" TEXT;

CREATE INDEX "tests_leadId_idx" ON "tests"("leadId");

ALTER TABLE "tests"
  ADD CONSTRAINT "tests_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
