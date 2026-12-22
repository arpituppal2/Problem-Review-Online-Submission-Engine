import { hasPermission } from './organization.js';
import { readEncrypted } from './security.js';

export const PENDING_APPROVAL_NOTIFICATION_TYPE = 'member_approval_pending';

// One inbox row per approver per pending member. The notification table has no
// metadata column, so the pending member's name in the message is the dedupe
// key; retrying registration or verification never adds a second row.
export const notifyPendingMemberApproval = async (db, { organization, pendingUser }) => {
  if (!db?.notification || !db?.organizationMembership || !organization?.id || !pendingUser?.id) {
    return [];
  }

  const membership = await db.organizationMembership.findUnique({
    where: { userId_organizationId: { userId: pendingUser.id, organizationId: organization.id } },
    select: { status: true },
  });
  if (!membership || membership.status !== 'pending') return [];

  let profile = pendingUser;
  if (!profile.firstName && !profile.lastName && !profile.firstNameCiphertext && !profile.lastNameCiphertext) {
    profile =
      (await db.user?.findUnique?.({
        where: { id: pendingUser.id },
        select: {
          id: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
        },
      })) || pendingUser;
  }
  const firstName = readEncrypted(profile, 'firstName', 'firstNameCiphertext', profile.firstName || '').trim();
  const lastName = readEncrypted(profile, 'lastName', 'lastNameCiphertext', profile.lastName || '').trim();
  const name = [firstName, lastName].filter(Boolean).join(' ') || 'A new member';
  const message = `${name} is waiting for account approval.`;

  const memberships = await db.organizationMembership.findMany({
    where: { organizationId: organization.id, status: 'approved' },
    include: { user: { select: { id: true, disabled: true, isAdmin: true } } },
  });
  const approvers = memberships.filter(
    (entry) =>
      entry.userId !== pendingUser.id &&
      entry.user &&
      !entry.user.disabled &&
      hasPermission(entry, organization, 'members.approve')
  );
  if (!approvers.length) return [];

  const approverIds = approvers.map((entry) => entry.userId);
  const existing = await db.notification.findMany({
    where: {
      userId: { in: approverIds },
      organizationId: organization.id,
      type: PENDING_APPROVAL_NOTIFICATION_TYPE,
      message,
    },
    select: { userId: true },
  });
  const alreadyNotified = new Set(existing.map((row) => row.userId));
  const targets = approvers.filter((entry) => !alreadyNotified.has(entry.userId));
  if (!targets.length) return [];

  const created = [];
  for (const entry of targets) {
    created.push(
      await db.notification.create({
        data: {
          userId: entry.userId,
          organizationId: organization.id,
          type: PENDING_APPROVAL_NOTIFICATION_TYPE,
          title: 'Account approval waiting',
          message,
          actionPath: '/settings?section=Members',
        },
      })
    );
  }
  return created;
};
