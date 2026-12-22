-- Tournament-code, role/status, deletion, format configuration, and encrypted-field scaffolding.
-- App-layer backfill is implemented in server/src/scripts/encrypt-backfill.js because
-- encryption keys live in application environment variables, not in SQL.

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "emailCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "emailHash" TEXT,
  ADD COLUMN IF NOT EXISTS "passwordVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "firstNameCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "lastNameCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "mathExpCiphertext" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "User_emailHash_key" ON "User"("emailHash");

ALTER TABLE "Problem"
  ADD COLUMN IF NOT EXISTS "latexCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "solutionCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "answerCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "notesCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceNotesCiphertext" TEXT;

ALTER TABLE "Feedback"
  ADD COLUMN IF NOT EXISTS "answerCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "feedbackCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "authorReplyCiphertext" TEXT;

ALTER TABLE "Organization"
  ADD COLUMN IF NOT EXISTS "allowedEmailDomainHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "allowedEmailDomainsCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "customEmailHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "customEmailsCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "tournamentCodeHash" TEXT,
  ADD COLUMN IF NOT EXISTS "roundTypes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "answerTypes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "tagGroups" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "lightTheme" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "darkTheme" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "defaultPageAccess" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "minimumAcceptedProblems" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "deletionStatus" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "deletionRequestedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletionRequestedById" TEXT,
  ADD COLUMN IF NOT EXISTS "deletionApprovedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletionApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "deletionReversibleUntil" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "Organization_tournamentCodeHash_key" ON "Organization"("tournamentCodeHash");

ALTER TABLE "ThemeSettings"
  ADD COLUMN IF NOT EXISTS "lightTheme" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "darkTheme" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "logoUrl" TEXT;

ALTER TABLE "OrganizationMembership"
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS "pageAccess" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "manualOverride" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "acceptedProblemCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "approvedById" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "OrganizationMembership"
SET "status" = 'approved',
    "approvedAt" = COALESCE("approvedAt", "createdAt")
WHERE "status" IS NULL OR "status" = 'pending';

ALTER TABLE "Tournament"
  ADD COLUMN IF NOT EXISTS "nameCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "descriptionCiphertext" TEXT;

ALTER TABLE "TournamentRound"
  ADD COLUMN IF NOT EXISTS "nameCiphertext" TEXT;

ALTER TABLE "Test"
  ADD COLUMN IF NOT EXISTS "competitionCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "nameCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "descriptionCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "testsolvePasswordCiphertext" TEXT;

ALTER TABLE "TestComment"
  ADD COLUMN IF NOT EXISTS "bodyCiphertext" TEXT;

ALTER TABLE "ProblemComment"
  ADD COLUMN IF NOT EXISTS "bodyCiphertext" TEXT;

ALTER TABLE "TestsolveProblemResponse"
  ADD COLUMN IF NOT EXISTS "answerCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "workAreaCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "commentCiphertext" TEXT;

ALTER TABLE "TestsolveOverall"
  ADD COLUMN IF NOT EXISTS "generalCommentsCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "difficultyNotesCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "techniqueNotesCiphertext" TEXT,
  ADD COLUMN IF NOT EXISTS "reworkNotesCiphertext" TEXT;

CREATE INDEX IF NOT EXISTS "OrganizationMembership_status_idx" ON "OrganizationMembership"("status");
CREATE INDEX IF NOT EXISTS "Organization_deletionStatus_idx" ON "Organization"("deletionStatus");
