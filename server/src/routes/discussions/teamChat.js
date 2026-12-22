import express from 'express';
import { sendError, prisma, privilegedDb, canAdministerContent, canModerateDiscussions, readEncrypted, secureValue, serializeComment, serializePost, serializeMember , toggleReaction } from './shared.js';

const router = express.Router();

/* ── Team chat: a compact, free extension of Discussions. ───────────────
 * These routes reuse the same tables + serializers as the paid surface but
 * are exempt from requirePaid and do NOT require LaTeX (team chat is plain
 * text). Every query stays organizationId-scoped, so one workspace never
 * reads another workspace's threads. */

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
// Typing indicator window: a keystroke ping keeps the user listed as typing
// for this long, so the client needs no explicit "stopped" signal.
const TYPING_WINDOW_MS = 6000;
const livePresenceStore = new Map();

// A page channel is keyed by the client route, never by a display title. NULL
// means the workspace-wide room; page paths must be ordinary absolute paths.
const parseChannelPath = (value) => {
  if (value === undefined || value === null || value === '') {
    return { ok: true, channelPath: null };
  }
  const raw = String(value).trim();
  if (!raw.startsWith('/') || raw.length > 255 || raw.includes('..')) {
    return { ok: false };
  }
  return { ok: true, channelPath: raw };
};

const teamChatMemberSelect = {
  id: true,
  role: true,
  status: true,
  user: {
    select: {
      id: true,
      firstName: true,
      firstNameCiphertext: true,
      lastName: true,
      lastNameCiphertext: true,
      email: true,
      emailCiphertext: true,
      initials: true,
      lastActiveAt: true,
    },
  },
};

const serializeTeamChatMember = (membership, userId, viewerCanAdmin) => {
  const memberUserId = membership.user?.id || membership.userId;
  const presence = livePresenceStore.get(memberUserId);
  const isRecentlyActive = presence && Date.now() - presence.lastSeen < ONLINE_WINDOW_MS;
  const isDbActive =
    !!membership.user.lastActiveAt &&
    Date.now() - new Date(membership.user.lastActiveAt).getTime() < ONLINE_WINDOW_MS;

  return {
    ...serializeMember(membership, userId, viewerCanAdmin),
    online: Boolean(isRecentlyActive || isDbActive),
    currentPath: isRecentlyActive ? presence.path : null,
    currentTitle: isRecentlyActive ? presence.title : null,
    lastActiveAt: isRecentlyActive ? new Date(presence.lastSeen).toISOString() : membership.user.lastActiveAt,
  };
};

const teamChatPostInclude = {
  author: true,
  reactions: true,
  comments: {
    include: {
      author: true,
      reactions: true,
    },
    orderBy: { createdAt: 'asc' },
  },
};

const findTeamChatPost = async (req, res, include = teamChatPostInclude) => {
  const post = await prisma.discussionPost.findFirst({
    where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: true },
    ...(include ? { include } : {}),
  });
  if (!post) sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
  return post;
};

const isPostEditable = (post, req) =>
  post.authorId === req.userId || canAdministerContent(req.activeMembership, req.activeOrganization);
const isPostAuthor = (post, req) => post.authorId === req.userId;

// In-memory real-time SSE subscriber pool for zero-polling team chat
const teamChatSubscribers = new Map(); // orgId -> Set of res

const broadcastTeamChatEvent = (organizationId, payload) => {
  if (!organizationId) return;
  const subscribers = teamChatSubscribers.get(organizationId);
  if (!subscribers || subscribers.size === 0) return;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const clientRes of subscribers) {
    try {
      clientRes.write(data);
      if (typeof clientRes.flush === 'function') {
        clientRes.flush();
      }
    } catch {
      subscribers.delete(clientRes);
    }
  }
};

