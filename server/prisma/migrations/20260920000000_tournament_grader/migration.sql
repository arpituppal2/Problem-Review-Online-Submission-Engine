-- Grader identity registry (CSO e7c4454b).
--
-- The public tournament grading console is a capability URL: whoever holds
-- the gradingCode can view the queue. Mutations (vote / head resolution)
-- used to trust a client-supplied graderName, so any viewer could vote or
-- finalize verdicts impersonating any grader. The console now exchanges a
-- display name for an HMAC token bound to (name, gradingCode) via
-- POST /api/grading/tournament/:code/claim; mutation routes verify the
-- token server-side and derive the grader identity from it. This table is
-- the per-tournament roster those tokens resolve against.

create table "TournamentGrader" (
    "id"             String   not null,
    "organizationId" String   not null,
    "tournamentCode" String   not null,
    "name"           String   not null,
    "createdAt"      timestamp(3) not null default current_timestamp,
    "updatedAt"      timestamp(3) not null,

    constraint "TournamentGrader_pkey" primary key ("id")
);

create unique index "TournamentGrader_organizationId_tournamentCode_name_key"
  on "TournamentGrader"("organizationId", "tournamentCode", "name");

create index "TournamentGrader_organizationId_tournamentCode_idx"
  on "TournamentGrader"("organizationId", "tournamentCode");

alter table "TournamentGrader" add constraint "TournamentGrader_organizationId_fkey"
  foreign key ("organizationId") references "Organization"("id")
  on delete cascade on update cascade;
