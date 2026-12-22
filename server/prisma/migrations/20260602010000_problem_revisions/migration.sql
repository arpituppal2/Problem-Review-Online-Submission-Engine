-- CreateTable: ProblemRevision
CREATE TABLE IF NOT EXISTS "ProblemRevision" (
    "id"        TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "userId"    TEXT NOT NULL,
    "changes"   JSONB NOT NULL,
    "version"   INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProblemRevision_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "ProblemRevision_problemId_version_key"
    ON "ProblemRevision"("problemId", "version");

CREATE INDEX IF NOT EXISTS "ProblemRevision_problemId_idx"
    ON "ProblemRevision"("problemId");

-- Foreign keys (idempotent)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ProblemRevision_problemId_fkey'
    ) THEN
        ALTER TABLE "ProblemRevision"
            ADD CONSTRAINT "ProblemRevision_problemId_fkey"
            FOREIGN KEY ("problemId") REFERENCES "Problem"(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ProblemRevision_userId_fkey'
    ) THEN
        ALTER TABLE "ProblemRevision"
            ADD CONSTRAINT "ProblemRevision_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"(id);
    END IF;
END $$;
