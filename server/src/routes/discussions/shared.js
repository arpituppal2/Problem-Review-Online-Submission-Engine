import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { sendError } from '../../lib/apiError.js';
import prisma, { privilegedDb } from '../../lib/db.js';
import {
  canAdministerContent,
  canManageDiscussionBoards,
  canManageWorkspace,
  hasPermission,
} from '../../lib/organization.js';
import { getOrganizationEntitlement } from '../../lib/billing.js';
import { encryptedWrite, readEncrypted } from '../../lib/security.js';
import { serializeUser } from '../../lib/secureRecords.js';
import { uploadProof, downloadProof } from '../../lib/storage.js';
import { canViewExam } from '../../lib/examAccess.js';
import { discussionArchiveCutoff } from '../../lib/discussionSettings.js';


/* ── Discussion attachments (WS13.18) ──────────────────────────────────
   One file per post/reply, 5 MB cap, images + PDF only. Bytes live in
   Supabase Storage (private bucket) with a local-disk fallback for dev/demo;
   the key embeds the org id so the download route can org-scope without an
   extra lookup. */
const ATTACH_DIR = path.join(process.cwd(), 'uploads', 'discussions');
const ATTACH_MAX = 5 * 1024 * 1024;
const ATTACH_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);
const attachUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ATTACH_MAX, files: 1 },
});
const safeAttachmentType = (value) =>
  ATTACH_TYPES.has(String(value || '')) ? String(value) : 'application/octet-stream';
const safeAttachmentPath = (value) => {
  const file = String(value || '');
  return file && path.posix.basename(file) === file && !file.includes('..') ? file : null;
};
const sanitizeFileName = (name = 'file') =>
  String(name)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80) || 'file';

// PROSE is a problem-writing workspace first. A new team gets one channel for
// that work and one for everything else, not a Discord-style category tree.
const DEFAULT_BOARDS = [
  {
    slug: 'pw-general',
    name: 'pw-general',
    description: 'Problem writing, reviews, and round coordination.',
  },
  {
    slug: 'general',
    name: 'general',
    description: 'Team coordination and everything that is not item-specific.',
  },
];

const DELETED_MESSAGE = '[deleted by author]';
const PAID_PLAN_IDS = new Set(['starter', 'pro', 'max', 'custom']);
const DISCUSSION_REACTIONS = [
  'Agree',
  'Check',
  'Useful',
  'Flag',
  '👍',
  '❤️',
  '✅',
  '❓',
  '🚩',
  '💡',
  '🔥',
  '🚀',
  '👀',
  '🎉',
  '👏',
  '🧠',
];

const slugify = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

