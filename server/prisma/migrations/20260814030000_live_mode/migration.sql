-- Live mode schema (E5): LiveTest, LiveCompetitor, LiveEvent (partitioned by
-- time via createdAt index), LiveChatMessage, LiveAnnouncement.

-- LiveTest
CREATE TABLE IF NOT EXISTS "LiveTest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "examId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "webRtcEnabled" BOOLEAN NOT NULL DEFAULT true,
    "cameraSampleSize" INTEGER NOT NULL DEFAULT 12,
    "featureFlags" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveTest_pkey" PRIMARY KEY ("id")
);

-- LiveCompetitor
CREATE TABLE IF NOT EXISTS "LiveCompetitor" (
    "id" TEXT NOT NULL,
    "liveTestId" TEXT NOT NULL,
    "organizationId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "emailCiphertext" TEXT,
    "externalId" TEXT,
    "sessionId" TEXT,
    "teamCode" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "lastHeartbeatAt" TIMESTAMP(3),
    CONSTRAINT "LiveCompetitor_pkey" PRIMARY KEY ("id")
);

-- LiveEvent
CREATE TABLE IF NOT EXISTS "LiveEvent" (
    "id" TEXT NOT NULL,
    "liveTestId" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "organizationId" TEXT,
    "type" TEXT NOT NULL,
    "questionIndex" INTEGER,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveEvent_pkey" PRIMARY KEY ("id")
);

-- LiveChatMessage
CREATE TABLE IF NOT EXISTS "LiveChatMessage" (
    "id" TEXT NOT NULL,
    "liveTestId" TEXT NOT NULL,
    "competitorId" TEXT,
    "organizationId" TEXT,
    "sender" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "bodyCiphertext" TEXT,
    "isAnnouncement" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveChatMessage_pkey" PRIMARY KEY ("id")
);

-- LiveAnnouncement
CREATE TABLE IF NOT EXISTS "LiveAnnouncement" (
    "id" TEXT NOT NULL,
    "liveTestId" TEXT NOT NULL,
    "organizationId" TEXT,
    "body" TEXT NOT NULL,
    "bodyCiphertext" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiveAnnouncement_pkey" PRIMARY KEY ("id")
);

-- Unique + indexes
CREATE UNIQUE INDEX IF NOT EXISTS "LiveTest_code_key" ON "LiveTest"("code");
CREATE INDEX IF NOT EXISTS "LiveTest_organizationId_idx" ON "LiveTest"("organizationId");
CREATE INDEX IF NOT EXISTS "LiveTest_examId_idx" ON "LiveTest"("examId");
CREATE INDEX IF NOT EXISTS "LiveTest_status_idx" ON "LiveTest"("status");

CREATE INDEX IF NOT EXISTS "LiveCompetitor_liveTestId_idx" ON "LiveCompetitor"("liveTestId");
CREATE INDEX IF NOT EXISTS "LiveCompetitor_organizationId_idx" ON "LiveCompetitor"("organizationId");
CREATE INDEX IF NOT EXISTS "LiveCompetitor_externalId_idx" ON "LiveCompetitor"("externalId");

CREATE INDEX IF NOT EXISTS "LiveEvent_liveTestId_createdAt_idx" ON "LiveEvent"("liveTestId", "createdAt");
CREATE INDEX IF NOT EXISTS "LiveEvent_competitorId_createdAt_idx" ON "LiveEvent"("competitorId", "createdAt");
CREATE INDEX IF NOT EXISTS "LiveEvent_organizationId_idx" ON "LiveEvent"("organizationId");

CREATE INDEX IF NOT EXISTS "LiveChatMessage_liveTestId_createdAt_idx" ON "LiveChatMessage"("liveTestId", "createdAt");
CREATE INDEX IF NOT EXISTS "LiveChatMessage_organizationId_idx" ON "LiveChatMessage"("organizationId");

CREATE INDEX IF NOT EXISTS "LiveAnnouncement_liveTestId_createdAt_idx" ON "LiveAnnouncement"("liveTestId", "createdAt");
CREATE INDEX IF NOT EXISTS "LiveAnnouncement_organizationId_idx" ON "LiveAnnouncement"("organizationId");

-- Foreign keys
ALTER TABLE "LiveTest" ADD CONSTRAINT "LiveTest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LiveTest" ADD CONSTRAINT "LiveTest_examId_fkey"
  FOREIGN KEY ("examId") REFERENCES "tests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LiveCompetitor" ADD CONSTRAINT "LiveCompetitor_liveTestId_fkey"
  FOREIGN KEY ("liveTestId") REFERENCES "LiveTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveCompetitor" ADD CONSTRAINT "LiveCompetitor_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LiveEvent" ADD CONSTRAINT "LiveEvent_liveTestId_fkey"
  FOREIGN KEY ("liveTestId") REFERENCES "LiveTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveEvent" ADD CONSTRAINT "LiveEvent_competitorId_fkey"
  FOREIGN KEY ("competitorId") REFERENCES "LiveCompetitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveEvent" ADD CONSTRAINT "LiveEvent_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LiveChatMessage" ADD CONSTRAINT "LiveChatMessage_liveTestId_fkey"
  FOREIGN KEY ("liveTestId") REFERENCES "LiveTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveChatMessage" ADD CONSTRAINT "LiveChatMessage_competitorId_fkey"
  FOREIGN KEY ("competitorId") REFERENCES "LiveCompetitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LiveChatMessage" ADD CONSTRAINT "LiveChatMessage_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LiveAnnouncement" ADD CONSTRAINT "LiveAnnouncement_liveTestId_fkey"
  FOREIGN KEY ("liveTestId") REFERENCES "LiveTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LiveAnnouncement" ADD CONSTRAINT "LiveAnnouncement_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
