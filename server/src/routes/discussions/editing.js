import express from 'express';
import { sendError, prisma, serializeUser, secureValue, plainBody, requirePaid, serializeComment, serializePost, postInclude, splitMessageAttachment, withMessageReactions } from './shared.js';

const router = express.Router();

/* ── Generic edit endpoints for the paid Discussions surface (author + manager). */
router.patch('/posts/:id', requirePaid, async (req, res) => {
  try {
    const post = await prisma.discussionPost.findFirst({
      where: { id: req.params.id, organizationId: req.activeOrganization.id, isTeamChat: false },
    });
    if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    if (post.authorId !== req.userId)
      return sendError(res, 403, 'YOU_CANNOT_EDIT_THIS_POST', 'You cannot edit this post.');
    const title = String(req.body.title ?? '')
      .trim()
      .slice(0, 200);
    const body = String(req.body.body ?? '')
      .trim()
      .slice(0, 8000);
    const hasAttachment = Object.prototype.hasOwnProperty.call(req.body, 'attachment');
    const attachment =
      req.body.attachment && typeof req.body.attachment === 'object'
        ? req.body.attachment
        : null;
    if (!title && !body && !hasAttachment)
      return sendError(res, 400, 'NOTHING_TO_UPDATE', 'Nothing to update.');
    const secureTitle = title ? secureValue(title) : null;
    const secureBody = body ? secureValue(body) : null;
    const updated = await prisma.discussionPost.update({
      where: { id: post.id },
      data: {
        ...(secureTitle ? { title: secureTitle.plaintext, titleCiphertext: secureTitle.ciphertext } : {}),
        ...(secureBody ? { body: secureBody.plaintext, bodyCiphertext: secureBody.ciphertext } : {}),
        ...(hasAttachment ? { attachment } : {}),
        lastActivityAt: new Date(),
      },
      include: postInclude,
    });
    res.json(serializePost(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_EDIT_POST', 'Failed to edit the post.');
  }
});

router.patch('/comments/:id', requirePaid, async (req, res) => {
  try {
    const comment = await prisma.discussionComment.findFirst({
      where: { id: req.params.id, post: { organizationId: req.activeOrganization.id, isTeamChat: false } },
    });
    if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    if (comment.authorId !== req.userId)
      return sendError(res, 403, 'YOU_CANNOT_EDIT_THIS_REPLY', 'You cannot edit this reply.');
    const body = String(req.body.body ?? '')
      .trim()
      .slice(0, 8000);
    const hasAttachment = Object.prototype.hasOwnProperty.call(req.body, 'attachment');
    const attachment =
      req.body.attachment && typeof req.body.attachment === 'object'
        ? req.body.attachment
        : null;
    if (!body && !attachment)
      return sendError(res, 400, 'REPLY_BODY_IS_REQUIRED', 'Reply body is required.');
    const secure = secureValue(body);
    const updated = await prisma.discussionComment.update({
      where: { id: comment.id },
      data: {
        body: secure.plaintext,
        bodyCiphertext: secure.ciphertext,
        ...(hasAttachment ? { attachment } : {}),
      },
      include: { author: true, votes: true, reactions: true },
    });
    res.json(serializeComment(updated, req.userId));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_EDIT_REPLY', 'Failed to edit the reply.');
  }
});

router.patch('/messages/:id', requirePaid, async (req, res) => {
  try {
    const message = await prisma.discussionMessage.findFirst({
      where: {
        id: req.params.id,
        conversation: {
          organizationId: req.activeOrganization.id,
          members: { some: { userId: req.userId } },
        },
      },
    });
    if (!message) return sendError(res, 404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    if (message.senderId !== req.userId)
      return sendError(res, 403, 'YOU_CANNOT_EDIT_THIS_MESSAGE', 'You cannot edit this message.');
    const body = String(req.body.body ?? '')
      .trim()
      .slice(0, 8000);
    const hasAttachment = Object.prototype.hasOwnProperty.call(req.body, 'attachment');
    const attachment =
      req.body.attachment && typeof req.body.attachment === 'object'
        ? req.body.attachment
        : null;
    if (!body && !attachment)
      return sendError(res, 400, 'MESSAGE_BODY_IS_REQUIRED', 'Message body is required.');
    const secure = secureValue(body);
    const existingReactions = splitMessageAttachment(message.attachment).reactions;
    const updated = await prisma.discussionMessage.update({
      where: { id: message.id },
      data: {
        body: secure.plaintext,
        bodyCiphertext: secure.ciphertext,
        ...(hasAttachment ? { attachment: withMessageReactions(attachment, existingReactions) } : {}),
      },
      include: { sender: true },
    });
    const { attachment: publicAttachment, reactions } = splitMessageAttachment(updated.attachment);
    res.json({
      id: updated.id,
      senderId: updated.senderId,
      body: plainBody(updated),
      attachment: publicAttachment,
      reactions,
      sender: serializeUser(updated.sender),
      createdAt: updated.createdAt,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_EDIT_MESSAGE', 'Failed to edit the message.');
  }
});

export default router;
