// Password-reset flow — the founder's highest-priority "communication" path.
// End-to-end integration: a manager-generated reset link is consumed, the
// identity is re-verified (email + initials + team code), and the password is
// replaced. Runs only against a reachable Postgres (same live-DB gate as the
// other E5 suites); skips when none is reachable.

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import { createRawResetToken, hashResetToken } from '../lib/passwordResets.js';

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

describeDb('password reset flow', () => {
  let prisma;
  let org;
  let user;
  const EMAIL = `reset-user-${Date.now()}@test.dev`;
  const INITIALS = 'RU';
  const TEAM_CODE = 'RESETCODE';

  const createReset = async (expiresAt) => {
    const rawToken = createRawResetToken();
    await prisma.passwordReset.create({
      data: {
        tokenHash: hashResetToken(rawToken),
        targetUserId: user.id,
        organizationId: org.id,
        expiresAt,
      },
    });
    return rawToken;
  };

  beforeAll(async () => {
    resetBurstBudget();
    ({ default: prisma } = await import('../lib/db.js'));
    org = await prisma.organization.create({
      data: {
        slug: `reset-${Date.now()}`,
        name: 'Reset',
        shortName: 'R',
        inviteCode: TEAM_CODE,
        updatedAt: new Date(),
      },
    });
    user = await prisma.user.create({
      data: {
        email: EMAIL,
        password: 'old-password',
        firstName: 'Reset',
        lastName: 'User',
        initials: INITIALS,
        mathExp: '',
        updatedAt: new Date(),
      },
    });
  }, 30000);

  beforeEach(async () => {
    resetBurstBudget();
  });

  afterAll(async () => {
    try {
      if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    } finally {
      await prisma?.$disconnect();
    }
  });

  it('consumes a valid link and completes with matching identity', async () => {
    const rawToken = await createReset(new Date(Date.now() + 10 * 60 * 1000));

    const consume = await request(app).get(`/api/auth/password-reset/consume?token=${rawToken}`);
    expect(consume.status).toBe(200);
    expect(consume.body.resetSessionToken).toBeTruthy();

    const complete = await request(app).post('/api/auth/password-reset/complete').send({
      resetSessionToken: consume.body.resetSessionToken,
      email: EMAIL,
      initials: INITIALS,
      tournamentCode: TEAM_CODE,
      newPassword: 'new-password-1',
      confirmPassword: 'new-password-1',
    });
    expect(complete.status).toBe(200);
    expect(complete.body.message).toContain('complete');

    // The reset is now spent: a second completion attempt is rejected.
    const again = await request(app).post('/api/auth/password-reset/complete').send({
      resetSessionToken: consume.body.resetSessionToken,
      email: EMAIL,
      initials: INITIALS,
      tournamentCode: TEAM_CODE,
      newPassword: 'another-password-1',
      confirmPassword: 'another-password-1',
    });
    expect(again.status).toBe(400);
  });

  it('rejects an expired link', async () => {
    const rawToken = await createReset(new Date(Date.now() - 60_000));
    const consume = await request(app).get(`/api/auth/password-reset/consume?token=${rawToken}`);
    expect(consume.status).toBe(400);
  });

  it('rejects completion when the identity (initials) does not match', async () => {
    const rawToken = await createReset(new Date(Date.now() + 10 * 60 * 1000));
    const consume = await request(app).get(`/api/auth/password-reset/consume?token=${rawToken}`);
    expect(consume.status).toBe(200);

    const complete = await request(app).post('/api/auth/password-reset/complete').send({
      resetSessionToken: consume.body.resetSessionToken,
      email: EMAIL,
      initials: 'XX', // wrong initials
      tournamentCode: TEAM_CODE,
      newPassword: 'new-password-2',
      confirmPassword: 'new-password-2',
    });
    expect(complete.status).toBe(400);
    expect(complete.body.error?.code).toBe('INVALIDRESETCREDENTIALSMESSAGE');
  });

  it('rejects completion when the team code does not match', async () => {
    const rawToken = await createReset(new Date(Date.now() + 10 * 60 * 1000));
    const consume = await request(app).get(`/api/auth/password-reset/consume?token=${rawToken}`);
    expect(consume.status).toBe(200);

    const complete = await request(app).post('/api/auth/password-reset/complete').send({
      resetSessionToken: consume.body.resetSessionToken,
      email: EMAIL,
      initials: INITIALS,
      tournamentCode: 'WRONGCODE',
      newPassword: 'new-password-3',
      confirmPassword: 'new-password-3',
    });
    expect(complete.status).toBe(400);
    expect(complete.body.error?.code).toBe('INVALIDRESETCREDENTIALSMESSAGE');
  });
});
