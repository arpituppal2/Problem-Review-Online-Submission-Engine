-- Peer predicate: only approved members of the same workspace count as a
-- peer. Disabled/pending members and mere former authors/feedback writers do
-- not get cross-user visibility. Peer display fields are exposed through the
-- narrow app_user_directory view, never through full "User" rows.
create or replace function app_org_peer(target_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from "OrganizationMembership" mine
    join "OrganizationMembership" theirs on theirs."organizationId" = mine."organizationId"
    join "User" me on me.id = mine."userId"
    where me."supabaseUserId" = auth.uid()::text
      and mine.status = 'approved'
      and theirs.status = 'approved'
      and theirs."userId"::text = target_id
  );
$$;
