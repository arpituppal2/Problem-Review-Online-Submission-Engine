// Signing up for a workspace you already belong to.
//
// Before: adding the same address to the same team again was answered like a
// fresh join — the request quietly re-pointed the session at that workspace (or
// queued a second approval request for a pending member) and sent another
// verification email. The register handler now answers 409
// ACCOUNT_ALREADY_MEMBER with the membership status, and writes nothing.
//
// DB-less: prisma is an in-memory fixture, so the assertions also pin what did
// NOT happen (no user write, no membership write, no email, no session).

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'member-1';
    // GET /auth/passkey/status must answer "unsupported" for owner sessions.
    req.ownerMode = req.headers['x-owner-mode'] === '1';
    next();
  },
  authenticateAllowingPendingLink: (req, _res, next) => {
    req.userId = 'member-1';
    req.ownerMode = req.headers['x-owner-mode'] === '1';
    next();
  },
  decodeOptionalUser: async () => null,
}));

vi.mock('../lib/mail.js', () => ({
  mailConfigured: () => true,
  sendTransactionalEmail: vi.fn(async () => true),
}));

// A local .env with Supabase credentials must not turn these into network tests.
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
  const state = { organization: null, user: null, membership: null };
  const db = {
    state,
    organization: { findUnique: vi.fn(async () => state.organization) },
    organizationMembership: {
      findUnique: vi.fn(async () => state.membership),
      create: vi.fn(async ({ data }) => ({ id: 'mem-created', ...data })),
    },
    user: {
      findFirst: vi.fn(async () => state.user),
      findUnique: vi.fn(async ({ where }) => (where?.id === state.user?.id ? state.user : null)),
      update: vi.fn(async ({ data }) => {
        state.user = { ...state.user, ...data };
        return state.user;
      }),
      create: vi.fn(),
    },
    passkeyCredential: {
      count: vi.fn(async () => 2),
      findMany: vi.fn(async () => [{ id: 'cred-1' }, { id: 'cred-2' }]),
    },
    platformSetting: { findUnique: vi.fn(async () => null) },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

import db from '../lib/db.js';
import { sendTransactionalEmail } from '../lib/mail.js';
import { tournamentCodeHash } from '../lib/security.js';
import authRouter from '../routes/auth.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'duplicate-signup-secret';

const PASSWORD = 'CorrectHorse1!';
const TEAM_CODE = 'DUPCODE';
const EMAIL = 'member@test.dev';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const signup = () =>
  request(app).post('/api/auth/register').send({
    email: EMAIL,
    password: PASSWORD,
    firstName: 'Dup',
    lastName: 'Member',
    initials: 'DM',
    tournamentCode: TEAM_CODE,
  });

const saw = (res) => `got ${res.status} ${res.body?.error?.code ?? ''} — ${JSON.stringify(res.body).slice(0, 160)}`;

beforeEach(async () => {
  vi.clearAllMocks();
  db.state.organization = {
    id: 'org-1',
    name: 'Duplicate Workspace',
    shortName: 'DW',
    tournamentCodeHash: tournamentCodeHash(TEAM_CODE),
    allowedEmailDomains: [],
    allowedEmailDomainHashes: [],
    customEmailHashes: [],
    defaultPageAccess: null,
    deletionStatus: null,
    settings: {},
  };
  db.state.membership = {
    id: 'mem-1',
    userId: 'member-1',
    organizationId: 'org-1',
    role: 'contributor',
    status: 'approved',
  };
  db.state.user = {
    id: 'member-1',
    email: EMAIL,
    emailCiphertext: null,
    emailHash: 'email-hash',
    password: await bcrypt.hash(PASSWORD, 4),
    passwordVersion: 1,
    sessionVersion: 0,
    disabled: false,
    emailVerifiedAt: new Date(),
    emailVerificationCodeHash: null,
    emailVerificationCodeExpiresAt: null,
    isAdmin: false,
    initials: 'DM',
    firstName: 'Dup',
    lastName: 'Member',
    mathExp: '',
    photoUrl: null,
    activeOrganizationId: 'org-1',
    organizationMemberships: [],
  };
});

describe('POST /auth/register for an address already in the workspace', () => {
  it('answers 409 ACCOUNT_ALREADY_MEMBER and writes nothing', async () => {
    const res = await signup();
    expect(res.status, saw(res)).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_ALREADY_MEMBER');
    expect(res.body.error.details).toMatchObject({
      alreadyMember: true,
      status: 'approved',
      organizationName: 'Duplicate Workspace',
    });
    // comparePassword may upgrade a legacy (v1/unpeppered) hash — proving the
    // password is exactly the moment that is allowed. Nothing else may write.
    db.user.update.mock.calls.forEach(([call]) => {
      expect(call.where).toEqual({ id: 'member-1' });
      expect(Object.keys(call.data).sort()).toEqual(['password', 'passwordVersion']);
    });
    expect(db.organizationMembership.create).not.toHaveBeenCalled();
    expect(sendTransactionalEmail).not.toHaveBeenCalled();
    expect(res.body.token).toBeUndefined();
  });

  it('reports a pending member as pending instead of queueing a second request', async () => {
    db.state.membership.status = 'pending';
    const res = await signup();
    expect(res.status, saw(res)).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_ALREADY_MEMBER');
    expect(res.body.error.details.status).toBe('pending');
    expect(db.organizationMembership.create).not.toHaveBeenCalled();
  });

  it('keeps the disabled-account answer unchanged', async () => {
    db.state.membership.status = 'disabled';
    const res = await signup();
    expect(res.status, saw(res)).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});

describe('POST /auth/register heal path (existing account, no membership yet)', () => {
  it('still creates the pending membership and returns a session', async () => {
    db.state.membership = null;
    const res = await signup();
    expect(res.status, saw(res)).toBe(200);
    expect(db.organizationMembership.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'member-1',
          organizationId: 'org-1',
          status: 'pending',
        }),
      })
    );
    expect(res.body.token).toBeTruthy();
  });
});

describe('GET /auth/passkey/status', () => {
  it('reports how many passkeys the account holds', async () => {
    const res = await request(app).get('/api/auth/passkey/status');
    expect(res.status, saw(res)).toBe(200);
    expect(res.body).toEqual({
      supported: true,
      count: 2,
      credentials: [{ id: 'cred-1' }, { id: 'cred-2' }],
    });
  });

  it('reports the owner account own passkeys instead of calling them unsupported', async () => {
    const res = await request(app).get('/api/auth/passkey/status').set('x-owner-mode', '1');
    expect(res.status, saw(res)).toBe(200);
    expect(res.body).toEqual({
      supported: true,
      count: 2,
      credentials: [{ id: 'cred-1' }, { id: 'cred-2' }],
    });
  });

  it('fails closed when the lookup fails', async () => {
    db.passkeyCredential.findMany.mockRejectedValueOnce(new Error('db unavailable'));
    const res = await request(app).get('/api/auth/passkey/status');
    expect(res.status, saw(res)).toBe(200);
    expect(res.body).toEqual({ supported: false, count: 0, credentials: [] });
  });
});
