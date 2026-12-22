import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

vi.mock('../config/env.js', async (original) => ({
  ...(await original()),
  PROSE_PASSWORD_PEPPER: '',
  PROSE_FIELD_ENCRYPTION_KEY: '',
  PROSE_OWNER_EMAILS: ['owner@example.test'],
}));
vi.mock('../lib/db.js', () => {
  const db = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    organizationMembership: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    organization: { findUnique: vi.fn() },
    passkeyCredential: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    compiledPdf: { findUnique: vi.fn(), deleteMany: vi.fn() },
    platformSetting: { findUnique: vi.fn(async () => null) },
    $transaction: vi.fn(),
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});
vi.mock('../lib/supabase.js', () => ({
  supabaseConfigured: vi.fn(() => false),
  supabaseBridgeConfigured: vi.fn(() => false),
  bridgeLoginToSupabase: vi.fn(),
  ensureSupabaseIdentity: vi.fn(),
  sendSupabasePasswordResetEmail: vi.fn(),
  updateSupabaseEmail: vi.fn(),
  updateSupabasePassword: vi.fn(),
  syncSupabasePassword: vi.fn(),
  verifyPasswordWithSupabase: vi.fn(),
  verifySupabaseToken: vi.fn(),
  resolveSupabaseUser: vi.fn(),
  realEmailOf: vi.fn((user) => user.email),
}));
import db from '../lib/db.js';
import authRouter from '../routes/auth.js';
import userRouter from '../routes/user.js';
import pdfRouter from '../routes/texCompile.js';
import { authenticate } from '../middleware/auth.js';
import { mintSessionToken } from '../lib/sessions.js';
import { hashOtp } from '../lib/otp.js';
import { syncSupabasePassword, updateSupabasePassword, verifySupabaseToken } from '../lib/supabase.js';

const app = express();
app.use(express.json());
app.get('/private', authenticate, (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRouter);
app.use('/api/user', userRouter);
app.use('/api', pdfRouter);
let user, membership, pdf;
const PASSWORD = 'Original-password1!';
const NEW = 'Replacement-password1!';
const header = (token = mintSessionToken(user)) => ({ Authorization: `Bearer ${token}` });

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'isolated-recovery-secret');
  const organization = { id: 'org', slug: 'org', deletionStatus: 'active', themeSettings: [] };
  membership = {
    id: 'membership',
    userId: 'user',
    organizationId: 'org',
    status: 'approved',
    role: 'prose_manager',
    organization,
  };
  user = {
    id: 'user',
    email: 'member@example.test',
    disabled: false,
    sessionVersion: 0,
    emailVerifiedAt: new Date(),
    passwordVersion: 1,
    password: await bcrypt.hash(PASSWORD, 4),
    activeOrganizationId: 'org',
    organizationMemberships: [membership],
    emailVerificationCodeHash: hashOtp('123456'),
    emailVerificationCodeExpiresAt: new Date(Date.now() + 60_000),
  };
  pdf = {
    id: 'pdf',
    organizationId: 'org',
    ownerId: user.id,
    expiresAt: new Date(Date.now() + 60_000),
    data: Buffer.from('%PDF-test'),
  };
  db.user.findUnique.mockImplementation(async () => user);
  db.user.findFirst.mockImplementation(async () => user);
  db.user.update.mockImplementation(async ({ data }) => {
    user = {
      ...user,
      ...data,
      sessionVersion: data.sessionVersion?.increment
        ? user.sessionVersion + data.sessionVersion.increment
        : user.sessionVersion,
    };
    return user;
  });
  db.organizationMembership.findUnique.mockImplementation(async () => membership);
  db.organization.findUnique.mockResolvedValue(organization);
  db.compiledPdf.findUnique.mockImplementation(async () => pdf);
  db.$transaction.mockImplementation(async (fn) => fn(db));
  updateSupabasePassword.mockResolvedValue({ id: 'provider-user' });
  syncSupabasePassword.mockResolvedValue({ user: { id: 'provider-user' }, reason: null });
});

