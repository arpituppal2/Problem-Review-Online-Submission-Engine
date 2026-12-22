import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import {
  DEFAULT_DISCUSSION_ARCHIVE_DAYS,
  discussionArchiveCutoff,
  discussionExcerpt,
  discussionThreadUrl,
  getDiscussionArchiveDays,
  normalizeDiscussionArchiveDays,
} from '../lib/discussionSettings.js';
import {
  buildThreadCreatedNotification,
  buildThreadReopenedNotification,
} from '../routes/discussions/discordThreads.js';

const proxy = (method, path, token, body = null) => {
  const req = request(app);
  const chain = req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`);
  return body ? chain.send(body) : chain;
};

describe('discussion archive settings', () => {
  it('defaults to 7 days and accepts only 3, 7, or 14', () => {
    expect(DEFAULT_DISCUSSION_ARCHIVE_DAYS).toBe(7);
    expect(normalizeDiscussionArchiveDays(undefined)).toBe(7);
    expect(normalizeDiscussionArchiveDays(3)).toBe(3);
    expect(normalizeDiscussionArchiveDays('14')).toBe(14);
    expect(normalizeDiscussionArchiveDays(5)).toBe(7);
    expect(getDiscussionArchiveDays({})).toBe(7);
    expect(getDiscussionArchiveDays({ discussions: { archiveAfterDays: 14 } })).toBe(14);
    expect(getDiscussionArchiveDays({ discussions: { archiveAfterDays: 2 } })).toBe(7);
  });

  it('computes the inactivity cutoff from the configured window', () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0);
    expect(discussionArchiveCutoff(7, now).getTime()).toBe(now - 7 * 24 * 60 * 60 * 1000);
    expect(discussionArchiveCutoff(3, now).getTime()).toBe(now - 3 * 24 * 60 * 60 * 1000);
    expect(discussionArchiveCutoff(14, now).getTime()).toBe(now - 14 * 24 * 60 * 60 * 1000);
  });
});

describe('discussion Discord notifications', () => {
  it('builds a high-signal new-thread embed with a two-line excerpt and PROSE URL', () => {
    const notification = buildThreadCreatedNotification({
      title: 'Wording check on CP-0004',
      body: 'First line of the proposal.\nSecond line with the decision.\nThird line should not appear.',
      tags: ['Geometry', 'Wording'],
      authorName: 'Maya Lin',
      problemCodes: ['CP-0004'],
      postId: 'post-1',
      baseUrl: 'https://prose.example/',
    });

    expect(notification.event).toBe('newDiscussionThread');
    expect(notification.title).toBe('New thread: Wording check on CP-0004');
    expect(notification.description).toBe('First line of the proposal. Second line with the decision.');
    expect(notification.fields).toEqual([
      { name: 'Author', value: 'Maya Lin', inline: true },
      { name: 'Tags', value: '#Geometry #Wording', inline: true },
      { name: 'Linked Problem', value: 'CP-0004', inline: true },
    ]);
    expect(notification.url).toBe('https://prose.example/discussions?thread=post-1');
    expect(notification.author).toEqual({ name: 'Maya Lin' });
    expect(discussionExcerpt('a\nb\nc')).toBe('a b');
    expect(discussionExcerpt('x'.repeat(400)).length).toBe(280);
    expect(discussionThreadUrl('post 2', 'https://prose.example/')).toBe(
      'https://prose.example/discussions?thread=post%202'
    );
  });

  it('builds a reopened-thread embed that names the actor and whether a reply reopened it', () => {
    const replyOpen = buildThreadReopenedNotification({
      title: 'LaTeX conventions',
      tags: ['Notation'],
      problemCodes: [],
      actorName: 'Arpit Uppal',
      postId: 'post-7',
      viaReply: true,
      baseUrl: 'https://prose.example',
    });
    expect(replyOpen.event).toBe('discussionReopened');
    expect(replyOpen.title).toBe('Thread reopened: LaTeX conventions');
    expect(replyOpen.description).toBe('Arpit Uppal reopened this archived thread with a new reply.');
    expect(replyOpen.url).toBe('https://prose.example/discussions?thread=post-7');

    const manualOpen = buildThreadReopenedNotification({
      title: 'LaTeX conventions',
      actorName: 'Arpit Uppal',
      postId: 'post-7',
      baseUrl: 'https://prose.example',
    });
    expect(manualOpen.description).toBe('Arpit Uppal reopened this archived thread.');
  });
});

describe('demo archive, reopen, and webhook lifecycle', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a 7-day archive window and seeds an archived feed', async () => {
    const summary = await proxy('get', '/discussions/summary', token);
    expect(summary.status).toBe(200);
    expect(summary.body.archiveAfterDays).toBe(7);

    const active = await proxy('get', '/discussions/posts', token);
    expect(active.status).toBe(200);
    expect(active.body.some((post) => post.isArchived)).toBe(false);

    const archived = await proxy('get', '/discussions/posts?archive=true', token);
    expect(archived.status).toBe(200);
    expect(archived.body.length).toBeGreaterThanOrEqual(2);
    expect(archived.body.every((post) => post.isArchived)).toBe(true);
    expect(archived.body.some((post) => post.id === 'disc-post-4')).toBe(true);
  });

  it('persists the workspace archive window and rejects unsupported values', async () => {
    const patched = await proxy('patch', '/organizations/demo-workspace/settings', token, {
      settings: { discussions: { archiveAfterDays: 14 } },
    });
    expect(patched.status).toBe(200);
    const after14 = await proxy('get', '/discussions/summary', token);
    expect(after14.body.archiveAfterDays).toBe(14);

    await proxy('patch', '/organizations/demo-workspace/settings', token, {
      settings: { discussions: { archiveAfterDays: 2 } },
    });
    const afterInvalid = await proxy('get', '/discussions/summary', token);
    expect(afterInvalid.body.archiveAfterDays).toBe(7);
  });

  it('reopens an archived thread on reply, accepts a post-id parent as top-level, and fires the reopen webhook once', async () => {
    const webhookUrl = 'https://discord.com/api/webhooks/123/abc';
    await proxy('patch', '/organizations/demo-workspace/settings', token, {
      settings: {
        discord: {
          enabled: true,
          webhookUrl,
          events: { newDiscussionThread: true, discussionReopened: true },
        },
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', fetchMock);

    const archivedBefore = await proxy('get', '/discussions/posts?archive=true', token);
    const target = archivedBefore.body.find((post) => post.id === 'disc-post-4');
    expect(target).toBeTruthy();

    const reply = await proxy('post', '/discussions/posts/disc-post-4/comments', token, {
      body: 'Reopening this for the new wording proposal.',
      parentId: 'disc-post-4',
    });
    expect(reply.status).toBe(200);
    expect(reply.body.reopened).toBe(true);
    expect(reply.body.parentId).toBeNull();
    expect(reply.body.body).toBe('Reopening this for the new wording proposal.');

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [calledUrl, options] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(webhookUrl);
    const payload = JSON.parse(options.body);
    expect(payload.embeds[0].title).toContain('Thread reopened:');
    expect(payload.embeds[0].description).toContain('with a new reply');
    expect(payload.embeds[0].url).toContain('/discussions?thread=disc-post-4');

    const active = await proxy('get', '/discussions/posts', token);
    expect(active.body.some((post) => post.id === 'disc-post-4')).toBe(true);
    const archivedAfter = await proxy('get', '/discussions/posts?archive=true', token);
    expect(archivedAfter.body.some((post) => post.id === 'disc-post-4')).toBe(false);

    // A routine reply on the now-active thread must not ping Discord.
    fetchMock.mockClear();
    const activeReply = await proxy('post', '/discussions/posts/disc-post-4/comments', token, {
      body: 'Routine follow-up on an active thread.',
    });
    expect(activeReply.status).toBe(200);
    expect(activeReply.body.reopened).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fires the new-thread webhook with canonical problem code and direct link, then stays silent for replies', async () => {
    const webhookUrl = 'https://discord.com/api/webhooks/456/def';
    await proxy('patch', '/organizations/demo-workspace/settings', token, {
      settings: {
        discord: {
          enabled: true,
          webhookUrl,
          events: { newDiscussionThread: true, discussionReopened: true },
        },
      },
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', fetchMock);

    const created = await proxy('post', '/discussions/posts', token, {
      title: 'Check @[I-0039] wording',
      body: 'Line one.\nLine two.\nLine three.',
      tags: ['Wording', 'Geometry'],
      boardSlug: 'pw-general',
    });
    expect(created.status).toBe(200);
    expect(created.body.id).toBeTruthy();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const embed = payload.embeds[0];
    expect(embed.title).toBe('New thread: Check CP-0004 wording');
    expect(embed.description).toBe('Line one. Line two.');
    expect(embed.url).toContain(`/discussions?thread=${created.body.id}`);
    expect(embed.fields).toEqual(
      expect.arrayContaining([
        { name: 'Author', value: 'Jordan Lee', inline: true },
        { name: 'Tags', value: '#Wording #Geometry', inline: true },
        { name: 'Linked Problem', value: 'CP-0004', inline: true },
      ])
    );

    fetchMock.mockClear();
    const reply = await proxy('post', `/discussions/posts/${created.body.id}/comments`, token, {
      body: 'A normal reply.',
    });
    expect(reply.status).toBe(200);
    expect(reply.body.reopened).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
