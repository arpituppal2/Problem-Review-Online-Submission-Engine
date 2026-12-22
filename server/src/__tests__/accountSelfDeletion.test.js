// Recoverable self-service account deletion over the real auth router. The
// route may only act on the session's own user, must not erase anything at
// request time, and must restore with the account-bound token before the
// server-owned deadline.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../config/env.js', async (original) => ({
  ...(await original()),
  PROSE_PASSWORD_PEPPER: '',
  PROSE_FIELD_ENCRYPTION_KEY: '',
  PROSE_OWNER_EMAILS: [],
}));

vi.mock('../lib/db.js', () => {
  const state = { user: null };
  const db = {
    __state: state,
    user: {
      findUnique: vi.fn(async ({ where }) =>
        state.user && where.id === state.user.id ? state.user : null
      ),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async ({ data }) => {
        const next = { ...data };
        if (data.sessionVersion?.increment) {
          next.sessionVersion = state.user.sessionVersion + data.sessionVersion.increment;
        }
        Object.assign(state.user, next);
        return state.user;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        if (!state.user || where.id !== state.user.id) return { count: 0 };
        if (where.accountDeletionStatus && state.user.accountDeletionStatus !== where.accountDeletionStatus) {
          return { count: 0 };
        }
        Object.assign(state.user, data);
        return { count: 1 };
      }),
    },
    organization: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => ({
        id: 'org-1',
        slug: 'org',
        name: 'Org',
        deletionStatus: 'active',
        themeSettings: null,
      })),
    },
    organizationMembership: {
      findFirst: vi.fn(async () => null),
      count: vi.fn(async () => 0),
    },
    securityAuditLog: { create: vi.fn(async ({ data }) => data) },
    passwordReset: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    notification: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    savedView: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    funnelEvent: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    subteamMember: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    testsolveInvite: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    discussionConversationMember: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    platformSetting: { findUnique: vi.fn(async () => null) },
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
  verifyPasswordWithSupabase: vi.fn(),
  verifySupabaseToken: vi.fn(),
  resolveSupabaseUser: vi.fn(),
  realEmailOf: vi.fn((user) => user.email),
  getSupabaseAdmin: vi.fn(() => null),
}));

vi.mock('../lib/mail.js', () => ({
  mailConfigured: vi.fn(() => false),
  sendTransactionalEmail: vi.fn(),
  notifyWorkspaceStaff: vi.fn(),
}));

import db from '../lib/db.js';
import authRouter from '../routes/auth.js';
import { authenticate } from '../middleware/auth.js';
import { mintSessionToken } from '../lib/sessions.js';

const app = express();
app.use(express.json());
app.get('/private', authenticate, (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRouter);

let token;
let user;

const makeUser = () => ({
  id: 'self-1',
  email: 'self@example.test',
  emailCiphertext: null,
  emailHash: 'hash-self-1',
  firstName: 'Self',
  lastName: 'User',
  disabled: false,
  emailVerifiedAt: new Date(),
  sessionVersion: 0,
  supabaseUserId: null,
  activeOrganizationId: 'org-1',
  passwordVersion: 1,
  password: 'not-a-real-hash',
  isAdmin: false,
  accountDeletionStatus: 'active',
  accountDeletionRequestedAt: null,
  accountDeletionScheduledFor: null,
  accountDeletionRestoredAt: null,
  accountDeletionPurgedAt: null,
});

const auth = () => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'isolated-account-deletion-secret');
  user = makeUser();
  db.__state.user = user;
  token = mintSessionToken(user);
  db.organization.findFirst.mockResolvedValue(null);
  db.organizationMembership.findFirst.mockResolvedValue(null);
  db.organizationMembership.count.mockResolvedValue(0);
});

describe('DELETE /api/auth/account', () => {
  it('refuses an unauthenticated caller and never touches the account', async () => {
    const res = await request(app).delete('/api/auth/account').send({ confirmation: 'DELETE' });
    expect(res.status).toBe(401);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('refuses a confirmation that is not exactly DELETE', async () => {
    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'delete' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CONFIRMATION_MISMATCH');
    expect(db.user.update).not.toHaveBeenCalled();
    expect(user.disabled).toBe(false);
  });

  it('marks the session owner pending for 14 days, revokes the token, and returns a restore token', async () => {
    const before = Date.now();
    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE', userId: 'somebody-else' });

    expect(res.status).toBe(200);
    expect(res.body.deletionStatus).toBe('pending');
    expect(res.body.restoreToken).toEqual(expect.any(String));
    expect(user.id).toBe('self-1');
    expect(user.email).toBe('self@example.test');
    expect(user.accountDeletionStatus).toBe('pending');
    expect(user.disabled).toBe(true);
    expect(user.sessionVersion).toBe(1);
    const deadline = new Date(user.accountDeletionScheduledFor).getTime();
    expect(deadline - before).toBeGreaterThanOrEqual(14 * 24 * 60 * 60 * 1000 - 1000);

    const after = await request(app).get('/private').set(auth());
    expect(after.status).toBe(401);
  });

  it('restores the owner with the purpose-bound token and keeps their workspace data', async () => {
    const scheduled = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE' });
    const restoreToken = scheduled.body.restoreToken;

    const restored = await request(app)
      .post('/api/auth/account/restore')
      .send({ restoreToken });
    expect(restored.status).toBe(200);
    expect(restored.body.user.accountDeletionStatus).toBe('active');
    expect(restored.body.user.accountDeletionScheduledFor).toBeNull();
    expect(restored.body.user.email).toBe('self@example.test');
    expect(restored.body.token).toEqual(expect.any(String));
    expect(user.disabled).toBe(false);
    expect(user.activeOrganizationId).toBe('org-1');

    const usable = await request(app).get('/private').set({ Authorization: `Bearer ${restored.body.token}` });
    expect(usable.status).toBe(200);

    // The same restore token cannot be replayed to mint a second session.
    const replay = await request(app)
      .post('/api/auth/account/restore')
      .send({ restoreToken });
    expect(replay.status).toBe(409);
    expect(replay.body.token).toBeUndefined();
  });

  it('does not restore another user with a token minted for this account', async () => {
    const scheduled = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE' });

    const forged = await request(app)
      .post('/api/auth/account/restore')
      .send({ restoreToken: scheduled.body.restoreToken, userId: 'somebody-else' });
    expect(forged.status).toBe(200);
    expect(user.id).toBe('self-1');
    expect(user.accountDeletionStatus).toBe('active');
  });

  it('blocks a workspace owner until ownership is transferred', async () => {
    db.organization.findFirst.mockResolvedValueOnce({ id: 'org-1' });
    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TRANSFER_OWNERSHIP_FIRST');
    expect(user.disabled).toBe(false);
    expect(user.accountDeletionStatus).toBe('active');
  });

  it('blocks the last approved manager', async () => {
    db.organizationMembership.findFirst.mockResolvedValueOnce({ organizationId: 'org-1' });
    db.organizationMembership.count.mockResolvedValueOnce(1);
    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_MANAGER');
    expect(user.disabled).toBe(false);
    expect(user.accountDeletionStatus).toBe('active');
  });

  it('leaves the account active when the pending write fails', async () => {
    db.user.update.mockRejectedValueOnce(new Error('database unavailable'));
    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth())
      .send({ confirmation: 'DELETE' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('ACCOUNT_DELETION_FAILED');
    expect(user.disabled).toBe(false);
    expect(user.accountDeletionStatus).toBe('active');
    expect((await request(app).get('/private').set(auth())).status).toBe(200);
  });
});
