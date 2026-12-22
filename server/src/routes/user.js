import express from 'express';
import { sendError } from '../lib/apiError.js';
import bcrypt from 'bcryptjs';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canAdministerContent, getCurrentOrganization, sanitizeHexColor, THEME_COLOR_FIELDS } from '../lib/organization.js';
import { serializeFeedback, serializeProblem, serializeUser, userSecureData } from '../lib/secureRecords.js';
import {
  emailIdentityFilters,
  emailIndex,
  normalizeEmail,
  passwordInput,
  publicEmailPlaceholder,
  readEncrypted,
  shouldUsePepperedPasswords,
} from '../lib/security.js';
import {
  findScratchpadDraft,
  normalizeShareRecipientIds,
  sharedDraftPayload,
} from '../lib/draftSharing.js';
import { updateSupabaseEmail, updateSupabasePassword } from '../lib/supabase.js';
import { regenerateProblemDisplayIds, generateProblemDisplayId } from '../lib/problemIds.js';
import { generateOtpCode, hashOtp, OTP_TTL_MS } from '../lib/otp.js';
import { mailConfigured, sendTransactionalEmail } from '../lib/mail.js';
import { archiveCutoff, bulkNotificationAction, NOTIFICATION_CATEGORIES, notificationScope, presentNotification, pruneNotificationArchive } from '../lib/notificationInbox.js';
import { normalizeProfilePhoto } from '../lib/profilePhoto.js';
import { dismissScoutProblemFinding } from '../lib/scoutProblemAudit.js';
import {
  refreshScoutDailyBriefForUser,
  removeScoutFindingFromCachedBrief,
  scoutDailyBriefAllowed,
} from '../lib/scoutDailyBrief.js';

const router = express.Router();

// Heal rows that never received a human displayId (imports, probes, races).
const assignMissingDisplayIds = async (prismaClient, { organization, author, problems }) => {
  if (!Array.isArray(problems) || !problems.length) return problems;
  const next = [...problems];
  for (let i = 0; i < next.length; i += 1) {
    if (next[i].displayId) continue;
    try {
      const displayId = await generateProblemDisplayId(prismaClient, {
        organization,
        user: author,
        topics: next[i].topics,
      });
      const updated = await prismaClient.problem.update({
        where: { id: next[i].id },
        data: { displayId },
        select: { displayId: true },
      });
      next[i] = { ...next[i], displayId: updated.displayId };
    } catch (err) {
      console.warn('Could not mint displayId for problem', next[i].id, err?.code || err?.message);
    }
  }
  return next;
};

// Author code: user-chosen 1-4 alphanumeric characters, uppercased (WS16).
const normalizeAuthorCode = (value) =>
  String(value || '')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);

const compareUserPassword = async (user, password) => {
  if (user.passwordVersion >= 2) {
    return bcrypt.compare(passwordInput(password), user.password);
  }
  return bcrypt.compare(password, user.password);
};

const inboxScope = async (req) => notificationScope(req.userId, (await getCurrentOrganization(prisma, req.userId)).id);

router.get('/notifications', authenticate, async (req, res) => {
  try {
    // The bell is a flyout and asks for nothing; the Inbox is a surface and
    // asks for a page of history. Capped either way, so a caller cannot use
    // this endpoint to walk the whole table.
    const requested = Number.parseInt(req.query?.limit, 10);
    const take = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 100) : 25;

    const scope = await inboxScope(req);
    await pruneNotificationArchive(prisma, scope);
    const state = req.query.state || 'active';
    if (!['active', 'archive', 'all'].includes(state)) {
      return sendError(res, 400, 'INVALID_INBOX_STATE', 'Choose active, archive, or all.');
    }
    const search = String(req.query.search || '').trim().slice(0, 200);
    const category = String(req.query.category || '');
    const searchFilters = [];
    if (search) searchFilters.push({ OR: [
      { title: { contains: search, mode: 'insensitive' } },
      { message: { contains: search, mode: 'insensitive' } },
      { problem: { displayId: { contains: search, mode: 'insensitive' } } },
    ] });
    const categoryFilters = [];
    if (category) {
      const needles = NOTIFICATION_CATEGORIES[category];
      if (!needles) return sendError(res, 400, 'INVALID_NOTIFICATION_CATEGORY', 'Unknown notification category.');
      categoryFilters.push({ OR: needles.map((needle) => ({ type: { contains: needle, mode: 'insensitive' } })) });
    }
    const hideReviewedStalePrompt = {
      OR: [
        { type: { not: 'stale_review_prompt' } },
        { problem: { is: { feedbacks: { none: {} } } } },
      ],
    };
    const visibleNotificationScope = {
      ...scope,
      AND: [...scope.AND, hideReviewedStalePrompt],
    };
    // Keep the category-independent base so every tab can report its own
    // total. Deriving these from the current page undercounts as soon as
    // pagination or a category filter narrows the loaded rows.
    const baseWhere = {
      ...visibleNotificationScope,
      AND: [...visibleNotificationScope.AND, ...searchFilters],
      ...(state === 'all' ? {} : { archivedAt: state === 'archive' ? { gt: archiveCutoff() } : null }),
      ...(req.query.unread === 'true' ? { isRead: false } : {}),
    };
    const where = categoryFilters.length
      ? { ...baseWhere, AND: [...baseWhere.AND, ...categoryFilters] }
      : baseWhere;
    const inbox = req.query.inbox === 'true';
    const skip = Math.min(Math.max(Number.parseInt(req.query.offset, 10) || 0, 0), 10000);
    const notifications = await prisma.notification.findMany({
      where,
      include: {
        problem: {
          select: {
            id: true,
            displayId: true,
            stage: true,
            eloRating: true,
            topics: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: inbox ? take + 1 : take,
      skip,
    });
    const list = notifications.slice(0, take).map(presentNotification);
    if (!inbox) return res.json(list);
    const categoryCounts = Object.fromEntries(
      await Promise.all(
        Object.entries(NOTIFICATION_CATEGORIES).map(async ([name, needles]) => {
          const count = await prisma.notification.count({
            where: {
              ...baseWhere,
              AND: [
                ...baseWhere.AND,
                { OR: needles.map((needle) => ({ type: { contains: needle, mode: 'insensitive' } })) },
              ],
            },
          });
          return [name, count];
        }),
      ),
    );
    const [total, scopeTotal, unreadCount, activeCount, archiveCount] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.count({ where: baseWhere }),
      prisma.notification.count({ where: { ...visibleNotificationScope, archivedAt: null, isRead: false } }),
      prisma.notification.count({ where: { ...visibleNotificationScope, archivedAt: null } }),
      prisma.notification.count({ where: { ...visibleNotificationScope, archivedAt: { gt: archiveCutoff() } } }),
    ]);
    res.json({ notifications: list, total, scopeTotal, unreadCount, activeCount, archiveCount, categoryCounts, hasMore: notifications.length > take });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_NOTIFICATIONS', 'Failed to fetch notifications');
  }
});

