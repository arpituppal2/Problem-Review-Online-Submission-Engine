import { isErasedEmail } from './security.js';
import { eraseUserAccount } from './accountErasure.js';
import { writeSecurityAudit } from './passwordResets.js';

/**
 * Recoverable account deletion.
 *
 * Requesting deletion only tombstones the account: every session is revoked,
 * sign-in stops, and the row stays intact for 14 days. The owner can restore
 * it with the purpose-bound token returned by the request. After the deadline,
 * purge takes a `purging` marker before any personal data is removed, then
 * runs the existing "erase the person, keep the work" erasure. A crash before
 * the marker leaves a restorable pending account; a crash after it leaves an
 * explicitly purging/purged account that a retry can finish, never a pending
 * account whose data was partially erased.
 */
export const ACCOUNT_DELETION_STATUS = {
  ACTIVE: 'active',
  PENDING: 'pending',
  PURGING: 'purging',
  PURGED: 'purged',
};

export const ACCOUNT_DELETION_DAYS = 14;
export const ACCOUNT_DELETION_WINDOW_MS = ACCOUNT_DELETION_DAYS * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

const fail = (statusCode, code, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  throw error;
};

const audit = async (prisma, payload) => {
  try {
    await writeSecurityAudit(prisma, payload);
  } catch (error) {
    // Audit storage must not turn a completed lifecycle transition into a
    // client-visible failure. The row itself is the source of truth.
    console.warn(`[account-deletion] audit write failed: ${error?.message || error}`);
  }
};

export const deletionDeadline = (requestedAt, now = new Date()) =>
  new Date(new Date(requestedAt || now).getTime() + ACCOUNT_DELETION_WINDOW_MS);

export const deletionState = (user, now = new Date()) => {
  const status = user?.accountDeletionStatus || ACCOUNT_DELETION_STATUS.ACTIVE;
  const scheduledFor = user?.accountDeletionScheduledFor || null;
  const remainingMs = scheduledFor ? new Date(scheduledFor).getTime() - now.getTime() : 0;
  return {
    status,
    requestedAt: user?.accountDeletionRequestedAt || null,
    scheduledFor,
    restoredAt: user?.accountDeletionRestoredAt || null,
    purgedAt: user?.accountDeletionPurgedAt || null,
    daysRemaining:
      status === ACCOUNT_DELETION_STATUS.PENDING && remainingMs > 0
        ? Math.max(1, Math.ceil(remainingMs / DAY_MS))
        : 0,
  };
};

/**
 * A self-request must not strand a workspace. This is the same product rule
 * as the manager erasure path (ownership transfer first, never the last
 * approved manager), but checked against the requester's own id.
 */
export const assertCanRequestAccountDeletion = async (prisma, userId) => {
  // Ownership is stored in settings.creatorUserId. Organization has no
  // ownerId column; querying one made every live self-deletion request 500.
  const ownedWorkspace = await prisma.organization.findFirst({
    where: { settings: { path: ['creatorUserId'], equals: userId } },
    select: { id: true },
  });
  if (ownedWorkspace) {
    fail(
      409,
      'TRANSFER_OWNERSHIP_FIRST',
      'Transfer workspace ownership before deleting your account.'
    );
  }

  const managerMembership = await prisma.organizationMembership.findFirst({
    where: { userId, role: 'prose_manager', status: 'approved' },
    select: { organizationId: true },
  });
  if (!managerMembership) return;

  const managers = await prisma.organizationMembership.count({
    where: {
      organizationId: managerMembership.organizationId,
      role: 'prose_manager',
      status: 'approved',
    },
  });
  if (managers <= 1) {
    fail(
      409,
      'LAST_MANAGER',
      'You are the last approved PROSE Manager. Promote another manager before deleting your account.'
    );
  }
};

const selectLifecycle = {
  id: true,
  email: true,
  disabled: true,
  sessionVersion: true,
  accountDeletionStatus: true,
  accountDeletionRequestedAt: true,
  accountDeletionScheduledFor: true,
  accountDeletionRestoredAt: true,
  accountDeletionPurgedAt: true,
};

