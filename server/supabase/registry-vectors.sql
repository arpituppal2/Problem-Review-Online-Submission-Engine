-- ════════════════════════════════════════════════════════════════════════
-- E6 — REGISTRY VECTORS (Supabase only — run once in the SQL editor).
--
-- The "ProblemEmbedding" metadata table is created by Prisma. This file adds
-- the pgvector pieces that do not exist in local dev Postgres:
--   1. the `vector` extension (installed into `extensions`, not `public` —
--      Supabase's convention; keeps the linter's extension_in_public clear)
--   2. the `embedding vector(1536)` column on "ProblemEmbedding"
--   3. an HNSW index for `<=>` cosine-distance nearest-neighbour
--   4. a re-asserted RLS policy set (in case policies were reset)
--
-- The similarity query in server/src/routes/registry.js uses
-- `embedding <=> $1::vector` and filters by organizationId at query time, so
-- an org never sees another org's vectors — isolation is enforced twice.
-- ════════════════════════════════════════════════════════════════════════

create extension if not exists vector with schema extensions;

-- Self-heal projects where an earlier install put the extension in public
-- (the Supabase linter's extension_in_public warning). The move is metadata —
-- the column, index, and stored vectors keep working; the postgres role's
-- Supabase search_path already includes `extensions`, so the `::vector` casts
-- and `<=>` operator in app SQL (lib/embeddings.js) resolve unchanged.
-- (This file is Supabase-only — db-setup.js guards the plain-Postgres branch
-- itself, where no extensions schema exists.)
do $do$
begin
  -- The move needs the target schema to exist. db-setup.js applies this file
  -- on plain Postgres too, where there is no `extensions` schema and the
  -- extension stays in public by design — without this guard a fresh database
  -- aborted the whole setup (ERROR 3F000), which is what a deploy-time boot
  -- would have hit.
  if exists (select 1 from pg_namespace where nspname = 'extensions')
     and exists (
    select 1 from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'vector' and n.nspname = 'public'
  ) then
    execute 'alter extension vector set schema extensions';
  end if;
end
$do$;

alter table "ProblemEmbedding"
  add column if not exists "embedding" vector(1536);

-- HNSW needs a typed vector(N) column. Plain Railway Postgres sometimes
-- lands embedding without dims after a partial setup — skip rather than
-- abort boot (error 22023 / hnswbuild InitBuildState).
do $hnsw$
begin
  create index if not exists "ProblemEmbedding_embedding_hnsw_idx"
    on "ProblemEmbedding"
    using hnsw ("embedding" vector_cosine_ops);
exception
  when others then
    raise notice 'registry-vectors: HNSW index skipped (%)', SQLERRM;
end
$hnsw$;

-- RLS re-assertion (idempotent).
alter table "ProblemEmbedding" enable row level security;

drop policy if exists "pembedding_select" on "ProblemEmbedding";
create policy "pembedding_select" on "ProblemEmbedding"
  for select using (app_org_access("organizationId") or app_is_global_admin());

drop policy if exists "pembedding_insert" on "ProblemEmbedding";
create policy "pembedding_insert" on "ProblemEmbedding"
  for insert with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "pembedding_update" on "ProblemEmbedding";
create policy "pembedding_update" on "ProblemEmbedding"
  for update using (app_org_write("organizationId") or app_is_global_admin())
  with check (app_org_write("organizationId") or app_is_global_admin());

drop policy if exists "pembedding_delete" on "ProblemEmbedding";
create policy "pembedding_delete" on "ProblemEmbedding"
  for delete using (app_org_write("organizationId") or app_is_global_admin());
