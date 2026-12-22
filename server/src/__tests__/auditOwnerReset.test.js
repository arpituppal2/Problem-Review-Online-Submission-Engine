// Regression tests for the owner password-reset and session-revocation
// actions: owner reset must issue a one-use link and both actions must remove
// passkeys.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../config/env.js', async (importOriginal) => ({
  ...(await importOriginal()),
  PROSE_OWNER_EMAILS: ['owner@example.test'],
  PROSE_FIELD_ENCRYPTION_KEY: '',
  PROSE_PASSWORD_PEPPER: '',
}));

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'owner-1';
    req.ownerMode = true;
    next();
  },
}));

vi.mock('../lib/auditLogger.js', () => ({
  logSecurityAudit: vi.fn(async () => ({})),
}));

const state = vi.hoisted(() => ({
  targetSessionVersion: 4,
  createdResets: [],
  passkeyDeletes: [],
}));

vi.mock('../lib/db.js', () => {
  const db = {
    user: {
      findUnique: vi.fn(async ({ where }) => {
        if (where.id === 'owner-1') {
          return { id: 'owner-1', email: 'owner@example.test', emailCiphertext: null };
        }
        if (where.id === 'target-1') {
          return {
            id: 'target-1',
            email: 'member@example.test',
            emailCiphertext: null,
            firstName: 'Test',
            firstNameCiphertext: null,
            activeOrganizationId: 'org-1',
          };
        }
        if (where.id === 'target-2') {
          return {
            id: 'target-2',
            email: 'solo@example.test',
            emailCiphertext: null,
            firstName: 'Solo',
            firstNameCiphertext: null,
            activeOrganizationId: null,
          };
        }
        return null;
      }),
      update: vi.fn(async ({ where, data }) => {
        if (data.sessionVersion?.increment) state.targetSessionVersion += data.sessionVersion.increment;
        return { id: where.id, sessionVersion: state.targetSessionVersion };
      }),
    },
    organization: {
      findUnique: vi.fn(async () => ({ id: 'org-1' })),
      findFirst: vi.fn(async () => null),
    },
    organizationMembership: {
      findFirst: vi.fn(async ({ where }) =>
        where?.userId === 'target-1' ? { organizationId: 'org-1' } : null
      ),
    },
    passkeyCredential: {
      deleteMany: vi.fn(async (args) => {
        state.passkeyDeletes.push(args);
        return { count: 2 };
      }),
    },
    passwordReset: {
      create: vi.fn(async ({ data }) => {
        state.createdResets.push(data);
        return { id: 'reset-1', ...data };
      }),
    },
    $transaction: vi.fn(async (fn) => fn(db)),
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

import proseOwnerRouter from '../routes/proseOwner.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'owner-reset-test-secret';
process.env.CLIENT_URL = 'https://prose.example';

const app = express();
app.use(express.json());
app.use('/api/prose-owner', proseOwnerRouter);

beforeEach(() => {
  state.targetSessionVersion = 4;
  state.createdResets.length = 0;
  state.passkeyDeletes.length = 0;
  vi.stubEnv('CLIENT_URL', 'https://prose.example');
});

describe('owner account recovery actions', () => {
  it('reset-password issues a one-use CLIENT_URL link and removes passkeys', async () => {
    const res = await request(app).post('/api/prose-owner/users/target-1/reset-password').send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.resetUrl).toMatch(/^https:\/\/prose\.example\/reset\?token=/);
    expect(res.body.resetUrl).not.toContain('evil.example');
    expect(state.passkeyDeletes).toContainEqual({ where: { userId: 'target-1' } });
    expect(state.createdResets).toHaveLength(1);
    expect(state.createdResets[0]).toMatchObject({
      targetUserId: 'target-1',
      organizationId: 'org-1',
      flowType: 'password_reset',
    });
    expect(state.createdResets[0].expiresAt).toBeInstanceOf(Date);
    expect(state.createdResets[0].tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('refuses a reset link truthfully when the user has no approved workspace', async () => {
    const res = await request(app).post('/api/prose-owner/users/target-2/reset-password').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_APPROVED_WORKSPACE');
    expect(state.createdResets).toHaveLength(0);
    expect(state.passkeyDeletes).toHaveLength(0);
  });

  it('revoke-sessions also removes passkeys', async () => {
    const res = await request(app).post('/api/prose-owner/users/target-1/revoke-sessions').send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(state.passkeyDeletes).toContainEqual({ where: { userId: 'target-1' } });
    expect(res.body.sessionVersion).toBe(5);
  });
});
