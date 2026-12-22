// Verification-code email idempotence.
//
// The complaint: clicking "Resend" several times sent several emails (and each
// new code invalidated the one already in the inbox). Issuance now refuses to
// re-issue while the previous code is inside OTP_RESEND_COOLDOWN_MS
// (lib/otp.js otpResendWaitMs + routes/auth.js issueEmailVerification), so any
// number of clicks yields one code and one message.
//
// DB-less on purpose: prisma and the mail provider are mocked, so the throttle
// contract is pinned without a database or a live inbox.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'otp-user';
    next();
  },
  authenticateAllowingPendingLink: (req, _res, next) => {
    req.userId = 'otp-user';
    next();
  },
  decodeOptionalUser: async () => null,
}));

vi.mock('../lib/mail.js', () => ({
  mailConfigured: () => true,
  sendTransactionalEmail: vi.fn(async () => true),
}));

// No provider calls may leak out of this suite, whatever is in the local .env.
vi.mock('../lib/supabase.js', () => ({
  supabaseConfigured: () => false,
  bridgeLoginToSupabase: vi.fn(async () => null),
  ensureSupabaseIdentity: vi.fn(async () => null),
  sendSupabasePasswordResetEmail: vi.fn(async () => false),
  updateSupabaseEmail: vi.fn(async () => null),
  updateSupabasePassword: vi.fn(async () => null),
  verifyPasswordWithSupabase: vi.fn(async () => null),
  verifySupabaseToken: vi.fn(async () => null),
}));

vi.mock('../lib/db.js', () => {
  const state = {
    user: {
      id: 'otp-user',
      email: 'otp@test.dev',
      emailCiphertext: null,
      emailVerifiedAt: null,
      emailVerificationCodeHash: null,
      emailVerificationCodeExpiresAt: null,
    },
  };
  const db = {
    state,
    user: {
      findUnique: vi.fn(async ({ where }) =>
        where?.id === state.user.id ? { ...state.user } : null
      ),
      update: vi.fn(async ({ data }) => {
        Object.assign(state.user, data);
        return { ...state.user };
      }),
    },
    platformSetting: { findUnique: vi.fn(async () => null) },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

import db from '../lib/db.js';
import { sendTransactionalEmail } from '../lib/mail.js';
import { OTP_RESEND_COOLDOWN_MS, OTP_TTL_MS, otpResendWaitMs } from '../lib/otp.js';
import authRouter from '../routes/auth.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'otp-idempotence-secret';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const challenge = () =>
  jwt.sign(
    { purpose: 'register-verify', userId: 'otp-user', organizationId: 'org-1' },
    process.env.JWT_SECRET,
    { expiresIn: '30m' }
  );

const resend = () => request(app).post('/api/auth/resend-registration').send({ challenge: challenge() });

const saw = (res) => `got ${res.status} ${res.body?.error?.code ?? ''} — ${JSON.stringify(res.body).slice(0, 160)}`;

beforeEach(() => {
  vi.clearAllMocks();
  db.state.user.emailVerifiedAt = null;
  db.state.user.emailVerificationCodeHash = null;
  db.state.user.emailVerificationCodeExpiresAt = null;
});

describe('verification-code resends are idempotent', () => {
  it('sends one email and stores one code for the first request', async () => {
    const res = await resend();
    expect(res.status, saw(res)).toBe(200);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
    expect(db.state.user.emailVerificationCodeHash).toBeTruthy();
    expect(db.state.user.emailVerificationCodeExpiresAt).toBeTruthy();
  });

  it('answers 429 with the remaining wait instead of a second email, and keeps the first code valid', async () => {
    expect((await resend()).status).toBe(200);
    const firstHash = db.state.user.emailVerificationCodeHash;
    const firstExpiry = db.state.user.emailVerificationCodeExpiresAt.getTime();

    const again = await resend();
    expect(again.status, saw(again)).toBe(429);
    expect(again.body.error.code).toBe('VERIFICATION_CODE_ALREADY_SENT');
    expect(again.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
    expect(db.state.user.emailVerificationCodeHash).toBe(firstHash);
    expect(db.state.user.emailVerificationCodeExpiresAt.getTime()).toBe(firstExpiry);
  });

  it('sends again once the cooldown has passed', async () => {
    expect((await resend()).status).toBe(200);
    // The stored expiry is the only clock: put the issue time just outside the
    // cooldown and the next request must send.
    db.state.user.emailVerificationCodeExpiresAt = new Date(
      Date.now() + OTP_TTL_MS - OTP_RESEND_COOLDOWN_MS - 1000
    );
    const res = await resend();
    expect(res.status, saw(res)).toBe(200);
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2);
  });

  it('holds the same contract for the authenticated resend', async () => {
    const first = await request(app).post('/api/auth/resend-verification');
    expect(first.status, saw(first)).toBe(200);
    const throttled = await request(app).post('/api/auth/resend-verification');
    expect(throttled.status, saw(throttled)).toBe(429);
    expect(throttled.body.error.code).toBe('VERIFICATION_CODE_ALREADY_SENT');
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1);
  });
  it('clears code and expiry if sendTransactionalEmail fails so cooldown does not trap user', async () => {
    sendTransactionalEmail.mockResolvedValueOnce(false);
    const res = await resend();
    expect(res.status).toBe(200); // resend route returns verificationRequired: true
    expect(db.state.user.emailVerificationCodeHash).toBeNull();
    expect(db.state.user.emailVerificationCodeExpiresAt).toBeNull();
  });
});

describe('otpResendWaitMs', () => {
  it('is zero without a code, positive inside the cooldown, and zero once expired', () => {
    expect(otpResendWaitMs(null)).toBe(0);
    expect(otpResendWaitMs(new Date(Date.now() + OTP_TTL_MS))).toBeGreaterThan(0);
    expect(otpResendWaitMs(new Date(Date.now() - 1000))).toBe(0);
  });
});
