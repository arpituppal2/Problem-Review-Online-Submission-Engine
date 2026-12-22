-- New-workspace team invitations. Source-only until an authorized environment
-- applies it through the normal Prisma migration path.
CREATE TABLE IF NOT EXISTS "WorkspaceInvite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'contributor',
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WorkspaceInvite_tokenHash_key"
  ON "WorkspaceInvite"("tokenHash");
CREATE INDEX IF NOT EXISTS "WorkspaceInvite_organizationId_emailHash_idx"
  ON "WorkspaceInvite"("organizationId", "emailHash");
CREATE INDEX IF NOT EXISTS "WorkspaceInvite_organizationId_expiresAt_idx"
  ON "WorkspaceInvite"("organizationId", "expiresAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'WorkspaceInvite_organizationId_fkey'
  ) THEN
    ALTER TABLE "WorkspaceInvite"
      ADD CONSTRAINT "WorkspaceInvite_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "WorkspaceInvite" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_invite_select" ON "WorkspaceInvite";
CREATE POLICY "workspace_invite_select" ON "WorkspaceInvite"
  FOR SELECT USING (app_org_access("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "workspace_invite_insert" ON "WorkspaceInvite";
CREATE POLICY "workspace_invite_insert" ON "WorkspaceInvite"
  FOR INSERT WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "workspace_invite_update" ON "WorkspaceInvite";
CREATE POLICY "workspace_invite_update" ON "WorkspaceInvite"
  FOR UPDATE USING (app_org_write("organizationId") OR app_is_global_admin())
  WITH CHECK (app_org_write("organizationId") OR app_is_global_admin());

DROP POLICY IF EXISTS "workspace_invite_delete" ON "WorkspaceInvite";
CREATE POLICY "workspace_invite_delete" ON "WorkspaceInvite"
  FOR DELETE USING (app_org_write("organizationId") OR app_is_global_admin());
