// Incident regression: exercise the real POST /api/auth/login route with
// real bcrypt/JWT, but isolated database and Supabase adapters. No live users,
// database connections, password changes, or external auth requests.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

vi.mock('../config/env.js', async (importOriginal) => ({
  ...(await importOriginal()),
  PROSE_PASSWORD_PEPPER: 'login-regression-pepper',
  PROSE_EMAIL_INDEX_KEY: 'login-regression-index',
  PROSE_TOURNAMENT_CODE_KEY: 'login-regression-code',
  PROSE_FIELD_ENCRYPTION_KEY: 'login-regression-fields',
}));

vi.mock('../lib/db.js', () => {
  const db = {
    user: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    organization: { findUnique: vi.fn(), update: vi.fn() },
    organizationMembership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    problem: { findFirst: vi.fn() },
    securityAuditLog: { create: vi.fn(async () => ({})) },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

vi.mock('../lib/supabase.js', () => ({
  supabaseConfigured: vi.fn(() => true),
  bridgeLoginToSupabase: vi.fn(async () => null),
  ensureSupabaseIdentity: vi.fn(async () => ({ id: 'self-heal-id' })),
  sendSupabasePasswordResetEmail: vi.fn(),
  updateSupabaseEmail: vi.fn(),
  updateSupabasePassword: vi.fn(),
  verifyPasswordWithSupabase: vi.fn(async () => null),
  verifySupabaseToken: vi.fn(),
  resolveSupabaseUser: vi.fn(),
  realEmailOf: vi.fn((user) => user.email),
}));

vi.mock('../lib/mail.js', () => ({
  mailConfigured: vi.fn(() => true),
  sendTransactionalEmail: vi.fn(async () => true),
}));

vi.mock('../lib/security.js', async (importOriginal) => ({
  ...(await importOriginal()),
  isOwnerTournamentCode: vi.fn(async (_db, code) => code === 'TEST-OWNER'),
  isOwnerEmail: vi.fn((email) => email === 'owner@example.test'),
}));

import authRouter from '../routes/auth.js';
import prisma from '../lib/db.js';
import { hashOtp } from '../lib/otp.js';
import { sendTransactionalEmail } from '../lib/mail.js';
import { passwordInput } from '../lib/security.js';
import {
  supabaseConfigured,
  verifyPasswordWithSupabase,
  bridgeLoginToSupabase,
  ensureSupabaseIdentity,
} from '../lib/supabase.js';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const PASSWORD = 'Correct-Login-Password1!';
const EMAIL = 'member@example.test';
const CODE = 'TEST-TEAM';
let user;
let membership;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'password-login-regression-secret');
  supabaseConfigured.mockReturnValue(true);
  verifyPasswordWithSupabase.mockResolvedValue(null);
  ensureSupabaseIdentity.mockResolvedValue({ id: 'self-heal-id' });
  bridgeLoginToSupabase.mockResolvedValue(null);

  const organization = {
    id: 'org-login',
    slug: 'login-test',
    name: 'Login Test',
    deletionStatus: 'active',
    themeSettings: [],
    allowedEmailDomains: [],
    customEmails: [],
  };
  membership = {
    id: 'membership-login',
    userId: 'user-login',
    organizationId: organization.id,
    status: 'approved',
    role: 'contributor',
    organization,
  };
  user = {
    id: 'user-login',
    email: EMAIL,
    password: await bcrypt.hash(passwordInput(PASSWORD), 4),
    passwordVersion: 2,
    sessionVersion: 0,
    emailVerifiedAt: new Date(),
    supabaseUserId: 'sb-login',
    disabled: false,
    activeOrganizationId: organization.id,
    organizationMemberships: [membership],
  };
  prisma.organization.findUnique.mockResolvedValue(organization);
  prisma.user.findFirst.mockImplementation(async () => user);
  prisma.user.update.mockImplementation(async ({ data }) => {
    user = { ...user, ...data };
    return user;
  });
  prisma.organizationMembership.findUnique.mockImplementation(async () => membership);
});

