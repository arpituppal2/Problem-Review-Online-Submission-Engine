// Live PostgreSQL route contract for Discussions threads. The Prisma stand-in
// keeps the exact route code, encryption helpers, permissions, archive cutoff
// and Discord dispatcher in the loop without requiring a database or network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readDiscordGoToken } from '../lib/discordLinks.js';

const state = vi.hoisted(() => ({
  org: {
    id: 'org-1',
    name: 'Round Lab',
    settings: {
      discussions: { archiveAfterDays: 7 },
      discord: {
        enabled: true,
        webhookUrl: 'https://discord.com/api/webhooks/1/token',
        events: { newDiscussionThread: true, discussionReopened: true },
      },
    },
  },
  users: {},
  members: [],
  boards: [],
  posts: [],
  comments: [],
  votes: [],
  mentions: [],
  reactions: [],
  notifications: [],
  seq: 0,
}));

const nextId = (prefix) => {
  state.seq += 1;
  return `${prefix}-${state.seq}`;
};

const matchesWhere = (row, where = {}) =>
  Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((clause) => matchesWhere(row, clause));
    if (key === 'AND') return value.every((clause) => matchesWhere(row, clause));
    if (value instanceof Date) return row[key] instanceof Date && row[key].getTime() === value.getTime();
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if ('lt' in value) return row[key] < value.lt;
      if ('gt' in value) return row[key] > value.gt;
      if ('in' in value) return value.in.includes(row[key]);
      if ('has' in value) return Array.isArray(row[key]) && row[key].includes(value.has);
      if ('hasSome' in value)
        return Array.isArray(row[key]) && row[key].some((entry) => value.hasSome.includes(entry));
      if (key === 'post') return false;
      return false;
    }
    return row[key] === value;
  });

const withCommentInclude = (row, include = {}) => {
  const out = { ...row };
  if (include.author) out.author = state.users[row.authorId] || null;
  if (include.votes) out.votes = state.votes.filter((vote) => vote.commentId === row.id);
  if (include.reactions) out.reactions = state.reactions.filter((item) => item.commentId === row.id);
  return out;
};

const withPostInclude = (row, include = {}) => {
  const out = { ...row };
  if (include.board) out.board = state.boards.find((board) => board.id === row.boardId) || null;
  if (include.author) out.author = state.users[row.authorId] || null;
  if (include.votes) out.votes = state.votes.filter((vote) => vote.postId === row.id);
  if (include.reactions) out.reactions = state.reactions.filter((item) => item.postId === row.id);
  if (include.mentions) {
    out.mentions = state.mentions
      .filter((mention) => mention.postId === row.id)
      .map((mention) => ({
        ...mention,
        problem: mention.problemId
          ? { id: mention.problemId, displayId: mention.problemDisplayId || mention.problemId }
          : null,
        exam: null,
      }));
  }
  if (include.comments) {
    out.comments = state.comments
      .filter((comment) => comment.postId === row.id)
      .map((comment) => withCommentInclude(comment, include.comments.include));
  }
  return out;
};

