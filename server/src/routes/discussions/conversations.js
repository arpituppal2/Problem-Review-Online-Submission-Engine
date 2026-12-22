import express from 'express';
import { sendError, prisma, privilegedDb, canAdministerContent, canManageDiscussionBoards, canModerateDiscussions, serializeUser, secureValue, plainBody, requirePaid, serializeConversation, DISCUSSION_REACTIONS, serializeReactions, splitMessageAttachment, withMessageReactions } from './shared.js';

const router = express.Router();

router.get('/conversations', requirePaid, async (req, res) => {
  try {
    const conversations = await prisma.discussionConversation.findMany({
      where: { organizationId: req.activeOrganization.id, members: { some: { userId: req.userId } } },
      include: {
        members: { include: { user: true } },
        messages: { include: { sender: true }, orderBy: { createdAt: 'asc' }, take: 80 },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
    });
    res.json(
      conversations.map((conversation) =>
        serializeConversation(
          conversation,
          req.userId,
          canAdministerContent(req.activeMembership, req.activeOrganization)
        )
      )
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_MESSAGES', 'Failed to load messages.');
  }
});

router.post('/conversations', requirePaid, async (req, res) => {
  try {
    const organizationId = req.activeOrganization.id;
    const memberIds = [
      ...new Set([req.userId, ...(Array.isArray(req.body.memberIds) ? req.body.memberIds : [])]),
    ];
    if (memberIds.length < 2)
      return sendError(res, 400, 'CHOOSE_AT_LEAST_ONE_TEAMMATE', 'Choose at least one teammate.');
    const approved = await prisma.organizationMembership.findMany({
      where: { organizationId, status: 'approved', userId: { in: memberIds } },
      select: { userId: true },
    });
    const approvedIds = approved.map((entry) => entry.userId);
    if (approvedIds.length !== memberIds.length)
      return sendError(
        res,
        400,
        'ALL_MESSAGE_RECIPIENTS_MUST_BELONG_TO_THIS_WORKSPACE',
        'All message recipients must belong to this workspace.'
      );
    const title = String(req.body.title || '').trim();
    const body = String(req.body.body || '').trim();
    const isPrivateChannel = req.body.isPrivateChannel === true;
    const kind =
      isPrivateChannel && String(req.body.kind || '').toLowerCase() === 'announcement'
        ? 'announcement'
        : 'text';
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    if (kind === 'announcement' && !canManageDiscussionBoards(req.activeMembership, req.activeOrganization))
      return sendError(
        res,
        403,
        'ANNOUNCEMENT_CHANNELS_ARE_MANAGER_ONLY',
        'Only channel managers can create an announcement channel.'
      );
    // A private channel starts empty. Direct messages still need a first message.
    if (!isPrivateChannel && !body && !attachment)
      return sendError(res, 400, 'MESSAGE_BODY_IS_REQUIRED', 'Message body is required.');
    if (isPrivateChannel && !title)
      return sendError(res, 400, 'CONVERSATION_NAME_IS_REQUIRED', 'Channel name is required.');
    const titleSecure = title ? secureValue(title) : null;
    const bodySecure = body ? secureValue(body) : null;
    const shouldCreateMessage = !isPrivateChannel || Boolean(bodySecure);
    const conversation = await prisma.discussionConversation.create({
      data: {
        organizationId,
        title: titleSecure?.plaintext || null,
        titleCiphertext: titleSecure?.ciphertext || null,
        kind,
        isGroup: isPrivateChannel || approvedIds.length > 2,
        createdById: req.userId,
        lastMessageAt: new Date(),
        members: {
          create: approvedIds.map((userId) => ({
            userId,
            lastReadAt: userId === req.userId ? new Date() : null,
          })),
        },
        ...(shouldCreateMessage
          ? {
              messages: {
                create: {
                  senderId: req.userId,
                  body: bodySecure?.plaintext || '',
                  bodyCiphertext: bodySecure?.ciphertext || null,
                  attachment,
                },
              },
            }
          : {}),
      },
      include: {
        members: { include: { user: true } },
        messages: { include: { sender: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    res
      .status(201)
      .json(
        serializeConversation(
          conversation,
          req.userId,
          canAdministerContent(req.activeMembership, req.activeOrganization)
        )
      );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CREATE_MESSAGE_THREAD', 'Failed to create message thread.');
  }
});

router.post('/conversations/:id/read', requirePaid, async (req, res) => {
  try {
    const member = await prisma.discussionConversationMember.findFirst({
      where: {
        conversationId: req.params.id,
        userId: req.userId,
        conversation: { organizationId: req.activeOrganization.id },
      },
      select: { id: true },
    });
    if (!member) return sendError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    await prisma.discussionConversationMember.update({
      where: { id: member.id },
      data: { lastReadAt: new Date() },
    });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_MARK_MESSAGES_READ', 'Failed to mark messages as read.');
  }
});

router.patch('/conversations/:id', requirePaid, async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title)
      return sendError(res, 400, 'CONVERSATION_NAME_IS_REQUIRED', 'Conversation name is required.');
    const conversation = await prisma.discussionConversation.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.activeOrganization.id,
        members: { some: { userId: req.userId } },
      },
    });
    if (!conversation)
      return sendError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    const secure = secureValue(title);
    const updated = await prisma.discussionConversation.update({
      where: { id: conversation.id },
      data: { title: secure.plaintext, titleCiphertext: secure.ciphertext },
    });
    res.json({ id: updated.id, title: secure.plaintext });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_RENAME_CONVERSATION', 'Failed to rename this conversation.');
  }
});

router.post('/conversations/:id/members', requirePaid, async (req, res) => {
  try {
    const memberId = String(req.body.memberId || req.body.userId || '').trim();
    if (!memberId)
      return sendError(res, 400, 'MEMBER_ID_IS_REQUIRED', 'Member ID is required.');
    const conversation = await prisma.discussionConversation.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.activeOrganization.id,
        members: { some: { userId: req.userId } },
      },
      include: { members: true },
    });
    if (!conversation)
      return sendError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    const membership = await prisma.organizationMembership.findFirst({
      where: {
        organizationId: req.activeOrganization.id,
        userId: memberId,
        status: 'approved',
      },
      include: { user: true },
    });
    if (!membership)
      return sendError(res, 400, 'USER_NOT_IN_WORKSPACE', 'User is not a member of this workspace.');
    const existing = conversation.members.find((m) => m.userId === memberId);
    if (!existing) {
      await prisma.discussionConversationMember.create({
        data: {
          conversationId: conversation.id,
          userId: memberId,
        },
      });
      await prisma.discussionConversation.update({
        where: { id: conversation.id },
        data: { isGroup: true },
      });
    }
    const memberUser = serializeUser(membership.user);
    res.json({
      ok: true,
      member: {
        id: membership.userId,
        name: memberUser?.name || 'Teammate',
      },
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_ADD_MEMBER', 'Failed to add member to conversation.');
  }
});

