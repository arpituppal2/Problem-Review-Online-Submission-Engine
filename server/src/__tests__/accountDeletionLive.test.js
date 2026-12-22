// Live-DB account lifecycle proof. The unit suites use a fake Prisma client;
// this exercises the real auth route and real rows: request -> pending row +
// revoked session, restore -> active row + usable new session, replay refusal,
// and the owner safeguard. It skips only when no database is reachable.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const OWNER_EMAIL = 'acct-live-owner@test.dev';
process.env.PROSE_OWNER_EMAILS = OWNER_EMAIL;
process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-account-delete';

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

describeDb('account deletion lifecycle vs live DB', () => {
  let app;
  let prisma;
  let org;
  let ownerOrg;
  let user;
  let owner;
  let purgeUser;
  let purgeEmail;
  let token;

  const sign = (account) =>
    jwt.sign(
      {
        userId: account.id,
        sessionVersion: account.sessionVersion,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET
    );

  beforeAll(async () => {
    ({ app } = await import('../index.js'));
    ({ default: prisma } = await import('../lib/db.js'));
    const stamp = Date.now();
    org = await prisma.organization.create({
      data: { slug: `acct-live-${stamp}`, name: 'Account Live', shortName: 'AL', updatedAt: new Date() },
    });
    ownerOrg = await prisma.organization.create({
      data: { slug: `acct-owner-${stamp}`, name: 'Account Owner', shortName: 'AO', updatedAt: new Date() },
    });
    user = await prisma.user.create({
      data: {
        email: `acct-live-${stamp}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Live',
        lastName: 'Member',
        initials: 'LM',
        mathExp: '',
        activeOrganizationId: org.id,
        updatedAt: new Date(),
      },
    });
    owner = await prisma.user.create({
      data: {
        email: OWNER_EMAIL,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Live',
        lastName: 'Owner',
        initials: 'LO',
        mathExp: '',
        activeOrganizationId: ownerOrg.id,
        updatedAt: new Date(),
      },
    });
    purgeEmail = `acct-purge-${stamp}@test.dev`;
    purgeUser = await prisma.user.create({
      data: {
        email: purgeEmail,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Live',
        lastName: 'Purge',
        initials: 'LP',
        mathExp: '',
        activeOrganizationId: org.id,
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.createMany({
      data: [
        {
          userId: user.id,
          organizationId: org.id,
          role: 'contributor',
          status: 'approved',
          updatedAt: new Date(),
        },
        {
          userId: owner.id,
          organizationId: ownerOrg.id,
          role: 'prose_manager',
          status: 'approved',
          updatedAt: new Date(),
        },
        {
          userId: purgeUser.id,
          organizationId: org.id,
          role: 'contributor',
          status: 'approved',
          updatedAt: new Date(),
        },
      ],
    });
    await prisma.organization.update({
      where: { id: ownerOrg.id },
      data: { settings: { creatorUserId: owner.id } },
    });
    token = sign(user);
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    const userIds = [user?.id, owner?.id, purgeUser?.id].filter(Boolean);
    await prisma.securityAuditLog
      .deleteMany({ where: { OR: [{ targetUserId: { in: userIds } }, { actorUserId: { in: userIds } }] } })
      .catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: { in: [org?.id, ownerOrg?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('starts a 14-day pending window, revokes the old session, and restores once', async () => {
    const before = await prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true, sessionVersion: true },
    });

    const scheduled = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation: 'DELETE' });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.deletionStatus).toBe('pending');
    expect(scheduled.body.daysRemaining).toBe(14);
    expect(scheduled.body.restoreToken).toBeTruthy();

    const pending = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        email: true,
        disabled: true,
        accountDeletionStatus: true,
        accountDeletionScheduledFor: true,
        sessionVersion: true,
      },
    });
    expect(pending.email).toBe(before.email);
    expect(pending.disabled).toBe(true);
    expect(pending.accountDeletionStatus).toBe('pending');
    expect(pending.sessionVersion).toBe(before.sessionVersion + 1);
    expect(new Date(pending.accountDeletionScheduledFor).getTime()).toBeGreaterThan(Date.now());

    const revoked = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(revoked.status).toBe(401);

    const restored = await request(app)
      .post('/api/auth/account/restore')
      .send({ restoreToken: scheduled.body.restoreToken });
    expect(restored.status).toBe(200);
    expect(restored.body.token).toBeTruthy();

    const active = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        disabled: true,
        accountDeletionStatus: true,
        accountDeletionScheduledFor: true,
        accountDeletionRestoredAt: true,
      },
    });
    expect(active.disabled).toBe(false);
    expect(active.accountDeletionStatus).toBe('active');
    expect(active.accountDeletionScheduledFor).toBeNull();
    expect(active.accountDeletionRestoredAt).toBeTruthy();

    const usable = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${restored.body.token}`);
    expect(usable.status).toBe(200);

    const replay = await request(app)
      .post('/api/auth/account/restore')
      .send({ restoreToken: scheduled.body.restoreToken });
    expect(replay.status).toBe(409);
    expect(replay.body?.error?.code).toBe('ACCOUNT_DELETION_NOT_RESTORABLE');
  }, 30000);

  it('purges after the window through the owner route and is idempotent', async () => {
    const purgeToken = sign(purgeUser);
    const requested = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${purgeToken}`)
      .send({ confirmation: 'DELETE' });
    expect(requested.status).toBe(200);

    await prisma.user.update({
      where: { id: purgeUser.id },
      data: { accountDeletionScheduledFor: new Date(Date.now() - 1000) },
    });
    const ownerToken = jwt.sign(
      {
        userId: owner.id,
        sessionVersion: owner.sessionVersion,
        ownerMode: true,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.JWT_SECRET
    );
    const purged = await request(app)
      .post(`/api/prose-owner/accounts/${purgeUser.id}/purge`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(purged.status).toBe(200);
    expect(purged.body.accountDeletionStatus).toBe('purged');
    expect(purged.body.alreadyPurged).toBe(false);

    const tombstone = await prisma.user.findUnique({
      where: { id: purgeUser.id },
      select: { email: true, disabled: true, accountDeletionStatus: true },
    });
    expect(tombstone.disabled).toBe(true);
    expect(tombstone.accountDeletionStatus).toBe('purged');
    expect(tombstone.email).not.toBe(purgeEmail);
    expect(
      await prisma.organizationMembership.count({ where: { userId: purgeUser.id } })
    ).toBe(0);

    const again = await request(app)
      .post(`/api/prose-owner/accounts/${purgeUser.id}/purge`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(again.status).toBe(200);
    expect(again.body.alreadyPurged).toBe(true);
  }, 30000);

  it('refuses deletion for a workspace owner without changing the row', async () => {
    const ownerToken = sign(owner);
    const res = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ confirmation: 'DELETE' });
    expect(res.status).toBe(409);
    expect(res.body?.error?.code).toBe('TRANSFER_OWNERSHIP_FIRST');

    const row = await prisma.user.findUnique({
      where: { id: owner.id },
      select: { disabled: true, accountDeletionStatus: true },
    });
    expect(row.disabled).toBe(false);
    expect(row.accountDeletionStatus).toBe('active');
  }, 30000);
});
