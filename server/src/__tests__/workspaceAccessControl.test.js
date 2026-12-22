// Owner workspace access controls: a paused or soft-banned workspace must be
// unreadable through workspace APIs, while the owner desk can still manage it.
// The member-facing message is the unlock instruction the owner writes.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
const OWNER_EMAIL = `owner-access-${Date.now()}@test.dev`;
process.env.PROSE_OWNER_EMAILS = OWNER_EMAIL;

let app;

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

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

const errorCode = (response) =>
  response.body?.error?.code || response.body?.code || response.body?.error || null;

describeDb('owner workspace access control vs live DB', () => {
  let prisma;
  let organization;
  let owner;
  let member;
  let ownerToken;
  let memberToken;

  beforeAll(async () => {
    ({ app } = await import('../index.js'));
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const suffix = Date.now();

    organization = await prisma.organization.create({
      data: {
        slug: `access-control-${suffix}`,
        name: 'Access Control Test',
        shortName: 'ACT',
        updatedAt: new Date(),
      },
    });
    owner = await prisma.user.create({
      data: {
        email: OWNER_EMAIL,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Own',
        lastName: 'Er',
        initials: 'OE',
        mathExp: '',
        activeOrganizationId: organization.id,
        updatedAt: new Date(),
      },
    });
    member = await prisma.user.create({
      data: {
        email: `access-member-${suffix}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Mem',
        lastName: 'Ber',
        initials: 'MB',
        mathExp: '',
        activeOrganizationId: organization.id,
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: member.id,
        organizationId: organization.id,
        role: 'contributor',
        status: 'approved',
        approvedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    ownerToken = sign(
      {
        userId: owner.id,
        ownerMode: true,
        sessionVersion: owner.sessionVersion,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET || 'test-secret'
    );
    memberToken = sign(
      {
        userId: member.id,
        sessionVersion: member.sessionVersion,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET || 'test-secret'
    );
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.securityAuditLog
      .deleteMany({ where: { organizationId: organization?.id } })
      .catch(() => {});
    await prisma.organizationMembership
      .deleteMany({ where: { organizationId: organization?.id } })
      .catch(() => {});
    await prisma.organization.deleteMany({ where: { id: organization?.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [owner?.id, member?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('refuses access changes from a non-owner', async () => {
    const response = await request(app)
      .patch(`/api/prose-owner/workspaces/${organization.id}/access`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: 'paused', message: 'No.' });
    expect(response.status).toBe(403);
  });

  it('validates the requested access state', async () => {
    const response = await request(app)
      .patch(`/api/prose-owner/workspaces/${organization.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'deleted', message: 'No.' });
    expect(response.status).toBe(400);
    expect(errorCode(response)).toBe('UNKNOWN_WORKSPACE_ACCESS_STATUS');
  });

  it('pauses a workspace, blocks its member APIs, and exposes the owner message', async () => {
    const message = 'Paused while we review the red-team workspace. Contact support to request an unlock.';
    const paused = await request(app)
      .patch(`/api/prose-owner/workspaces/${organization.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'paused', message, reason: 'Red-team test workspace' });
    expect(paused.status).toBe(200);
    expect(paused.body.access).toMatchObject({ status: 'paused', message });

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${memberToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.organization.access).toMatchObject({ status: 'paused', message });

    const blocked = await request(app).get('/api/home').set('Authorization', `Bearer ${memberToken}`);
    expect(blocked.status).toBe(423);
    expect(errorCode(blocked)).toBe('WORKSPACE_PAUSED');
    expect(blocked.body?.error?.message || blocked.body?.message).toContain('request an unlock');

    const ownerList = await request(app)
      .get('/api/prose-owner/workspaces')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerList.status).toBe(200);
    const row = ownerList.body.find((workspace) => workspace.id === organization.id);
    expect(row.access).toMatchObject({ status: 'paused', message, reason: 'Red-team test workspace' });
  });

  it('soft-bans a workspace and keeps it blocked until the owner restores access', async () => {
    const banned = await request(app)
      .patch(`/api/prose-owner/workspaces/${organization.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'banned', message: 'Blocked by the platform owner. Ask for an unlock.' });
    expect(banned.status).toBe(200);
    expect(banned.body.access.status).toBe('banned');

    const blocked = await request(app).get('/api/home').set('Authorization', `Bearer ${memberToken}`);
    expect(blocked.status).toBe(403);
    expect(errorCode(blocked)).toBe('WORKSPACE_SOFT_BANNED');

    const restored = await request(app)
      .patch(`/api/prose-owner/workspaces/${organization.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'active' });
    expect(restored.status).toBe(200);
    expect(restored.body.access.status).toBe('active');

    const allowed = await request(app).get('/api/home').set('Authorization', `Bearer ${memberToken}`);
    expect(allowed.status).toBe(200);
  });

  it('writes an owner audit entry for the restriction change', async () => {
    const entry = await prisma.securityAuditLog.findFirst({
      where: { organizationId: organization.id, eventType: 'owner.workspace.access' },
      orderBy: { createdAt: 'desc' },
    });
    expect(entry).toBeTruthy();
    expect(entry.message).toMatch(/Access Control Test/);
  });
});
