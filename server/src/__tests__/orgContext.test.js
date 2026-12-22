// The request-scoped organization cache in lib/orgContext.js removes two
// duplicate queries per authenticated request (~140 call sites resolve the
// active organization a second time). It is only safe under two conditions,
// and this file exists to hold both of them in place.
//
//   1. Only an *approved* active membership is published. Otherwise a pending
//      or revoked user's helper call would return an organization where its own
//      query returns null — the exact hole the post-breach hardening closed.
//   2. No handler reads the organization back after mutating it in the same
//      request (that would observe the pre-mutation copy). Enforced statically
//      in `orgCacheInvariant.test.js`.
//
// The unit half runs with no database; the middleware half needs one and
// self-skips without it.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { runWithActiveOrganization, currentRequestOrganization } from '../lib/orgContext.js';
import { loadActiveMembership } from '../middleware/auth.js';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    await pool.end();
    return true;
  } catch {
    await pool.end().catch(() => {});
    return false;
  }
};

describe('request-scoped organization', () => {
  it('returns what was published, to the same user only', async () => {
    const org = { id: 'org-1' };
    await runWithActiveOrganization('user-a', org, () => {
      expect(currentRequestOrganization('user-a')).toBe(org);
      // A helper call for somebody else must not see this request's answer.
      expect(currentRequestOrganization('user-b')).toBeNull();
      expect(currentRequestOrganization(undefined)).toBeNull();
    });
  });

  it('publishes nothing outside a request', () => {
    expect(currentRequestOrganization('user-a')).toBeNull();
  });

  it('does not leak out of the request that published it', async () => {
    await runWithActiveOrganization('user-a', { id: 'org-1' }, () => {});
    expect(currentRequestOrganization('user-a')).toBeNull();
  });

  it('treats a missing organization as nothing to reuse', async () => {
    await runWithActiveOrganization('user-a', null, () => {
      expect(currentRequestOrganization('user-a')).toBeNull();
    });
  });
});

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('loadActiveMembership publishes only approved memberships', () => {
  let prisma;
  let stamp;
  const created = [];

  const makeUser = async (status) => {
    const user = await prisma.user.create({
      data: {
        email: `orgctx-${status}-${stamp}-${created.length}@test.dev`,
        password: 'x',
        firstName: 'Org',
        lastName: 'Ctx',
        initials: 'OC',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    const org = await prisma.organization.create({
      data: {
        slug: `orgctx-${status}-${stamp}-${created.length}`,
        name: 'Org Ctx',
        shortName: 'OC',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        role: 'prose_manager',
        status,
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });
    created.push({ userId: user.id, orgId: org.id });
    return { user, org };
  };

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    stamp = Date.now();
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const { userId, orgId } of created) {
      await prisma.organizationMembership.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
      await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  const observe = async (userId) => {
    const req = { userId, ownerMode: false };
    const res = { status: () => res, json: () => res };
    let published;
    let threw = null;
    await loadActiveMembership(req, res, () => {
      published = currentRequestOrganization(userId);
    });
    return { published, threw, req };
  };

  it('publishes the active organization for an approved membership', async () => {
    const { user, org } = await makeUser('approved');
    const { published, req } = await observe(user.id);
    expect(req.activeOrganization?.id).toBe(org.id);
    expect(published?.id).toBe(org.id);
  });

  it('publishes nothing for a pending membership, even though the row loads', async () => {
    const { user, org } = await makeUser('pending');
    const { published, req } = await observe(user.id);
    // The middleware still loads it (requireWorkspaceAccess is what rejects a
    // pending member with 423) — the point is that the *cache* stays empty, so
    // getCurrentOrganization keeps returning null exactly as before.
    expect(req.activeOrganization?.id).toBe(org.id);
    expect(published).toBeNull();
  });
});