router.post('/notifications/bulk', authenticate, async (req, res) => {
  let operation;
  try {
    operation = bulkNotificationAction(req.body);
  } catch (error) {
    return sendError(res, 400, 'INVALID_NOTIFICATION_ACTION', error.message);
  }
  try {
    const scope = await inboxScope(req);
    await pruneNotificationArchive(prisma, scope);
    const where = { ...scope, id: { in: operation.ids } };
    // Reject the whole batch if even one ID is foreign/missing. Do not reveal
    // which one, and do not partially mutate the caller's selection.
    if (await prisma.notification.count({ where }) !== operation.ids.length) {
      return sendError(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
    const result = operation.action === 'delete'
      ? await prisma.notification.deleteMany({ where })
      : await prisma.notification.updateMany({ where, data: operation.data });
    res.json({ ok: true, updated: result.count });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_NOTIFICATIONS', 'Could not update the selected notifications.');
  }
});

router.patch('/notifications/:id/read', authenticate, async (req, res) => {
  if (req.body?.isRead !== undefined && typeof req.body.isRead !== 'boolean') {
    return sendError(res, 400, 'INVALID_READ_STATE', 'isRead must be true or false.');
  }
  try {
    const scope = await inboxScope(req);
    await pruneNotificationArchive(prisma, scope);
    const notification = await prisma.notification.findFirst({ where: { ...scope, id: req.params.id } });
    if (!notification) {
      return sendError(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
    const updated = await prisma.notification.update({
      where: { id: req.params.id },
      data: { isRead: req.body?.isRead ?? true },
    });
    res.json(updated);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_NOTIFICATION', 'Failed to update notification');
  }
});

// Reading an inbox one row at a time is a request per row, so the surface has
// a single action for the same job. Scoped to the caller's own rows by the
// where clause, and again by the row policy on the least-privilege connection.
router.post('/notifications/read-all', authenticate, async (req, res) => {
  if (req.body?.isRead !== undefined && typeof req.body.isRead !== 'boolean') {
    return sendError(res, 400, 'INVALID_READ_STATE', 'isRead must be true or false.');
  }
  try {
    const isRead = req.body?.isRead ?? true;
    const result = await prisma.notification.updateMany({
      where: { ...(await inboxScope(req)), isRead: !isRead, archivedAt: null },
      data: { isRead },
    });
    res.json({ ok: true, updated: result.count });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_MARK_NOTIFICATIONS_READ', 'Failed to mark notifications as read');
  }
});

// Legacy Dismiss now archives. Permanent deletion is an explicit bulk action.
router.delete('/notifications/:id', authenticate, async (req, res) => {
  try {
    const scope = await inboxScope(req);
    await pruneNotificationArchive(prisma, scope);
    const notification = await prisma.notification.findFirst({ where: { ...scope, id: req.params.id } });
    if (!notification) {
      return sendError(res, 404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
    await prisma.notification.update({ where: { id: req.params.id }, data: { archivedAt: new Date() } });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_NOTIFICATION', 'Failed to delete notification');
  }
});

router.delete('/notifications', authenticate, async (req, res) => {
  try {
    const result = await prisma.notification.updateMany({
      where: { ...(await inboxScope(req)), isRead: true, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    res.json({ ok: true, deleted: result.count });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CLEAR_NOTIFICATIONS', 'Failed to clear read notifications');
  }
});

// Get user profile (own)
router.get('/profile', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        email: true,
        emailCiphertext: true,
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
        mathExp: true,
        mathExpCiphertext: true,
        photoUrl: true,
        isAdmin: true,
        solverElo: true,
        authorElo: true,
        eloHistory: true,
        preferences: true,
        problems: {
          where: { authorId: req.userId },
          select: {
            id: true,
            displayId: true,
            organizationId: true,
            latex: true,
            latexCiphertext: true,
            topics: true,
            stage: true,
            difficulty: true,
            endorsements: true,
            eloRating: true,
            examType: true,
            feedbacks: {
              select: { id: true, needsReview: true, resolved: true, isEndorsement: true },
            },
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (user?.problems)
      user.problems = user.problems.filter((problem) => problem.organizationId === organization.id);
    if (user?.problems?.length) {
      user.problems = await assignMissingDisplayIds(prisma, {
        organization,
        author: user,
        problems: user.problems,
      });
    }
    res.json({
      ...serializeUser(user),
      problems: (user?.problems || []).map(serializeProblem),
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_PROFILE', 'Failed to fetch profile');
  }
});

// Update profile
router.put('/profile', authenticate, async (req, res) => {
  try {
    const { firstName, lastName, mathExp, initials, preferences, photoUrl } = req.body;
    const data = userSecureData({ firstName, lastName, mathExp });
    if (preferences !== undefined && typeof preferences === 'object' && !Array.isArray(preferences)) {
      data.preferences = preferences;
    }
    // Profile photo: undefined leaves the stored photo alone, null/'' removes
    // it, a validated small data URL replaces it (see lib/profilePhoto.js).
    const photo = normalizeProfilePhoto(photoUrl);
    if (photo.error) return sendError(res, 400, 'INVALID_PROFILE_PHOTO', photo.error);
    if (photo.value !== undefined) data.photoUrl = photo.value;

    // Author-code change: enforce 1-3 chars + org-scoped uniqueness, then
    // rekey every problem the user authored so displayIds follow the new
    // code (old IDs preserved in aliases, so live/grading references hold).
    let authorCodeChanged = false;
    if (initials !== undefined) {
      const code = normalizeAuthorCode(initials);
      if (!code) return sendError(res, 400, 'AUTHOR_CODE_REQUIRED', 'Author code is required.');
      const current = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { initials: true, activeOrganizationId: true },
      });
      const taken = await prisma.user.findFirst({
        where: {
          initials: code,
          id: { not: req.userId },
          organizationMemberships: {
            some: { organizationId: current?.activeOrganizationId || '', status: 'approved' },
          },
        },
        select: { id: true },
      });
      if (taken) {
        return sendError(
          res,
          409,
          'AUTHOR_CODE_TAKEN',
          'That author code is already used by someone in this workspace. Pick another.'
        );
      }
      data.initials = code;
      authorCodeChanged = current?.initials !== code;
    }

    const user = await prisma.user.update({
      where: { id: req.userId },
      data,
      select: {
        id: true,
        email: true,
        emailCiphertext: true,
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
        mathExp: true,
        mathExpCiphertext: true,
        photoUrl: true,
        isAdmin: true,
        solverElo: true,
        authorElo: true,
        eloHistory: true,
        preferences: true,
        activeOrganizationId: true,
      },
    });

    if (authorCodeChanged && user.activeOrganizationId) {
      const organization = await prisma.organization.findUnique({
        where: { id: user.activeOrganizationId },
      });
      if (organization) {
        await regenerateProblemDisplayIds(prisma, { organization });
      }
    }

    res.json(serializeUser(user));
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_PROFILE', 'Failed to update profile');
  }
});

// Private Drafts: LaTeX files for personal drafting, exposed at the historical
// /user/scratchpad endpoint so existing clients keep their saved work.
const DEFAULT_SCRATCHPAD_LATEX = `% PROSE Drafts
% Private LaTeX drafts synced to your account.
% Write freely. Use "Turn into problem" when an idea is ready.

\\section*{Problem Ideas}

Evaluate the improper integral
\\[
  \\int_0^\\infty \\frac{\\ln(1+x^2)}{1+x^2} \\, dx
\\]
and justify each exchange of limits.

\\vspace{1em}
\\noindent
Let $ABC$ be an acute triangle with circumcircle $\\Gamma$ and orthocenter $H$.
The tangent to $\\Gamma$ at $A$ intersects the line $BC$ at $P$.
Prove that the midpoint of $AH$ lies on the radical axis of the circumcircles of $\\triangle ABH$ and $\\triangle ACH$.
`;

const scratchpadPersonName = (person) => {
  const first = readEncrypted(person, 'firstName', 'firstNameCiphertext', person?.firstName || '');
  const last = readEncrypted(person, 'lastName', 'lastNameCiphertext', person?.lastName || '');
  return `${first || ''} ${last || ''}`.trim() || 'Workspace member';
};

const defaultScratchpad = () => ({
  content: DEFAULT_SCRATCHPAD_LATEX,
  files: [
    {
      id: 'starter-draft',
      name: 'Problem ideas',
      content: DEFAULT_SCRATCHPAD_LATEX,
      tags: ['Ideas'],
      updatedAt: null,
    },
  ],
  activeFileId: 'starter-draft',
  updatedAt: null,
});

router.get('/scratchpad', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const shares = await prisma.draftShare.findMany({
      where: { recipientId: req.userId, organizationId: organization.id },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { ownerId: true, draftId: true, updatedAt: true, canEdit: true },
    });
    const ownerIds = [...new Set(shares.map((share) => share.ownerId))].filter(
      (ownerId) => ownerId !== req.userId
    );
    const people = await prisma.user.findMany({
      where: { id: { in: [req.userId, ...ownerIds] } },
      select: {
        id: true,
        preferences: true,
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
      },
    });
    const peopleById = new Map(people.map((person) => [person.id, person]));
    const me = peopleById.get(req.userId);
    const prefs =
      me?.preferences && typeof me.preferences === 'object' && !Array.isArray(me.preferences)
        ? me.preferences
        : {};
    const scratchpad = prefs.scratchpad || defaultScratchpad();

    const sharedFiles = shares.flatMap((share) => {
      const owner = peopleById.get(share.ownerId);
      if (!owner) return [];
      const file = findScratchpadDraft(owner.preferences, share.draftId);
      const payload = sharedDraftPayload({
        file,
        owner: {
          id: owner.id,
          name: scratchpadPersonName(owner),
          initials: owner.initials || null,
        },
        sharedAt: share.updatedAt,
        canEdit: share.canEdit === true && !file?.problem,
      });
      return payload ? [payload] : [];
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({ ...scratchpad, sharedFiles });
  } catch (error) {
    console.error('Load scratchpad error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_SCRATCHPAD', 'Failed to load your drafts');
  }
});

/* ── Share a personal draft ──────────────────────────────────────
   Draft content stays in the owner's preferences JSON; DraftShare is the
   queryable, per-draft reader list. Only the owner can read or replace it. */
router.get('/drafts/:draftId/shares', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const owner = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const draftFile = findScratchpadDraft(owner?.preferences, req.params.draftId);
    if (!draftFile) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }

    const [shareRows, memberships] = await Promise.all([
      prisma.draftShare.findMany({
        where: { ownerId: req.userId, draftId: req.params.draftId, organizationId: organization.id },
        orderBy: { createdAt: 'asc' },
        select: { recipientId: true, createdAt: true, canEdit: true },
      }),
      prisma.organizationMembership.findMany({
        where: {
          organizationId: organization.id,
          status: 'approved',
          userId: { not: req.userId },
        },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              firstNameCiphertext: true,
              lastName: true,
              lastNameCiphertext: true,
              initials: true,
              disabled: true,
            },
          },
        },
      }),
    ]);

    const candidates = memberships
      .filter((membership) => membership.user && !membership.user.disabled)
      .map((membership) => ({
        userId: membership.user.id,
        name: scratchpadPersonName(membership.user),
        initials: membership.user.initials || null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const candidateById = new Map(candidates.map((person) => [person.userId, person]));
    const shares = shareRows.map((share) => {
      const person = candidateById.get(share.recipientId);
      return {
        userId: share.recipientId,
        name: person?.name || 'Former member',
        initials: person?.initials || null,
        canEdit: draftFile.problem ? false : share.canEdit === true,
        sharedAt: share.createdAt,
      };
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({ shares, candidates, supportsEdit: !draftFile.problem });
  } catch (error) {
    console.error('Load draft shares error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_DRAFT_SHARES', 'Could not load who can see this draft.');
  }
});

router.put('/drafts/:draftId/shares', authenticate, async (req, res) => {
  try {
    if (!Array.isArray(req.body?.recipientIds)) {
      return sendError(res, 400, 'INVALID_SHARE_LIST', 'Send a list of people to share with.');
    }
    if (req.body.recipientIds.length > 50) {
      return sendError(res, 400, 'TOO_MANY_DRAFT_RECIPIENTS', 'Share this draft with 50 people or fewer.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const owner = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const draftFile = findScratchpadDraft(owner?.preferences, req.params.draftId);
    if (!draftFile) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }

    const recipientIds = normalizeShareRecipientIds(req.body.recipientIds, {
      excludeUserId: req.userId,
    });
    const requestedEditorIds = normalizeShareRecipientIds(req.body.editorIds, {
      excludeUserId: req.userId,
    });
    const editorIds = draftFile.problem
      ? []
      : requestedEditorIds.filter((id) => recipientIds.includes(id));
    if (recipientIds.length) {
      const members = await prisma.organizationMembership.findMany({
        where: {
          organizationId: organization.id,
          status: 'approved',
          userId: { in: recipientIds },
        },
        select: { userId: true },
      });
      const allowed = new Set(members.map((member) => member.userId));
      if (recipientIds.some((id) => !allowed.has(id))) {
        return sendError(
          res,
          400,
          'DRAFT_RECIPIENT_NOT_IN_WORKSPACE',
          'Everyone you share with must be an approved workspace member.'
        );
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.draftShare.deleteMany({
        where: { ownerId: req.userId, draftId: req.params.draftId, organizationId: organization.id },
      });
      if (recipientIds.length) {
        await tx.draftShare.createMany({
          data: recipientIds.map((recipientId) => ({
            organizationId: organization.id,
            ownerId: req.userId,
            draftId: req.params.draftId,
            recipientId,
            canEdit: editorIds.includes(recipientId),
          })),
        });
      }
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({ ok: true, recipientIds, editorIds, recipientCount: recipientIds.length });
  } catch (error) {
    console.error('Update draft shares error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_DRAFT_SHARES', 'Could not update who can see this draft.');
  }
});

/* A view-only recipient can ask the owner for more. The request is delivered
   through the owner's Inbox; sharing stays an owner-controlled decision, so
   this route intentionally does not widen the ACL. */
router.post('/drafts/:ownerId/:draftId/request-access', authenticate, async (req, res) => {
  try {
    const { ownerId, draftId } = req.params;
    if (!ownerId || !draftId || ownerId === req.userId) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const share = await prisma.draftShare.findFirst({
      where: {
        organizationId: organization.id,
        ownerId,
        draftId,
        recipientId: req.userId,
      },
      select: { id: true, canEdit: true },
    });
    if (!share) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }
    if (share.canEdit) {
      return res.json({ ok: true, canEdit: true, requestedAt: null });
    }

    const [owner, requester] = await Promise.all([
      prisma.user.findUnique({ where: { id: ownerId }, select: { preferences: true } }),
      prisma.user.findUnique({
        where: { id: req.userId },
        select: {
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
        },
      }),
    ]);
    const draft = findScratchpadDraft(owner?.preferences, draftId);
    if (!draft) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }

    const actionPath = `/drafts/${encodeURIComponent(draftId)}`;
    // The recipient is the owner, so this cannot use the caller-scoped client:
    // Notification has no INSERT policy for ordinary users.
    const recent = await privilegedDb.notification.findFirst({
      where: {
        userId: ownerId,
        organizationId: organization.id,
        type: 'draft_access_request',
        actionPath,
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      select: { createdAt: true },
    });
    let requestedAt = recent?.createdAt || null;
    if (!recent) {
      const requesterName = scratchpadPersonName(requester);
      const created = await privilegedDb.notification.create({
        data: {
          userId: ownerId,
          organizationId: organization.id,
          type: 'draft_access_request',
          title: 'Edit access requested',
          message: `${requesterName} requested edit access to “${String(draft.name || 'your draft').trim() || 'your draft'}”.`,
          actionPath,
        },
        select: { createdAt: true },
      });
      requestedAt = created.createdAt;
    }

    res.set('Cache-Control', 'private, no-store');
    res.json({ ok: true, canEdit: false, requestedAt });
  } catch (error) {
    console.error('Request draft access error:', error);
    sendError(res, 500, 'FAILED_TO_REQUEST_DRAFT_ACCESS', 'Could not send the access request.');
  }
});

/* A recipient with an edit grant writes one shared scratchpad file. The
   owner's other files are preserved; only this file's fields move. */
router.put('/shared-drafts/:ownerId/:draftId', authenticate, async (req, res) => {
  try {
    const { ownerId, draftId } = req.params;
    if (!ownerId || !draftId) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const share = await prisma.draftShare.findFirst({
      where: {
        organizationId: organization.id,
        ownerId,
        draftId,
        recipientId: req.userId,
        canEdit: true,
      },
      select: { id: true },
    });
    if (!share) {
      return sendError(res, 403, 'DRAFT_EDIT_DENIED', 'You do not have edit access to this draft.');
    }

    const owner = await privilegedDb.user.findUnique({
      where: { id: ownerId },
      select: { preferences: true },
    });
    const draft = findScratchpadDraft(owner?.preferences, draftId);
    if (!draft) {
      return sendError(res, 404, 'DRAFT_NOT_FOUND', 'Draft not found');
    }
    if (draft.problem) {
      return sendError(res, 400, 'DRAFT_NOT_EDITABLE', 'Problem drafts stay view only in a shared draft.');
    }

    const content = typeof req.body?.content === 'string' ? req.body.content : draft.content;
    if (typeof content !== 'string' || content.length > 500 * 1024) {
      return sendError(res, 413, 'SCRATCHPAD_TOO_LARGE', 'Draft content exceeds the 500KB limit');
    }
    const name = typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim().slice(0, 180)
      : String(draft.name || 'Untitled draft');
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 12)
      : (Array.isArray(draft.tags) ? draft.tags : []);
    const updatedAt = new Date().toISOString();
    const prefs = owner.preferences && typeof owner.preferences === 'object' && !Array.isArray(owner.preferences)
      ? owner.preferences
      : {};
    const scratchpad = prefs.scratchpad && typeof prefs.scratchpad === 'object' && !Array.isArray(prefs.scratchpad)
      ? prefs.scratchpad
      : {};
    const files = Array.isArray(scratchpad.files) ? scratchpad.files : [];
    const nextFiles = files.map((file) =>
      String(file?.id) === String(draftId)
        ? { ...file, name, content, tags, updatedAt }
        : file
    );
    await privilegedDb.user.update({
      where: { id: ownerId },
      data: {
        preferences: {
          ...prefs,
          scratchpad: { ...scratchpad, files: nextFiles, updatedAt },
        },
      },
    });

    res.set('Cache-Control', 'private, no-store');
    res.json({ ok: true, updatedAt, name, content, tags, canEdit: true });
  } catch (error) {
    console.error('Save shared draft error:', error);
    sendError(res, 500, 'FAILED_TO_SAVE_SHARED_DRAFT', 'Could not save this shared draft.');
  }
});

router.put('/scratchpad', authenticate, async (req, res) => {
  try {
    let { content, files, activeFileId } = req.body;
    if (typeof content !== 'string') {
      if (Array.isArray(files) && files.length > 0) {
        const active = files.find((f) => f.id === activeFileId);
        content = active?.content ?? files[0]?.content ?? '';
      } else if (Array.isArray(files)) {
        content = '';
      } else {
        return sendError(res, 400, 'INVALID_CONTENT', 'Content must be a string');
      }
    }
    if (content.length > 500 * 1024) {
      return sendError(res, 413, 'SCRATCHPAD_TOO_LARGE', 'Draft content exceeds the 500KB limit');
    }
    const current = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const currentPrefs =
      current?.preferences && typeof current.preferences === 'object' && !Array.isArray(current.preferences)
        ? current.preferences
        : {};
    const now = new Date().toISOString();
    const savedFiles = Array.isArray(files) ? files.slice(0, 50) : undefined;
    const updatedPrefs = {
      ...currentPrefs,
      scratchpad: {
        content,
        files: savedFiles,
        activeFileId: typeof activeFileId === 'string' ? activeFileId : undefined,
        updatedAt: now,
      },
    };
    await prisma.user.update({
      where: { id: req.userId },
      data: { preferences: updatedPrefs },
    });

    // A draft deleted by the owner must not leave a recipient with a row that
    // points at nothing. This PUT owns the whole collection, so any shared id
    // absent from it is gone.
    if (savedFiles) {
      const savedIds = savedFiles
        .map((file) => (file && file.id != null ? String(file.id) : ''))
        .filter(Boolean);
      await prisma.draftShare.deleteMany({
        where: {
          ownerId: req.userId,
          ...(savedIds.length ? { draftId: { notIn: savedIds } } : {}),
        },
      });
    }

    res.json({ success: true, updatedAt: now });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SAVE_SCRATCHPAD', 'Failed to save your drafts');
  }
});

// Update user preferences (theme, paneLayout, guideMode, etc.)
router.patch('/preferences', authenticate, async (req, res) => {
  try {
    const { preferences } = req.body;
    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
      return sendError(res, 400, 'INVALID_PREFERENCES', 'Preferences must be an object.');
    }
    const current = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    const currentPrefs =
      current?.preferences && typeof current.preferences === 'object' && !Array.isArray(current.preferences)
        ? current.preferences
        : {};
    const updatedPrefs = { ...currentPrefs, ...preferences };

    // Scout is on by default. An explicit false turns it off for this account;
    // true (or any other value) keeps it on.
    if (Object.prototype.hasOwnProperty.call(preferences, 'scoutEnabled')) {
      updatedPrefs.scoutEnabled = preferences.scoutEnabled !== false;
    }

    // Daily Brief is opt-in and server-generated. Store only a boolean from the
    // client; never let a client forge the cached brief. Turning it off clears
    // the waiting brief immediately.
    if (Object.prototype.hasOwnProperty.call(preferences, 'scoutDailyBriefEnabled')) {
      updatedPrefs.scoutDailyBriefEnabled = preferences.scoutDailyBriefEnabled === true;
    }
    if (updatedPrefs.scoutDailyBriefEnabled === true) {
      if (Object.prototype.hasOwnProperty.call(currentPrefs, 'scoutDailyBrief')) {
        updatedPrefs.scoutDailyBrief = currentPrefs.scoutDailyBrief;
      } else {
        delete updatedPrefs.scoutDailyBrief;
      }
    } else {
      delete updatedPrefs.scoutDailyBrief;
    }

    // Personal color override: accept null to clear, or sanitize lightTheme hex fields.
    if (Object.prototype.hasOwnProperty.call(preferences, 'themeOverride')) {
      if (preferences.themeOverride === null) {
        updatedPrefs.themeOverride = null;
      } else if (
        preferences.themeOverride &&
        typeof preferences.themeOverride === 'object' &&
        !Array.isArray(preferences.themeOverride)
      ) {
        const lightIn = preferences.themeOverride.lightTheme;
        let lightTheme;
        if (lightIn && typeof lightIn === 'object' && !Array.isArray(lightIn)) {
          lightTheme = THEME_COLOR_FIELDS.reduce((next, key) => {
            if (lightIn[key] === undefined) return next;
            const cleaned = sanitizeHexColor(lightIn[key], null);
            if (cleaned) next[key] = cleaned;
            return next;
          }, {});
        }
        updatedPrefs.themeOverride = {
          ...preferences.themeOverride,
          ...(lightTheme ? { lightTheme } : {}),
        };
      }
    }

    const user = await prisma.user.update({
      where: { id: req.userId },
      data: { preferences: updatedPrefs },
      select: { id: true, preferences: true },
    });
    res.json({ preferences: user.preferences });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_PREFERENCES', 'Failed to update preferences');
  }
});

// Dismiss a background Scout finding for its current content. Only the
// problem's author can dismiss it. The checked flag stays true so the same
// content is not audited again. The finding leaves the cached brief at once.
router.post('/scout-findings/:id/dismiss', authenticate, async (req, res) => {
  try {
    const result = await dismissScoutProblemFinding({
      db: privilegedDb,
      findingId: req.params.id,
      userId: req.userId,
    });
    if (!result.ok) {
      return sendError(res, 404, 'SCOUT_FINDING_NOT_FOUND', 'Finding not found.');
    }
    try {
      await removeScoutFindingFromCachedBrief({
        db: privilegedDb,
        userId: req.userId,
        findingId: result.findingId,
      });
    } catch {
      // The finding is already dismissed in the database. Return an error so
      // the client keeps the row and can retry; the dismiss endpoint is
      // idempotent for the author, so the retry also cleans the cached brief.
      return sendError(
        res,
        503,
        'SCOUT_FINDING_BRIEF_CLEANUP_FAILED',
        'Finding dismissed, but the brief could not be refreshed. Try again.'
      );
    }
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DISMISS_SCOUT_FINDING', 'Could not dismiss this finding.');
  }
});

// Rebuild the signed-in member's Daily Brief from their own active workspace
// now and replace the cached copy. The client sends no brief content.
router.post('/daily-brief/regenerate', authenticate, async (req, res) => {
  try {
    const row = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { preferences: true },
    });
    if (!scoutDailyBriefAllowed(row?.preferences)) {
      return sendError(
        res,
        409,
        'DAILY_BRIEF_DISABLED',
        'Turn on Daily Brief in Settings → Scout first.'
      );
    }
    const result = await refreshScoutDailyBriefForUser({
      db: privilegedDb,
      userId: req.userId,
      force: true,
    });
    if (result?.generated && result.brief) {
      return res.json({ ok: true, brief: result.brief });
    }
    if (result?.reason === 'scout_disabled') {
      return sendError(res, 409, 'SCOUT_DISABLED', 'Scout is turned off for this account.');
    }
    if (result?.reason === 'disabled') {
      return sendError(
        res,
        409,
        'DAILY_BRIEF_DISABLED',
        'Turn on Daily Brief in Settings → Scout first.'
      );
    }
    if (result?.reason === 'no_workspace') {
      return sendError(
        res,
        409,
        'DAILY_BRIEF_NO_WORKSPACE',
        'Join an approved workspace to generate a Daily Brief.'
      );
    }
    if (result?.reason === 'unavailable') {
      return sendError(
        res,
        503,
        'DAILY_BRIEF_UNAVAILABLE',
        'Daily Brief is not available right now.'
      );
    }
    return sendError(
      res,
      500,
      'DAILY_BRIEF_FAILED',
      'Could not generate your Daily Brief. Try again.'
    );
  } catch (error) {
    sendError(res, 500, 'DAILY_BRIEF_FAILED', 'Could not generate your Daily Brief. Try again.');
  }
});

router.post('/password', authenticate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return sendError(
        res,
        400,
        'CURRENT_PASSWORD_AND_NEW_PASSWORD_ARE_REQUIRED',
        'Current password and new password are required.'
      );
    }
    if (newPassword.length < 8) {
      return sendError(
        res,
        400,
        'NEW_PASSWORD_MUST_BE_AT_LEAST_8_CHARACTERS',
        'New password must be at least 8 characters.'
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, password: true, passwordVersion: true, supabaseUserId: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const valid = await compareUserPassword(user, currentPassword);
    if (!valid) return sendError(res, 400, 'CURRENT_PASSWORD_IS_INCORRECT', 'Current password is incorrect.');

    if (user.supabaseUserId && !(await updateSupabasePassword(user.supabaseUserId, newPassword))) {
      return sendError(res, 503, 'PASSWORD_SYNC_FAILED', 'Password update is temporarily unavailable. Try again.');
    }
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: req.userId },
        data: {
          sessionVersion: { increment: 1 },
          password: await bcrypt.hash(
            shouldUsePepperedPasswords() ? passwordInput(newPassword) : newPassword,
            10
          ),
          passwordVersion: shouldUsePepperedPasswords() ? 2 : 1,
        },
      });
      await tx.passkeyCredential.deleteMany({ where: { userId: req.userId } });
    });

    res.json({ message: 'Password changed. Sign in again on your devices.' });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CHANGE_PASSWORD', 'Failed to change password.');
  }
});

