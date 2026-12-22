CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE "Organization" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shortName" TEXT NOT NULL,
  "logoUrl" TEXT,
  "allowedEmailDomains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "inviteCode" TEXT,
  "topics" TEXT[] NOT NULL DEFAULT ARRAY['Algebra','Combinatorics','Number Theory','Geometry']::TEXT[],
  "problemIdPolicy" TEXT NOT NULL DEFAULT 'global_number',
  "problemIdPrefix" TEXT NOT NULL DEFAULT 'P',
  "theme" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "settings" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

CREATE TABLE "ThemeSettings" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT NOT NULL,
  "primaryColor" TEXT NOT NULL DEFAULT '#2774AE',
  "accentColor" TEXT NOT NULL DEFAULT '#2774AE',
  "sidebarColor" TEXT NOT NULL DEFAULT '#2774AE',
  "ctaColor" TEXT NOT NULL DEFAULT '#FFD100',
  "ctaTextColor" TEXT NOT NULL DEFAULT '#003B5C',
  "badgePalette" JSONB NOT NULL DEFAULT '{}'::JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ThemeSettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ThemeSettings_organizationId_key" ON "ThemeSettings"("organizationId");

CREATE TABLE "OrganizationMembership" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'member',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationMembership_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OrganizationMembership_userId_organizationId_key" ON "OrganizationMembership"("userId", "organizationId");
CREATE INDEX "OrganizationMembership_organizationId_idx" ON "OrganizationMembership"("organizationId");

ALTER TABLE "User" ADD COLUMN "activeOrganizationId" TEXT;

ALTER TABLE "Problem"
  ADD COLUMN "displayId" TEXT,
  ADD COLUMN "displayIdAliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "organizationId" TEXT,
  ADD COLUMN "tournamentId" TEXT,
  ADD COLUMN "sourceNotes" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "archiveStatus" TEXT NOT NULL DEFAULT 'Active',
  ADD COLUMN "archiveReason" TEXT,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedById" TEXT,
  ADD COLUMN "restoredAt" TIMESTAMP(3),
  ADD COLUMN "restoredById" TEXT;

ALTER TABLE "Feedback"
  ADD COLUMN "issueTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "severity" TEXT NOT NULL DEFAULT 'minor',
  ADD COLUMN "resolutionStatus" TEXT NOT NULL DEFAULT 'open';

ALTER TABLE "Tournament" ADD COLUMN "organizationId" TEXT;

ALTER TABLE "Test"
  ADD COLUMN "organizationId" TEXT,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN "versionLabel" TEXT NOT NULL DEFAULT 'Draft',
  ADD COLUMN "readiness" JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN "publishedAt" TIMESTAMP(3);

ALTER TABLE "TestsolveProblemResponse"
  ADD COLUMN "issueTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "flagged" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "OfficialPlacement" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "organizationId" TEXT,
  "problemId" TEXT NOT NULL,
  "testId" TEXT,
  "tournamentId" TEXT,
  "roundName" TEXT,
  "slotLabel" TEXT,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfficialPlacement_pkey" PRIMARY KEY ("id")
);

INSERT INTO "Organization" (
  "id", "slug", "name", "shortName", "allowedEmailDomains", "topics", "problemIdPolicy", "problemIdPrefix", "theme", "settings"
) VALUES (
  'lamt-default',
  'lamt',
  'Los Angeles Math Tournament',
  'LAMT',
  ARRAY['ucla.edu']::TEXT[],
  ARRAY['Algebra','Combinatorics','Number Theory','Geometry']::TEXT[],
  'global_number',
  'P',
  '{"primaryColor":"#2774AE","accentColor":"#2774AE","sidebarColor":"#2774AE","ctaColor":"#FFD100","ctaTextColor":"#003B5C"}'::JSONB,
  '{"sharpCorners":true}'::JSONB
) ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "ThemeSettings" (
  "organizationId", "primaryColor", "accentColor", "sidebarColor", "ctaColor", "ctaTextColor"
) VALUES (
  'lamt-default', '#2774AE', '#2774AE', '#2774AE', '#FFD100', '#003B5C'
) ON CONFLICT ("organizationId") DO NOTHING;

UPDATE "User" SET "activeOrganizationId" = 'lamt-default' WHERE "activeOrganizationId" IS NULL;
UPDATE "Problem" SET "organizationId" = 'lamt-default', "displayId" = "id" WHERE "organizationId" IS NULL;
UPDATE "Tournament" SET "organizationId" = 'lamt-default' WHERE "organizationId" IS NULL;
UPDATE "Test" SET "organizationId" = 'lamt-default' WHERE "organizationId" IS NULL;

INSERT INTO "OrganizationMembership" ("userId", "organizationId", "role")
SELECT "id", 'lamt-default', CASE WHEN "isAdmin" THEN 'admin' ELSE 'member' END FROM "User"
ON CONFLICT ("userId", "organizationId") DO NOTHING;

CREATE INDEX "User_activeOrganizationId_idx" ON "User"("activeOrganizationId");
CREATE INDEX "Problem_displayId_idx" ON "Problem"("displayId");
CREATE INDEX "Problem_organizationId_idx" ON "Problem"("organizationId");
CREATE INDEX "Problem_tournamentId_idx" ON "Problem"("tournamentId");
CREATE UNIQUE INDEX "Problem_organizationId_displayId_key" ON "Problem"("organizationId", "displayId");
CREATE INDEX "Tournament_organizationId_idx" ON "Tournament"("organizationId");
CREATE INDEX "Test_organizationId_idx" ON "Test"("organizationId");
CREATE INDEX "OfficialPlacement_organizationId_idx" ON "OfficialPlacement"("organizationId");
CREATE INDEX "OfficialPlacement_problemId_idx" ON "OfficialPlacement"("problemId");
CREATE INDEX "OfficialPlacement_testId_idx" ON "OfficialPlacement"("testId");
CREATE INDEX "OfficialPlacement_tournamentId_idx" ON "OfficialPlacement"("tournamentId");

ALTER TABLE "ThemeSettings" ADD CONSTRAINT "ThemeSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_activeOrganizationId_fkey" FOREIGN KEY ("activeOrganizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Test" ADD CONSTRAINT "Test_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfficialPlacement" ADD CONSTRAINT "OfficialPlacement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfficialPlacement" ADD CONSTRAINT "OfficialPlacement_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfficialPlacement" ADD CONSTRAINT "OfficialPlacement_testId_fkey" FOREIGN KEY ("testId") REFERENCES "Test"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfficialPlacement" ADD CONSTRAINT "OfficialPlacement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE SET NULL ON UPDATE CASCADE;
