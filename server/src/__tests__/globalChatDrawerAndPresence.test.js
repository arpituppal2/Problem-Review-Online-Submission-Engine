import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`);
};

describe('Global Live Chat and Presence System', () => {
  it('handles presence broadcasting and populates teammate location in team-chat', async () => {
    resetBurstBudget();
    const sessionRes = await request(app).post('/api/demo/session').send({});
    expect(sessionRes.status).toBe(200);
    const token = sessionRes.body.token;

    // Report active presence on a problem
    const presenceRes = await proxy('post', '/discussions/presence', token).send({
      path: '/problem/prob-1',
      title: 'Problem #1 (Geometry)',
    });
    expect(presenceRes.status).toBe(200);
    expect(presenceRes.body.ok).toBe(true);

    // Fetch team chat and check presence
    const chatRes = await proxy('get', '/discussions/team-chat', token);
    expect(chatRes.status).toBe(200);
    expect(Array.isArray(chatRes.body.posts)).toBe(true);
    expect(Array.isArray(chatRes.body.members)).toBe(true);

    // Verify self presence was recorded
    const selfMember = chatRes.body.members.find((m) => m.id === 'demo-user');
    expect(selfMember).toBeDefined();
    expect(selfMember.online).toBe(true);
    expect(selfMember.currentPath).toBe('/problem/prob-1');
    expect(selfMember.currentTitle).toBe('Problem #1 (Geometry)');

    // Verify simulated teammates are online with Jump locations
    const onlineTeammates = chatRes.body.members.filter((m) => m.id !== 'demo-user' && m.online);
    expect(onlineTeammates.length).toBeGreaterThan(0);
    expect(onlineTeammates.some((m) => m.currentPath)).toBe(true);
  });

  it('posts quick messages to team chat with math/body only and reacts to them', async () => {
    resetBurstBudget();
    const sessionRes = await request(app).post('/api/demo/session').send({});
    const token = sessionRes.body.token;

    // Send a message without explicit title (auto-titled from math body)
    const postRes = await proxy('post', '/discussions/team-chat', token).send({
      body: 'Consider the polynomial $P(x) = x^4 - 4x^3 + 6x^2 - 4x + 1$. Is the root unique?',
    });
    expect(postRes.status).toBe(200);
    expect(postRes.body.id).toBeDefined();
    expect(postRes.body.body).toContain('$P(x) = x^4');

    // React with a lightbulb
    const reactRes = await proxy('post', `/discussions/team-chat/${postRes.body.id}/reactions`, token).send({
      reaction: '💡',
    });
    expect(reactRes.status).toBe(200);
    expect(reactRes.body.active).toBe(true);

    // Verify post now contains the reaction
    const chatRes = await proxy('get', '/discussions/team-chat', token);
    const updatedPost = chatRes.body.posts.find((p) => p.id === postRes.body.id);
    expect(updatedPost.reactions.some((r) => r.reaction === '💡' && (r.count > 0 || r.userId))).toBe(true);
  });

  it('allows posting and retrieving problem comments in demo mode', async () => {
    resetBurstBudget();
    const sessionRes = await request(app).post('/api/demo/session').send({});
    const token = sessionRes.body.token;

    // Post a comment on problem prob-1
    const postRes = await proxy('post', '/problems/prob-1/comments', token).send({
      body: 'Can we rephrase Part B to clarify that roots are over $\\mathbb{R}$?',
    });
    expect(postRes.status).toBe(200);
    expect(postRes.body.problemId).toBe('prob-1');
    expect(postRes.body.body).toContain('\\mathbb{R}');

    // Fetch comments for prob-1
    const getRes = await proxy('get', '/problems/prob-1/comments', token);
    expect(getRes.status).toBe(200);
    expect(Array.isArray(getRes.body)).toBe(true);
    expect(getRes.body.some((c) => c.body.includes('\\mathbb{R}'))).toBe(true);
  });

  it('allows an admin to configure discussions and channel page access for a user', async () => {
    resetBurstBudget();
    const sessionRes = await request(app).post('/api/demo/session').send({});
    const token = sessionRes.body.token;

    // Fetch users
    const usersRes = await proxy('get', '/admin/users', token);
    expect(usersRes.status).toBe(200);
    const targetUser = usersRes.body.find((u) => u.id === 'u1');
    expect(targetUser).toBeDefined();

    // Revoke discussions access for user u1
    const patchRes = await proxy('patch', '/admin/users/u1', token).send({
      pageAccess: {
        ...targetUser.pageAccess,
        discussions: false,
      },
      manualOverride: true,
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.pageAccess.discussions).toBe(false);

    // Re-grant discussions access
    const grantRes = await proxy('patch', '/admin/users/u1', token).send({
      pageAccess: {
        ...targetUser.pageAccess,
        discussions: true,
      },
      manualOverride: true,
    });
    expect(grantRes.status).toBe(200);
    expect(grantRes.body.pageAccess.discussions).toBe(true);
  });
});
