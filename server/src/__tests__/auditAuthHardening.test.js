import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deleteUser = vi.fn(async () => ({ error: null }));
vi.mock('../lib/supabase.js', () => ({
  getSupabaseAdmin: () => ({ auth: { admin: { deleteUser } } }),
}));

import {
  buildOtpResetUrl,
  buildResetUrl,
  clientBaseUrl,
  requestIp,
} from '../lib/passwordResets.js';
import {
  ACCOUNT_DELETION_STATUS,
  ACCOUNT_DELETION_WINDOW_MS,
  purgeAccountDeletion,
  restoreAccountDeletion,
} from '../lib/accountDeletionLifecycle.js';
import { eraseUserAccount } from '../lib/accountErasure.js';

const now = new Date('2026-12-21T12:00:00.000Z');

describe('password reset link and IP hardening', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('ignores spoofed X-Forwarded-For when deriving the client IP', () => {
    expect(
      requestIp({
        headers: { 'x-forwarded-for': '203.0.113.9' },
        ip: '198.51.100.4',
        socket: { remoteAddress: '198.51.100.5' },
      })
    ).toBe('198.51.100.4');
    expect(
      requestIp({ headers: { 'x-forwarded-for': '203.0.113.9' }, socket: { remoteAddress: '198.51.100.5' } })
    ).toBe('198.51.100.5');
  });

  it('builds reset links from CLIENT_URL only and ignores Origin', () => {
    vi.stubEnv('CLIENT_URL', 'https://prose.example/');
    const req = { get: (name) => (name === 'origin' ? 'https://evil.example' : undefined) };
    expect(buildResetUrl(req, 'a/b+c')).toBe('https://prose.example/reset?token=a%2Fb%2Bc');
    expect(buildOtpResetUrl(req, 'challenge', '123456')).toBe(
      'https://prose.example/reset-password?challenge=challenge&code=123456'
    );
  });

  it('fails closed when CLIENT_URL is missing', () => {
    vi.stubEnv('CLIENT_URL', '');
    expect(() => clientBaseUrl()).toThrow(/CLIENT_URL/);
    expect(() => buildResetUrl({ get: () => 'https://evil.example' }, 'tok')).toThrow(/CLIENT_URL/);
    expect(() => buildOtpResetUrl({}, 'challenge', '123456')).toThrow(/CLIENT_URL/);
  });
});

describe('guarded account restore and purge', () => {
  const deadline = new Date(now.getTime() + ACCOUNT_DELETION_WINDOW_MS);

  it('restore uses a guarded updateMany bound to pending status and deadline', async () => {
    const pending = {
      id: 'user-1',
      email: 'person@example.test',
      disabled: true,
      sessionVersion: 1,
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
      accountDeletionRequestedAt: new Date(now.getTime() - 1000),
      accountDeletionScheduledFor: deadline,
      accountDeletionRestoredAt: null,
      accountDeletionPurgedAt: null,
    };
    const state = { ...pending };
    const db = {
      user: {
        findUnique: vi.fn(async () => ({ ...state })),
        updateMany: vi.fn(async ({ where, data }) => {
          if (
            where.id !== state.id ||
            where.accountDeletionStatus !== state.accountDeletionStatus ||
            !where.accountDeletionScheduledFor?.gt ||
            state.accountDeletionScheduledFor <= where.accountDeletionScheduledFor.gt
          ) {
            return { count: 0 };
          }
          Object.assign(state, data);
          return { count: 1 };
        }),
      },
      organization: { findFirst: vi.fn(async () => null) },
      organizationMembership: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
      securityAuditLog: { create: vi.fn(async ({ data }) => data) },
    };

    const restored = await restoreAccountDeletion(db, { userId: 'user-1', now });
    expect(restored.alreadyActive).toBe(false);
    expect(db.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'user-1',
          accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
          accountDeletionScheduledFor: { gt: now },
        },
      })
    );
    expect(state.accountDeletionStatus).toBe(ACCOUNT_DELETION_STATUS.ACTIVE);
    expect(state.sessionVersion).toBe(2);
  });

  it('purge never calls erasure when the pending-to-purging claim loses the race', async () => {
    const state = {
      id: 'user-1',
      email: 'person@example.test',
      disabled: true,
      sessionVersion: 1,
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
      accountDeletionRequestedAt: new Date(now.getTime() - ACCOUNT_DELETION_WINDOW_MS),
      accountDeletionScheduledFor: new Date(now.getTime() - 1000),
      accountDeletionRestoredAt: null,
      accountDeletionPurgedAt: null,
    };
    const db = {
      user: {
        findUnique: vi.fn(async () => ({ ...state })),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
      organization: { findFirst: vi.fn(async () => null) },
      organizationMembership: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
      securityAuditLog: { create: vi.fn(async ({ data }) => data) },
    };
    const erase = vi.fn();
    await expect(purgeAccountDeletion(db, { userId: 'user-1', now, erase })).rejects.toMatchObject({
      code: 'ACCOUNT_PURGE_IN_PROGRESS',
    });
    expect(erase).not.toHaveBeenCalled();
  });
});

describe('account erasure removes passkeys and draft shares', () => {
  beforeEach(() => deleteUser.mockClear());

  it('deletes passkey credentials and both sides of draft shares', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          id: 'u-1',
          email: 'person@example.test',
          supabaseUserId: 'sb-1',
          isAdmin: false,
        })),
        update: vi.fn(async ({ data }) => data),
      },
      securityAuditLog: { create: vi.fn(async ({ data }) => data) },
    };
    for (const model of [
      'passwordReset',
      'notification',
      'savedView',
      'passkeyCredential',
      'draftShare',
      'funnelEvent',
      'subteamMember',
      'testsolveInvite',
      'discussionConversationMember',
      'organizationMembership',
    ]) {
      prisma[model] = { deleteMany: vi.fn(async () => ({ count: 1 })) };
    }

    await eraseUserAccount(prisma, { userId: 'u-1' });
    expect(prisma.passkeyCredential.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u-1' } });
    expect(prisma.draftShare.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ ownerId: 'u-1' }, { recipientId: 'u-1' }] },
    });
  });
});
