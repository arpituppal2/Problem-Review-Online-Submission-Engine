import express from 'express';
import { crypto, fs, path, multer, sendError, prisma, canAdministerContent, canManageDiscussionBoards, canModerateDiscussions, serializeUser, uploadProof, downloadProof, ATTACH_DIR, ATTACH_TYPES, attachUpload, safeAttachmentType, safeAttachmentPath, sanitizeFileName, DEFAULT_BOARDS, slugify, cleanTags, secureValue, planPayload, requirePaid, ensureDefaultBoards, archiveInactivePosts, serializeComment, serializePost, postInclude, parseMentionTokens, memberSelect, findMentions, createMentions, notifyMentionedUsers, serializeMember , setVote, toggleReaction, plainTitle, plainBody } from './shared.js';
import { getDiscussionArchiveDays } from '../../lib/discussionSettings.js';
import { notifyThreadCreated, notifyThreadReopened } from './discordThreads.js';

const serializedUserName = (user) => {
  if (!user) return 'Member';
  const safe = serializeUser(user);
  return (
    [safe.firstName, safe.lastName].filter(Boolean).join(' ').trim() ||
    safe.name ||
    safe.initials ||
    'Member'
  );
};

const postProblemCodes = (post) => [
  ...new Set(
    (post.mentions || [])
      .filter((mention) => mention.kind === 'problem')
      .map((mention) => mention.problem?.displayId || mention.label || mention.token)
      .filter(Boolean)
  ),
];

const postTags = (post) => (Array.isArray(post.tags) ? post.tags : []);

const discussionOrigin = (req) => req.get('origin') || process.env.CLIENT_URL || 'http://localhost:5173';

const router = express.Router();

const channelKindOf = (value) =>
  String(value || '').toLowerCase() === 'announcement' ? 'announcement' : 'text';

router.get('/summary', async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const plan = await planPayload(req.activeOrganization);
    const boards = plan.paid
      ? await ensureDefaultBoards(organizationId)
      : DEFAULT_BOARDS.map((board) => ({
          ...board,
          id: board.slug,
          isDefault: true,
          kind: 'text',
        }));

    const approvedMembers = await prisma.organizationMembership.findMany({
      where: { organizationId, status: 'approved' },
      select: memberSelect,
      orderBy: { createdAt: 'asc' },
    });
    const serializedMembers = approvedMembers.map((m) =>
      serializeMember(m, req.userId, canAdministerContent(req.activeMembership, req.activeOrganization))
    );

    if (!plan.paid) {
      return res.json({
        paid: false,
        plan: plan.plan,
        boards,
        members: serializedMembers,
        archiveAfterDays: getDiscussionArchiveDays(req.activeOrganization?.settings),
        counts: { posts: 18, replies: 64, archived: 5, conversations: 3 },
        previewPosts: [
          {
            id: 'preview-1',
            title: 'Check wording on @[I-0007]',
            board: 'PROSE/items',
            tags: ['Writing', 'Wording'],
            replies: 9,
          },
          {
            id: 'preview-2',
            title: 'Review set timing after validation',
            board: 'PROSE/sets',
            tags: ['Timing'],
            replies: 14,
          },
          {
            id: 'preview-3',
            title: 'Volunteer schedule for final proofread',
            board: 'PROSE/general',
            tags: ['Operations'],
            replies: 6,
          },
        ],
      });
    }
    await archiveInactivePosts(organizationId, req.activeOrganization);
    const [postCount, replyCount, archivedCount, conversationCount, requests] =
      await prisma.$transaction([
        prisma.discussionPost.count({
          where: { organizationId, isArchived: false, isDeleted: false, isTeamChat: false },
        }),
        prisma.discussionComment.count({
          where: { post: { organizationId, isDeleted: false, isTeamChat: false } },
        }),
        prisma.discussionPost.count({
          where: { organizationId, isArchived: true, isDeleted: false, isTeamChat: false },
        }),
        prisma.discussionConversation.count({
          where: { organizationId, members: { some: { userId: req.userId } } },
        }),
        prisma.discussionBoardRequest.findMany({
          where: { organizationId, status: 'pending' },
          include: { requester: true },
          orderBy: { createdAt: 'desc' },
        }),
      ]);
    res.json({
      paid: true,
      plan: plan.plan,
      boards,
      requests: requests.map((request) => ({ ...request, requester: serializeUser(request.requester) })),
      members: serializedMembers,
      archiveAfterDays: getDiscussionArchiveDays(req.activeOrganization?.settings),
      counts: {
        posts: postCount,
        replies: replyCount,
        archived: archivedCount,
        conversations: conversationCount,
      },
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_DISCUSSIONS', 'Failed to load discussions.');
  }
});


