// Incident regressions assert required security properties. They first
// reproduced five failures; the repairs must satisfy them without weakening.
// DB/Supabase calls are all isolated mocks; no live accounts are touched.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';

vi.mock('../config/env.js', async (importOriginal) => ({
  ...(await importOriginal()),
  PROSE_PASSWORD_PEPPER: '',
  PROSE_EMAIL_INDEX_KEY: 'incident-index',
  PROSE_TOURNAMENT_CODE_KEY: 'incident-code',
  PROSE_FIELD_ENCRYPTION_KEY: 'incident-fields',
}));
vi.mock('../lib/db.js', () => {
  const db = {
    user: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    organization: { findUnique: vi.fn() },
    organizationMembership: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    problem: { findFirst: vi.fn(async () => null) },
    passkeyCredential: { findFirst: vi.fn(async () => null) },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});
vi.mock('../lib/security.js', async (importOriginal) => ({
  ...(await importOriginal()),
  isOwnerTournamentCode: vi.fn(async () => false),
}));
vi.mock('../lib/supabase.js', () => ({
  supabaseConfigured: () => false,
  supabaseBridgeConfigured: () => false,
  bridgeLoginToSupabase: vi.fn(),
  ensureSupabaseIdentity: vi.fn(),
  sendSupabasePasswordResetEmail: vi.fn(),
  updateSupabaseEmail: vi.fn(),
  updateSupabasePassword: vi.fn(),
  verifyPasswordWithSupabase: vi.fn(),
  verifySupabaseToken: vi.fn(),
  resolveSupabaseUser: vi.fn(),
  realEmailOf: vi.fn(),
}));
import authRouter from '../routes/auth.js';
import prisma from '../lib/db.js';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
const PASSWORD = 'Known-test-password1!';
let user;
let membership;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'isolated-incident-probe');
  const organization = { id: 'incident-org', slug: 'incident', themeSettings: [], deletionStatus: 'active' };
  membership = { id: 'incident-membership', organizationId: organization.id, status: 'approved', role: 'contributor', organization };
  user = { id: 'incident-user', email: 'test@example.test', password: await bcrypt.hash(PASSWORD, 4), passwordVersion: 1, sessionVersion: 0, disabled: false, emailVerifiedAt: new Date(), activeOrganizationId: organization.id, organizationMemberships: [membership] };
  prisma.organization.findUnique.mockResolvedValue(organization);
  prisma.user.findFirst.mockImplementation(async () => user);
  prisma.user.findUnique.mockImplementation(async () => user);
  prisma.user.update.mockImplementation(async ({ data }) => { user = { ...user, ...data }; return user; });
  prisma.organizationMembership.findUnique.mockImplementation(async () => membership);
  prisma.organizationMembership.update.mockImplementation(async ({ data }) => { Object.assign(membership, data); return membership; });
});
const login = () => request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD, tournamentCode: 'KNOWN-TEAM' });

describe('incident security expectations', () => {
  it('a disabled workspace membership stays disabled after correct-password login', async () => {
    membership.status = 'disabled';
    const res = await login();
    expect({ status: membership.status, http: res.status }).toEqual({ status: 'disabled', http: 403 });
  });
  it('pending membership is not approved by login', async () => {
    membership.status = 'pending';
    await login();
    expect(membership.status).toBe('pending');
  });
  it('a globally disabled account cannot reactivate itself by logging in', async () => {
    user.disabled = true;
    const res = await login();
    expect({ disabled: user.disabled, http: res.status }).toEqual({ disabled: true, http: 403 });
  });
  it('unverified email cannot obtain a workspace session through password login', async () => {
    user.emailVerifiedAt = null;
    const res = await login();
    expect({ http: res.status, tokenIssued: typeof res.body.token === 'string' }).toEqual({ http: 403, tokenIssued: false });
  });
  it('failed passkey authentication cannot re-enable a disabled workspace membership', async () => {
    membership.status = 'disabled';
    const res = await request(app).post('/api/auth/passkey/login-verify').send({ identifier: user.email, tournamentCode: 'KNOWN-TEAM', id: 'unknown-credential', type: 'public-key', response: {} });
    expect(res.status).toBe(401);
    expect(membership.status).toBe('disabled');
    expect(prisma.organizationMembership.update).not.toHaveBeenCalled();
  });
});
