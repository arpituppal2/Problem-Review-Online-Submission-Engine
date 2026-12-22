import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { isProseManagerMembership } from '../lib/organization.js';
import { assertCanEraseAccount } from '../lib/accountErasure.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`);
};

describe('PROSE Manager Contributor Deletion and Permissions', () => {
  it('recognizes prose_manager, admin, owner, and creatorUserId as PROSE managers', () => {
    expect(isProseManagerMembership({ role: 'prose_manager', status: 'approved' })).toBe(true);
    expect(isProseManagerMembership({ role: 'admin', status: 'approved' })).toBe(true);
    expect(isProseManagerMembership({ role: 'owner', status: 'approved' })).toBe(true);
    expect(
      isProseManagerMembership(
        { userId: 'u1', role: 'contributor', status: 'approved' },
        { settings: { creatorUserId: 'u1' } }
      )
    ).toBe(true);
    expect(
      isProseManagerMembership(
        { userId: 'u1', role: 'contributor', status: 'approved' },
        { ownerId: 'u1' }
      )
    ).toBe(true);

    // Contributor without special ownership is not a manager
    expect(isProseManagerMembership({ role: 'contributor', status: 'approved' })).toBe(false);
    // Pending status is not a manager
    expect(isProseManagerMembership({ role: 'prose_manager', status: 'pending' })).toBe(false);
  });

  it('allows a PROSE Manager (including role admin) to erase a contributor', () => {
    expect(() =>
      assertCanEraseAccount({
        requester: { userId: 'mgr-1', role: 'prose_manager', status: 'approved' },
        target: { userId: 'contrib-1', role: 'contributor', status: 'approved' },
        organization: { settings: {} },
        isProseManager: isProseManagerMembership,
        approvedManagerCount: 2,
      })
    ).not.toThrow();

    expect(() =>
      assertCanEraseAccount({
        requester: { userId: 'mgr-2', role: 'admin', status: 'approved' },
        target: { userId: 'contrib-1', role: 'contributor', status: 'approved' },
        organization: { settings: {} },
        isProseManager: isProseManagerMembership,
        approvedManagerCount: 2,
      })
    ).not.toThrow();
  });

  it('refuses deletion of self, last manager, or peer manager without platform owner', () => {
    // Self-deletion
    expect(() =>
      assertCanEraseAccount({
        requester: { userId: 'mgr-1', role: 'prose_manager', status: 'approved' },
        target: { userId: 'mgr-1', role: 'prose_manager', status: 'approved' },
        isProseManager: isProseManagerMembership,
      })
    ).toThrow(/cannot delete your own account/i);

    // Peer manager without owner rights
    expect(() =>
      assertCanEraseAccount({
        requester: { userId: 'mgr-1', role: 'prose_manager', status: 'approved' },
        target: { userId: 'mgr-2', role: 'prose_manager', status: 'approved' },
        isProseManager: isProseManagerMembership,
        approvedManagerCount: 3,
      })
    ).toThrow(/only the platform owner/i);
  });

  it('allows PROSE Manager to delete a contributor in demo mode and refuses self-delete', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const token = session.body.token;

    // Get current demo users
    const usersRes = await proxy('get', '/admin/users', token);
    expect(usersRes.status).toBe(200);
    const users = usersRes.body;
    const contributor = users.find((u) => u.id !== 'demo-user');
    expect(contributor).toBeTruthy();

    // Delete the contributor
    const delRes = await proxy('delete', `/admin/users/${contributor.id}/account`, token);
    expect(delRes.status).toBe(200);
    expect(delRes.body.message).toContain('Account permanently deleted');

    // Verify contributor is removed from users roster
    const updatedUsersRes = await proxy('get', '/admin/users', token);
    expect(updatedUsersRes.body.find((u) => u.id === contributor.id)).toBeUndefined();

    // Refuses deleting own account
    const selfDelRes = await proxy('delete', `/admin/users/demo-user/account`, token);
    expect(selfDelRes.status).toBe(400);
    expect(selfDelRes.body.error).toContain('cannot delete your own account');
  });

  it('serves members in discussions summary', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const token = session.body.token;

    const summaryRes = await proxy('get', '/discussions/summary', token);
    expect(summaryRes.status).toBe(200);
    expect(Array.isArray(summaryRes.body.members)).toBe(true);
    expect(summaryRes.body.members.length).toBeGreaterThan(0);
    // Verify members have name and id for mentions
    const member = summaryRes.body.members[0];
    expect(member).toHaveProperty('id');
    expect(member).toHaveProperty('name');
  });

  it('allows PROSE Manager to refresh a user account and re-sync identity', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const token = session.body.token;

    // Refresh user u1
    const refreshRes = await proxy('post', '/admin/users/u1/refresh', token);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body).toHaveProperty('message');
    expect(refreshRes.body).toHaveProperty('user');
    expect(refreshRes.body.user.id).toBe('u1');
    expect(refreshRes.body.user.disabled).toBe(false);
  });

  it('allows setting 4-character author initials and warns on collisions', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const token = session.body.token;

    // 1. Set 4-character author code
    const updateRes = await proxy('patch', '/admin/users/u1', token).send({
      initials: 'MATH',
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.initials).toBe('MATH');

    // 2. Set another user to the same initials to test collision warning
    const collisionRes = await proxy('patch', '/admin/users/u2', token).send({
      initials: 'MATH',
    });
    expect(collisionRes.status).toBe(200);
    expect(collisionRes.body.initials).toBe('MATH');
    expect(collisionRes.body.initialsCollisionWarning).toContain('MATH');
  });
});