router.get('/team-chat/stream', (req, res) => {
  const organizationId = req.activeOrganization?.id;
  if (!organizationId) {
    return res.status(400).end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
  res.write(':connected\n\n');
  if (typeof res.flush === 'function') {
    res.flush();
  }

  if (!teamChatSubscribers.has(organizationId)) {
    teamChatSubscribers.set(organizationId, new Set());
  }
  const orgSubs = teamChatSubscribers.get(organizationId);
  orgSubs.add(res);

  // The stream no longer runs DB queries. Release the request-wide RLS
  // transaction now so an open SSE connection does not hold a connection or
  // transaction for its whole lifetime.
  if (typeof req.releaseRlsContext === 'function') {
    req.releaseRlsContext();
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(':keepalive\n\n');
      if (typeof res.flush === 'function') {
        res.flush();
      }
    } catch {
      clearInterval(heartbeat);
      orgSubs.delete(res);
    }
  }, 30000);

  req.on('close', () => {
    clearInterval(heartbeat);
    orgSubs.delete(res);
    if (orgSubs.size === 0) {
      teamChatSubscribers.delete(organizationId);
    }
  });
});

router.post('/presence', (req, res) => {
  try {
    const userId = req.userId;
    if (userId) {
      const path = String(req.body.path || '').slice(0, 255);
      const title = String(req.body.title || '').slice(0, 150);
      const prev = livePresenceStore.get(userId) || {};
      livePresenceStore.set(userId, {
        path,
        title,
        lastSeen: Date.now(),
        // Only a keystroke ping extends the typing window; the routine
        // 15s heartbeat carries no typing flag and leaves it to expire.
        typingUntil: req.body.typing === true ? Date.now() + TYPING_WINDOW_MS : prev.typingUntil || 0,
      });
      if (req.body.typing === true && req.activeOrganization?.id) {
        broadcastTeamChatEvent(req.activeOrganization.id, {
          type: 'typing',
          userId,
          name: req.body.name || 'Someone',
        });
      }
    }
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_PRESENCE', 'Failed to update presence.');
  }
});