const login = (password = PASSWORD, extra = {}) =>
  request(app).post('/api/auth/login').send({ email: EMAIL, tournamentCode: CODE, password, ...extra });

const expectRejectedWithoutSideEffects = (res) => {
  expect(res.status).toBe(400);
  expect(res.body.error).toMatchObject({
    code: 'INVALIDLOGINMESSAGE',
    message: 'Login details are incorrect.',
  });
  expect(res.body).not.toHaveProperty('token');
  expect(res.body).not.toHaveProperty('user');
  expect(res.headers['set-cookie']).toBeUndefined();
  expect(prisma.user.create).not.toHaveBeenCalled();
  expect(prisma.user.update).not.toHaveBeenCalled();
  expect(prisma.user.updateMany).not.toHaveBeenCalled();
  expect(prisma.organizationMembership.findUnique).not.toHaveBeenCalled();
  expect(prisma.organizationMembership.create).not.toHaveBeenCalled();
  expect(prisma.organizationMembership.update).not.toHaveBeenCalled();
  expect(ensureSupabaseIdentity).not.toHaveBeenCalled();
  expect(bridgeLoginToSupabase).not.toHaveBeenCalled();
};

const expectSession = (res) => {
  expect(res.status).toBe(200);
  expect(res.body.authMode).toBe('app');
  expect(res.body.user.id).toBe(user.id);
  expect(res.body.user).not.toHaveProperty('password');
  expect(res.headers['set-cookie'][0]).toMatch(/^token=.+;.*HttpOnly/);
  // Session cookie, not a 7-day one: the signed-in state lives for one
  // document only (see server/src/routes/auth.js COOKIE_OPTS).
  expect(res.headers['set-cookie'][0]).not.toMatch(/Max-Age/i);
  const claims = jwt.verify(res.body.token, process.env.JWT_SECRET);
  expect(claims.userId).toBe(user.id);
  expect(claims.exp - claims.iat).toBe(7 * 24 * 60 * 60);
};