const db = {
  organization: {
    findUnique: vi.fn(async ({ where }) => (where.id === state.org.id ? { ...state.org } : null)),
  },
  problem: {
    findMany: vi.fn(async ({ where = {} } = {}) =>
      where.organizationId === state.org.id
        ? [{ id: 'prob-1', displayId: 'DR-0001', organizationId: state.org.id }]
        : []
    ),
  },
  exam: { findMany: vi.fn(async () => []) },
  organizationMembership: {
    findMany: vi.fn(async ({ where } = {}) =>
      where?.organizationId === state.org.id
        ? state.members.filter((member) => member.status === 'approved')
        : []
    ),
  },
  user: {
    findUnique: vi.fn(async ({ where }) => state.users[where.id] || null),
  },
  discussionBoard: {
    upsert: vi.fn(async ({ where, create, update }) => {
      const key = where.organizationId_slug;
      let board = state.boards.find(
        (entry) => entry.organizationId === key.organizationId && entry.slug === key.slug
      );
      if (board) {
        Object.assign(board, update);
      } else {
        board = {
          id: nextId('board'),
          organizationId: key.organizationId,
          archivedAt: null,
          kind: 'text',
          ...create,
        };
        state.boards.push(board);
      }
      return { ...board };
    }),
    findMany: vi.fn(async ({ where = {} } = {}) => {
      let rows = state.boards.filter((board) => matchesWhere(board, where));
      if (where.slug?.in) rows = state.boards.filter((board) => where.slug.in.includes(board.slug));
      return rows.map((board) => ({ ...board, _count: { posts: 0 } }));
    }),
    updateMany: vi.fn(async () => ({ count: 0 })),
  },
  discussionPost: {
    create: vi.fn(async ({ data }) => {
      const now = new Date();
      const row = {
        id: nextId('post'),
        isDeleted: false,
        isArchived: false,
        isPinned: false,
        isTeamChat: false,
        tags: [],
        mentionTokens: [],
        archivedAt: null,
        archivedById: null,
        createdAt: now,
        updatedAt: now,
        lastActivityAt: now,
        ...data,
      };
      state.posts.push(row);
      return { ...row };
    }),
    findUnique: vi.fn(async ({ where, include }) => {
      const row = state.posts.find((post) => post.id === where.id);
      return row ? withPostInclude(row, include) : null;
    }),
    findFirst: vi.fn(async ({ where, include }) => {
      const row = state.posts.find((post) => matchesWhere(post, where));
      return row ? withPostInclude(row, include) : null;
    }),
    findMany: vi.fn(async ({ where = {}, include } = {}) => {
      const rows = state.posts.filter((post) => matchesWhere(post, where));
      rows.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
      return rows.map((post) => withPostInclude(post, include));
    }),
    update: vi.fn(async ({ where, data, include }) => {
      const row = state.posts.find((post) => post.id === where.id);
      if (!row) throw new Error('Post not found');
      Object.assign(row, data, { updatedAt: new Date() });
      return withPostInclude(row, include);
    }),
    updateMany: vi.fn(async ({ where, data }) => {
      let count = 0;
      for (const row of state.posts) {
        if (matchesWhere(row, where)) {
          Object.assign(row, typeof data === 'function' ? data(row) : data);
          count += 1;
        }
      }
      return { count };
    }),
  },
  discussionComment: {
    create: vi.fn(async ({ data, include }) => {
      const now = new Date();
      const row = {
        id: nextId('comment'),
        parentId: null,
        isDeleted: false,
        isPinned: false,
        createdAt: now,
        updatedAt: now,
        ...data,
      };
      state.comments.push(row);
      return withCommentInclude(row, include);
    }),
    findFirst: vi.fn(async ({ where }) => state.comments.find((row) => matchesWhere(row, where)) || null),
    findUnique: vi.fn(async ({ where, include }) => {
      const row = state.comments.find((comment) => comment.id === where.id);
      return row ? withCommentInclude(row, include) : null;
    }),
  },
  discussionVote: {
    create: vi.fn(async ({ data }) => {
      if (data.postId && state.votes.some((vote) => vote.postId === data.postId && vote.userId === data.userId)) {
        return null;
      }
      const row = { id: nextId('vote'), createdAt: new Date(), ...data };
      state.votes.push(row);
      return row;
    }),
  },
  discussionMention: {
    createMany: vi.fn(async ({ data }) => {
      for (const mention of data) {
        state.mentions.push({
          id: nextId('mention'),
          ...mention,
          problemDisplayId: mention.problemId === 'prob-1' ? 'DR-0001' : null,
        });
      }
      return { count: data.length };
    }),
  },
  notification: {
    createMany: vi.fn(async ({ data }) => {
      state.notifications.push(...data);
      return { count: data.length };
    }),
  },
};

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));

const { default: discussionRoutes } = await import('../routes/discussions.js');

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.userId = state.users['user-1'].id;
  req.activeOrganization = state.org;
  req.activeMembership = state.members.find((member) => member.userId === 'user-1');
  next();
});
app.use('/api/discussions', discussionRoutes);

const basePost = (overrides = {}) => ({
  id: nextId('post'),
  organizationId: state.org.id,
  boardId: null,
  authorId: 'user-1',
  title: 'Seeded thread',
  body: 'Seeded body',
  tags: [],
  mentionTokens: [],
  isDeleted: false,
  isArchived: false,
  isPinned: false,
  isTeamChat: false,
  archivedAt: null,
  archivedById: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  lastActivityAt: new Date(),
  ...overrides,
});