router.get('/team-chat', async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const channel = parseChannelPath(req.query.path);
    if (!channel.ok) {
      return sendError(res, 400, 'INVALID_CHANNEL_PATH', 'Channel path must be an absolute route.');
    }
    // Ephemeral: only messages from the last 24 hours are served
    const ephemeralSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [posts, memberships] = await Promise.all([
      prisma.discussionPost.findMany({
        where: {
          organizationId,
          isTeamChat: true,
          channelPath: channel.channelPath,
          isArchived: false,
          isDeleted: false,
          createdAt: { gte: ephemeralSince },
        },
        include: teamChatPostInclude,
        orderBy: { lastActivityAt: 'desc' },
        take: 60,
      }),
      prisma.organizationMembership.findMany({
        where: { organizationId, status: 'approved' },
        select: teamChatMemberSelect,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const viewerCanAdmin = canAdministerContent(req.activeMembership, req.activeOrganization);
    const members = memberships.map((m) => serializeTeamChatMember(m, req.userId, viewerCanAdmin));
    // Typing indicator: approved members (other than the viewer) whose
    // keystroke ping is still inside the typing window.
    const now = Date.now();
    const typing = memberships
      .filter((m) => {
        const id = m.user?.id || m.userId;
        if (!id || String(id) === String(req.userId)) return false;
        const presence = livePresenceStore.get(id);
        return !!presence && presence.typingUntil > now;
      })
      .map((m) => ({
        userId: m.user?.id || m.userId,
        name:
          `${readEncrypted(m.user, 'firstName', 'firstNameCiphertext', m.user.firstName || '')} ${readEncrypted(m.user, 'lastName', 'lastNameCiphertext', m.user.lastName || '')}`.trim() ||
          'Someone',
      }));
    res.json({
      posts: posts.map((post) => serializePost(post, req.userId)),
      online: members.filter((m) => m.online),
      members,
      typing,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_TEAM_CHAT', 'Failed to load team chat.');
  }
});

router.post('/team-chat', async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const body = String(req.body.body || '')
      .trim()
      .slice(0, 8000);
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    const title = String(req.body.title || body.slice(0, 60) || (attachment?.name || 'Team message'))
      .trim()
      .slice(0, 200);
    if (!body && !attachment)
      return sendError(res, 400, 'MESSAGE_BODY_IS_REQUIRED', 'Message body is required.');
    const channel = parseChannelPath(req.body.channelPath);
    if (!channel.ok) {
      return sendError(res, 400, 'INVALID_CHANNEL_PATH', 'Channel path must be an absolute route.');
    }
    const secureTitle = secureValue(title);
    const secureBody = secureValue(body);
    const post = await prisma.discussionPost.create({
      data: {
        organizationId,
        boardId: null,
        authorId: req.userId,
        title: secureTitle.plaintext,
        titleCiphertext: secureTitle.ciphertext,
        body: secureBody.plaintext,
        bodyCiphertext: secureBody.ciphertext,
        attachment: attachment,
        tags: [],
        isTeamChat: true,
        channelPath: channel.channelPath,
        tournamentCode:
          String(req.body.tournamentCode || '')
            .trim()
            .slice(0, 64) || null,
      },
      include: { author: true },
    });
    const serialized = serializePost(post, req.userId);
    broadcastTeamChatEvent(organizationId, { type: 'new_message', post: serialized });
    res.status(201).json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CREATE_TEAM_CHAT', 'Failed to create the chat thread.');
  }
});

router.post('/team-chat/:id/comments', async (req, res) => {
  try {
    const post = await findTeamChatPost(req, res, false);
    if (!post) return;
    const body = String(req.body.body || '')
      .trim()
      .slice(0, 8000);
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    if (!body && !attachment)
      return sendError(res, 400, 'REPLY_BODY_IS_REQUIRED', 'Reply body is required.');
    const parentId = req.body.parentId || null;
    if (parentId) {
      const parent = await prisma.discussionComment.findFirst({ where: { id: parentId, postId: post.id } });
      if (!parent) return sendError(res, 400, 'PARENT_REPLY_NOT_FOUND', 'Parent reply not found.');
    }
    const secure = secureValue(body);
    const comment = await prisma.discussionComment.create({
      data: {
        postId: post.id,
        authorId: req.userId,
        parentId,
        body: secure.plaintext,
        bodyCiphertext: secure.ciphertext,
        attachment,
      },
      include: { author: true, votes: true, reactions: true },
    });
    await privilegedDb.discussionPost
      .update({ where: { id: post.id }, data: { lastActivityAt: new Date() } })
      .catch(() => {});
    const serializedComment = serializeComment(comment, req.userId);
    broadcastTeamChatEvent(post.organizationId || req.activeOrganization.id, {
      type: 'new_reply',
      postId: post.id,
      reply: serializedComment,
    });
    res.status(201).json(serializedComment);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CREATE_TEAM_REPLY', 'Failed to create the reply.');
  }
});

router.post('/team-chat/:id/reactions', async (req, res) =>
  toggleReaction({ req, res, postId: req.params.id })
);
router.post('/team-chat/comments/:id/reactions', async (req, res) =>
  toggleReaction({ req, res, commentId: req.params.id })
);

router.patch('/team-chat/:id', async (req, res) => {
  try {
    const post = await findTeamChatPost(req, res, false);
    if (!post) return;
    if (!isPostAuthor(post, req))
      return sendError(res, 403, 'YOU_CANNOT_EDIT_THIS_POST', 'You cannot edit this post.');
    const title = String(req.body.title ?? '')
      .trim()
      .slice(0, 200);
    const body = String(req.body.body ?? '')
      .trim()
      .slice(0, 8000);
    if (!title && !body) return sendError(res, 400, 'NOTHING_TO_UPDATE', 'Nothing to update.');
    const secureTitle = title ? secureValue(title) : null;
    const secureBody = body ? secureValue(body) : null;
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: {
        ...(secureTitle ? { title: secureTitle.plaintext, titleCiphertext: secureTitle.ciphertext } : {}),
        ...(secureBody ? { body: secureBody.plaintext, bodyCiphertext: secureBody.ciphertext } : {}),
        ...(req.body.tournamentCode !== undefined
          ? {
              tournamentCode:
                String(req.body.tournamentCode || '')
                  .trim()
                  .slice(0, 64) || null,
            }
          : {}),
        lastActivityAt: new Date(),
      },
      include: teamChatPostInclude,
    });
    const serialized = serializePost(updated, req.userId);
    broadcastTeamChatEvent(req.activeOrganization.id, { type: 'edit_message', post: serialized });
    res.json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_EDIT_TEAM_POST', 'Failed to edit the thread.');
  }
});

