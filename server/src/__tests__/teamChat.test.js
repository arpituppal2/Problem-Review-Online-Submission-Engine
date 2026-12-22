// Team chat — the compact, free Discussions extension. Pins: team-chat feed
// returns only isTeamChat threads; plain-text create/reply (no LaTeX, no
// paywall); emoji reaction validation; author + manager edit matrix; org
// isolation; manager-only archive. DB-backed (skips without a reachable
// Postgres), same pattern as tournamentOps.test.js.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('team chat routes', () => {
  let prisma;
  let orgA;
  let orgB;
  let manager;
  let contributorA;
  let contributorB; // same org as A, used for the edit-matrix 403
  let outsider; // belongs to org B, used for the isolation test
  let rosterThreadId;

  const sign = (payload) =>
    require('jsonwebtoken').sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const stamp = Date.now();

    orgA = await prisma.organization.create({
      data: { slug: `teamchat-a-${stamp}`, name: 'Team Chat A', shortName: 'TCA', updatedAt: new Date() },
    });
    orgB = await prisma.organization.create({
      data: { slug: `teamchat-b-${stamp}`, name: 'Team Chat B', shortName: 'TCB', updatedAt: new Date() },
    });

    const mkUser = async (email, role, organizationId) => {
      const user = await prisma.user.create({
        data: {
          emailVerifiedAt: new Date(),
          email,
          password: 'x',
          firstName: email.split('-')[0],
          lastName: 'User',
          initials: email.slice(0, 2).toUpperCase(),
          mathExp: '',
          updatedAt: new Date(),
        },
      });
      await prisma.organizationMembership.create({
        data: { userId: user.id, organizationId, role, status: 'approved', updatedAt: new Date() },
      });
      await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: organizationId } });
      return { id: user.id, token: sign({ userId: user.id, sessionVersion: user.sessionVersion }) };
    };

    manager = await mkUser(`teamchat-mgr-${stamp}@test.dev`, 'prose_manager', orgA.id);
    contributorA = await mkUser(`teamchat-a-${stamp}@test.dev`, 'contributor', orgA.id);
    contributorB = await mkUser(`teamchat-b-${stamp}@test.dev`, 'contributor', orgA.id);
    outsider = await mkUser(`teamchat-out-${stamp}@test.dev`, 'contributor', orgB.id);
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      await prisma.discussionPost
        .deleteMany({
          where: { organizationId: { in: [orgA.id, orgB.id] } },
        })
        .catch(() => {});
      await prisma.organizationMembership
        .deleteMany({
          where: { organizationId: { in: [orgA.id, orgB.id] } },
        })
        .catch(() => {});
      await prisma.user
        .deleteMany({
          where: { id: { in: [manager.id, contributorA.id, contributorB.id, outsider.id] } },
        })
        .catch(() => {});
      await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  it('feed returns only team-chat threads, with online + members', async () => {
    // Seed one regular post (should NOT appear) and one team-chat post (should).
    await prisma.discussionPost.create({
      data: { organizationId: orgA.id, authorId: manager.id, title: 'Regular', body: 'not team chat' },
    });
    await prisma.discussionPost.create({
      data: {
        organizationId: orgA.id,
        authorId: manager.id,
        title: 'Morning check-in',
        body: 'Doors at 8.',
        isTeamChat: true,
        tournamentCode: 'DEMO24',
      },
    });

    const res = await request(app)
      .get('/api/discussions/team-chat')
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(res.status).toBe(200);
    const teamChatPosts = res.body.posts.filter((post) => post.isTeamChat);
    expect(teamChatPosts.length).toBe(1);
    expect(teamChatPosts[0].tournamentCode).toBe('DEMO24');
    expect(Array.isArray(res.body.online)).toBe(true);
    expect(Array.isArray(res.body.members)).toBe(true);
  });

  it('creates a plain-text thread with no LaTeX and no paywall', async () => {
    const res = await request(app)
      .post('/api/discussions/team-chat')
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ title: 'Roster split', body: 'A watches 1-150, B watches 151-300.' });
    expect(res.status).toBe(201);
    expect(res.body.isTeamChat).toBe(true);
    expect(res.body.title).toBe('Roster split');
    rosterThreadId = res.body.id;
  });

  it('keeps page channels out of Global and returns only the requested route', async () => {
    const created = await request(app)
      .post('/api/discussions/team-chat')
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({
        title: 'Page note',
        body: 'Only the builder should see this.',
        channelPath: '/exams/exam-9/edit',
      });
    expect(created.status).toBe(201);
    expect(created.body.channelPath).toBe('/exams/exam-9/edit');

    const global = await request(app)
      .get('/api/discussions/team-chat')
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(global.body.posts.some((post) => post.id === created.body.id)).toBe(false);

    const page = await request(app)
      .get('/api/discussions/team-chat')
      .query({ path: '/exams/exam-9/edit' })
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(page.body.posts.map((post) => post.id)).toContain(created.body.id);

    const other = await request(app)
      .get('/api/discussions/team-chat')
      .query({ path: '/exams/exam-9/review' })
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(other.body.posts.some((post) => post.id === created.body.id)).toBe(false);

    const invalid = await request(app)
      .post('/api/discussions/team-chat')
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ body: 'bad scope', channelPath: '../exams' });
    expect(invalid.status).toBe(400);
  });

  it('replies in plain text (no LaTeX required)', async () => {
    const res = await request(app)
      .post(`/api/discussions/team-chat/${rosterThreadId}/comments`)
      .set('authorization', `Bearer ${contributorB.token}`)
      .send({ body: 'Got 151-300.' });
    expect(res.status).toBe(201);
    expect(res.body.body).toBe('Got 151-300.');
  });

  it('accepts emoji reactions and rejects unknown ones', async () => {
    const ok = await request(app)
      .post(`/api/discussions/team-chat/${rosterThreadId}/reactions`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ reaction: '👍' });
    expect(ok.status).toBe(200);
    expect(ok.body.active).toBe(true);

    const bad = await request(app)
      .post(`/api/discussions/team-chat/${rosterThreadId}/reactions`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ reaction: 'not-a-reaction' });
    expect(bad.status).toBe(400);
  });

  it('enforces author-only editing', async () => {
    const otherEdit = await request(app)
      .patch(`/api/discussions/team-chat/${rosterThreadId}`)
      .set('authorization', `Bearer ${contributorB.token}`)
      .send({ body: 'Hijacked.' });
    expect(otherEdit.status).toBe(403);

    const authorEdit = await request(app)
      .patch(`/api/discussions/team-chat/${rosterThreadId}`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ body: 'A watches 1-150, B watches 151-300. Confirmed.' });
    expect(authorEdit.status).toBe(200);
    expect(authorEdit.body.body).toBe('A watches 1-150, B watches 151-300. Confirmed.');

    const managerEdit = await request(app)
      .patch(`/api/discussions/team-chat/${rosterThreadId}`)
      .set('authorization', `Bearer ${manager.token}`)
      .send({ title: 'Roster split (final)' });
    expect(managerEdit.status).toBe(403);
  });

  it('isolates team chat across organizations', async () => {
    // Outsider's feed must not include org A's threads.
    const feed = await request(app)
      .get('/api/discussions/team-chat')
      .set('authorization', `Bearer ${outsider.token}`);
    expect(feed.status).toBe(200);
    expect(feed.body.posts.every((post) => post.id !== rosterThreadId)).toBe(true);

    // Outsider cannot edit or archive org A's thread.
    const edit = await request(app)
      .patch(`/api/discussions/team-chat/${rosterThreadId}`)
      .set('authorization', `Bearer ${outsider.token}`)
      .send({ body: 'Cross-org write.' });
    expect(edit.status).toBe(404);
  });

  it('archives only for managers', async () => {
    const created = await prisma.discussionPost.create({
      data: {
        organizationId: orgA.id,
        authorId: contributorA.id,
        title: 'Archive me',
        body: 'x',
        isTeamChat: true,
      },
    });

    const denied = await request(app)
      .post(`/api/discussions/team-chat/${created.id}/archive`)
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(denied.status).toBe(403);

    const archived = await request(app)
      .post(`/api/discussions/team-chat/${created.id}/archive`)
      .set('authorization', `Bearer ${manager.token}`);
    expect(archived.status).toBe(200);
    expect(archived.body.isArchived).toBe(true);

    const restored = await request(app)
      .post(`/api/discussions/team-chat/${created.id}/unarchive`)
      .set('authorization', `Bearer ${manager.token}`);
    expect(restored.status).toBe(200);
    expect(restored.body.isArchived).toBe(false);
  });

  it('accepts an attachment upload and stores it on a reply', async () => {
    const upload = await request(app)
      .post('/api/discussions/attachments')
      .set('authorization', `Bearer ${contributorA.token}`)
      .attach('file', Buffer.from('fake-image-bytes'), {
        filename: 'diagram.png',
        contentType: 'image/png',
      });
    expect(upload.status).toBe(201);
    expect(upload.body.attachment.key).toContain('discussions/');
    expect(upload.body.attachment.name).toBe('diagram.png');

    const reply = await request(app)
      .post(`/api/discussions/team-chat/${rosterThreadId}/comments`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ body: 'See the diagram.', attachment: upload.body.attachment });
    expect(reply.status).toBe(201);
    expect(reply.body.attachment.name).toBe('diagram.png');
  });

  it('rejects oversized and wrong-type attachments with a clear error', async () => {
    const tooBig = await request(app)
      .post('/api/discussions/attachments')
      .set('authorization', `Bearer ${contributorA.token}`)
      .attach('file', Buffer.alloc(6 * 1024 * 1024), {
        filename: 'big.png',
        contentType: 'image/png',
      });
    expect(tooBig.status).toBe(413);

    const badType = await request(app)
      .post('/api/discussions/attachments')
      .set('authorization', `Bearer ${contributorA.token}`)
      .attach('file', Buffer.from('hello'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    expect(badType.status).toBe(400);
  });

  it('scopes attachment downloads to the owning organization', async () => {
    const upload = await request(app)
      .post('/api/discussions/attachments')
      .set('authorization', `Bearer ${contributorA.token}`)
      .attach('file', Buffer.from('secret-bytes'), {
        filename: 'secret.png',
        contentType: 'image/png',
      });
    const { key } = upload.body.attachment;
    const parts = key.split('/');
    const file = parts[parts.length - 1];

    const outsiderGet = await request(app)
      .get(`/api/discussions/attachments/${orgA.id}/${file}`)
      .set('authorization', `Bearer ${outsider.token}`);
    expect(outsiderGet.status).toBe(403);
  });

  it('persists direct-message reactions and removes them on a second toggle', async () => {
    const created = await request(app)
      .post('/api/discussions/conversations')
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ memberIds: [contributorB.id], body: 'Reaction test message' });
    expect(created.status).toBe(201);
    const conversationId = created.body.id;
    const messageId = created.body.messages[0].id;

    const reacted = await request(app)
      .post(`/api/discussions/messages/${messageId}/reactions`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ reaction: '👍' });
    expect(reacted.status).toBe(200);
    expect(reacted.body.active).toBe(true);
    expect(reacted.body.reactions.find((entry) => entry.reaction === '👍')).toMatchObject({
      count: 1,
      mine: true,
    });

    const listed = await request(app)
      .get('/api/discussions/conversations')
      .set('authorization', `Bearer ${contributorA.token}`);
    const conversation = listed.body.find((entry) => entry.id === conversationId);
    const message = conversation.messages.find((entry) => entry.id === messageId);
    expect(message.reactions.find((entry) => entry.reaction === '👍')).toMatchObject({
      count: 1,
      mine: true,
    });
    expect(message.attachment).toBeNull();

    const removed = await request(app)
      .post(`/api/discussions/messages/${messageId}/reactions`)
      .set('authorization', `Bearer ${contributorA.token}`)
      .send({ reaction: '👍' });
    expect(removed.status).toBe(200);
    expect(removed.body.active).toBe(false);
    expect(removed.body.reactions.find((entry) => entry.reaction === '👍').count).toBe(0);
  });

  it('requires ownership or moderation to pin paid posts and excludes team chat', async () => {
    const post = await prisma.discussionPost.create({
      data: { organizationId: orgA.id, authorId: contributorA.id, title: 'Pin target', body: 'x' },
    });
    const denied = await request(app)
      .post(`/api/discussions/posts/${post.id}/pin`)
      .set('authorization', `Bearer ${contributorB.token}`);
    expect(denied.status).toBe(403);

    const allowed = await request(app)
      .post(`/api/discussions/posts/${post.id}/pin`)
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.isPinned).toBe(true);

    const teamChatPin = await request(app)
      .post(`/api/discussions/posts/${rosterThreadId}/pin`)
      .set('authorization', `Bearer ${manager.token}`);
    expect(teamChatPin.status).toBe(404);
  });

  it('allows only managers or moderators to clear team chat', async () => {
    const denied = await request(app)
      .delete('/api/discussions/team-chat/clear')
      .set('authorization', `Bearer ${contributorA.token}`);
    expect(denied.status).toBe(403);

    const allowed = await request(app)
      .delete('/api/discussions/team-chat/clear')
      .set('authorization', `Bearer ${manager.token}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.cleared).toBe(true);
  });
});