// Change account email (source of truth: app DB encrypted email + blind
// index; Supabase auth email synced best-effort). Requires the current
// password so a stolen session can't silently retarget reset/notifications.
router.post('/email', authenticate, async (req, res) => {
  try {
    const { currentPassword, newEmail, confirmEmail } = req.body;
    const normalized = normalizeEmail(newEmail);
    const normalizedConfirm = normalizeEmail(confirmEmail || newEmail);
    if (!currentPassword || !normalized) {
      return sendError(
        res,
        400,
        'CURRENT_PASSWORD_AND_NEW_EMAIL_ARE_REQUIRED',
        'Current password and new email are required.'
      );
    }
    if (confirmEmail && normalized !== normalizedConfirm) {
      return sendError(res, 400, 'EMAILS_DO_NOT_MATCH', 'New email and confirmation do not match.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return sendError(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { id: true, password: true, passwordVersion: true, supabaseUserId: true },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');

    const valid = await compareUserPassword(user, currentPassword);
    if (!valid) return sendError(res, 400, 'CURRENT_PASSWORD_IS_INCORRECT', 'Current password is incorrect.');

    const newHash = emailIndex(normalized);
    const existing = await prisma.user.findFirst({
      where: { id: { not: req.userId }, OR: emailIdentityFilters(normalized) },
      select: { id: true },
    });
    if (existing) return sendError(res, 409, 'EMAIL_IN_USE', 'That email is already in use.');

    const secure = userSecureData({ email: normalized });
    const code = generateOtpCode();
    await prisma.user.update({
      where: { id: req.userId },
      data: {
        email: secure.email === normalized ? normalized : publicEmailPlaceholder(normalized),
        emailCiphertext: secure.emailCiphertext,
        emailHash: newHash,
        emailVerifiedAt: null,
        emailVerificationCodeHash: hashOtp(code),
        emailVerificationCodeExpiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    });

    if (mailConfigured()) {
      await sendTransactionalEmail({
        to: normalized,
        subject: 'P.R.O.S.E: Verify your new email address',
        text: `Your 6-digit P.R.O.S.E email verification code is: ${code}\n\nThis code expires in 10 minutes.`,
        html: `<p>Your 6-digit P.R.O.S.E email verification code is: <strong style="font-size:18px;letter-spacing:4px;">${code}</strong></p><p>This code expires in 10 minutes.</p>`,
      });
    }

    // E1: keep the Supabase credential in sync so the dual-mode login doesn't
    // silently drift to the app-JWT fallback. Best-effort and non-fatal.
    if (user.supabaseUserId) {
      await updateSupabaseEmail(user.supabaseUserId, normalized);
    }

    res.json({
      message: 'Email updated. A verification code has been sent to your new address.',
      verificationRequired: true,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_CHANGE_EMAIL', 'Failed to change email.');
  }
});

// Get public user profile by ID (includes problems written AND reviews given)
router.get('/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (req.params.id !== req.userId) {
      const membership = await prisma.organizationMembership.findFirst({
        where: { userId: req.params.id, organizationId: organization.id },
        select: { id: true, status: true },
      });
      const authoredInOrg = membership
        ? true
        : Boolean(
            await prisma.problem.findFirst({
              where: { authorId: req.params.id, organizationId: organization.id },
              select: { id: true },
            })
          );
      const viewerIsManager = canAdministerContent(req.activeMembership, organization);
      // Allow profiles for current members, former members, and anyone who
      // authored org content (so managers can inspect orphaned probe accounts).
      if (!membership && !authoredInOrg && !viewerIsManager) {
        return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
      }
    }
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
        mathExp: true,
        mathExpCiphertext: true,
        photoUrl: true,
        solverElo: true,
        authorElo: true,
        problems: {
          where: { organizationId: organization.id },
          select: {
            id: true,
            displayId: true,
            organizationId: true,
            latex: true,
            latexCiphertext: true,
            topics: true,
            stage: true,
            archiveStatus: true,
            difficulty: true,
            eloRating: true,
            endorsements: true,
            examType: true,
            createdAt: true,
            officialPlacements: { select: { id: true } },
            feedbacks: {
              select: {
                id: true,
                resolved: true,
                needsReview: true,
                isEndorsement: true,
                createdAt: true,
                user: {
                  select: {
                    id: true,
                    firstName: true,
                    firstNameCiphertext: true,
                    lastName: true,
                    lastNameCiphertext: true,
                    initials: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        feedbacks: {
          where: { isEndorsement: false, problem: { organizationId: organization.id } },
          select: {
            id: true,
            problemId: true,
            resolved: true,
            isEndorsement: true,
            createdAt: true,
            problem: {
              select: {
                id: true,
                displayId: true,
                organizationId: true,
                latex: true,
                latexCiphertext: true,
                topics: true,
                stage: true,
                archiveStatus: true,
                difficulty: true,
                endorsements: true,
                createdAt: true,
                officialPlacements: { select: { id: true } },
                feedbacks: {
                  select: {
                    id: true,
                    resolved: true,
                    needsReview: true,
                    isEndorsement: true,
                    createdAt: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
    if (user.problems?.length) {
      user.problems = await assignMissingDisplayIds(prisma, {
        organization,
        author: user,
        problems: user.problems,
      });
    }
    const isSelf = String(req.params.id) === String(req.userId);
    const viewerIsManager = canAdministerContent(req.activeMembership, organization);
    const serialized = serializeUser(user);
    if (!isSelf && !viewerIsManager) {
      delete serialized.solverElo;
      delete serialized.authorElo;
      delete serialized.combinedElo;
      delete serialized.eloHistory;
    }
    res.json({
      ...serialized,
      problems: (user.problems || []).map((problem) =>
        serializeProblem(problem, { viewerId: req.userId })
      ),
      // Review history is part of the member's public workspace record. For a
      // teammate it carries which problem was reviewed, the verdict and the
      // date only: the note and scores are exactly what blind review withholds
      // on the problem itself, so they never ride along here.
      feedbacks: isSelf
        ? (user.feedbacks || []).map((feedback) => ({
            ...serializeFeedback(feedback, { viewerId: req.userId }),
            problem: serializeProblem(feedback.problem, { viewerId: req.userId }),
          }))
        : (user.feedbacks || []).map((feedback) => ({
            id: feedback.id,
            problemId: feedback.problemId,
            resolved: feedback.resolved,
            isEndorsement: feedback.isEndorsement,
            createdAt: feedback.createdAt,
            problem: feedback.problem
              ? serializeProblem(feedback.problem, { viewerId: req.userId })
              : null,
          })),
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_USER_PROFILE', 'Failed to fetch user profile');
  }
});

export default router;
