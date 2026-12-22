// Test that live team chat messages and replies stay strictly isolated
// from the main Discussions feed and summary counts.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token, body = null) => {
  const req = request(app);
  const chain = req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`);
  return body ? chain.send(body) : chain;
};

describe('discussions feed isolation from team chat', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('excludes seeded team chat posts from GET /discussions/posts', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/discussions/posts', token);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);

    const teamChatPosts = res.body.filter((post) => post.isTeamChat);
    expect(teamChatPosts.length).toBe(0);
    expect(res.body.some((post) => post.id === 'disc-team-chat-1')).toBe(false);
  });

  it('excludes team chat posts from summary counts', async () => {
    resetBurstBudget();
    const summaryRes = await proxy('get', '/discussions/summary', token);
    expect(summaryRes.status).toBe(200);
    const postsRes = await proxy('get', '/discussions/posts', token);
    expect(postsRes.status).toBe(200);

    // Summary post count must match the actual non-team-chat active posts
    expect(summaryRes.body.counts.posts).toBe(postsRes.body.length);
  });

  it('keeps newly created team-chat messages out of discussions feed', async () => {
    resetBurstBudget();
    // 1. Post a new live chat message
    const createChatRes = await proxy('post', '/discussions/team-chat', token, {
      body: 'Live test message from drawer',
      title: 'Live drawer ping',
    });
    expect(createChatRes.status).toBe(200);
    expect(createChatRes.body.isTeamChat).toBe(true);
    const chatId = createChatRes.body.id;

    // 2. Add a reply to the team chat message
    const replyRes = await proxy('post', `/discussions/team-chat/${chatId}/comments`, token, {
      body: 'Replying inside the live chat drawer',
    });
    expect(replyRes.status).toBe(200);

    // 3. Team chat drawer feed must contain the new chat message
    const chatFeedRes = await proxy('get', '/discussions/team-chat', token);
    expect(chatFeedRes.status).toBe(200);
    expect(chatFeedRes.body.posts.some((p) => p.id === chatId)).toBe(true);

    // 4. Main discussions feed must NOT contain the new chat message
    const discPostsRes = await proxy('get', '/discussions/posts', token);
    expect(discPostsRes.status).toBe(200);
    expect(discPostsRes.body.some((p) => p.id === chatId)).toBe(false);
    expect(discPostsRes.body.some((p) => p.isTeamChat)).toBe(false);

    // 5. GET /discussions must also not contain it
    const discBaseRes = await proxy('get', '/discussions', token);
    expect(discBaseRes.status).toBe(200);
    expect(discBaseRes.body.some((p) => p.id === chatId)).toBe(false);
  });
});