router.post('/conversations/:id/messages', requirePaid, async (req, res) => {
  try {
    const body = String(req.body.body || '').trim();
    const attachment = typeof req.body.attachment === 'object' ? req.body.attachment : null;
    if (!body && !attachment)
      return sendError(res, 400, 'MESSAGE_BODY_IS_REQUIRED', 'Message body is required.');
    const conversation = await prisma.discussionConversation.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.activeOrganization.id,
        members: { some: { userId: req.userId } },
      },
    });
    if (!conversation) return sendError(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    if (
      conversation.kind === 'announcement' &&
      !canManageDiscussionBoards(req.activeMembership, req.activeOrganization)
    )
      return sendError(
        res,
        403,
        'ANNOUNCEMENTS_ARE_MANAGER_ONLY',
        'Only channel managers can post in an announcement channel.'
      );
    const secure = secureValue(body);
    const message = await prisma.discussionMessage.create({
      data: {
        conversationId: conversation.id,
        senderId: req.userId,
        body: secure.plaintext,
        bodyCiphertext: secure.ciphertext,
        attachment,
      },
      include: { sender: true },
    });
    await prisma.discussionConversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: new Date() },
    });
    res.status(201).json({
      id: message.id,
      senderId: message.senderId,
      body: plainBody(message),
      attachment: splitMessageAttachment(message.attachment).attachment,
      reactions: [],
      sender: serializeUser(message.sender),
      createdAt: message.createdAt,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SEND_MESSAGE', 'Failed to send message.');
  }
});