const cleanTags = (tags) =>
  (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map((tag) => String(tag || '').trim())
    .filter(Boolean)
    .slice(0, 8);


const secureValue = (value) => {
  const secure = encryptedWrite(value || '');
  return { plaintext: secure.plaintext, ciphertext: secure.ciphertext };
};

const plainTitle = (record) => readEncrypted(record, 'title', 'titleCiphertext', record.title || '');
const plainBody = (record) => readEncrypted(record, 'body', 'bodyCiphertext', record.body || '');

const isPlanActive = (entitlement) => {
  const billing = entitlement?.billing || {};
  const expiresAt = billing.expiresAt ? new Date(billing.expiresAt) : null;
  if (expiresAt && expiresAt.getTime() < Date.now()) return false;
  return PAID_PLAN_IDS.has(String(billing.planId || entitlement?.plan?.id || 'free'));
};

const planPayload = async (organization) => {
  const entitlement = await getOrganizationEntitlement(prisma, organization);
  return {
    entitlement,
    paid: isPlanActive(entitlement),
    plan: {
      id: entitlement.billing?.planId || entitlement.plan?.id || 'free',
      name: entitlement.plan?.name || 'Free',
      expiresAt: entitlement.billing?.expiresAt || null,
      status: entitlement.billing?.status || 'active',
    },
  };
};

const requirePaid = async (req, res, next) => {
  // Discussions are available to all active workspace teams
  req.discussionPlan = { paid: true, plan: { id: 'team', name: 'Team' } };
  return next();
};

// Workspaces created before the two-channel default still carry the ten
// channels PROSE used to seed. Retire the leftovers once they are empty: an
// untouched channel is noise, while a channel with a thread is someone's work
// and stays where it is.
const LEGACY_DEFAULT_BOARD_SLUGS = [
  'round-specs',
  'integrating-the-geometry',
  'competitive-education',
  'test-assembly-guts',
  'tech-general',
  'assets',
  'items',
  'sets',
];

const retireLegacyDefaultBoards = async (organizationId) => {
  const legacy = await privilegedDb.discussionBoard.findMany({
    where: {
      organizationId,
      archivedAt: null,
      isDefault: true,
      slug: { in: LEGACY_DEFAULT_BOARD_SLUGS },
    },
    select: { id: true, _count: { select: { posts: true } } },
  });
  const empty = legacy.filter((board) => !board._count?.posts);
  if (!empty.length) return;
  await privilegedDb.discussionBoard.updateMany({
    where: { id: { in: empty.map((board) => board.id) } },
    data: { archivedAt: new Date(), isDefault: false },
  });
};

const ensureDefaultBoards = async (organizationId) => {
  await Promise.all(
    DEFAULT_BOARDS.map((board) =>
      privilegedDb.discussionBoard.upsert({
        where: { organizationId_slug: { organizationId, slug: board.slug } },
        update: {
          name: board.name,
          description: board.description,
          isDefault: true,
        },
        create: {
          organizationId,
          slug: board.slug,
          name: board.name,
          description: board.description,
          isDefault: true,
        },
      })
    )
  );
  await retireLegacyDefaultBoards(organizationId);
  return prisma.discussionBoard.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  });
};

const archiveInactivePosts = async (organizationId, organization = null) => {
  let org = organization;
  if (!org || !org.settings) {
    org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
  }
  const cutoff = discussionArchiveCutoff(org?.settings?.discussions?.archiveAfterDays);
  return prisma.discussionPost.updateMany({
    where: {
      organizationId,
      isArchived: false,
      isTeamChat: false,
      lastActivityAt: { lt: cutoff },
    },
    data: {
      isArchived: true,
      archivedAt: new Date(),
    },
  });
};

const serializeVoteSummary = (votes = [], userId) => ({
  score: votes.reduce((sum, vote) => sum + (Number(vote.value) || 0), 0),
  up: votes.filter((vote) => vote.value > 0).length,
  down: votes.filter((vote) => vote.value < 0).length,
  mine: votes.find((vote) => vote.userId === userId)?.value || 0,
});

const serializeReactions = (reactions = [], userId) =>
  DISCUSSION_REACTIONS.map((reaction) => {
    const entries = reactions.filter((entry) => entry.reaction === reaction);
    return {
      reaction,
      count: entries.length,
      mine: entries.some((entry) => entry.userId === userId),
      // Who-reacted tooltip: raw reaction rows carry userId; the client
      // resolves names from the summary's member list.
      userIds: entries.map((entry) => entry.userId),
    };
  });

const canModerateDiscussions = (membership, organization = null) =>
  canAdministerContent(membership, organization) ||
  canManageDiscussionBoards(membership, organization) ||
  hasPermission(membership, organization, 'discussions.moderate');

