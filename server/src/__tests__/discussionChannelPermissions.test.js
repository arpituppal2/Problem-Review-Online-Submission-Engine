import { describe, expect, it } from 'vitest';
import {
  canManageDiscussionBoards,
  DEFAULT_ROLE_POLICY,
} from '../lib/organization.js';

const organizationWith = (roleId, actionValue) => ({
  settings: {
    rolePolicy: {
      ...DEFAULT_ROLE_POLICY,
      roles: DEFAULT_ROLE_POLICY.roles.map((role) =>
        role.id === roleId
          ? {
              ...role,
              permissions: {
                ...role.permissions,
                actions: {
                  ...role.permissions.actions,
                  'discussions.manageBoards': actionValue,
                },
              },
            }
          : role
      ),
    },
  },
});

const member = (role) => ({ role, status: 'approved' });

describe('discussion channel permission', () => {
  it('lets admins create channels while their Manage boards permission is on', () => {
    expect(canManageDiscussionBoards(member('admin'), organizationWith('admin', true))).toBe(true);
  });

  it('hides announcement channels when an admin permission is switched off', () => {
    expect(canManageDiscussionBoards(member('admin'), organizationWith('admin', false))).toBe(false);
  });

  it('always lets P.R.O.S.E Managers create and post announcements', () => {
    expect(
      canManageDiscussionBoards(member('prose_manager'), organizationWith('prose_manager', false))
    ).toBe(true);
  });

  it('keeps ordinary contributors out', () => {
    expect(
      canManageDiscussionBoards(member('contributor'), organizationWith('contributor', false))
    ).toBe(false);
  });
});
