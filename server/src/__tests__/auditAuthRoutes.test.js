// Regression tests for the auth audit fixes: OAuth account-linking OTP proof
// and one-time verification challenges bound to user, organization, and
// session version.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const mocks = vi.hoisted(() => ({
  mailConfigured: vi.fn(() => true),
  sendTransactionalEmail: vi.fn(async () => true),
  supabaseConfigured: vi.fn(() => false),
  supabaseBridgeConfigured: vi.fn(() => false),
  verifySupabaseToken: vi.fn(),
  ensureSupabaseIdentity: vi.fn(async () => null),
}));

vi.mock('../config/env.js', async (importOriginal) => ({
  ...(await importOriginal()),
  PROSE_PASSWORD_PEPPER: '',
  PROSE_FIELD_ENCRYPTION_KEY: '',
  PROSE_OWNER_EMAILS: [],
}));

vi.mock('../lib/mail.js', () => ({
  mailConfigured: mocks.mailConfigured,
  sendTransactionalEmail: mocks.sendTransactionalEmail,
}));

vi.mock('../lib/supabase.js', () => ({
  supabaseConfigured: mocks.supabaseConfigured,
  supabaseBridgeConfigured: mocks.supabaseBridgeConfigured,
  bridgeLoginToSupabase: vi.fn(async () => null),
  ensureSupabaseIdentity: mocks.ensureSupabaseIdentity,
  sendSupabasePasswordResetEmail: vi.fn(async () => false),
  updateSupabaseEmail: vi.fn(async () => null),
  updateSupabasePassword: vi.fn(async () => null),
  syncSupabasePassword: vi.fn(async () => ({ user: null, reason: null })),
  verifyPasswordWithSupabase: vi.fn(async () => null),
  verifySupabaseToken: mocks.verifySupabaseToken,
  getSupabaseAdmin: vi.fn(() => null),
}));

const dbState = vi.hoisted(() => ({
  user: null,
  organization: null,
  membership: null,
  consumedChallenges: new Set(),
}));

