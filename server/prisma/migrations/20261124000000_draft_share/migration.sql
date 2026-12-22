-- Personal draft reader grants. `DraftShare` is the queryable ACL for a draft
-- whose content still lives in the owner's User.preferences.scratchpad JSON.
CREATE TABLE IF NOT EXISTS "DraftShare" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "draftId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DraftShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DraftShare_ownerId_draftId_recipientId_key"
  ON "DraftShare"("ownerId", "draftId", "recipientId");

CREATE INDEX IF NOT EXISTS "DraftShare_recipientId_organizationId_updatedAt_idx"
  ON "DraftShare"("recipientId", "organizationId", "updatedAt");

CREATE INDEX IF NOT EXISTS "DraftShare_ownerId_draftId_idx"
  ON "DraftShare"("ownerId", "draftId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DraftShare_organizationId_fkey'
  ) THEN
    ALTER TABLE "DraftShare"
      ADD CONSTRAINT "DraftShare_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DraftShare_ownerId_fkey'
  ) THEN
    ALTER TABLE "DraftShare"
      ADD CONSTRAINT "DraftShare_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DraftShare_recipientId_fkey'
  ) THEN
    ALTER TABLE "DraftShare"
      ADD CONSTRAINT "DraftShare_recipientId_fkey"
      FOREIGN KEY ("recipientId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
