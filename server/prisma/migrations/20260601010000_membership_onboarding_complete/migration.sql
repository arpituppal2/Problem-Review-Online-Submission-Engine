ALTER TABLE "OrganizationMembership"
  ADD COLUMN IF NOT EXISTS "onboarding_complete" BOOLEAN NOT NULL DEFAULT false;