router.patch('/team-chat/comments/:id', async (req, res) => {
  try {
    const comment = await prisma.discussionComment.findFirst({
      where: { id: req.params.id, post: { organizationId: req.activeOrganization.id, isTeamChat: true } },
    });
    if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    if (comment.authorId !== req.userId)
      return sendError(res, 403, 'YOU_CANNOT_EDIT_THIS_REPLY', 'You cannot edit this reply.');
    const body = String(req.body.body ?? '')
      .trim()
      .slice(0, 8000);
    if (!body) return sendError(res, 400, 'REPLY_BODY_IS_REQUIRED', 'Reply body is required.');
    const secure = secureValue(body);
    const updated = await prisma.discussionComment.update({
      where: { id: comment.id },
      data: { body: secure.plaintext, bodyCiphertext: secure.ciphertext },
      include: { author: true, votes: true, reactions: true },
    });
    res.json(serializeComment(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_EDIT_TEAM_REPLY', 'Failed to edit the reply.');
  }
});

router.delete('/team-chat/clear', async (req, res) => {
  try {
    if (!canModerateDiscussions(req.activeMembership, req.activeOrganization)) {
      return sendError(
        res,
        403,
        'ADMIN_ACCESS_REQUIRED',
        'Only workspace managers and moderators can clear team chat.'
      );
    }
    const organizationId = req.activeOrganization.id;
    await prisma.discussionPost.updateMany({
      where: { organizationId, isTeamChat: true, isDeleted: false },
      data: { isDeleted: true, deletedAt: new Date() },
    });
    broadcastTeamChatEvent(organizationId, { type: 'chat_cleared' });
    res.json({ ok: true, cleared: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CLEAR_CHAT', 'Failed to clear temporary chat.');
  }
});

router.delete('/team-chat/:id', async (req, res) => {
  try {
    const post = await findTeamChatPost(req, res, false);
    if (!post) return;
    if (!isPostEditable(post, req))
      return sendError(res, 403, 'YOU_CANNOT_DELETE_THIS_POST', 'You cannot delete this post.');
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedById: req.userId },
      include: teamChatPostInclude,
    });
    const serialized = serializePost(updated, req.userId);
    broadcastTeamChatEvent(req.activeOrganization.id, { type: 'delete_message', id: req.params.id, post: serialized });
    res.json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_TEAM_POST', 'Failed to delete the thread.');
  }
});

router.delete('/team-chat/comments/:id', async (req, res) => {
  try {
    const comment = await prisma.discussionComment.findFirst({
      where: { id: req.params.id, post: { organizationId: req.activeOrganization.id, isTeamChat: true } },
    });
    if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    if (
      comment.authorId !== req.userId &&
      !canAdministerContent(req.activeMembership, req.activeOrganization)
    )
      return sendError(res, 403, 'YOU_CANNOT_DELETE_THIS_REPLY', 'You cannot delete this reply.');
    const updated = await prisma.discussionComment.update({
      where: { id: comment.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedById: req.userId },
      include: { author: true, votes: true, reactions: true },
    });
    res.json(serializeComment(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_TEAM_REPLY', 'Failed to delete the reply.');
  }
});

router.post('/team-chat/:id/archive', async (req, res) => {
  try {
    if (!canAdministerContent(req.activeMembership, req.activeOrganization))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    const post = await findTeamChatPost(req, res, false);
    if (!post) return;
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: { isArchived: true, archivedAt: new Date(), archivedById: req.userId },
      include: teamChatPostInclude,
    });
    const serialized = serializePost(updated, req.userId);
    broadcastTeamChatEvent(req.activeOrganization.id, { type: 'edit_message', post: serialized });
    res.json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_ARCHIVE_TEAM_POST', 'Failed to archive the thread.');
  }
});

router.post('/team-chat/:id/unarchive', async (req, res) => {
  try {
    if (!canAdministerContent(req.activeMembership, req.activeOrganization))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    const post = await findTeamChatPost(req, res, false);
    if (!post) return;
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: { isArchived: false, archivedAt: null, archivedById: null, lastActivityAt: new Date() },
      include: teamChatPostInclude,
    });
    const serialized = serializePost(updated, req.userId);
    broadcastTeamChatEvent(req.activeOrganization.id, { type: 'edit_message', post: serialized });
    res.json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_RESTORE_TEAM_POST', 'Failed to restore the thread.');
  }
});

export default router;
