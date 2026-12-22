import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canAdministerContent } from '../lib/organization.js';
import { serializeUser, examCommentSecureData } from '../lib/secureRecords.js';
import { readEncrypted } from '../lib/security.js';

const router = express.Router({ mergeParams: true });

const commentUserSelect = {
  id: true,
  firstName: true,
  firstNameCiphertext: true,
  lastName: true,
  lastNameCiphertext: true,
  initials: true,
};

const commentInclude = {
  user: { select: commentUserSelect },
  replies: {
    include: { user: { select: commentUserSelect } },
    orderBy: { createdAt: 'asc' },
  },
};

// W: attach the author's commemorative badge (from their membership in the
// current org) to serialized comments so comment threads show the same
// badges as the leaderboard. Batch lookup — one query for the whole tree.
const serializeProblemComment = (comment) => {
  if (!comment) return comment;
  const deleted = Boolean(comment.deletedAt);
  const safe = {
    ...comment,
    body: deleted ? '' : readEncrypted(comment, 'body', 'bodyCiphertext', ''),
    deleted,
    editedAt: comment.editedAt || null,
    deletedAt: comment.deletedAt || null,
    deletedById: comment.deletedById || null,
    user: serializeUser(comment.user),
    replies: Array.isArray(comment.replies) ? comment.replies.map(serializeProblemComment) : [],
  };
  delete safe.bodyCiphertext;
  return safe;
};

// One batched membership lookup for every comment author (top-level + replies)
// in the tree, then stamp badge fields onto each serialized user.
const attachBadges = async (comments, organizationId) => {
  if (!organizationId || !Array.isArray(comments) || !comments.length) return comments;
  const userIds = new Set();
  const collect = (list) => {
    for (const c of list || []) {
      if (c?.user?.id) userIds.add(c.user.id);
      collect(c?.replies);
    }
  };
  collect(comments);
  const memberships = await prisma.organizationMembership.findMany({
    where: { organizationId, userId: { in: [...userIds] } },
    select: { userId: true, badge: true, badgeColor: true },
  });
  const byUser = new Map(memberships.map((m) => [m.userId, m]));
  const stamp = (list) => {
    for (const c of list || []) {
      if (c?.user?.id) {
        const membership = byUser.get(c.user.id);
        c.user.badge = membership?.badge || null;
        c.user.badgeColor = membership?.badgeColor || null;
      }
      stamp(c?.replies);
    }
  };
  stamp(comments);
  return comments;
};

// A deletion tombstone records who removed the comment. Resolve those user ids
// in one batch so the activity row can say “Jordan Lee deleted Ben’s comment”
// without storing a second plaintext copy of anyone’s name.
const attachDeleters = async (comments) => {
  if (!Array.isArray(comments) || !comments.length) return comments;
  const ids = new Set();
  const collect = (list) => {
    for (const c of list || []) {
      if (c?.deletedById) ids.add(c.deletedById);
      collect(c?.replies);
    }
  };
  collect(comments);
  if (!ids.size) return comments;
  const users = await prisma.user.findMany({
    where: { id: { in: [...ids] } },
    select: commentUserSelect,
  });
  const byId = new Map(users.map((user) => [user.id, serializeUser(user)]));
  const stamp = (list) => {
    for (const c of list || []) {
      if (c?.deletedById) c.deletedBy = byId.get(c.deletedById) || null;
      stamp(c?.replies);
    }
  };
  stamp(comments);
  return comments;
};

const attachDeleter = async (comment) => {
  if (!comment?.deletedById) return comment;
  const user = await prisma.user.findUnique({
    where: { id: comment.deletedById },
    select: commentUserSelect,
  });
  comment.deletedBy = user ? serializeUser(user) : null;
  return comment;
};

// Audit fix: every handler below operates on a problem by ID — the mount path
// provides req.params.problemId but nothing scoped it to the caller's org.
// The app role bypasses RLS, so this middleware is the org-isolation boundary
// for comment reads/writes/likes.
router.use('/', authenticate, async (req, res, next) => {
  try {
    const problem = await prisma.problem.findFirst({
      where: { id: req.params.problemId, organizationId: req.activeOrganization?.id },
      select: { id: true },
    });
    if (!problem) return sendError(res, 404, 'PROBLEM_NOT_FOUND', 'Problem not found');
    next();
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_VERIFY_PROBLEM_ACCESS', 'Failed to verify problem access.');
  }
});

// GET /api/problems/:problemId/comments
router.get('/', authenticate, async (req, res) => {
  try {
    const comments = await prisma.problemComment.findMany({
      where: { problemId: req.params.problemId, parentId: null },
      include: commentInclude,
      orderBy: { createdAt: 'asc' },
    });
    const withBadges = await attachBadges(comments, req.activeOrganization?.id);
    const withDeleters = await attachDeleters(withBadges);
    res.json(withDeleters.map(serializeProblemComment));
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_FETCH_COMMENTS', 'Failed to fetch comments');
  }
});

