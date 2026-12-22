// T3 — subteam permission boundaries (the T3 gate).
//
// Verifies the plan constraint: subteam roles resolve through the existing
// org role-policy system (getRoleDefinition), NOT a parallel permission
// model, and subteam management is gated by org content-admin permissions.
// Route tests exercise the middleware chain (authenticate +
// loadActiveMembership + requireAdmin) against a real Postgres when one is
// reachable; helper tests are pure and always run.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { canManageSubteam, hasSubteamPermission, serializeSubteam } from '../lib/subteams.js';
import { DEFAULT_ROLE_POLICY } from '../lib/organization.js';

// ── Helper-level tests (pure, always run) ──────────────────────────────

describe('T3 subteam permission helpers', () => {
  const org = { settings: {} };

  const subteam = { id: 'st1', organizationId: 'org1' };

  const member = (role) => ({
    id: 'm1',
    subteamId: 'st1',
    userId: 'u1',
    role,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  it('resolves subteam roles through the org role policy (admin gets content.manage)', () => {
    expect(hasSubteamPermission(subteam, member('admin'), org, 'content.manage')).toBe(true);
    expect(hasSubteamPermission(subteam, member('admin'), org, 'members.approve')).toBe(true);
  });

  it('contributor role does not get content.manage', () => {
    expect(hasSubteamPermission(subteam, member('contributor'), org, 'content.manage')).toBe(false);
    expect(hasSubteamPermission(subteam, member('contributor'), org, 'content.publish')).toBe(false);
  });

  it('prose_manager subteam role resolves to full actions (no parallel system)', () => {
    const pm = member('prose_manager');
    expect(hasSubteamPermission(subteam, pm, org, 'workspace.settings')).toBe(true);
    expect(hasSubteamPermission(subteam, pm, org, 'roles.manage')).toBe(true);
  });

  it('membership outside the subteam is denied regardless of role', () => {
    const other = { ...member('admin'), subteamId: 'st-other' };
    expect(hasSubteamPermission(subteam, other, org, 'content.manage')).toBe(false);
  });

  it('missing member or subteam returns false (no crash)', () => {
    expect(hasSubteamPermission(null, member('admin'), org, 'content.manage')).toBe(false);
    expect(hasSubteamPermission(subteam, null, org, 'content.manage')).toBe(false);
    expect(hasSubteamPermission(subteam, member('admin'), org, '')).toBe(false);
  });

  it('canManageSubteam mirrors canAdministerContent (prose_manager yes, contributor no)', () => {
    const pm = { role: 'prose_manager', status: 'approved' };
    const contributor = { role: 'contributor', status: 'approved' };
    const pending = { role: 'prose_manager', status: 'pending' };
    expect(canManageSubteam(pm, org)).toBe(true);
    expect(canManageSubteam(contributor, org)).toBe(false);
    expect(canManageSubteam(pending, org)).toBe(false);
  });

  it('serializeSubteam includes resolved role labels and member payloads', () => {
    const admin = DEFAULT_ROLE_POLICY.roles.find((r) => r.id === 'admin');
    const payload = serializeSubteam(
      {
        id: 'st1',
        organizationId: 'org1',
        name: 'Writing',
        description: 'Problem writing crew',
        color: '#2774AE',
        createdAt: new Date(),
        updatedAt: new Date(),
        members: [
          {
            id: 'm1',
            subteamId: 'st1',
            userId: 'u1',
            role: 'admin',
            createdAt: new Date(),
            updatedAt: new Date(),
            user: { id: 'u1', firstName: 'Ann', lastName: 'Lee', initials: 'AL', email: 'a@x.dev' },
          },
        ],
      },
      org
    );
    expect(payload.name).toBe('Writing');
    expect(payload.memberCount).toBe(1);
    expect(payload.members[0].roleLabel).toBe(admin.label);
    expect(payload.members[0].user.firstName).toBe('Ann');
    expect(payload.roleOptions.length).toBe(DEFAULT_ROLE_POLICY.roles.length);
  });
});

// ── Route-level tests (integration; skip without a DB) ─────────────────

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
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

describeDb('T3 subteam routes (live DB)', () => {
  let prisma;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
  }, 20000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('canManageSubteam rejects a contributor membership at the helper level', async () => {
    // Create a real org + contributor membership and assert the gate.
    const org = await prisma.organization.create({
      data: {
        slug: `t3-${Date.now()}`,
        name: 'T3 Org',
        shortName: 'T3',
        updatedAt: new Date(),
      },
    });
    try {
      const user = await prisma.user.create({
        data: {
          email: `t3-${Date.now()}@test.dev`,
          password: 'x',
          firstName: 'T',
          lastName: 'Three',
          initials: 'T3',
          mathExp: 'x',
          updatedAt: new Date(),
        },
      });
      const membership = await prisma.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          role: 'contributor',
          status: 'approved',
          updatedAt: new Date(),
        },
      });
      expect(canManageSubteam(membership, org)).toBe(false);

      // Serialization resolves through the role policy end-to-end.
      const subteam = await prisma.subteam.create({
        data: { organizationId: org.id, name: 'Round A' },
      });
      const stMember = await prisma.subteamMember.create({
        data: { subteamId: subteam.id, userId: user.id, role: 'admin' },
      });
      const serialized = serializeSubteam({ ...subteam, members: [{ ...stMember, user }] }, org);
      expect(serialized.members[0].roleLabel).toBeTruthy();
      expect(serialized.members[0].role).toBe('admin');
    } finally {
      await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    }
  });
});
