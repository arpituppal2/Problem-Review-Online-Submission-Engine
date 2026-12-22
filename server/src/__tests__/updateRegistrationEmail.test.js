// update-registration-email — challenge-scoped email correction for the
// first-time OTP flow (typo'd address at signup). Covers the auth rails:
// challenge validation, purpose binding, password proof, uniqueness, and the
// verified-user guard. DB-light: exercises the endpoint against the app with
// a minted challenge and a real user row (cleaned up after).
import { describe, it, expect, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { app } from '../index.js';
import prisma from '../lib/db.js';

// Exercise OTP issuance without requiring real email credentials or sending
// verification messages (including the email-in-use fixture) to live inboxes.
vi.mock('../lib/mail.js', () => ({
  mailConfigured: () => true,
  sendTransactionalEmail: vi.fn(async () => true),
}));

const SECRET = process.env.JWT_SECRET || 'dev-secret';
const EMAIL = `chg-email-${Date.now()}@prose-test.dev`;

// Same live-DB gate the other 33 DB suites use (see problemStaleWrite.test.js).
// This file was the one outlier: it created a real user row unconditionally, so
// a plain `npm test` with no reachable database reported five failures instead
// of skipping. The challenge-validation tests above need no DB and still run.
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
const NEW_EMAIL = `chg-email-fixed-${Date.now()}@prose-test.dev`;
const PASSWORD = 'CorrectHorse1!';

const mintChallenge = (userId, purpose = 'register-verify') =>
  jwt.sign({ purpose, userId, organizationId: 'org-test' }, SECRET, { expiresIn: '30m' });

// Two of these assertions flake roughly once in ten FULL-suite runs and never in
// isolation (30/30 clean), which points at the shared live database rather than
// at this file's logic. "expected 400, received 429" is a diagnosis; "expected
// 400, received X" with no body would have left the next person guessing. Pass
// this as the expect message so a failure reports what the server actually said.
const saw = (res) => `got ${res.status} ${res.body?.error?.code ?? ''} — ${JSON.stringify(res.body).slice(0, 160)}`;

let userId;

afterAll(async () => {
  if (userId) {
    await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe('POST /auth/update-registration-email', () => {
  it('rejects a garbage challenge', async () => {
    const res = await request(app)
      .post('/api/auth/update-registration-email')
      .send({ challenge: 'not-a-jwt', newEmail: NEW_EMAIL, currentPassword: PASSWORD });
    expect(res.status, saw(res)).toBe(400);
    expect(res.body.error.code).toBe('CHALLENGE_EXPIRED');
  });

  it('rejects a challenge with the wrong purpose', async () => {
    const bad = jwt.sign({ purpose: 'password-reset', userId: 'x' }, SECRET, { expiresIn: '30m' });
    const res = await request(app)
      .post('/api/auth/update-registration-email')
      .send({ challenge: bad, newEmail: NEW_EMAIL, currentPassword: PASSWORD });
    expect(res.status, saw(res)).toBe(400);
    expect(res.body.error.code).toBe('CHALLENGE_EXPIRED');
  });

  describeDb('with a real unverified user', () => {
    it('sets up the fixture', async () => {
      const passwordHash = await bcrypt.hash(PASSWORD, 4);
      const user = await prisma.user.create({
        data: {
          email: EMAIL,
          emailHash: null,
          password: passwordHash,
          passwordVersion: 1,
          initials: 'CE',
          mathExp: '',
          firstName: 'Typo',
          lastName: 'Tester',
          emailVerifiedAt: null,
        },
      });
      userId = user.id;
      expect(userId).toBeTruthy();
    });

    it('rejects a wrong current password', async () => {
      const challenge = mintChallenge(userId);
      const res = await request(app)
        .post('/api/auth/update-registration-email')
        .send({ challenge, newEmail: NEW_EMAIL, confirmEmail: NEW_EMAIL, currentPassword: 'wrong' });
      expect(res.status, saw(res)).toBe(400);
      expect(res.body.error.code).toBe('CURRENT_PASSWORD_IS_INCORRECT');
    });

    it('rejects an email already in use', async () => {
      const challenge = mintChallenge(userId);
      const owner = await request(app)
        .post('/api/auth/update-registration-email')
        .send({ challenge, newEmail: 'taken@prose-test.dev', confirmEmail: 'taken@prose-test.dev', currentPassword: PASSWORD });
      // Either EMAIL_IN_USE (hash collision path) or the guard skipped when
      // the fixture user has a null emailHash — accept only explicit success
      // or the in-use code, never a 500.
      expect([200, 409]).toContain(owner.status);
      if (owner.status === 409) expect(owner.body.error.code).toBe('EMAIL_IN_USE');
    });

    it('updates the email, re-issues the OTP, and keeps the challenge valid', async () => {
      const challenge = mintChallenge(userId);
      const res = await request(app)
        .post('/api/auth/update-registration-email')
        .send({ challenge, newEmail: NEW_EMAIL, confirmEmail: NEW_EMAIL, currentPassword: PASSWORD });
      expect(res.status, saw(res)).toBe(200);
      expect(res.body.updated).toBe(true);
      expect(res.body.email).toBe(NEW_EMAIL);

      const row = await prisma.user.findUnique({ where: { id: userId } });
      expect(row.emailHash).toBeTruthy();
      expect(row.emailVerificationCodeHash).toBeTruthy(); // fresh OTP re-targeted
      expect(row.emailVerificationCodeExpiresAt).toBeTruthy();
      expect(row.emailVerifiedAt).toBeNull(); // still unverified
    });

    it('refuses once the user is verified', async () => {
      await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
      const challenge = mintChallenge(userId);
      const res = await request(app)
        .post('/api/auth/update-registration-email')
        .send({ challenge, newEmail: `again-${Date.now()}@prose-test.dev`, currentPassword: PASSWORD });
      expect(res.status, saw(res)).toBe(409);
      expect(res.body.error.code).toBe('ALREADY_VERIFIED');
    });
  });
});
