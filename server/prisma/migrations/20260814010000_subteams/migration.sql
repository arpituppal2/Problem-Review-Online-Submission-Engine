-- T3 — role-scoped subteams.
-- Subteam membership roles resolve through the org role-policy system
-- (getRoleDefinition in organization.js) — no parallel permission model.

CREATE TABLE "Subteam" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "color" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Subteam_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SubteamMember" (
  "id" TEXT NOT NULL,
  "subteamId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'contributor',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubteamMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Subteam_organizationId_name_key" ON "Subteam"("organizationId", "name");
CREATE INDEX "Subteam_organizationId_idx" ON "Subteam"("organizationId");

CREATE UNIQUE INDEX "SubteamMember_subteamId_userId_key" ON "SubteamMember"("subteamId", "userId");
CREATE INDEX "SubteamMember_subteamId_idx" ON "SubteamMember"("subteamId");
CREATE INDEX "SubteamMember_userId_idx" ON "SubteamMember"("userId");

ALTER TABLE "Subteam" ADD CONSTRAINT "Subteam_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SubteamMember" ADD CONSTRAINT "SubteamMember_subteamId_fkey"
  FOREIGN KEY ("subteamId") REFERENCES "Subteam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SubteamMember" ADD CONSTRAINT "SubteamMember_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
