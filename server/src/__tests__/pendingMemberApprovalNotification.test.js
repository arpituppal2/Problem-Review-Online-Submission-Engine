import { describe, expect, it } from 'vitest';
import { notificationCategory } from '../lib/notificationInbox.js';
import { notifyPendingMemberApproval } from '../lib/memberApprovalNotifications.js';

const organization = {
  id: 'org-1',
  ownerId: 'owner-1',
  settings: {
    creatorUserId: 'owner-1',
    rolePolicy: {
      roles: [
        {
          id: 'approver',
          label: 'Approver',
          rank: 20,
          permissions: { actions: { 'members.approve': true } },
        },
      ],
    },
  },
};

const membership = (userId, role, status = 'approved', user = {}) => ({
  id: `m-${userId}`,
  userId,
  organizationId: 'org-1',
  role,
  status,
  user: { id: userId, disabled: false, isAdmin: false, ...user },
});

const createDb = ({ memberships, pendingUser, created = [] }) => ({
  user: {
    findUnique: async ({ where }) => (where.id === pendingUser.id ? pendingUser : null),
  },
  organizationMembership: {
    findUnique: async ({ where }) => {
      const { userId, organizationId } = where.userId_organizationId;
      const row = memberships.find((m) => m.userId === userId && m.organizationId === organizationId);
      return row ? { status: row.status } : null;
    },
    findMany: async ({ where }) =>
      memberships.filter((m) => m.organizationId === where.organizationId && m.status === where.status),
  },
  notification: {
    findMany: async ({ where }) =>
      created.filter(
        (n) =>
          where.userId.in.includes(n.userId) &&
          n.organizationId === where.organizationId &&
          n.type === where.type &&
          n.message === where.message
      ),
    create: async ({ data }) => {
      const row = { id: `n${created.length + 1}`, ...data };
      created.push(row);
      return row;
    },
  },
});

const pendingMember = { id: 'pending-1', firstName: 'Ada', lastName: 'Lovelace' };

const approverMemberships = () => [
  membership('pending-1', 'contributor', 'pending'),
  membership('owner-1', 'contributor'),
  membership('manager-1', 'prose_manager'),
  membership('admin-1', 'admin'),
  membership('approver-1', 'approver'),
  membership('contributor-1', 'contributor'),
  membership('disabled-1', 'admin', 'approved', { disabled: true }),
  membership('disabled-member-1', 'admin', 'disabled'),
];

describe('pending member approval notifications', () => {
  it('puts the notification in the Workspace inbox category', () => {
    expect(notificationCategory('member_approval_pending')).toBe('Workspace');
  });

  it('notifies owner, managers, admins, and custom approvers only', async () => {
    const created = [];
    const db = createDb({ memberships: approverMemberships(), pendingUser: pendingMember, created });

    const result = await notifyPendingMemberApproval(db, {
      organization,
      pendingUser: pendingMember,
    });

    expect(result).toHaveLength(4);
    expect(created.map((row) => row.userId).sort()).toEqual([
      'admin-1',
      'approver-1',
      'manager-1',
      'owner-1',
    ]);
    expect(created[0]).toMatchObject({
      organizationId: 'org-1',
      type: 'member_approval_pending',
      title: 'Account approval waiting',
      message: 'Ada Lovelace is waiting for account approval.',
      actionPath: '/settings?section=Members',
    });
  });

  it('does not add a second notification for the same pending member', async () => {
    const created = [];
    const db = createDb({ memberships: approverMemberships(), pendingUser: pendingMember, created });

    await notifyPendingMemberApproval(db, { organization, pendingUser: pendingMember });
    const second = await notifyPendingMemberApproval(db, { organization, pendingUser: pendingMember });

    expect(created).toHaveLength(4);
    expect(second).toEqual([]);
  });

  it('does nothing when the member is no longer pending', async () => {
    const created = [];
    const memberships = approverMemberships().map((row) =>
      row.userId === 'pending-1' ? { ...row, status: 'approved' } : row
    );
    const db = createDb({ memberships, pendingUser: pendingMember, created });

    expect(await notifyPendingMemberApproval(db, { organization, pendingUser: pendingMember })).toEqual([]);
    expect(created).toHaveLength(0);
  });

  it('uses a readable fallback name and looks up missing profile fields', async () => {
    const created = [];
    const bareUser = { id: 'pending-2' };
    const memberships = approverMemberships().map((row) =>
      row.userId === 'pending-1'
        ? { ...row, id: 'm-pending-2', userId: 'pending-2', user: { ...row.user, id: 'pending-2' } }
        : row
    );
    const db = createDb({ memberships, pendingUser: bareUser, created });

    await notifyPendingMemberApproval(db, { organization, pendingUser: bareUser });

    expect(created).toHaveLength(4);
    expect(created[0].message).toBe('A new member is waiting for account approval.');
  });
});