vi.mock('../lib/db.js', () => {
  const db = {
    user: {
      findUnique: vi.fn(async ({ where }) =>
        where?.id && dbState.user && where.id === dbState.user.id ? { ...dbState.user } : null
      ),
      findFirst: vi.fn(async () => (dbState.user ? { ...dbState.user } : null)),
      update: vi.fn(async ({ where, data }) => {
        if (!dbState.user || where.id !== dbState.user.id) throw new Error('wrong user');
        const next = { ...dbState.user, ...data };
        if (data.sessionVersion?.increment) {
          next.sessionVersion = dbState.user.sessionVersion + data.sessionVersion.increment;
        }
        dbState.user = next;
        return { ...dbState.user };
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    organization: {
      findUnique: vi.fn(async () => dbState.organization),
      findFirst: vi.fn(async () => null),
      update: vi.fn(),
    },
    organizationMembership: {
      findUnique: vi.fn(async () => dbState.membership),
      findFirst: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(async () => 0),
    },
    securityAuditLog: {
      create: vi.fn(async ({ data }) => {
        if (dbState.consumedChallenges.has(data.id)) {
          const error = new Error('Unique constraint failed');
          error.code = 'P2002';
          throw error;
        }
        dbState.consumedChallenges.add(data.id);
        return data;
      }),
    },
    platformSetting: { findUnique: vi.fn(async () => null) },
    $transaction: vi.fn(async (fn) => (typeof fn === 'function' ? fn(db) : Promise.all(fn))),
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

import authRouter from '../routes/auth.js';
import { hashOtp } from '../lib/otp.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'audit-auth-routes-secret';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const makeOrganization = () => ({
  id: 'org-1',
  slug: 'org-one',
  name: 'Organization One',
  shortName: 'O1',
  inviteCode: 'TEAM-CODE',
  tournamentCodeHash: null,
  allowedEmailDomains: [],
  allowedEmailDomainHashes: [],
  customEmailHashes: [],
  deletionStatus: 'active',
  themeSettings: [],
  settings: {},
  defaultPageAccess: {},
});

const makeMembership = (organization = makeOrganization()) => ({
  id: 'membership-1',
  userId: 'user-1',
  organizationId: organization.id,
  role: 'contributor',
  status: 'approved',
  pageAccess: {},
  manualOverride: false,
  acceptedProblemCount: 0,
  onboardingComplete: true,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  organization,
});

const makeUser = () => {
  const organization = makeOrganization();
  const membership = makeMembership(organization);
  return {
    id: 'user-1',
    email: 'member@example.test',
    emailCiphertext: null,
    emailHash: null,
    supabaseUserId: null,
    password: 'hash',
    passwordVersion: 2,
    sessionVersion: 3,
    firstName: 'Test',
    firstNameCiphertext: null,
    lastName: 'Member',
    lastNameCiphertext: null,
    initials: 'TM',
    mathExp: '',
    mathExpCiphertext: null,
    photoUrl: null,
    isAdmin: false,
    disabled: false,
    accountDeletionStatus: 'active',
    accountDeletionRequestedAt: null,
    accountDeletionScheduledFor: null,
    accountDeletionRestoredAt: null,
    accountDeletionPurgedAt: null,
    pageAccess: {},
    preferences: {},
    activeOrganizationId: organization.id,
    emailVerifiedAt: null,
    emailVerificationCodeHash: hashOtp('123456'),
    emailVerificationCodeExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    organizationMemberships: [membership],
    solverElo: 1500,
    authorElo: 1500,
    eloHistory: [],
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'audit-auth-routes-secret');
  dbState.organization = makeOrganization();
  dbState.membership = makeMembership(dbState.organization);
  dbState.user = makeUser();
  dbState.consumedChallenges.clear();
  mocks.mailConfigured.mockReturnValue(true);
  mocks.supabaseConfigured.mockReturnValue(false);
  mocks.supabaseBridgeConfigured.mockReturnValue(false);
  mocks.ensureSupabaseIdentity.mockResolvedValue(null);
});

describe('POST /auth/supabase-session linking proof', () => {
  it('rejects a wrong or expired linking code without linking', async () => {
    mocks.verifySupabaseToken.mockResolvedValue({
      id: 'sb-new',
      email: 'member@example.test',
      email_confirmed_at: new Date().toISOString(),
    });

    const wrong = await request(app)
      .post('/api/auth/supabase-session')
      .send({ accessToken: 'provider-token', otp: '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_OTP');
    expect(dbState.user.supabaseUserId).toBeNull();

    dbState.user.emailVerificationCodeExpiresAt = new Date(Date.now() - 1000);
    const expired = await request(app)
      .post('/api/auth/supabase-session')
      .send({ accessToken: 'provider-token', otp: '123456' });
    expect(expired.status).toBe(400);
    expect(expired.body.error.code).toBe('INVALID_OTP');
    expect(dbState.user.supabaseUserId).toBeNull();
  });

  it('verifies the stored hash, links the identity, and consumes the code', async () => {
    mocks.verifySupabaseToken.mockResolvedValue({
      id: 'sb-new',
      email: 'member@example.test',
      email_confirmed_at: new Date().toISOString(),
    });

    const res = await request(app)
      .post('/api/auth/supabase-session')
      .send({ accessToken: 'provider-token', otp: '123456' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(dbState.user.supabaseUserId).toBe('sb-new');
    expect(dbState.user.emailVerificationCodeHash).toBeNull();
    expect(dbState.user.emailVerificationCodeExpiresAt).toBeNull();
  });

  it('fails closed when mail is unavailable for a password account', async () => {
    mocks.mailConfigured.mockReturnValue(false);
    mocks.verifySupabaseToken.mockResolvedValue({
      id: 'sb-new',
      email: 'member@example.test',
      email_confirmed_at: new Date().toISOString(),
    });

    const res = await request(app)
      .post('/api/auth/supabase-session')
      .send({ accessToken: 'provider-token', otp: '123456' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LINKING_VERIFICATION_UNAVAILABLE');
    expect(dbState.user.supabaseUserId).toBeNull();
  });
});

describe('one-time email verification challenges', () => {
  const signChallenge = (overrides = {}) =>
    jwt.sign(
      {
        purpose: 'register-verify',
        userId: 'user-1',
        organizationId: 'org-1',
        sessionVersion: 3,
        jti: 'challenge-jti-1',
        ...overrides,
      },
      process.env.JWT_SECRET,
      { expiresIn: '30m' }
    );

  it('rejects a challenge issued before the session version changed', async () => {
    const res = await request(app)
      .post('/api/auth/verify-registration')
      .send({ challenge: signChallenge({ sessionVersion: 2 }), code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CHALLENGE_EXPIRED');
    expect(dbState.user.emailVerifiedAt).toBeNull();
  });

  it('rejects a previously consumed challenge id', async () => {
    dbState.consumedChallenges.add('verification-challenge:challenge-jti-1');
    const res = await request(app)
      .post('/api/auth/verify-registration')
      .send({ challenge: signChallenge(), code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CHALLENGE_EXPIRED');
    expect(dbState.user.emailVerifiedAt).toBeNull();
  });

  it('consumes the challenge and rejects the same challenge after verification', async () => {
    const challenge = signChallenge();
    const first = await request(app)
      .post('/api/auth/verify-registration')
      .send({ challenge, code: '123456' });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.token).toBeTruthy();
    expect(dbState.user.emailVerifiedAt).toBeInstanceOf(Date);

    const second = await request(app)
      .post('/api/auth/verify-registration')
      .send({ challenge, code: '123456' });
    expect([400, 409]).toContain(second.status);
    expect(second.body).not.toHaveProperty('token');
  });
});