describe('HTTP session and credential recovery', () => {
  it('logout revokes captured bearer tokens rather than only clearing cookies', async () => {
    const token = mintSessionToken(user);
    expect((await request(app).get('/private').set(header(token))).status).toBe(200);
    expect((await request(app).post('/api/auth/logout').set(header(token))).status).toBe(200);
    expect(user.sessionVersion).toBe(1);
    expect((await request(app).get('/private').set(header(token))).status).toBe(401);
  });
  it('logout reports store failure rather than claiming revocation', async () => {
    db.user.findUnique.mockRejectedValue(new Error('unavailable'));
    const res = await request(app).post('/api/auth/logout').set(header());
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SESSION_REVOCATION_FAILED');
  });
  it('device-scoped logout still succeeds when the account store is unreachable', async () => {
    db.user.findUnique.mockRejectedValue(new Error('unavailable'));
    const res = await request(app).post('/api/auth/logout').send({ scope: 'device' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']?.[0]).toMatch(/^token=;/);
  });
  it('device-scoped logout clears this browser cookie without revoking other devices', async () => {
    // Sent by the client on every document load: reloading a tab must start
    // signed out, but sessionVersion is account-wide, so it must NOT be bumped
    // here or a reload would sign the person out of their other devices.
    const token = mintSessionToken(user);
    const res = await request(app).post('/api/auth/logout').send({ scope: 'device' });
    expect(res.status).toBe(200);
    const cookie = res.headers['set-cookie']?.find((value) => value.startsWith('token='));
    expect(cookie).toMatch(/token=;/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=None/);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(user.sessionVersion).toBe(0);
    expect((await request(app).get('/private').set(header(token))).status).toBe(200);
  });
  it('cookie-only logout cannot revoke another account via CSRF', async () => {
    expect((await request(app).post('/api/auth/logout').set('Cookie', `token=${mintSessionToken(user)}`)).status).toBe(200);
    expect(db.user.update).not.toHaveBeenCalled();
  });
  it('password changes verify the current credential and revoke old sessions', async () => {
    const token = mintSessionToken(user);
    const res = await request(app)
      .post('/api/user/password')
      .set(header(token))
      .send({ currentPassword: PASSWORD, newPassword: NEW });
    expect(res.status).toBe(200);
    expect(await bcrypt.compare(NEW, user.password)).toBe(true);
    expect((await request(app).get('/private').set(header(token))).status).toBe(401);
  });
  it('provider sync failure leaves the local password and session generation unchanged', async () => {
    user.supabaseUserId = 'provider-user';
    updateSupabasePassword.mockResolvedValue(null);
    const res = await request(app)
      .post('/api/user/password')
      .set(header())
      .send({ currentPassword: PASSWORD, newPassword: NEW });
    expect(res.status).toBe(503);
    expect(user.sessionVersion).toBe(0);
    expect(await bcrypt.compare(PASSWORD, user.password)).toBe(true);
    expect(db.user.update).not.toHaveBeenCalled();
  });
  it('OTP recovery synchronizes the right provider id, revokes sessions and removes passkeys', async () => {
    user.supabaseUserId = 'provider-user';
    const token = mintSessionToken(user);
    const challenge = jwt.sign({ purpose: 'password-reset-otp', userId: user.id }, process.env.JWT_SECRET);
    const body = { challenge, code: '123456', newPassword: NEW, confirmPassword: NEW };
    expect((await request(app).post('/api/auth/password-reset/otp/verify').send(body)).status).toBe(200);
    expect(syncSupabasePassword).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ supabaseUserId: 'provider-user' }),
      NEW
    );
    expect(db.passkeyCredential.deleteMany).toHaveBeenCalledWith({ where: { userId: user.id } });
    expect((await request(app).get('/private').set(header(token))).status).toBe(401);
    expect((await request(app).post('/api/auth/password-reset/otp/verify').send(body)).status).toBe(400);
  });
  it('OAuth exchange rejects identities without confirmed email', async () => {
    verifySupabaseToken.mockResolvedValue({ id: 'provider', email: user.email });
    const res = await request(app).post('/api/auth/supabase-session').send({ accessToken: 'provider-token' });
    expect(res.status).toBe(403);
    expect(res.body).not.toHaveProperty('token');
    expect(db.user.update).not.toHaveBeenCalled();
  });
});

describe('HTTP compiled PDF workspace boundaries', () => {
  it('serves a live same-workspace PDF to an approved verified member without caching', async () => {
    const res = await request(app).get('/api/pdf/pdf').set(header());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
  for (const state of ['signed-out', 'unverified', 'pending', 'disabled', 'owner', 'foreign', 'expired']) {
    it(`denies ${state} PDF reads`, async () => {
      if (state === 'unverified') user.emailVerifiedAt = null;
      if (state === 'pending' || state === 'disabled') membership.status = state;
      if (state === 'foreign') pdf.organizationId = 'foreign';
      if (state === 'expired') pdf.expiresAt = new Date(Date.now() - 1);
      if (state === 'owner') user.email = 'owner@example.test';
      let req = request(app).get('/api/pdf/pdf');
      if (state !== 'signed-out') req = req.set(header(mintSessionToken(user, { ownerMode: state === 'owner' })));
      const res = await req;
      expect(res.status).toBe({
        'signed-out': 401,
        unverified: 403,
        pending: 423,
        disabled: 423,
        owner: 403,
        foreign: 404,
        expired: 404,
      }[state]);
      expect(res.headers['content-type']).not.toContain('application/pdf');
    });
  }
});