describe('POST /api/auth/login — password proof before session or mutations', () => {
  for (const version of [1, 2]) {
    for (const authState of ['unconfigured', 'bridged', 'unbridged']) {
      it(`rejects a wrong password for v${version} hashes with Supabase ${authState}`, async () => {
        user.passwordVersion = version;
        user.password = await bcrypt.hash(version === 1 ? PASSWORD : passwordInput(PASSWORD), 4);
        supabaseConfigured.mockReturnValue(authState !== 'unconfigured');
        if (authState === 'unbridged') user.supabaseUserId = null;

        expectRejectedWithoutSideEffects(await login('any-random-string'));
        if (authState === 'unconfigured') {
          expect(verifyPasswordWithSupabase).not.toHaveBeenCalled();
        } else {
          expect(verifyPasswordWithSupabase).toHaveBeenCalledWith(EMAIL, 'any-random-string');
        }
      });
    }
  }

  it('does not reactivate a disabled approved user with an incorrect password', async () => {
    user.disabled = true;
    expectRejectedWithoutSideEffects(await login('wrong-password'));
    expect(user.disabled).toBe(true);
  });

  it('does not approve a pending membership with an incorrect password', async () => {
    membership.status = 'pending';
    expectRejectedWithoutSideEffects(await login('wrong-password'));
    expect(membership.status).toBe('pending');
  });

  it('does not repair a missing membership with an incorrect password', async () => {
    user.organizationMemberships = [];
    membership = null;
    expectRejectedWithoutSideEffects(await login('wrong-password'));
    expect(prisma.problem.findFirst).not.toHaveBeenCalled();
  });

  it('does not let an existing bearer session substitute for password proof', async () => {
    const token = jwt.sign({ userId: user.id, sessionVersion: user.sessionVersion }, process.env.JWT_SECRET);
    const res = await request(app)
      .post('/api/auth/login')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: EMAIL, tournamentCode: CODE, password: 'wrong-password' });
    expectRejectedWithoutSideEffects(res);
  });

  it('still rejects an incorrect password in the existing owner login branch', async () => {
    user.email = 'owner@example.test';
    expectRejectedWithoutSideEffects(
      await login('wrong-password', { email: user.email, tournamentCode: 'TEST-OWNER' })
    );
    expect(prisma.securityAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ eventType: 'owner.login.failed' }) })
    );
  });

  it('issues the existing session for the correct peppered password', async () => {
    expectSession(await login());
    expect(verifyPasswordWithSupabase).not.toHaveBeenCalled();
  });

  it('preserves successful legacy-password upgrade and session issuance', async () => {
    user.passwordVersion = 1;
    user.password = await bcrypt.hash(PASSWORD, 4);
    expectSession(await login());
    expect(user.passwordVersion).toBe(2);
    expect(await bcrypt.compare(passwordInput(PASSWORD), user.password)).toBe(true);
  });

  it('accepts an actually verified Supabase password and repairs the local hash', async () => {
    supabaseConfigured.mockReturnValue(true);
    verifyPasswordWithSupabase.mockResolvedValue({ id: 'sb-login' });
    const recoveredPassword = 'Verified-Supabase-Password1!';
    expectSession(await login(recoveredPassword));
    expect(verifyPasswordWithSupabase).toHaveBeenCalledWith(EMAIL, recoveredPassword);
    expect(await bcrypt.compare(passwordInput(recoveredPassword), user.password)).toBe(true);
    expect(bridgeLoginToSupabase).not.toHaveBeenCalled();
  });

  it('bridges the identity when the column is null, even if the account already has one', async () => {
    // The regression under test is accounts minted with supabaseUserId = null.
    // That state is indistinguishable from "account already bridged" at
    // fixture setup time, so exercise both once and assert the column is no
    // longer null after login.
    user.supabaseUserId = null;
    expectSession(await login());
    expect(ensureSupabaseIdentity).toHaveBeenCalled();
    expect(user.supabaseUserId).not.toBeNull();
  });

  it('still mints the session when Supabase bridged at signup', async () => {
    user.supabaseUserId = 'sb-login';
    expectSession(await login());
    expect(verifyPasswordWithSupabase).not.toHaveBeenCalled();
    expect(bridgeLoginToSupabase).not.toHaveBeenCalled();
  });

  it('keeps the provider repair fallback when the account is still unlinked', async () => {
    user.supabaseUserId = null;
    ensureSupabaseIdentity.mockResolvedValue(null);
    expectSession(await login());
    expect(ensureSupabaseIdentity).toHaveBeenCalled();
    expect(bridgeLoginToSupabase).toHaveBeenCalled();
  });
});

// An old, unverified account: the password is right, the mailbox is not. The
// answer used to be a bare 403 with no code screen anywhere in the app, so the
// account was locked out for good. The 403 now carries the same purpose-bound
// challenge registration uses, so the ordinary code pair can finish the
// sign-in.
describe('POST /api/auth/login — unverified email hands back a code challenge', () => {
  it('answers 403 with a register-verify challenge and dispatches verification email', async () => {
    user.emailVerifiedAt = null;

    const res = await login();

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED');
    expect(res.body).not.toHaveProperty('token');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(sendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: EMAIL,
        subject: 'Verify your P.R.O.S.E email',
      })
    );
    const claims = jwt.verify(res.body.error.details.challenge, process.env.JWT_SECRET);
    expect(claims).toMatchObject({ purpose: 'register-verify', userId: user.id });
    expect(res.body.error.details.email).toBe(EMAIL);
    expect(res.body.error.details.sent).toBe(true);
  });

  it('verifies the emailed code against that challenge and returns a session', async () => {
    user.emailVerifiedAt = null;
    const challenge = (await login()).body.error.details.challenge;
    // What /auth/resend-registration would have stored for the issued code.
    const code = '123456';
    user.emailVerificationCodeHash = hashOtp(code);
    user.emailVerificationCodeExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where?.id === user.id ? user : null
    );

    const res = await request(app).post('/api/auth/verify-registration').send({ challenge, code });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.emailVerificationCodeHash).toBeNull();
  });
});