router.get('/posts', requirePaid, async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    await ensureDefaultBoards(organizationId);
    await archiveInactivePosts(organizationId, req.activeOrganization);
    const board = String(req.query.board || 'all');
    const archived = String(req.query.archive || 'false') === 'true';
    const tag = String(req.query.tag || '').trim();
    const q = String(req.query.q || '')
      .trim()
      .toLowerCase();
    const where = {
      organizationId,
      isArchived: archived,
      isDeleted: false,
      isTeamChat: false,
      ...(board !== 'all' && board ? { board: { slug: board } } : {}),
      ...(tag ? { tags: { has: tag } } : {}),
    };
    const posts = await prisma.discussionPost.findMany({
      where,
      include: postInclude,
      orderBy: { lastActivityAt: 'desc' },
      take: 100,
    });
    let serialized = posts.map((post) => serializePost(post, req.userId));
    if (q) {
      serialized = serialized.filter(
        (post) =>
          post.title.toLowerCase().includes(q) ||
          post.body.toLowerCase().includes(q) ||
          post.tags.join(' ').toLowerCase().includes(q) ||
          post.mentionTokens.join(' ').toLowerCase().includes(q)
      );
    }
    const sort = String(req.query.sort || 'activity');
    if (sort === 'new') serialized.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (sort === 'top')
      serialized.sort(
        (a, b) => b.votes.score - a.votes.score || new Date(b.createdAt) - new Date(a.createdAt)
      );
    if (sort === 'hot')
      serialized.sort(
        (a, b) =>
          b.votes.score * 2 +
          b.commentCount +
          b.reactions.reduce((sum, item) => sum + item.count, 0) -
          (a.votes.score * 2 + a.commentCount + a.reactions.reduce((sum, item) => sum + item.count, 0))
      );
    res.json(serialized.slice(0, 60));
  } catch (error) {
    console.error('Failed to load discussion posts:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_POSTS', 'Failed to load posts.');
  }
});