export const requestAccountDeletion = async (
  prisma,
  { userId, actorUserId = userId, ipAddress = null, now = new Date() } = {}
) => {
  if (!userId) fail(400, 'USER_REQUIRED', 'An account is required.');

  const user = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
  if (!user || isErasedEmail(user.email)) {
    fail(404, 'USER_NOT_FOUND', 'Account not found.');
  }

  const status = user.accountDeletionStatus || ACCOUNT_DELETION_STATUS.ACTIVE;
  if (status === ACCOUNT_DELETION_STATUS.PENDING) {
    const scheduledFor = user.accountDeletionScheduledFor;
    if (scheduledFor && new Date(scheduledFor).getTime() > now.getTime()) {
      return {
        user,
        scheduledFor,
        alreadyPending: true,
        state: deletionState(user, now),
      };
    }
    fail(
      409,
      'ACCOUNT_DELETION_EXPIRED',
      'The recovery window for this account has ended. The account can no longer be restored.'
    );
  }
  if (status !== ACCOUNT_DELETION_STATUS.ACTIVE) {
    fail(409, 'ACCOUNT_DELETION_UNAVAILABLE', 'This account is no longer active.');
  }

  await assertCanRequestAccountDeletion(prisma, userId);

  const scheduledFor = new Date(now.getTime() + ACCOUNT_DELETION_WINDOW_MS);
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
      accountDeletionRequestedAt: now,
      accountDeletionScheduledFor: scheduledFor,
      accountDeletionRestoredAt: null,
      accountDeletionPurgedAt: null,
      disabled: true,
      sessionVersion: { increment: 1 },
    },
    select: selectLifecycle,
  });

  await audit(prisma, {
    organizationId: null,
    actorUserId,
    targetUserId: userId,
    severity: 'warning',
    eventType: 'account.deletion.requested',
    message: `Account deletion requested; recoverable until ${scheduledFor.toISOString()}.`,
    metadata: { scheduledFor: scheduledFor.toISOString(), windowDays: ACCOUNT_DELETION_DAYS },
    ipAddress,
  });

  return {
    user: updated,
    scheduledFor,
    alreadyPending: false,
    state: deletionState(updated, now),
  };
};

export const restoreAccountDeletion = async (
  prisma,
  { userId, actorUserId = userId, ipAddress = null, now = new Date() } = {}
) => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
  if (!user || isErasedEmail(user.email)) {
    fail(404, 'USER_NOT_FOUND', 'Account not found.');
  }

  const status = user.accountDeletionStatus || ACCOUNT_DELETION_STATUS.ACTIVE;
  // Restore tokens are one-window credentials. Once the account is active, a
  // replay must not mint another session from the still-valid JWT.
  if (status !== ACCOUNT_DELETION_STATUS.PENDING) {
    fail(409, 'ACCOUNT_DELETION_NOT_RESTORABLE', 'This account can no longer be restored.');
  }
  if (
    !user.accountDeletionScheduledFor ||
    new Date(user.accountDeletionScheduledFor).getTime() <= now.getTime()
  ) {
    fail(
      409,
      'ACCOUNT_DELETION_EXPIRED',
      'The recovery window for this account has ended. The account can no longer be restored.'
    );
  }

  const nextSessionVersion = Number(user.sessionVersion || 0) + 1;
  const restored = await prisma.user.updateMany({
    where: {
      id: userId,
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING,
      accountDeletionScheduledFor: { gt: now },
    },
    data: {
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.ACTIVE,
      accountDeletionRequestedAt: null,
      accountDeletionScheduledFor: null,
      accountDeletionRestoredAt: now,
      disabled: false,
      sessionVersion: nextSessionVersion,
    },
  });
  if (!restored || restored.count !== 1) {
    const current = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
    if (!current || isErasedEmail(current.email)) {
      fail(404, 'USER_NOT_FOUND', 'Account not found.');
    }
    if ((current.accountDeletionStatus || ACCOUNT_DELETION_STATUS.ACTIVE) !== ACCOUNT_DELETION_STATUS.PENDING) {
      fail(409, 'ACCOUNT_DELETION_NOT_RESTORABLE', 'This account can no longer be restored.');
    }
    fail(
      409,
      'ACCOUNT_DELETION_EXPIRED',
      'The recovery window for this account has ended. The account can no longer be restored.'
    );
  }
  const updated = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });

  await audit(prisma, {
    organizationId: null,
    actorUserId,
    targetUserId: userId,
    severity: 'info',
    eventType: 'account.deletion.restored',
    message: 'Account restored during the recoverable deletion window.',
    metadata: { restoredAt: now.toISOString() },
    ipAddress,
  });

  return { user: updated, alreadyActive: false, state: deletionState(updated, now) };
};

