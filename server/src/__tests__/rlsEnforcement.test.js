// RLS enforcement through the app's own mechanism.
//
// Proves that "RLS is real" end-to-end: a Prisma client connected as the
// least-privilege `app_user` role (nobypassrls, DML only) is filtered by the
// row-level policies — denied without a caller, scoped to the caller's org
// when `withRlsContext` sets request.jwt.claim.sub — while the privileged
// postgres client still bypasses (the control). Runs only against a reachable
// Postgres; skips otherwise.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { withRlsContext } from '../lib/rls.js';
import prisma from '../lib/db.js';

const { Pool } = pg;

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const APP_USER_PASSWORD = 'app_user_test_pw';
const withRole = (connectionString, username, password) => {
  const parsed = new URL(connectionString);
  parsed.username = username;
  parsed.password = password;
  return parsed.toString();
};
const appUserUrl = url ? withRole(url, 'app_user', APP_USER_PASSWORD) : null;

const hasDb = async () => {
  if (!url) return false;
  const p = new Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

// Server-package-relative: the suite is invoked from the repo root.
const SERVER_ROOT = new URL('../..', import.meta.url).pathname;
// The pruned V2 migration chain no longer creates every table an old RLS
// migration references. This suite exercises the live deploy's policy source,
// which is the current-schema file db-setup applies.
const CURRENT_RLS_FILE = join(SERVER_ROOT, 'supabase', 'rls-current-schema.sql');
const SCOUT_MESSAGE_UPDATE_RLS_FILE = join(
  SERVER_ROOT,
  'prisma',
  'migrations',
  '20261219000000_scout_message_update_rls',
  'migration.sql'
);
const SCOUT_AUDIT_RLS_FILE = join(
  SERVER_ROOT,
  'prisma',
  'migrations',
  '20261221010000_scout_problem_audit',
  'migration.sql'
);

const uuid = () => crypto.randomUUID();

// Install the least-privilege role (mirrors supabase/app-user-role.sql).
const installAppRole = async (client) => {
  await client.query(`do $do$ begin
    if not exists (select 1 from pg_roles where rolname = 'app_user') then
      execute 'create role app_user login password ''app_user_test_pw'' nosuperuser noinherit nocreaterole nocreatedb noreplication nobypassrls';
    end if;
  end $do$`);
  await client.query(`alter role app_user password 'app_user_test_pw'`);
  await client.query('grant usage on schema public to app_user');
  await client.query('grant usage on schema auth to app_user');
  await client.query('grant select, insert, update, delete on all tables in schema public to app_user');
  await client.query('grant usage, select on all sequences in schema public to app_user');
};

// Force-install a JWT-reading auth.uid() (replaces the migration's null stub
// on plain Postgres). On Supabase the native function is left untouched.
const installJwtAuth = async (client) => {
  await client.query(`do $do$ begin
    if not exists (select 1 from pg_namespace where nspname = 'auth') then
      create schema auth;
    end if;
  end $do$`);
  await client.query(`
    create or replace function auth.uid() returns uuid
    language sql stable security definer
    set search_path = auth, public
    as $$
      select coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
      )::uuid
    $$
  `);
};

describeDb('RLS enforcement through the app mechanism', () => {
  let adminPool;
  let appClient;
  const created = { orgs: [], users: [], problems: [], attempts: [], threads: [] };
  let orgA;
  let orgB;
  let supabaseUserId;
  let peerSupabaseUserId;
  let appUserId;
  let peerUserId;
  let foreignUserId;
  let problemA;
  let problemB;
  let scoutThreadId;
  let scoutMessageId;
  let peerThreadId;
  let peerMessageId;
  let ownFindingId;
  let peerFindingId;
  let ownCheckId;
  let peerCheckId;

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: url });
    const client = await adminPool.connect();
    try {
      await installJwtAuth(client);
      await installAppRole(client);
      const sql = readFileSync(CURRENT_RLS_FILE, 'utf8');
      await client.query(sql);
      // db-setup applies this migration after the schema push; run it here so
      // the ScoutMessage update policy is exercised under the real app_user.
      await client.query(readFileSync(SCOUT_MESSAGE_UPDATE_RLS_FILE, 'utf8'));
      // The background Scout audit tables are author-private; run this
      // idempotent migration so the test exercises the real select policy.
      await client.query(readFileSync(SCOUT_AUDIT_RLS_FILE, 'utf8'));
      // db-setup applies helper hardening before this suite creates app_user,
      // so its role-guarded grants were skipped. Mirror production's app_user
      // grant once the role and helpers both exist.
      await client.query(`
        grant execute on function public.app_current_user_id() to app_user;
        grant execute on function public.app_is_global_admin() to app_user;
        grant execute on function public.app_org_access(text) to app_user;
        grant execute on function public.app_org_write(text) to app_user;
        grant execute on function public.app_owns_user(text) to app_user;
        grant execute on function public.app_org_peer(text) to app_user;
      `);
    } finally {
      client.release();
    }

    // Seed as superuser (RLS bypassed): one user + one peer in org A, one
    // user in org B, and one problem in each org.
    orgA = uuid();
    orgB = uuid();
    appUserId = uuid();
    peerSupabaseUserId = uuid();
    const foreignSupabaseUserId = uuid();
    peerUserId = uuid();
    foreignUserId = uuid();
    supabaseUserId = uuid();
    problemA = uuid();
    problemB = uuid();

    await client.query(
      `insert into "Organization" (id, slug, name, "shortName", "updatedAt") values
       ($1, $2, 'A', 'A', now()), ($3, $4, 'B', 'B', now())`,
      [orgA, `a-${uuid().slice(0, 8)}`, orgB, `b-${uuid().slice(0, 8)}`]
    );
    created.orgs.push(orgA, orgB);
    await client.query(
      `insert into "User" (id, email, "supabaseUserId", password, "firstName", "lastName", initials, "mathExp", "updatedAt")
       values
       ($1, $2, $3, 'x', 'U', 'U', 'UU', 'x', now()),
       ($4, $5, $6, 'x', 'P', 'P', 'PP', 'x', now()),
       ($7, $8, $9, 'x', 'F', 'F', 'FF', 'x', now())`,
      [
        appUserId,
        `${supabaseUserId.slice(0, 8)}@test.dev`,
        supabaseUserId,
        peerUserId,
        `${peerSupabaseUserId.slice(0, 8)}@test.dev`,
        peerSupabaseUserId,
        foreignUserId,
        `${foreignSupabaseUserId.slice(0, 8)}@test.dev`,
        foreignSupabaseUserId,
      ]
    );
    created.users.push(appUserId, peerUserId, foreignUserId);
    await client.query(
      `insert into "OrganizationMembership" (id, "userId", "organizationId", role, status, "updatedAt")
       values
       ($1, $2, $3, 'prose_manager', 'approved', now()),
       ($4, $5, $6, 'contributor', 'approved', now()),
       ($7, $8, $9, 'contributor', 'approved', now())`,
      [uuid(), appUserId, orgA, uuid(), peerUserId, orgA, uuid(), foreignUserId, orgB]
    );
    await client.query(
      `insert into "Problem" (id, "organizationId", "displayId", "authorId", latex, difficulty, "updatedAt") values
       ($1, $2, 1, $3, 'A problem', 'unrated', now()),
       ($4, $5, 2, $3, 'B problem', 'unrated', now())`,
      [problemA, orgA, peerUserId, problemB, orgB]
    );
    created.problems.push(problemA, problemB);

    const seed = await adminPool.connect();
    try {
      scoutThreadId = uuid();
      scoutMessageId = uuid();
      peerThreadId = uuid();
      peerMessageId = uuid();
      await seed.query(
        `insert into "ScoutThread" (id, "userId", "organizationId", title, kind, "updatedAt") values
         ($1, $2, $3, 'Own thread', 'chat', now()),
         ($4, $5, $3, 'Peer thread', 'chat', now())`,
        [scoutThreadId, appUserId, orgA, peerThreadId, peerUserId]
      );
      created.threads.push(scoutThreadId, peerThreadId);
      await seed.query(
        `insert into "ScoutMessage" (id, "threadId", role, content) values
         ($1, $2, 'assistant', 'Own message'),
         ($3, $4, 'assistant', 'Peer message')`,
        [scoutMessageId, scoutThreadId, peerMessageId, peerThreadId]
      );
      ownFindingId = uuid();
      peerFindingId = uuid();
      ownCheckId = uuid();
      peerCheckId = uuid();
      await seed.query(
        `insert into "ScoutProblemFinding" (id, "problemId", "authorId", "organizationId", "contentHash", summary, detail, "updatedAt") values
         ($1, $2, $3, $4, 'own-hash', 'Own finding', 'Own detail', now()),
         ($5, $2, $6, $4, 'peer-hash', 'Peer finding', 'Peer detail', now())`,
        [ownFindingId, problemA, appUserId, orgA, peerFindingId, peerUserId]
      );
      await seed.query(
        `insert into "ScoutProblemCheck" (id, "problemId", "authorId", "organizationId", kind, outcome, "contentHash") values
         ($1, $2, $3, $4, 'first', 'clean', 'own-hash'),
         ($5, $2, $6, $4, 'first', 'clean', 'peer-hash')`,
        [ownCheckId, problemA, appUserId, orgA, peerCheckId, peerUserId]
      );
    } finally {
      seed.release();
    }

    appClient = new PrismaClient({ datasources: { db: { url: appUserUrl } } });
  }, 60000);

  afterAll(async () => {
    await appClient?.$disconnect().catch(() => {});
    const client = await adminPool?.connect().catch(() => null);
    if (client) {
      try {
        if (created.threads.length)
          await client.query('delete from "ScoutThread" where id = any($1::text[])', [created.threads]);
        if (created.attempts.length)
          await client.query('delete from "ReviewAttempt" where id = any($1::text[])', [created.attempts]);
        if (created.problems.length)
          await client.query('delete from "Problem" where id = any($1::text[])', [created.problems]);
        await client.query('delete from "OrganizationMembership" where "organizationId" = any($1::text[])', [
          [orgA, orgB],
        ]);
        if (created.users.length)
          await client.query('delete from "User" where id = any($1::text[])', [created.users]);
        if (created.orgs.length)
          await client.query('delete from "Organization" where id = any($1::text[])', [created.orgs]);
      } finally {
        client.release();
      }
    }
    await adminPool?.end().catch(() => {});
  }, 60000);

  it('app_user is denied everything without a caller (no BYPASSRLS)', async () => {
    const rows = await appClient.problem.findMany({});
    expect(rows).toHaveLength(0);
  });

  it('withRlsContext scopes reads to the caller org via the db proxy', async () => {
    const seen = await withRlsContext(supabaseUserId, () => prisma.problem.findMany({}), appClient);
    expect(seen.map((p) => p.id).sort()).toEqual([problemA]);
  });

  it('lets the server RLS role join teammates while the narrow directory stays self and same-org only', async () => {
    // The app_user role keeps peer rows readable so Prisma author/sender joins
    // work; the Supabase data API role has no SELECT on "User" (static RLS
    // audit test) and uses app_user_directory instead.
    const users = await withRlsContext(supabaseUserId, () => prisma.user.findMany({}), appClient);
    const userIds = users.map((u) => u.id).sort();
    expect(userIds).toEqual([appUserId, peerUserId].sort());
    expect(userIds).not.toContain(foreignUserId);

    const withAuthor = await withRlsContext(
      supabaseUserId,
      () => prisma.problem.findMany({ where: { id: problemA }, include: { author: true } }),
      appClient
    );
    expect(withAuthor).toHaveLength(1);
    expect(withAuthor[0].author).toMatchObject({ id: peerUserId, firstName: 'P' });

    const directory = await withRlsContext(
      supabaseUserId,
      (tx) => tx.$queryRawUnsafe('select id from public.app_user_directory'),
      appClient
    );
    const peerIds = directory.map((row) => row.id).sort();
    expect(peerIds).toContain(appUserId); // self
    expect(peerIds).toContain(peerUserId); // same-org peer display row
    expect(peerIds).not.toContain(foreignUserId); // cross-org user stays hidden
  });

  it('lets a contributor write their own review attempt but not another identity or org', async () => {
    const attemptId = uuid();
    const attempt = await withRlsContext(
      peerSupabaseUserId,
      () =>
        prisma.reviewAttempt.create({
          data: {
            id: attemptId,
            problemId: problemA,
            userId: peerUserId,
            organizationId: orgA,
            work: 'Because it follows.',
            answer: '42',
            summary: 'Correct.',
            images: [],
            score: 1,
            status: 'graded',
            gradedAt: new Date(),
          },
        }),
      appClient
    );
    created.attempts.push(attemptId);
    expect(attempt.id).toBe(attemptId);

    const updated = await withRlsContext(
      peerSupabaseUserId,
      () =>
        prisma.reviewAttempt.update({
          where: { id: attemptId },
          data: { summary: 'Marked correct by reviewer.' },
        }),
      appClient
    );
    expect(updated.summary).toBe('Marked correct by reviewer.');

    await expect(
      withRlsContext(
        peerSupabaseUserId,
        () =>
          prisma.reviewAttempt.create({
            data: {
              problemId: problemA,
              userId: appUserId,
              organizationId: orgA,
              work: 'Forged work',
              answer: '42',
              summary: 'Forged result',
              images: [],
            },
          }),
        appClient
      )
    ).rejects.toThrow();

    await expect(
      withRlsContext(
        peerSupabaseUserId,
        () =>
          prisma.reviewAttempt.create({
            data: {
              problemId: problemB,
              userId: peerUserId,
              organizationId: orgB,
              work: 'Cross-org work',
              answer: '42',
              summary: 'Cross-org result',
              images: [],
            },
          }),
        appClient
      )
    ).rejects.toThrow();
  });

  it('lets a member update ScoutMessage actions and rejects other users or moving it to another thread', async () => {
    const updated = await withRlsContext(
      supabaseUserId,
      () =>
        prisma.scoutMessage.update({
          where: { id: scoutMessageId },
          data: { actions: { 'm:0': { decision: 'accept' } } },
        }),
      appClient
    );
    expect(updated.actions['m:0'].decision).toBe('accept');

    await expect(
      withRlsContext(
        supabaseUserId,
        () =>
          prisma.scoutMessage.update({
            where: { id: peerMessageId },
            data: { actions: { hacked: true } },
          }),
        appClient
      )
    ).rejects.toThrow();

    await expect(
      withRlsContext(
        supabaseUserId,
        () =>
          prisma.scoutMessage.update({
            where: { id: scoutMessageId },
            data: { threadId: peerThreadId },
          }),
        appClient
      )
    ).rejects.toThrow();
  });

  it('keeps Scout audit findings and checks private to their author', async () => {
    const ownFindings = await withRlsContext(
      supabaseUserId,
      () => prisma.scoutProblemFinding.findMany({}),
      appClient
    );
    expect(ownFindings.map((row) => row.id)).toEqual([ownFindingId]);
    const peerFindings = await withRlsContext(
      peerSupabaseUserId,
      () => prisma.scoutProblemFinding.findMany({}),
      appClient
    );
    expect(peerFindings.map((row) => row.id)).toEqual([peerFindingId]);

    const ownChecks = await withRlsContext(
      supabaseUserId,
      () => prisma.scoutProblemCheck.findMany({}),
      appClient
    );
    expect(ownChecks.map((row) => row.id)).toEqual([ownCheckId]);

    await expect(
      withRlsContext(
        supabaseUserId,
        () =>
          prisma.scoutProblemFinding.create({
            data: {
              problemId: problemA,
              authorId: appUserId,
              organizationId: orgA,
              contentHash: 'forged',
              summary: 'Forged',
              detail: 'Forged',
            },
          }),
        appClient
      )
    ).rejects.toThrow();
  });

  it('the privileged postgres client still bypasses (control)', async () => {
    const rows = await prisma.problem.findMany({ where: { id: { in: [problemA, problemB] } } });
    expect(rows).toHaveLength(2);
  });
});