// DiscussionMessage has no reaction relation, but it does have a JSON
// attachment column. Store direct-message reactions beside the attachment
// metadata under a private key and never return that key to clients.
const MESSAGE_REACTION_KEY = '__proseReactions';
const splitMessageAttachment = (attachment) => {
  if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) {
    return { attachment: attachment ?? null, reactions: [] };
  }
  const { [MESSAGE_REACTION_KEY]: rawReactions, ...publicAttachment } = attachment;
  const reactions = Array.isArray(rawReactions)
    ? rawReactions
        .filter(
          (entry) =>
            entry &&
            typeof entry.reaction === 'string' &&
            typeof entry.userId === 'string'
        )
        .map((entry) => ({ reaction: entry.reaction, userId: entry.userId }))
    : [];
  return {
    attachment: Object.keys(publicAttachment).length ? publicAttachment : null,
    reactions,
  };
};
const withMessageReactions = (attachment, reactions = []) => {
  const { attachment: publicAttachment } = splitMessageAttachment(attachment);
  if (!Array.isArray(reactions) || reactions.length === 0) return publicAttachment;
  const base =
    publicAttachment && typeof publicAttachment === 'object' && !Array.isArray(publicAttachment)
      ? publicAttachment
      : {};
  return { ...base, [MESSAGE_REACTION_KEY]: reactions };
};

const serializeMention = (mention) => ({
  id: mention.id,
  token: mention.token,
  label: mention.label,
  kind: mention.kind,
  problem: mention.problem
    ? {
        id: mention.problem.id,
        displayId: mention.problem.displayId || mention.problem.id,
      }
    : null,
  test: mention.exam
    ? {
        id: mention.exam.id,
        name: readEncrypted(mention.exam, 'name', 'nameCiphertext', mention.exam.name || ''),
        competition: readEncrypted(
          mention.exam,
          'competition',
          'competitionCiphertext',
          mention.exam.competition || ''
        ),
      }
    : null,
});

const serializeComment = (comment, userId) => ({
  id: comment.id,
  postId: comment.postId,
  parentId: comment.parentId,
  body: comment.isDeleted ? DELETED_MESSAGE : plainBody(comment),
  attachment: comment.attachment || null,
  isDeleted: comment.isDeleted,
  isPinned: !!comment.isPinned,
  pinnedAt: comment.pinnedAt || null,
  pinnedById: comment.pinnedById || null,
  author: comment.isDeleted ? null : serializeUser(comment.author),
  votes: serializeVoteSummary(comment.votes || [], userId),
  reactions: serializeReactions(comment.reactions || [], userId),
  createdAt: comment.createdAt,
  updatedAt: comment.updatedAt,
});

const serializePost = (post, userId) => {
  const comments = (post.comments || []).map((comment) => serializeComment(comment, userId));
  return {
    id: post.id,
    boardId: post.boardId,
    board: post.board,
    title: post.isDeleted ? DELETED_MESSAGE : plainTitle(post),
    body: post.isDeleted ? DELETED_MESSAGE : plainBody(post),
    attachment: post.attachment || null,
    tags: post.tags || [],
    isTeamChat: !!post.isTeamChat,
    channelPath: post.channelPath || null,
    tournamentCode: post.tournamentCode || null,
    mentionTokens: post.mentionTokens || [],
    mentions: (post.mentions || []).map(serializeMention),
    isDeleted: post.isDeleted,
    isArchived: post.isArchived,
    isPinned: !!post.isPinned,
    pinnedAt: post.pinnedAt || null,
    pinnedById: post.pinnedById || null,
    // authorId is intentionally exposed: the live-chat client needs it to
    // identify the viewer's own messages (edit/delete affordances). The
    // author object itself stays privacy-trimmed via serializeUser.
    authorId: post.authorId || null,
    author: post.isDeleted ? null : serializeUser(post.author),
    votes: serializeVoteSummary(post.votes || [], userId),
    reactions: serializeReactions(post.reactions || [], userId),
    comments,
    commentCount: comments.length,
    lastActivityAt: post.lastActivityAt,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };
};

const postInclude = {
  board: true,
  author: true,
  votes: true,
  reactions: true,
  mentions: {
    include: {
      problem: { select: { id: true, displayId: true } },
      exam: {
        select: {
          id: true,
          name: true,
          nameCiphertext: true,
          competition: true,
          competitionCiphertext: true,
        },
      },
    },
  },
  comments: {
    include: {
      author: true,
      votes: true,
      reactions: true,
    },
    orderBy: { createdAt: 'asc' },
  },
};

