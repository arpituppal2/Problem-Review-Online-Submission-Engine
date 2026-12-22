import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_DELETION_DAYS,
  ACCOUNT_DELETION_STATUS,
  ACCOUNT_DELETION_WINDOW_MS,
  purgeAccountDeletion,
  requestAccountDeletion,
  restoreAccountDeletion,
} from '../lib/accountDeletionLifecycle.js';
import { mintSessionToken, resolveAppSession } from '../lib/sessions.js';

const now = new Date('2026-11-02T12:00:00.000Z');

const makeDb = (initial = {}) => {
  const state = {
    user: {
      id: 'user-1',
      email: 'person@example.test',
      disabled: false,
      sessionVersion: 0,
      accountDeletionStatus: 'active',
      accountDeletionRequestedAt: null,
      accountDeletionScheduledFor: null,
      accountDeletionRestoredAt: null,
      accountDeletionPurgedAt: null,
      ...initial,
    },
    owner: null,
    manager: null,
    managerCount: 0,
  };

  const db = {
    __state: state,
    user: {
      findUnique: vi.fn(async ({ where }) => (where.id === state.user.id ? { ...state.user } : null)),
      update: vi.fn(async ({ where, data }) => {
        if (where.id !== state.user.id) throw new Error('wrong user');
        const next = { ...data };
        if (data.sessionVersion?.increment) {
          next.sessionVersion = state.user.sessionVersion + data.sessionVersion.increment;
        }
        Object.assign(state.user, next);
        return { ...state.user };
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        if (where.id !== state.user.id) return { count: 0 };
        if (where.accountDeletionStatus && state.user.accountDeletionStatus !== where.accountDeletionStatus) {
          return { count: 0 };
        }
        Object.assign(state.user, data);
        return { count: 1 };
      }),
    },
    organization: {
      findFirst: vi.fn(async () => state.owner),
    },
    organizationMembership: {
      findFirst: vi.fn(async () => state.manager),
      count: vi.fn(async () => state.managerCount),
    },
    securityAuditLog: { create: vi.fn(async ({ data }) => data) },
  };
  return db;
};

describe('recoverable account deletion lifecycle', () => {
  let db;
  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'account-lifecycle-test-secret');
    db = makeDb();
  });

  it('requests a 14-day pending window without erasing the account', async () => {
    const result = await requestAccountDeletion(db, { userId: 'user-1', now });
    expect(result.alreadyPending).toBe(false);
    expect(result.scheduledFor.getTime() - now.getTime()).toBe(ACCOUNT_DELETION_WINDOW_MS);
    expect(ACCOUNT_DELETION_DAYS).toBe(14);
    expect(db.__state.user).toMatchObject({
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
      disabled: true,
      sessionVersion: 1,
    });
    expect(db.__state.user.email).toBe('person@example.test');
    expect(result.state.daysRemaining).toBe(14);
  });

  it('restores an account inside the window and clears the deadline', async () => {
    await requestAccountDeletion(db, { userId: 'user-1', now });
    const result = await restoreAccountDeletion(db, {
      userId: 'user-1',
      now: new Date(now.getTime() + 60_000),
    });
    expect(result.alreadyActive).toBe(false);
    expect(db.__state.user).toMatchObject({
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.ACTIVE,
      disabled: false,
      accountDeletionScheduledFor: null,
    });
    expect(db.__state.user.sessionVersion).toBe(2);
  });

  it('refuses restore after the deadline without changing the row', async () => {
    await requestAccountDeletion(db, { userId: 'user-1', now });
    const expiredAt = new Date(now.getTime() + ACCOUNT_DELETION_WINDOW_MS + 1);
    await expect(
      restoreAccountDeletion(db, { userId: 'user-1', now: expiredAt })
    ).rejects.toMatchObject({ code: 'ACCOUNT_DELETION_EXPIRED' });
    expect(db.__state.user.accountDeletionStatus).toBe(ACCOUNT_DELETION_STATUS.PENDING);
  });

  it('refuses purge before the deadline and does not call erasure', async () => {
    await requestAccountDeletion(db, { userId: 'user-1', now });
    const erase = vi.fn();
    await expect(
      purgeAccountDeletion(db, { userId: 'user-1', now: new Date(now.getTime() + 1000), erase })
    ).rejects.toMatchObject({ code: 'ACCOUNT_DELETION_WINDOW_OPEN' });
    expect(erase).not.toHaveBeenCalled();
    expect(db.__state.user.disabled).toBe(true);
  });

  it('purges after the deadline through the marker and is idempotent on rerun', async () => {
    await requestAccountDeletion(db, { userId: 'user-1', now });
    const erase = vi.fn(async () => ({ supabaseIdentityDeleted: true, deleted: {} }));
    const afterDeadline = new Date(now.getTime() + ACCOUNT_DELETION_WINDOW_MS + 1);

    const first = await purgeAccountDeletion(db, {
      userId: 'user-1',
      now: afterDeadline,
      erase,
    });
    expect(erase).toHaveBeenCalledTimes(1);
    expect(first.alreadyPurged).toBe(false);
    expect(db.__state.user.accountDeletionStatus).toBe(ACCOUNT_DELETION_STATUS.PURGED);

    const second = await purgeAccountDeletion(db, {
      userId: 'user-1',
      now: afterDeadline,
      erase,
    });
    expect(second.alreadyPurged).toBe(true);
    expect(erase).toHaveBeenCalledTimes(1);
  });

  it('refuses an owner and leaves the account active', async () => {
    db.__state.owner = { id: 'workspace-1' };
    await expect(requestAccountDeletion(db, { userId: 'user-1', now })).rejects.toMatchObject({
      code: 'TRANSFER_OWNERSHIP_FIRST',
    });
    expect(db.__state.user.accountDeletionStatus).toBe(ACCOUNT_DELETION_STATUS.ACTIVE);
    expect(db.__state.user.disabled).toBe(false);
  });

  it('refuses the last approved manager and leaves the account active', async () => {
    db.__state.manager = { organizationId: 'workspace-1' };
    db.__state.managerCount = 1;
    await expect(requestAccountDeletion(db, { userId: 'user-1', now })).rejects.toMatchObject({
      code: 'LAST_MANAGER',
    });
    expect(db.__state.user.accountDeletionStatus).toBe(ACCOUNT_DELETION_STATUS.ACTIVE);
    expect(db.__state.user.disabled).toBe(false);
  });

  it('rejects a pending account bearer token at the auth path', async () => {
    const active = { ...db.__state.user };
    const token = mintSessionToken(active);
    expect(await resolveAppSession(db, token)).toMatchObject({ userId: 'user-1' });

    db.__state.user.accountDeletionStatus = ACCOUNT_DELETION_STATUS.PENDING;
    db.__state.user.disabled = true;
    expect(await resolveAppSession(db, token)).toBeNull();
  });
});