router.post('/messages/:id/reactions', requirePaid, async (req, res) => {
  try {
    const message = await prisma.discussionMessage.findFirst({
      where: {
        id: req.params.id,
        isDeleted: false,
        conversation: {
          organizationId: req.activeOrganization.id,
          members: { some: { userId: req.userId } },
        },
      },
    });
    if (!message) return sendError(res, 404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    const reaction = String(req.body.reaction || '').trim();
    if (!DISCUSSION_REACTIONS.includes(reaction))
      return sendError(res, 400, 'UNSUPPORTED_REACTION', 'Unsupported reaction.');
    const { reactions } = splitMessageAttachment(message.attachment);
    const mineIndex = reactions.findIndex(
      (entry) => entry.userId === req.userId && entry.reaction === reaction
    );
    const active = mineIndex === -1;
    const nextReactions = active
      ? [...reactions, { userId: req.userId, reaction }]
      : reactions.filter((_, index) => index !== mineIndex);
    // Reaction metadata lives inside attachment JSON. Membership and reaction
    // validation already passed above; use the privileged client for this
    // narrow write because RLS only lets the sender update the message row.
    const updated = await privilegedDb.discussionMessage.update({
      where: { id: message.id },
      data: { attachment: withMessageReactions(message.attachment, nextReactions) },
    });
    res.json({
      active,
      messageId: message.id,
      reactions: serializeReactions(nextReactions, req.userId),
      attachment: splitMessageAttachment(updated.attachment).attachment,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SAVE_REACTION', 'Failed to save reaction.');
  }
});

router.post('/messages/:id/pin', requirePaid, async (req, res) => {
  try {
    const message = await prisma.discussionMessage.findFirst({
      where: {
        id: req.params.id,
        conversation: {
          organizationId: req.activeOrganization.id,
          members: { some: { userId: req.userId } },
        },
      },
      include: { sender: true, conversation: { select: { createdById: true } } },
    });
    if (!message) return sendError(res, 404, 'MESSAGE_NOT_FOUND', 'Message not found.');
    if (
      message.senderId !== req.userId &&
      message.conversation?.createdById !== req.userId &&
      !canModerateDiscussions(req.activeMembership, req.activeOrganization)
    )
      return sendError(res, 403, 'YOU_CANNOT_PIN_THIS_MESSAGE', 'You cannot pin this message.');
    // Authorized sender/conversation creator/moderator may pin someone else's
    // message; the narrow pin fields are not message-body edits.
    const updated = await privilegedDb.discussionMessage.update({
      where: { id: message.id },
      data: message.isPinned
        ? { isPinned: false, pinnedAt: null, pinnedById: null }
        : { isPinned: true, pinnedAt: new Date(), pinnedById: req.userId },
      include: { sender: true },
    });
    const { attachment, reactions } = splitMessageAttachment(updated.attachment);
    res.json({
      id: updated.id,
      senderId: updated.senderId,
      body: plainBody(updated),
      attachment,
      reactions: serializeReactions(reactions, req.userId),
      isPinned: updated.isPinned,
      pinnedAt: updated.pinnedAt || null,
      pinnedById: updated.pinnedById || null,
      sender: serializeUser(updated.sender),
      createdAt: updated.createdAt,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_PIN_MESSAGE', 'Failed to update the pin.');
  }
});

router.delete('/messages/:id', requirePaid, async (req, res) => {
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
    if (
      message.senderId !== req.userId &&
      !canAdministerContent(req.activeMembership, req.activeOrganization)
    )
      return sendError(res, 403, 'YOU_CANNOT_DELETE_THIS_MESSAGE', 'You cannot delete this message.');
    await prisma.discussionMessage.update({
      where: { id: message.id },
      data: { isDeleted: true, deletedAt: new Date(), attachment: null },
    });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_MESSAGE', 'Failed to delete message.');
  }
});


export default router;
