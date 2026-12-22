// Email-verification (OTP) flow — the founder's "OTP for new accounts" path.
// Proves the 6-digit code verification endpoint accepts the right code and
// rejects wrong/expired codes. Runs only against a reachable Postgres (same
// live-DB gate); skips otherwise.

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import { hashOtp } from '../lib/otp.js';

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

describeDb('email verification (OTP)', () => {
  let prisma;
  let user;
  const CODE = '482913';

  // App sessions carry the account's session generation (a token without one is
  // rejected as revoked), so the fixture signs with the row's own value.
  const tokenFor = (account) =>
    jwt.sign(
      { userId: account.id, sessionVersion: account.sessionVersion },
      process.env.JWT_SECRET || 'test-secret'
    );

  beforeAll(async () => {
    resetBurstBudget();
    ({ default: prisma } = await import('../lib/db.js'));
    user = await prisma.user.create({
      data: {
        email: `otp-user-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Otp',
        lastName: 'User',
        initials: 'OU',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
  }, 30000);

  beforeEach(async () => {
    resetBurstBudget();
    // Reset the verification state between tests.
    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: null,
        emailVerificationCodeHash: hashOtp(CODE),
        emailVerificationCodeExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
  });

  afterAll(async () => {
    try {
      if (user) await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    } finally {
      await prisma?.$disconnect();
    }
  });

  it('verifies the email with the correct code', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('authorization', `Bearer ${tokenFor(user)}`)
      .send({ code: CODE });
    expect(res.status).toBe(200);
    expect(res.body.emailVerified).toBe(true);

    const fresh = await prisma.user.findUnique({ where: { id: user.id } });
    expect(fresh.emailVerifiedAt).toBeTruthy();
    expect(fresh.emailVerificationCodeHash).toBeNull();
  });

  it('rejects a wrong code', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('authorization', `Bearer ${tokenFor(user)}`)
      .send({ code: '000000' });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('INVALID_CODE');
  });

  it('rejects an expired code', async () => {
    await prisma.user.update({
      where: { id: user.id },
      data: { emailVerificationCodeExpiresAt: new Date(Date.now() - 60_000) },
    });
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('authorization', `Bearer ${tokenFor(user)}`)
      .send({ code: CODE });
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('CODE_EXPIRED');
  });

  it('requires a code', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .set('authorization', `Bearer ${tokenFor(user)}`)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('CODE_REQUIRED');
  });
});