const finalizePurge = async (prisma, userId, now) =>
  prisma.user.update({
    where: { id: userId },
    data: {
      accountDeletionStatus: ACCOUNT_DELETION_STATUS.PURGED,
      accountDeletionScheduledFor: null,
      accountDeletionPurgedAt: now,
      disabled: true,
    },
    select: selectLifecycle,
  });

/**
 * Explicit purge entry point for a scheduler or platform owner. It refuses an
 * open window, refuses owner/last-manager accounts, and is safe to rerun:
 * already-purged rows return `alreadyPurged`, and a crash after erasure is
 * finalized on the next call rather than becoming restorable.
 */
export const purgeAccountDeletion = async (
  prisma,
  {
    userId,
    actorUserId = null,
    ipAddress = null,
    now = new Date(),
    erase = eraseUserAccount,
  } = {}
) => {
  if (!userId) fail(400, 'USER_REQUIRED', 'An account is required.');

  let user = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
  if (!user) fail(404, 'USER_NOT_FOUND', 'Account not found.');

  if (
    user.accountDeletionStatus === ACCOUNT_DELETION_STATUS.PURGED ||
    isErasedEmail(user.email)
  ) {
    if (user.accountDeletionStatus !== ACCOUNT_DELETION_STATUS.PURGED) {
      user = await finalizePurge(prisma, userId, now);
    }
    return { user, purged: true, alreadyPurged: true, state: deletionState(user, now) };
  }

  if (
    user.accountDeletionStatus !== ACCOUNT_DELETION_STATUS.PENDING &&
    user.accountDeletionStatus !== ACCOUNT_DELETION_STATUS.PURGING
  ) {
    fail(409, 'ACCOUNT_NOT_PENDING_DELETION', 'This account is not pending deletion.');
  }

  if (
    user.accountDeletionStatus === ACCOUNT_DELETION_STATUS.PENDING &&
    (!user.accountDeletionScheduledFor ||
      new Date(user.accountDeletionScheduledFor).getTime() > now.getTime())
  ) {
    fail(
      409,
      'ACCOUNT_DELETION_WINDOW_OPEN',
      'The 14-day recovery window has not ended. The account cannot be purged yet.'
    );
  }

  // Re-check at purge time: a workspace can gain/lose managers during the
  // window. Purging must never leave a workspace with no manager or owner.
  await assertCanRequestAccountDeletion(prisma, userId);

  if (user.accountDeletionStatus === ACCOUNT_DELETION_STATUS.PENDING) {
    const marked = await prisma.user.updateMany({
      where: { id: userId, accountDeletionStatus: ACCOUNT_DELETION_STATUS.PENDING },
      data: { accountDeletionStatus: ACCOUNT_DELETION_STATUS.PURGING },
    });
    if (!marked?.count) {
      const current = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
      if (current?.accountDeletionStatus === ACCOUNT_DELETION_STATUS.PURGED || isErasedEmail(current?.email)) {
        return { user: current, purged: true, alreadyPurged: true, state: deletionState(current, now) };
      }
      fail(
        409,
        'ACCOUNT_PURGE_IN_PROGRESS',
        'This account is already being purged. Try again later.'
      );
    }
  }

  try {
    await erase(prisma, {
      userId,
      organizationId: null,
      actorUserId,
      ipAddress,
      reason: '14-day account deletion purge',
    });
  } catch (error) {
    // erasure itself is not transactional; if the tombstone email was already
    // written, the person is gone. Finish the state transition rather than
    // leaving a purging row or reporting a retryable failure.
    const current = await prisma.user.findUnique({ where: { id: userId }, select: selectLifecycle });
    if (!current || !isErasedEmail(current.email)) throw error;
  }

  user = await finalizePurge(prisma, userId, now);

  await audit(prisma, {
    organizationId: null,
    actorUserId,
    targetUserId: userId,
    severity: 'warning',
    eventType: 'account.deletion.purged',
    message: 'Account purged after the 14-day recovery window.',
    metadata: { purgedAt: now.toISOString() },
    ipAddress,
  });

  return { user, purged: true, alreadyPurged: false, state: deletionState(user, now) };
};