describe('live discussion thread routes', () => {
  let fetchMock;
  let infoSpy;

  beforeEach(() => {
    state.org.settings = {
      discussions: { archiveAfterDays: 7 },
      discord: {
        enabled: true,
        webhookUrl: 'https://discord.com/api/webhooks/1/token',
        events: { newDiscussionThread: true, discussionReopened: true },
      },
    };
    state.users = {
      'user-1': {
        id: 'user-1',
        firstName: 'Maya',
        lastName: 'Lin',
        email: 'maya@example.test',
        initials: 'ML',
      },
      'user-2': {
        id: 'user-2',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.test',
        initials: 'AL',
      },
    };
    state.members = [
      {
        id: 'mem-1',
        userId: 'user-1',
        organizationId: state.org.id,
        role: 'owner',
        status: 'approved',
        user: state.users['user-1'],
      },
      {
        id: 'mem-2',
        userId: 'user-2',
        organizationId: state.org.id,
        role: 'member',
        status: 'approved',
        user: state.users['user-2'],
      },
    ];
    state.boards = [];
    state.posts = [];
    state.comments = [];
    state.votes = [];
    state.mentions = [];
    state.reactions = [];
    state.notifications = [];
    state.seq = 0;
    fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', fetchMock);
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    infoSpy?.mockRestore();
  });

  it('creates a thread with mentions and fires one Discord new-thread embed, silent on replies', async () => {
    const created = await request(app).post('/api/discussions/posts').send({
      title: 'Check @[DR-0001] wording',
      body: 'Line one.\nLine two.\nLine three.',
      tags: ['Wording', 'Geometry'],
      boardSlug: 'pw-general',
    });

    expect(created.status).toBe(201);
    expect(created.body.id).toBeTruthy();
    expect(created.body.title).toBe('Check @[DR-0001] wording');
    expect(created.body.body).toBe('Line one.\nLine two.\nLine three.');
    expect(created.body.tags).toEqual(['Wording', 'Geometry']);
    expect(created.body.mentions[0]).toMatchObject({
      token: 'DR-0001',
      label: 'DR-0001',
      kind: 'problem',
      problem: { id: 'prob-1', displayId: 'DR-0001' },
    });
    expect(state.boards.map((board) => board.slug)).toEqual(
      expect.arrayContaining(['pw-general', 'general'])
    );
    expect(state.posts[0].isArchived).toBe(false);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://discord.com/api/webhooks/1/token');
    const payload = JSON.parse(options.body);
    expect(payload.embeds[0].title).toBe('New thread: Check DR-0001 wording');
    expect(payload.embeds[0].description).toBe('Line one. Line two.');
    expect(payload.embeds[0].fields).toEqual([
      { name: 'Author', value: 'Maya Lin', inline: true },
      { name: 'Tags', value: '#Wording #Geometry', inline: true },
      { name: 'Linked Problem', value: 'DR-0001', inline: true },
    ]);
    expect(payload.embeds[0].url).toContain('/discord/go?token=');
    expect(
      readDiscordGoToken(new URL(payload.embeds[0].url).searchParams.get('token'))
    ).toMatchObject({ org: 'org-1', path: `/discussions?thread=${created.body.id}` });
    expect(payload.components[0].components[0]).toMatchObject({ style: 5, label: 'Go' });

    fetchMock.mockClear();
    const reply = await request(app)
      .post(`/api/discussions/posts/${created.body.id}/comments`)
      .send({ body: 'Routine reply on an active thread.' });

    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      postId: created.body.id,
      parentId: null,
      body: 'Routine reply on an active thread.',
      reopened: false,
      author: { id: 'user-1' },
    });
    expect(state.comments).toHaveLength(1);
    expect(state.votes.some((vote) => vote.postId === created.body.id && vote.value === 1)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('auto-archives inactive threads, reopens on reply, and fires one reopened webhook', async () => {
    const stale = basePost({
      title: 'Stale wording thread',
      body: 'Earlier discussion.',
      lastActivityAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    });
    state.posts.push(stale);
    state.mentions.push({
      id: 'mention-1',
      postId: stale.id,
      token: 'DR-0001',
      label: 'DR-0001',
      kind: 'problem',
      problemId: 'prob-1',
      problemDisplayId: 'DR-0001',
    });

    const activeFeed = await request(app).get('/api/discussions/posts');
    expect(activeFeed.status).toBe(200);
    expect(activeFeed.body).toEqual([]);
    expect(stale.isArchived).toBe(true);
    expect(stale.archivedAt).toBeInstanceOf(Date);

    const archivedFeed = await request(app).get('/api/discussions/posts?archive=true');
    expect(archivedFeed.status).toBe(200);
    expect(archivedFeed.body.map((post) => post.id)).toEqual([stale.id]);
    expect(archivedFeed.body[0].isArchived).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const reply = await request(app)
      .post(`/api/discussions/posts/${stale.id}/comments`)
      .send({ body: 'Reopening this for the new wording proposal.' });

    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      postId: stale.id,
      body: 'Reopening this for the new wording proposal.',
      reopened: true,
      author: { id: 'user-1' },
    });
    expect(stale.isArchived).toBe(false);
    expect(stale.archivedAt).toBeNull();
    expect(stale.lastActivityAt.getTime()).toBeGreaterThan(Date.now() - 5000);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.embeds[0].title).toBe('Thread reopened: Stale wording thread');
    expect(payload.embeds[0].description).toBe(
      'Maya Lin reopened this archived thread with a new reply.'
    );
    expect(payload.embeds[0].fields.find((field) => field.name === 'Linked Problem').value).toBe(
      'DR-0001'
    );
    expect(payload.embeds[0].url).toContain('/discord/go?token=');
    expect(
      readDiscordGoToken(new URL(payload.embeds[0].url).searchParams.get('token'))
    ).toMatchObject({ org: 'org-1', path: `/discussions?thread=${stale.id}` });

    fetchMock.mockClear();
    const second = await request(app)
      .post(`/api/discussions/posts/${stale.id}/comments`)
      .send({ body: 'Routine follow-up on the now-active thread.' });
    expect(second.status).toBe(201);
    expect(second.body.reopened).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('archives and unarchives through admin routes, firing a manual reopen embed', async () => {
    const post = basePost({ title: 'Manual lifecycle thread' });
    state.posts.push(post);

    state.members[0].role = 'member';
    const denied = await request(app).post(`/api/discussions/posts/${post.id}/archive`).send({});
    expect(denied.status).toBe(403);
    expect(denied.body.error?.code || denied.body.code).toBe('ADMIN_ACCESS_REQUIRED');
    state.members[0].role = 'owner';

    const archived = await request(app).post(`/api/discussions/posts/${post.id}/archive`).send({});
    expect(archived.status).toBe(200);
    expect(archived.body.isArchived).toBe(true);
    expect(post.isArchived).toBe(true);

    const unarchived = await request(app).post(`/api/discussions/posts/${post.id}/unarchive`).send({});
    expect(unarchived.status).toBe(200);
    expect(unarchived.body.isArchived).toBe(false);
    expect(post.isArchived).toBe(false);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.embeds[0].title).toBe('Thread reopened: Manual lifecycle thread');
    expect(payload.embeds[0].description).toBe('Maya Lin reopened this archived thread.');
    expect(payload.embeds[0].url).toContain('/discord/go?token=');
    expect(
      readDiscordGoToken(new URL(payload.embeds[0].url).searchParams.get('token'))
    ).toMatchObject({ org: 'org-1', path: `/discussions?thread=${post.id}` });
  });

  it('respects disabled reopen webhook events while still reopening the thread', async () => {
    state.org.settings.discord.events.discussionReopened = false;
    const archived = basePost({
      title: 'Archived with notifications off',
      isArchived: true,
      archivedAt: new Date(),
      archivedById: 'user-1',
    });
    state.posts.push(archived);

    const reply = await request(app)
      .post(`/api/discussions/posts/${archived.id}/comments`)
      .send({ body: 'Reopen quietly.' });

    expect(reply.status).toBe(201);
    expect(reply.body.reopened).toBe(true);
    expect(archived.isArchived).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(
      '[discord] notification',
      expect.objectContaining({
        event: 'discussionReopened',
        outcome: 'skipped',
        reason: 'event_disabled',
      })
    );
  });
});
