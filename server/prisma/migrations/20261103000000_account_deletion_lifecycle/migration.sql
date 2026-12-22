-- Recoverable account deletion: request keeps the row restorable for 14 days,
-- purge transitions through `purging` to `purged`. Source-only; apply through
-- the normal Prisma migration path in an authorized environment.
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "accountDeletionStatus" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "accountDeletionRequestedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "accountDeletionScheduledFor" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "accountDeletionRestoredAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "accountDeletionPurgedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "User_accountDeletionStatus_accountDeletionScheduledFor_idx"
  ON "User"("accountDeletionStatus", "accountDeletionScheduledFor");