// POST /api/problems/:problemId/comments
router.post('/', authenticate, async (req, res) => {
  try {
    const { body, parentId } = req.body;
    if (!body?.trim()) return sendError(res, 400, 'COMMENT_BODY_IS_REQUIRED', 'Comment body is required.');
    // validate parent belongs to same problem and is still visible
    if (parentId) {
      const parent = await prisma.problemComment.findUnique({ where: { id: parentId } });
      if (!parent || parent.problemId !== req.params.problemId || parent.deletedAt) {
        return sendError(res, 400, 'INVALID_PARENT_COMMENT', 'Invalid parent comment.');
      }
    }
    const comment = await prisma.problemComment.create({
      data: {
        problemId: req.params.problemId,
        userId: req.userId,
        ...examCommentSecureData(body.trim()),
        parentId: parentId || null,
      },
      include: commentInclude,
    });
    res.json(serializeProblemComment(comment));
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_POST_COMMENT', 'Failed to post comment');
  }
});

// PUT/PATCH /api/problems/:problemId/comments/:commentId
// Only the author edits, and an edit records its own timestamp. Deleted
// comments are tombstones and cannot be revived by an edit.
const updateComment = async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim();
    if (!body) return sendError(res, 400, 'COMMENT_BODY_IS_REQUIRED', 'Comment body is required.');
    const comment = await prisma.problemComment.findUnique({
      where: { id: req.params.commentId },
      include: commentInclude,
    });
    if (!comment || comment.problemId !== req.params.problemId) {
      return sendError(res, 404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    if (comment.deletedAt) {
      return sendError(res, 409, 'COMMENT_DELETED', 'This comment was deleted.');
    }
    if (comment.userId !== req.userId) {
      return sendError(res, 403, 'CANNOT_EDIT_THIS_COMMENT', 'Only the author can edit this comment.');
    }
    const updated = await prisma.problemComment.update({
      where: { id: req.params.commentId },
      data: {
        ...examCommentSecureData(body),
        editedAt: new Date(),
      },
      include: commentInclude,
    });
    res.json(serializeProblemComment(updated));
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_EDIT_COMMENT', 'Failed to edit comment');
  }
};

router.put('/:commentId', authenticate, updateComment);
router.patch('/:commentId', authenticate, updateComment);

// DELETE /api/problems/:problemId/comments/:commentId
// The author, or anyone who can administer content, may delete. The row stays
// as a tombstone with an empty body so Activity can name who removed it.
router.delete('/:commentId', authenticate, async (req, res) => {
  try {
    const comment = await prisma.problemComment.findUnique({ where: { id: req.params.commentId } });
    if (!comment || comment.problemId !== req.params.problemId) {
      return sendError(res, 404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    if (comment.userId !== req.userId && !canAdministerContent(req.activeMembership)) {
      return sendError(res, 403, 'CANNOT_DELETE_THIS_COMMENT', 'Cannot delete this comment.');
    }
    if (!comment.deletedAt) {
      const deletedAt = new Date();
      await prisma.problemComment.update({
        where: { id: req.params.commentId },
        data: {
          body: '',
          bodyCiphertext: null,
          deletedAt,
          deletedById: req.userId,
        },
      });
      // Replies stay in the tree as tombstone placeholders, not live rows.
      await prisma.problemComment.updateMany({
        where: { parentId: req.params.commentId, deletedAt: null },
        data: {
          body: '',
          bodyCiphertext: null,
          deletedAt,
          deletedById: req.userId,
        },
      });
    }
    const updated = await prisma.problemComment.findUnique({
      where: { id: req.params.commentId },
      include: commentInclude,
    });
    const safe = serializeProblemComment(updated);
    await attachDeleter(safe);
    res.json(safe);
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_DELETE_COMMENT', 'Failed to delete comment');
  }
});

// POST /api/problems/:problemId/comments/:commentId/like
router.post('/:commentId/like', authenticate, async (req, res) => {
  try {
    const comment = await prisma.problemComment.findUnique({ where: { id: req.params.commentId } });
    if (!comment || comment.problemId !== req.params.problemId) {
      return sendError(res, 404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    if (comment.deletedAt) {
      return sendError(res, 409, 'COMMENT_DELETED', 'This comment was deleted.');
    }
    const alreadyLiked = comment.likes.includes(req.userId);
    const updated = await prisma.problemComment.update({
      where: { id: req.params.commentId },
      data: {
        likes: alreadyLiked ? { set: comment.likes.filter((id) => id !== req.userId) } : { push: req.userId },
      },
      include: commentInclude,
    });
    res.json(serializeProblemComment(updated));
  } catch (err) {
    console.error(err);
    sendError(res, 500, 'FAILED_TO_TOGGLE_LIKE', 'Failed to toggle like');
  }
});

export default router;
