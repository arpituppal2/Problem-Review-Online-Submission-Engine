-- Allow org members who can access a problem to create notifications for
-- its author (endorsement / feedback-received). Previously Notification had
-- SELECT/UPDATE/DELETE only — INSERT always failed under RLS (42501),
-- which rolled back the entire feedback POST transaction.

drop policy if exists "notification_insert" on "Notification";
create policy "notification_insert" on "Notification"
  for insert with check (
    app_is_global_admin()
    or (
      "problemId" is not null
      and app_org_access((
        select p."organizationId"
        from "Problem" p
        where p.id = "Notification"."problemId"
      ))
    )
  );
