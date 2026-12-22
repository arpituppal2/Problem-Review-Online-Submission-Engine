-- ExternalProblem corpus: isolated, global, read-only reference table for Scout.
-- Idempotent so it is safe on fresh databases (table created by db push) and on
-- databases that only run the SQL deployment path. Vectors are 1024 dimensions
-- (NVIDIA NIM nvidia/nv-embedqa-e5-v5 or baai/bge-m3); typed columns are
-- self-healed before the HNSW index because Prisma renders Unsupported("vector")
-- columns without a typmod on some push paths.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS "ExternalProblem" (
  "id" TEXT NOT NULL,
  "contest" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "round" TEXT NOT NULL,
  "slot" INTEGER,
  "sourceUrl" TEXT NOT NULL,
  "eloAnchor" INTEGER,
  "statement" TEXT NOT NULL,
  "answer" TEXT,
  "solution" TEXT,
  "abstractCore" TEXT NOT NULL DEFAULT '',
  "keyMechanism" TEXT NOT NULL DEFAULT '',
  "techniqueTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "solutionStepCount" INTEGER,
  "computationalHeaviness" TEXT,
  "surfaceVec" vector(1024),
  "structuralVec" vector(1024),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ExternalProblem_pkey" PRIMARY KEY ("id")
);

DO $do$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'ExternalProblem'
       AND a.attname = 'surfaceVec'
       AND a.atttypid = 'vector'::regtype
       AND a.atttypmod = -1
  ) THEN
    ALTER TABLE "ExternalProblem"
      ALTER COLUMN "surfaceVec" TYPE vector(1024)
      USING "surfaceVec"::vector(1024);
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'ExternalProblem'
       AND a.attname = 'structuralVec'
       AND a.atttypid = 'vector'::regtype
       AND a.atttypmod = -1
  ) THEN
    ALTER TABLE "ExternalProblem"
      ALTER COLUMN "structuralVec" TYPE vector(1024)
      USING "structuralVec"::vector(1024);
  END IF;
END
$do$;

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalProblem_sourceUrl_key"
  ON "ExternalProblem"("sourceUrl");
CREATE INDEX IF NOT EXISTS "ExternalProblem_contest_year_idx"
  ON "ExternalProblem"("contest", "year");
CREATE INDEX IF NOT EXISTS "ExternalProblem_eloAnchor_idx"
  ON "ExternalProblem"("eloAnchor");

-- Full-text index matches the query expression in lib/externalCorpus.js:
-- to_tsvector('english', statement || ' ' || abstractCore || ' ' || keyMechanism).
CREATE INDEX IF NOT EXISTS "ExternalProblem_fts_idx"
  ON "ExternalProblem"
  USING GIN (to_tsvector('english', "statement" || ' ' || "abstractCore" || ' ' || "keyMechanism"));

-- HNSW cosine index for the structural fingerprint vector.
DO $hnsw$
BEGIN
  CREATE INDEX IF NOT EXISTS "ExternalProblem_structuralVec_hnsw_idx"
    ON "ExternalProblem"
    USING hnsw ("structuralVec" vector_cosine_ops);
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'external_problem_corpus: HNSW index skipped (%)', SQLERRM;
END
$hnsw$;

-- Read-only for signed-in app users and global admins. No INSERT/UPDATE/DELETE
-- policies: corpus ingestion runs through the privileged Prisma connection.
ALTER TABLE "ExternalProblem" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "external_problem_select" ON "ExternalProblem";
CREATE POLICY "external_problem_select" ON "ExternalProblem"
  FOR SELECT USING (app_current_user_id() IS NOT NULL OR app_is_global_admin());

-- Column-level SELECT for Supabase's PostgREST roles: signed-in members may
-- read the public corpus columns, but answer and solution stay server-only
-- (the tool and ingestion use the privileged Prisma connection). Guarded so
-- plain Postgres/CI without Supabase roles still applies cleanly.
DO $grants$
BEGIN
  REVOKE ALL ON "ExternalProblem" FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "ExternalProblem" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "ExternalProblem" FROM authenticated;
    GRANT SELECT (
      "id", "contest", "year", "round", "slot", "sourceUrl", "eloAnchor",
      "statement", "abstractCore", "keyMechanism", "techniqueTags",
      "solutionStepCount", "computationalHeaviness", "createdAt", "updatedAt"
    ) ON "ExternalProblem" TO authenticated;
  END IF;
END
$grants$;