const parseMentionTokens = (payload) => {
  const tokens = new Set();
  // Bracket form (autocomplete) and plain @word form (hand-typed) — the client
  // renders both, so both must resolve into mention rows.
  String(payload || '')
    .replace(/@\[([^\]]+)\]|(?<=^|[\s(])@([A-Za-z0-9_.:-]+)/g, (_, bracketed, plain) => {
      const clean = String(bracketed || plain || '').trim();
      if (clean) tokens.add(clean);
      return '';
    });
  return [...tokens].slice(0, 20);
};

const memberSelect = {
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
    },
  },
};

const findMentions = async (organizationId, tokens, viewer = null) => {
  if (!tokens.length) return [];
  // People ping dashless (@[TW0017]) while displayIds are stored dashed
  // (TW-0017) — same mismatch as problemLookupWhere. Expand ID-like tokens to
  // both spellings so the mention resolves either way.
  const idTokens = tokens.flatMap((token) => {
    const match = String(token).match(/^([A-Za-z]+)-?(\d+)$/);
    return match
      ? [...new Set([token, `${match[1].toUpperCase()}-${match[2]}`, `${match[1].toUpperCase()}${match[2]}`])]
      : [token];
  });
  const problems = await prisma.problem.findMany({
    where: {
      organizationId,
      OR: [{ id: { in: tokens } }, { displayId: { in: idTokens } }, { displayIdAliases: { hasSome: idTokens } }],
    },
    select: { id: true, displayId: true },
  });
  const tests = await prisma.exam.findMany({
    where: { organizationId },
    select: {
      id: true,
      authorId: true,
      access: true,
      name: true,
      nameCiphertext: true,
      competition: true,
      competitionCiphertext: true,
    },
  });
  const visibleTests = viewer
    ? tests.filter((exam) =>
        canViewExam({
          exam,
          userId: viewer.userId,
          membership: viewer.membership,
          organization: viewer.organization,
        })
      )
    : tests;
  const memberships = await prisma.organizationMembership.findMany({
    where: { organizationId, status: 'approved' },
    select: memberSelect,
  });

  const lowerTokens = new Map(tokens.map((token) => [token.toLowerCase(), token]));
  const mentions = [];

  // Match organization members
  memberships.forEach((m) => {
    const firstName = readEncrypted(m.user, 'firstName', 'firstNameCiphertext', m.user.firstName || '');
    const lastName = readEncrypted(m.user, 'lastName', 'lastNameCiphertext', m.user.lastName || '');
    const fullName = `${firstName} ${lastName}`.trim();
    const initials = m.user.initials || '';
    const email = readEncrypted(m.user, 'email', 'emailCiphertext', m.user.email || '');

    tokens.forEach((token) => {
      const tl = token.toLowerCase();
      if (
        (fullName && tl === fullName.toLowerCase()) ||
        (firstName && tl === firstName.toLowerCase()) ||
        (initials && tl === initials.toLowerCase()) ||
        (fullName && tl === fullName.toLowerCase().replace(/\s+/g, '')) ||
        (email && tl === email.toLowerCase())
      ) {
        mentions.push({
          token,
          label: fullName || token,
          kind: 'user',
          userId: m.user.id,
        });
      }
    });
  });

  problems.forEach((problem) => {
    const label = problem.displayId || problem.id;
    const token = lowerTokens.get(label.toLowerCase()) || lowerTokens.get(problem.id.toLowerCase()) || label;
    mentions.push({ token, label, kind: 'problem', problemId: problem.id });
  });
  visibleTests.forEach((test) => {
    const name = readEncrypted(test, 'name', 'nameCiphertext', test.name || '');
    const competition = readEncrypted(test, 'competition', 'competitionCiphertext', test.competition || '');
    [name, `${competition} — ${name}`].filter(Boolean).forEach((candidate) => {
      const token = lowerTokens.get(candidate.toLowerCase());
      if (token) mentions.push({ token, label: candidate, kind: 'exam', examId: test.id });
    });
  });
  const seen = new Set();
  return mentions.filter((mention) => {
    const key = `${mention.kind}:${mention.problemId || mention.examId || mention.userId || mention.token}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const createMentions = async (postId, mentions) => {
  if (!mentions.length) return;
  await prisma.discussionMention.createMany({
    data: mentions.map((mention) => ({
      postId,
      token: mention.token,
      label: mention.label,
      kind: mention.kind,
      problemId: mention.problemId || null,
      examId: mention.examId || null,
    })),
  });
};

const notifyMentionedUsers = async ({ organizationId, mentions, authorId, postId, postTitle, previewText }) => {
  const userMentions = (mentions || []).filter((m) => m.kind === 'user' && m.userId && m.userId !== authorId);
  if (!userMentions.length) return;
  try {
    const author = await prisma.user.findUnique({
      where: { id: authorId },
      select: { firstName: true, firstNameCiphertext: true, lastName: true, lastNameCiphertext: true },
    });
    const authorName = author
      ? `${readEncrypted(author, 'firstName', 'firstNameCiphertext', author.firstName || '')} ${readEncrypted(author, 'lastName', 'lastNameCiphertext', author.lastName || '')}`.trim()
      : 'Someone';

    await privilegedDb.notification.createMany({
      data: userMentions.map((m) => ({
        userId: m.userId,
        organizationId,
        type: 'discussion_mention',
        title: `${authorName} mentioned you in discussions`,
        message: postTitle
          ? `${authorName} mentioned you in "${postTitle}": ${String(previewText || '').slice(0, 120)}`
          : `${authorName} mentioned you in a comment: ${String(previewText || '').slice(0, 120)}`,
        actionPath: `/discussions/${postId}`,
      })),
    });
  } catch (err) {
    console.error('Failed to notify mentioned users:', err.message);
  }
};


const serializeMember = (membership, viewerUserId = null, viewerCanAdmin = false) => {
  const isSelf = membership.user?.id === viewerUserId;
  return {
    id: membership.user.id,
    membershipId: membership.id,
    role: membership.role,
    name: `${readEncrypted(membership.user, 'firstName', 'firstNameCiphertext', membership.user.firstName || '')} ${readEncrypted(membership.user, 'lastName', 'lastNameCiphertext', membership.user.lastName || '')}`.trim(),
    // 0b (2026-08-16 phase-2 brief): member emails are encrypted fields —
    // they reach the wire only for the member themself or staff, never for
    // arbitrary org members.
    email:
      viewerCanAdmin || isSelf
        ? readEncrypted(membership.user, 'email', 'emailCiphertext', membership.user.email || '')
        : null,
    initials: membership.user.initials,
  };
};

const serializeConversation = (conversation, userId, viewerCanAdmin = false) => {
  const messages = (conversation.messages || []).map((message) => {
    const { attachment, reactions } = splitMessageAttachment(message.attachment);
    return {
      id: message.id,
      senderId: message.senderId,
      body: message.isDeleted ? DELETED_MESSAGE : plainBody(message),
      attachment,
      isDeleted: message.isDeleted,
      isPinned: !!message.isPinned,
      pinnedAt: message.pinnedAt || null,
      pinnedById: message.pinnedById || null,
      reactions: serializeReactions(reactions, userId),
      sender: message.isDeleted ? null : serializeUser(message.sender),
      createdAt: message.createdAt,
    };
  });
  const title = readEncrypted(conversation, 'title', 'titleCiphertext', conversation.title || '');
  return {
    id: conversation.id,
    title,
    isGroup: conversation.isGroup,
    kind: conversation.kind === 'announcement' ? 'announcement' : 'text',
    members: (conversation.members || []).map((member) =>
      serializeMember({ ...member, id: member.id, role: '', status: 'approved' }, userId, viewerCanAdmin)
    ),
    messages,
    unread: (conversation.messages || []).filter(
      (message) =>
        message.senderId !== userId &&
        message.createdAt >
          (conversation.members || []).find((member) => member.userId === userId)?.lastReadAt
    ).length,
    lastMessageAt: conversation.lastMessageAt,
    createdAt: conversation.createdAt,
  };
};

const setVote = async ({ req, res, postId = null, commentId = null }) => {
  try {
    if (postId) {
      const post = await prisma.discussionPost.findFirst({
        where: { id: postId, organizationId: req.activeOrganization.id },
      });
      if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    }
    if (commentId) {
      const comment = await prisma.discussionComment.findFirst({
        where: { id: commentId, post: { organizationId: req.activeOrganization.id } },
      });
      if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    }
    const value = Number(req.body.value) > 0 ? 1 : Number(req.body.value) < 0 ? -1 : 0;
    if (!value) {
      await prisma.discussionVote.deleteMany({ where: { postId, commentId, userId: req.userId } });
    } else {
      const where = postId
        ? { postId_userId: { postId, userId: req.userId } }
        : { commentId_userId: { commentId, userId: req.userId } };
      await prisma.discussionVote.upsert({
        where,
        update: { value },
        create: { postId, commentId, userId: req.userId, value },
      });
    }
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SAVE_VOTE', 'Failed to save vote.');
  }
};


const toggleReaction = async ({ req, res, postId = null, commentId = null }) => {
  try {
    if (postId) {
      const post = await prisma.discussionPost.findFirst({
        where: { id: postId, organizationId: req.activeOrganization.id },
      });
      if (!post) return sendError(res, 404, 'POST_NOT_FOUND', 'Post not found.');
    }
    if (commentId) {
      const comment = await prisma.discussionComment.findFirst({
        where: { id: commentId, post: { organizationId: req.activeOrganization.id } },
      });
      if (!comment) return sendError(res, 404, 'REPLY_NOT_FOUND', 'Reply not found.');
    }
    const reaction = String(req.body.reaction || '').trim();
    if (!DISCUSSION_REACTIONS.includes(reaction))
      return sendError(res, 400, 'UNSUPPORTED_REACTION', 'Unsupported reaction.');
    const existing = await prisma.discussionReaction.findFirst({
      where: postId
        ? { postId, userId: req.userId, reaction }
        : { commentId, userId: req.userId, reaction },
    });
    if (existing) {
      await prisma.discussionReaction.delete({ where: { id: existing.id } });
      return res.json({ active: false });
    }
    try {
      await prisma.discussionReaction.create({
        data: { postId: postId || null, commentId: commentId || null, userId: req.userId, reaction },
      });
      res.json({ active: true });
    } catch (createError) {
      if (createError?.code === 'P2002') {
        return res.json({ active: true });
      }
      throw createError;
    }
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SAVE_REACTION', 'Failed to save reaction.');
  }
};

export { express, crypto, fs, path, multer, sendError, prisma, privilegedDb, canAdministerContent, canManageDiscussionBoards, canManageWorkspace, canModerateDiscussions, getOrganizationEntitlement, encryptedWrite, readEncrypted, serializeUser, uploadProof, downloadProof, ATTACH_DIR, ATTACH_MAX, ATTACH_TYPES, attachUpload, safeAttachmentType, safeAttachmentPath, sanitizeFileName, DEFAULT_BOARDS, DELETED_MESSAGE, PAID_PLAN_IDS, DISCUSSION_REACTIONS, slugify, cleanTags, secureValue, plainTitle, plainBody, isPlanActive, planPayload, requirePaid, ensureDefaultBoards, archiveInactivePosts, serializeVoteSummary, serializeReactions, serializeMention, serializeComment, serializePost, postInclude, parseMentionTokens, memberSelect, findMentions, createMentions, notifyMentionedUsers, serializeMember, serializeConversation, setVote, toggleReaction, splitMessageAttachment, withMessageReactions };
