-- New workspaces default to the Author Code display-ID policy (e.g. AU-0001)
-- instead of a plain global sequence, so freshly created orgs surface
-- contributor initials on every item ID out of the box.
ALTER TABLE "Organization" ALTER COLUMN "problemIdPolicy" SET DEFAULT 'initials_sequence';
