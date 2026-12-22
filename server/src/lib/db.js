import { PrismaClient } from '@prisma/client';
import { rlsStore } from './rlsStore.js';

// Single shared PrismaClient for the whole server.
// Previously each of 23 files created its own instance = 23 connection pools,
// which breaks against Supabase's PgBouncer and exhausts connections at
// live-exam scale (300-1000+ students). One client, one pool.
//
// NOTE: this file is deliberately named db.js, not prisma.js — Prisma's
// runtime resolves a module named "prisma" relative to the caller, which
// re-enters the file mid-evaluation and throws a TDZ error.
//
// This base client is the PRIVILEGED connection (postgres / service role):
// it bypasses RLS. It is what unauthenticated flows (login, register, live
// join, password reset, OTP verify) and owner-mode use, because those are not
// scoped to a single authenticated user and must read/write User and
// Organization rows that RLS would otherwise hide. Route-level organizationId
// checks remain the defense for those paths, as they always have been.
const base = new PrismaClient();

// Privileged postgres / service-role client that bypasses RLS. Use only for
// trusted server-side side effects after route-level authz already passed
// (e.g. endorsement counters, author notifications). Prefer the proxied
// `prisma` export for normal request-scoped reads/writes.
export const privilegedDb = base;

// Least-privilege client for the RLS-enforced path. When RLS_DATABASE_URL is
// set (the `app_user` role from supabase/app-user-role.sql, which does NOT
// bypass RLS), authenticated Supabase requests ride a transaction on THIS
// client so the row-level policies actually filter every query. When unset,
// RLS enforcement degrades to the privileged path (no-op) so dev/test and a
// not-yet-hooked-up production keep working unchanged.
export const rlsClient = process.env.RLS_DATABASE_URL
  ? new PrismaClient({ datasources: { db: { url: process.env.RLS_DATABASE_URL } } })
  : null;

// Route handlers use the module-level `prisma` for everything. To make RLS
// actually enforce (rather than be bypassed by the postgres/service role), a
// request is wrapped in `withRlsContext` (lib/rls.js), which opens a
// transaction on `rlsClient` whose connection carries
// `request.jwt.claim.sub`. This proxy forwards every access to that
// transaction client while one is active, so no route needs to change:
// `prisma.user.findMany(...)` transparently rides the RLS-scoped connection.
//
// Lifecycle methods ($connect/$disconnect/$on) always hit the base client —
// they must never run against the request transaction.
const LIFECYCLE = new Set(['$connect', '$disconnect', '$on']);

const prisma = new Proxy(base, {
  get(target, prop) {
    if (prop === '$privileged') return base;
    const tx = rlsStore.getStore()?.db;
    if (tx && !LIFECYCLE.has(prop) && prop in tx) {
      return tx[prop];
    }
    const value = target[prop];
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

export default prisma;
