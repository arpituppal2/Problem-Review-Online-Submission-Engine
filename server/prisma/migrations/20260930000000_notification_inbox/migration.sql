ALTER TABLE "Notification" ADD COLUMN "organizationId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "title" TEXT;
ALTER TABLE "Notification" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Problem-linked history has an unambiguous workspace. Never guess the
-- active workspace for an old unlinked message: it may describe another team.
UPDATE "Notification" n SET "organizationId" = p."organizationId"
FROM "Problem" p WHERE p.id = n."problemId";
UPDATE "Notification" n SET "organizationId" = i."organizationId"
FROM "TestsolveInvite" i
WHERE n.type = 'testsolve_invite' AND n."actionPath" = '/testsolving?invite=' || i.id;

DROP INDEX IF EXISTS "Notification_userId_idx";
CREATE INDEX "Notification_userId_organizationId_archivedAt_createdAt_idx"
  ON "Notification"("userId", "organizationId", "archivedAt", "createdAt");
CREATE INDEX "Notification_archivedAt_idx" ON "Notification"("archivedAt");
