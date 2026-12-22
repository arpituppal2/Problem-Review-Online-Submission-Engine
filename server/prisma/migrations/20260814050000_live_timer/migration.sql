-- Live timer controls (pause/resume/extend) need pause tracking on LiveTest.
ALTER TABLE "LiveTest"
  ADD COLUMN IF NOT EXISTS "pausedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pauseOffsetMs" INTEGER NOT NULL DEFAULT 0;