router.post('/attachments', attachUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return sendError(res, 400, 'FILE_REQUIRED', 'Choose a file to attach.');
    if (!ATTACH_TYPES.has(req.file.mimetype)) {
      return sendError(
        res,
        400,
        'FILE_TYPE_REJECTED',
        'Only images (PNG, JPEG, WebP, GIF) and PDFs are accepted.'
      );
    }
    const organizationId = req.activeOrganization.id;
    const safeName = sanitizeFileName(req.file.originalname);
    const fileId = crypto.randomUUID();
    const key = path.posix.join('discussions', organizationId, `${fileId}__${safeName}`);
    const stored = await uploadProof(key, req.file.buffer, req.file.mimetype);
    if (!stored) {
      const dir = path.join(ATTACH_DIR, organizationId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${fileId}__${safeName}`), req.file.buffer);
    }
    res.status(201).json({
      attachment: { key, name: safeName, size: req.file.size, kind: req.file.mimetype },
    });
  } catch (error) {
    console.error('Discussion attachment upload error:', error);
    sendError(res, 500, 'ATTACHMENT_UPLOAD_FAILED', 'Could not save the file. Try again.');
  }
});

// 5 MB multer limit → friendly error instead of a bare 500.
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return sendError(res, 413, 'FILE_TOO_LARGE', 'Files are limited to 5 MB.');
  }
  next(error);
});

// Streams a stored attachment to an org member. The key embeds the org id
// (`discussions/<orgId>/…`), so membership check is a prefix compare — no
// extra query.
router.get('/attachments/:orgId/:file', async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    if (req.params.orgId !== organizationId) {
      return sendError(res, 403, 'FORBIDDEN', 'You cannot view this attachment.');
    }
    const file = safeAttachmentPath(req.params.file);
    if (!file) return sendError(res, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
    const kind = safeAttachmentType(req.query.kind);
    const key = path.posix.join('discussions', req.params.orgId, file);
    const buf = await downloadProof(key);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', kind);
    if (buf) {
      return res.send(buf);
    }
    const disk = path.join(ATTACH_DIR, req.params.orgId, file);
    if (fs.existsSync(disk)) {
      return fs.createReadStream(disk).pipe(res);
    }
    return sendError(res, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
  } catch (error) {
    console.error('Attachment download error:', error);
    sendError(res, 500, 'ATTACHMENT_DOWNLOAD_FAILED', 'Could not load the attachment.');
  }
});

router.post('/posts', requirePaid, async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    let title = String(req.body.title || '').trim();
    const body = String(req.body.body || '').trim();
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    if (!title && body) {
      title = body.split('\n')[0].replace(/^[#*>\s-]+/, '').slice(0, 60).trim();
    }
    if (!title && attachment) {
      title = attachment.name || 'Attachment';
    }
    if (!title || (!body && !attachment))
      return sendError(res, 400, 'TITLE_AND_BODY_ARE_REQUIRED', 'Title and body are required.');
    const boards = await ensureDefaultBoards(organizationId);
    const board =
      boards.find((entry) => entry.id === req.body.boardId || entry.slug === req.body.boardSlug) || null;
    if (
      board?.kind === 'announcement' &&
      !canManageDiscussionBoards(req.activeMembership, req.activeOrganization)
    )
      return sendError(
        res,
        403,
        'ANNOUNCEMENTS_ARE_MANAGER_ONLY',
        'Only channel managers can post in an announcement channel.'
      );
    const titleSecure = secureValue(title);
    const bodySecure = secureValue(body);
    const tokens = parseMentionTokens(`${title}\n${body}`);
    const mentions = await findMentions(organizationId, tokens, {
      userId: req.userId,
      membership: req.activeMembership,
      organization: req.activeOrganization,
    });
    const post = await prisma.discussionPost.create({
      data: {
        organizationId,
        boardId: board?.id || null,
        authorId: req.userId,
        title: titleSecure.plaintext,
        titleCiphertext: titleSecure.ciphertext,
        body: bodySecure.plaintext,
        bodyCiphertext: bodySecure.ciphertext,
        attachment,
        tags: cleanTags(req.body.tags),
        mentionTokens: tokens,
      },
      include: postInclude,
    });
    await createMentions(post.id, mentions);
    await notifyMentionedUsers({
      organizationId,
      mentions,
      authorId: req.userId,
      postId: post.id,
      postTitle: title,
      previewText: body,
    });
    // Auto-upvote author's own thread upon creation
    await prisma.discussionVote.create({
      data: { postId: post.id, userId: req.userId, value: 1 },
    }).catch(() => {});
    const fullPost = await prisma.discussionPost.findUnique({ where: { id: post.id }, include: postInclude });
    if (fullPost) {
      notifyThreadCreated({
        prisma,
        organizationId,
        postId: fullPost.id,
        title: plainTitle(fullPost),
        body: plainBody(fullPost),
        tags: postTags(fullPost),
        authorName: serializedUserName(fullPost.author),
        problemCodes: postProblemCodes(fullPost),
        mentions: fullPost.mentions || [],
        baseUrl: discussionOrigin(req),
      });
    }
    res.status(201).json(serializePost(fullPost, req.userId));
  } catch (error) {
    console.error('Failed to create discussion post:', error);
    sendError(res, 500, 'FAILED_TO_CREATE_POST', 'Failed to create post.');
  }
});

router.post('/posts/:id/comments', requirePaid, async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const body = String(req.body.body || '').trim();
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    if (!body && !attachment)
      return sendError(res, 400, 'REPLY_BODY_IS_REQUIRED', 'Reply body is required.');
    const post = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId, isTeamChat: false },
      include: {
        board: true,
        mentions: { include: { problem: { select: { id: true, displayId: true } } } },
      },
    });
    if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    if (
      post.board?.kind === 'announcement' &&
      !canManageDiscussionBoards(req.activeMembership, req.activeOrganization)
    )
      return sendError(
        res,
        403,
        'ANNOUNCEMENTS_ARE_MANAGER_ONLY',
        'Only channel managers can reply in an announcement channel.'
      );
    let parentId = req.body.parentId || null;
    // A reply to the opening post has no parent comment; treat a post id as
    // top-level so the composer action works for the OP as well as replies.
    if (parentId === post.id) parentId = null;
    if (parentId) {
      const parent = await prisma.discussionComment.findFirst({ where: { id: parentId, postId: post.id } });
      if (!parent) return sendError(res, 400, 'PARENT_REPLY_NOT_FOUND', 'Parent reply not found.');
    }
    const wasArchived = Boolean(post.isArchived);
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
    await prisma.discussionPost.update({
      where: { id: post.id },
      data: {
        lastActivityAt: new Date(),
        ...(wasArchived ? { isArchived: false, archivedAt: null, archivedById: null } : {}),
      },
    });
    const commentTokens = parseMentionTokens(body);
    const commentMentions = await findMentions(organizationId, commentTokens, {
      userId: req.userId,
      membership: req.activeMembership,
      organization: req.activeOrganization,
    });
    await notifyMentionedUsers({
      organizationId,
      mentions: commentMentions,
      authorId: req.userId,
      postId: post.id,
      postTitle: post.title,
      previewText: body,
    });
    // Auto-upvote author's own reply upon creation
    await prisma.discussionVote.create({
      data: { commentId: comment.id, userId: req.userId, value: 1 },
    }).catch(() => {});
    const fullComment = await prisma.discussionComment.findUnique({
      where: { id: comment.id },
      include: { author: true, votes: true, reactions: true },
    });
    if (wasArchived) {
      notifyThreadReopened({
        prisma,
        organizationId,
        postId: post.id,
        title: plainTitle(post),
        tags: postTags(post),
        problemCodes: postProblemCodes(post),
        mentions: post.mentions || [],
        actorName: serializedUserName(fullComment?.author || comment.author),
        viaReply: true,
        baseUrl: discussionOrigin(req),
      });
    }
    res.status(201).json({ ...serializeComment(fullComment || comment, req.userId), reopened: wasArchived });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CREATE_REPLY', 'Failed to create reply.');
  }
});


router.post('/posts/:id/vote', requirePaid, async (req, res) => setVote({ req, res, postId: req.params.id }));
router.post('/comments/:id/vote', requirePaid, async (req, res) =>
  setVote({ req, res, commentId: req.params.id })
);
router.post('/posts/:id/reactions', requirePaid, async (req, res) =>
  toggleReaction({ req, res, postId: req.params.id })
);
router.post('/comments/:id/reactions', requirePaid, async (req, res) =>
  toggleReaction({ req, res, commentId: req.params.id })
);

router.post('/posts/:id/archive', requirePaid, async (req, res) => {
  try {
    if (!canAdministerContent(req.activeMembership, req.activeOrganization))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    const existing = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: false },
    });
    if (!existing) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    const post = await prisma.discussionPost.update({
      where: { id: req.params.id },
      data: { isArchived: true, archivedAt: new Date(), archivedById: req.userId },
      include: postInclude,
    });
    res.json(serializePost(post, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_ARCHIVE_POST', 'Failed to archive post.');
  }
});

router.post('/posts/:id/unarchive', requirePaid, async (req, res) => {
  try {
    if (!canAdministerContent(req.activeMembership, req.activeOrganization))
      return sendError(res, 403, 'ADMIN_ACCESS_REQUIRED', 'Admin access required.');
    const existing = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: false },
    });
    if (!existing) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    const post = await prisma.discussionPost.update({
      where: { id: req.params.id },
      data: { isArchived: false, archivedAt: null, archivedById: null, lastActivityAt: new Date() },
      include: postInclude,
    });
    const serialized = serializePost(post, req.userId);
    if (existing.isArchived) {
      const actor = await prisma.user.findUnique({
        where: { id: req.userId },
        select: {
          id: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
        },
      });
      notifyThreadReopened({
        prisma,
        organizationId: req.activeOrganization.id,
        postId: post.id,
        title: serialized.title,
        tags: serialized.tags,
        problemCodes: postProblemCodes(post),
        mentions: post.mentions || [],
        actorName: serializedUserName(actor),
        baseUrl: discussionOrigin(req),
      });
    }
    res.json(serialized);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_RESTORE_POST', 'Failed to restore post.');
  }
});

router.delete('/posts/:id', requirePaid, async (req, res) => {
  try {
    const post = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: false },
    });
    if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    if (post.authorId !== req.userId && !canAdministerContent(req.activeMembership, req.activeOrganization))
      return sendError(res, 403, 'YOU_CANNOT_DELETE_THIS_POST', 'You cannot delete this post.');
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedById: req.userId },
      include: postInclude,
    });
    res.json(serializePost(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_POST', 'Failed to delete post.');
  }
});

router.delete('/comments/:id', requirePaid, async (req, res) => {
  try {
    const comment = await prisma.discussionComment.findFirst({
      where: { id: req.params.id, post: { organizationId: req.activeOrganization.id, isTeamChat: false } },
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
    sendError(res, 500, 'FAILED_TO_DELETE_REPLY', 'Failed to delete reply.');
  }
});

router.post('/posts/:id/pin', requirePaid, async (req, res) => {
  try {
    const post = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: false },
    });
    if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    if (
      post.authorId !== req.userId &&
      !canModerateDiscussions(req.activeMembership, req.activeOrganization)
    )
      return sendError(res, 403, 'YOU_CANNOT_PIN_THIS_POST', 'You cannot pin this post.');
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: post.isPinned
        ? { isPinned: false, pinnedAt: null, pinnedById: null }
        : { isPinned: true, pinnedAt: new Date(), pinnedById: req.userId },
      include: postInclude,
    });
    res.json(serializePost(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_PIN_POST', 'Failed to update the pin.');
  }
});

router.post('/comments/:id/pin', requirePaid, async (req, res) => {
  try {
    const comment = await prisma.discussionComment.findFirst({
      where: {
        id: req.params.id,
        post: { organizationId: req.activeOrganization.id, isTeamChat: false },
      },
      include: { post: { select: { authorId: true } } },
    });
    if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    if (
      comment.authorId !== req.userId &&
      comment.post?.authorId !== req.userId &&
      !canModerateDiscussions(req.activeMembership, req.activeOrganization)
    )
      return sendError(res, 403, 'YOU_CANNOT_PIN_THIS_REPLY', 'You cannot pin this reply.');
    const updated = await prisma.discussionComment.update({
      where: { id: comment.id },
      data: comment.isPinned
        ? { isPinned: false, pinnedAt: null, pinnedById: null }
        : { isPinned: true, pinnedAt: new Date(), pinnedById: req.userId },
      include: { author: true, votes: true, reactions: true },
    });
    res.json(serializeComment(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_PIN_REPLY', 'Failed to update the pin.');
  }
});

router.post('/boards', requirePaid, async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    const kind = channelKindOf(req.body.kind);
    const slug = slugify(req.body.slug || name);
    if (!name || !slug) return sendError(res, 400, 'BOARD_NAME_IS_REQUIRED', 'Board name is required.');
    if (
      kind === 'announcement' &&
      !canManageDiscussionBoards(req.activeMembership, req.activeOrganization)
    )
      return sendError(
        res,
        403,
        'ANNOUNCEMENT_CHANNELS_ARE_MANAGER_ONLY',
        'Only channel managers can create an announcement channel.'
      );
    if (canManageDiscussionBoards(req.activeMembership, req.activeOrganization)) {
      const board = await prisma.discussionBoard.create({
        data: {
          organizationId,
          name: `PROSE/${slug}`,
          slug,
          kind,
          description,
          createdById: req.userId,
        },
      });
      return res.status(201).json(board);
    }
    const request = await prisma.discussionBoardRequest.create({
      data: {
        organizationId,
        requesterId: req.userId,
        name: `PROSE/${slug}`,
        slug,
        kind,
        description,
      },
      include: { requester: true },
    });
    return res.status(202).json({ ...request, requester: serializeUser(request.requester) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SUBMIT_BOARD_REQUEST', 'Failed to submit board request.');
  }
});

router.patch('/board-requests/:id', requirePaid, async (req, res) => {
  try {
    if (!canManageDiscussionBoards(req.activeMembership, req.activeOrganization))
      return sendError(
        res,
        403,
        'MANAGER_ACCESS_REQUIRED',
        'Channel manager access required.'
      );
    const request = await prisma.discussionBoardRequest.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id },
    });
    if (!request) return sendError(res, 404, 'REQUEST_NOT_FOUND', 'Request not found.');
    const status = req.body.status === 'denied' ? 'denied' : 'approved';
    let board = null;
    if (status === 'approved') {
      board = await prisma.discussionBoard.upsert({
        where: { organizationId_slug: { organizationId: req.activeOrganization.id, slug: request.slug } },
        update: { archivedAt: null, kind: channelKindOf(request.kind) },
        create: {
          organizationId: req.activeOrganization.id,
          slug: request.slug,
          name: request.name,
          kind: channelKindOf(request.kind),
          description: request.description,
        },
      });
    }
    const updated = await prisma.discussionBoardRequest.update({
      where: { id: request.id },
      data: { status, reviewedById: req.userId, reviewedAt: new Date() },
      include: { requester: true },
    });
    res.json({ request: { ...updated, requester: serializeUser(updated.requester) }, board });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_REVIEW_BOARD_REQUEST', 'Failed to review board request.');
  }
});


export default router;
