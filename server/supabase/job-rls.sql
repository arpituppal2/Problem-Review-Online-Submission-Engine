-- Job queue is process-internal (no organizationId). Enable RLS with no
-- policies so PostgREST/anon cannot read it; the API/worker DB role owns
-- the table and bypasses RLS by default.
alter table "Job" enable row level security;
