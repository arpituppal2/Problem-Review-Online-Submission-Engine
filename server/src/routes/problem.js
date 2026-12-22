import express from 'express';
import { markRevealed } from '../lib/revealState.js';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { computeDisplayStatus, isPublishedProblem } from '../lib/problemDisplayStatus.js';

import { canAdministerContent, ensureOrganizationTopics, getCurrentOrganization, hasFeatureAccess, hasPermission } from '../lib/organization.js';
import { getOrganizationManagementPolicy } from '../lib/managementPolicy.js';
import { createProblemWithUniqueDisplayId, findProblemByLocator } from '../lib/problemIds.js';
import { canonicalStatementHash } from '../lib/problemDuplicates.js';
import { ACTIVE_WORK_PROBLEM_WHERE } from '../lib/problemAvailability.js';
import { problemSecureData, serializeProblem } from '../lib/secureRecords.js';
import { canSeeSolution, redactProblem } from '../lib/reviewVisibility.js';
import { attachReviewAttempts } from '../lib/reviewAttemptEvidence.js';
import { canViewExam } from '../lib/examAccess.js';
import { readEncrypted } from '../lib/security.js';
import { buildRevisionSnapshot, decryptRevisionSnapshot, revisionContentHash } from '../lib/revisionSnapshot.js';
import { CREATED_REVISION_KIND, recordCreatedRevision } from '../lib/problemBaselineRevision.js';
import { revisionChangesFrom, revisionRestoreValues } from '../lib/revisionRestore.js';
import { approvalProjection, latestRevisionFor } from '../lib/problemApproval.js';
import { assertPlanAllows } from '../lib/billing.js';
import { checkAttachmentLimits } from '../lib/attachments.js';
import { cleanArchiveTags } from '../lib/archiveTags.js';
import { maybePromoteToContributor } from '../lib/tierProgression.js';
import { runStaleReviewSweep } from '../lib/staleReviewNotifier.js';
import { sendDiscordNotification, DISCORD_COLORS } from '../lib/discord.js';
import { retargetScoutWriteContexts } from '../lib/scoutContext.js';
import { calculateInitialProblemElo } from '../lib/eloEngine.js';
import {
  ELO_APPEAL_DAILY_LIMIT,
  clampEloAppealConfidence,
  generateEloAppeal,
  validateEloAppealRequest,
} from '../lib/eloAppeal.js';
import { indexProblemSearch } from '../lib/searchIndex.js';
import {
  closeScoutFindingsForProblems,
  scoutAuditResetFields,
  scoutContentChanged,
} from '../lib/scoutProblemAudit.js';
import {
  describeProblemState,
  resolveProblemRole,
  transitionsForRole,
  PROBLEM_STAGES,
} from '../lib/problemState.js';

const router = express.Router();

// Stored stage (display uses computeDisplayStatus). Archived is soft-delete.
// Vocabulary lives in problemState.js so the server and the UI cannot drift.
const VALID_STAGES = PROBLEM_STAGES;

// WS9.10: server-side double-submit guard. The client disables the button, but
// a fast double-click can still land two POSTs before React re-renders. Reject
// an identical create from the same user within a short window so one click
// never mints two problems. In-memory TTL matches the app's single-instance
// assumption (presence map, demo state) and needs no schema change.
const recentProblemCreates = new Map(); // `${userId}:${fingerprint}` -> timestamp
const DOUBLE_SUBMIT_WINDOW_MS = 2000;

const problemCreateFingerprint = (body) =>
  JSON.stringify([
    body.latex,
    body.solution || '',
    body.answer || '',
    body.notes || '',
    (body.topics || []).slice().sort(),
    body.difficulty || body.quality || '',
    body.examType || '',

  ]);

// ── A: collaborative editing — presence ────────────────────────────────
// Lightweight in-memory presence for co-editing. Poll-based (no Realtime
// channel), so it is safe: every read/write rides the authenticated API.
// Single-instance assumption matches the rest of the app (in-memory demo
// state, no horizontal scaling today).
const PRESENCE_TTL_MS = 30 * 1000;
const presenceStore = new Map(); // problemId -> Map(userId -> { name, lastSeenAt })

const prunePresence = (problemId) => {
  const viewers = presenceStore.get(problemId);
  if (!viewers) return [];
  const cutoff = Date.now() - PRESENCE_TTL_MS;
  for (const [userId, entry] of viewers) {
    if (entry.lastSeenAt < cutoff) viewers.delete(userId);
  }
  if (viewers.size === 0) presenceStore.delete(problemId);
  return [...viewers.entries()].map(([userId, entry]) => ({ userId, name: entry.name }));
};

// Derive a display name from a selected user row (encrypted firstName/lastName).
const editorDisplayName = (user) => {
  if (!user) return 'Someone';
  const first = readEncrypted(user, 'firstName', 'firstNameCiphertext', '');
  const last = readEncrypted(user, 'lastName', 'lastNameCiphertext', '');
  return `${first} ${last}`.trim() || user.initials || 'Someone';
};

// Create problem
router.post('/', authenticate, async (req, res) => {
  // WS9.10: reject an identical create from the same user within the window.
  // The mark goes down before the create (not after) so two near-simultaneous
  // POSTs both see it; on failure it is removed so a retry is not blocked.
  let dupKey = '';
  try {
    let {
      latex,
      topics,
      quality,
      difficulty: difficultyParam,
      solution,
      answer,
      notes,
      sourceNotes,
      examType,
      subtasks,
    } = req.body;
    const rawDifficulty = difficultyParam !== undefined && difficultyParam !== null ? difficultyParam : quality;
    let difficulty = rawDifficulty !== undefined && rawDifficulty !== null && String(rawDifficulty).trim() !== '' ? rawDifficulty : 5;
    let normalizedTopics = (Array.isArray(topics) ? topics : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean);

    // A draft may be incomplete: it can be saved before the author writes a
    // statement. Submitting still requires content (enforced above the route
    // by the Write composer's validation, and by this flag for API callers).
    const isDraftSave = Boolean(req.body.draft);
    if (!latex || !String(latex).trim()) {
      if (!isDraftSave) {
        return sendError(
          res,
          400,
          'MISSING_REQUIRED_FIELDS_CONTENT',
          'Add the problem statement before submitting.'
        );
      }
      latex = '';
    }

    // 1-Field "Quick Idea Dump" / Scratchpad promotion:
    // Allow authors to dump raw ideas with zero friction (no mandatory tags, effort, solution, or answer).
    dupKey = `${req.userId}:${problemCreateFingerprint({ ...req.body, topics: normalizedTopics })}`;
    const now = Date.now();
    const lastCreate = recentProblemCreates.get(dupKey);
    if (lastCreate && now - lastCreate < DOUBLE_SUBMIT_WINDOW_MS) {
      return sendError(
        res,
        409,
        'DUPLICATE_SUBMIT',
        'This item was just submitted. Refresh to see it — no duplicate was created.'
      );
    }
    recentProblemCreates.set(dupKey, now);
    if (recentProblemCreates.size > 1000) {
      for (const [key, ts] of recentProblemCreates) {
        if (now - ts >= DOUBLE_SUBMIT_WINDOW_MS) recentProblemCreates.delete(key);
      }
    }
    const user = await prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) {
      recentProblemCreates.delete(dupKey);
      return sendError(res, 404, 'USER_NOT_FOUND', 'User not found');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (!isAdmin && !hasFeatureAccess(req.activeMembership, organization, 'write')) {
      recentProblemCreates.delete(dupKey);
      return sendError(
        res,
        403,
        'FEATURE_LOCKED',
        'Problem authoring access is not assigned to your account. Ask your PROSE Manager if you need access to write problems.'
      );
    }
    await assertPlanAllows(prisma, organization, 'problems');
    // Attachments ride inline in the LaTeX, so the size ceiling is enforced on
    // the payload. Before ensureOrganizationTopics: a rejected save must not
    // leave invented tags folded into the catalog.
    const attachmentError = await checkAttachmentLimits(organization, [latex, solution]);
    if (attachmentError) {
      recentProblemCreates.delete(dupKey);
      return sendError(res, attachmentError.status, attachmentError.code, attachmentError.message);
    }
    await ensureOrganizationTopics(prisma, organization, normalizedTopics);

    // The bank must not accumulate clones of the same statement. Compare the
    // normalized fingerprint across this workspace and name the problem the
    // author already has, so the 409 is actionable rather than a dead end.
    const canonicalHash = canonicalStatementHash(latex);
    if (canonicalHash) {
      const duplicate = await prisma.problem.findFirst({
        where: { organizationId: organization.id, canonicalHash },
        select: { displayId: true, id: true },
      });
      if (duplicate) {
        recentProblemCreates.delete(dupKey);
        return sendError(
          res,
          409,
          'DUPLICATE_PROBLEM',
          `This statement is already in the bank as ${duplicate.displayId} — open that problem instead of adding a second copy.`,
          { problemId: duplicate.id, displayId: duplicate.displayId }
        );
      }
    }
    const problem = await createProblemWithUniqueDisplayId(prisma, {
      organization,
      user,
      topics: normalizedTopics,
      data: {
        organizationId: organization.id,

        authorId: req.userId,
        ...problemSecureData({
          latex,
          solution: solution || '',
          answer: answer || '',
          notes: notes || '',
          sourceNotes: sourceNotes || '',
        }),
        topics: normalizedTopics,
        difficulty: String(difficulty),
        eloRating: calculateInitialProblemElo({
          difficulty,
          latex,
          authorElo: user.authorElo || 1500,
          authorSolveCount: user.solveCount || 0,
        }),
        eloConfidence: 0.65,
        eloAttempts: 0,
        stage: 'Idea',
        canonicalHash,
        examType: examType || 'Numerical Response',
        subtasks: subtasks || [],
      },
    });
    const fullProblem = await prisma.problem.findUnique({
      where: { id: problem.id },
      include: {
        author: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
    });
    // History starts with the problem as written, so the first version is the
    // created content rather than the first later edit.
    await recordCreatedRevision(prisma, fullProblem, req.userId).catch(() => {});

    // Keep the blind keyword index in step with the encrypted record.
    await indexProblemSearch(problem.id).catch(() => {});

    // A Scout chat started on Write Problem should point at the published
    // problem, not the old editor. Best-effort: a refresh can never fail the
    // submission or hide the created problem.
    try {
      const draftKeys = Array.isArray(req.body?.sourceDraftKeys)
        ? req.body.sourceDraftKeys
            .map((key) => String(key || '').trim().slice(0, 80))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      await retargetScoutWriteContexts(prisma, {
        userId: req.userId,
        organizationId: organization.id,
        problemId: fullProblem.id,
        problemDisplayId: fullProblem.displayId,
        draftKeys,
        latex,
      });
    } catch (error) {
      console.error('Scout context retarget error:', error);
    }

    // Newcomer tiers: writing counts toward auto-conversion — best-effort,
    // never blocks the create.
    maybePromoteToContributor(prisma, organization, req.userId);

    // Discord webhook notification: broadcast new problem to team channel (strictly metadata-only, zero problem text leakage)
    sendDiscordNotification(prisma, organization.id, {
      event: 'newProblems',
      title: `New Problem Proposed: [${fullProblem.displayId || fullProblem.id}]`,
      description: 'A new problem proposal has been submitted to the tournament problem bank.',
      path: `/problem/${encodeURIComponent(fullProblem.displayId || fullProblem.id)}`,
      fields: [
        { name: 'Author', value: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.initials || 'Anonymous', inline: true },
        { name: 'Difficulty', value: String(fullProblem.difficulty || '5'), inline: true },
        { name: 'Tags', value: (fullProblem.topics || []).join(', ') || 'Idea', inline: true },
      ],
      color: DISCORD_COLORS.BLURPLE,
      author: { name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.initials },
    }).catch(() => {});

    res.json(serializeProblem(fullProblem));
  } catch (error) {
    if (dupKey) recentProblemCreates.delete(dupKey);
    const status = error.statusCode || 500;
    sendError(
      res,
      status,
      'PROBLEM_CREATE_FAILED',
      status >= 500 ? 'Failed to create item' : error.message || 'Failed to create item'
    );
  }
});

// Get all problems
router.get('/', authenticate, async (req, res) => {
  try {
    const { stage, topic, author, search, reviewable, difficulty } = req.query;
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 403, 'NO_TEAM_ACCESS', 'No team access found.');
    }
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const hasInventory = hasFeatureAccess(req.activeMembership, organization, 'inventory');
    const hasFeedback = hasFeatureAccess(req.activeMembership, organization, 'feedback');
    const hasArchive = hasFeatureAccess(req.activeMembership, organization, 'archive');
    const hasWrite = hasFeatureAccess(req.activeMembership, organization, 'write');
    const isOwnAuthorQuery = author && String(author) === String(req.userId);

    const displayStages = ['Idea', 'Needs Review', 'Endorsed', 'Resolved', 'Hall of Fame'];
    const where = { organizationId: organization.id };
    if (reviewable === 'true') {
      if (!isAdmin && !hasFeedback && !hasInventory) {
        return sendError(
          res,
          403,
          'FEATURE_LOCKED',
          'Review access is not assigned to your account.'
        );
      }
      Object.assign(where, ACTIVE_WORK_PROBLEM_WHERE);
      where.authorId = { not: req.userId };
      const mine = await prisma.feedback.findMany({
        where: { userId: req.userId },
        select: { problemId: true },
      });
      const reviewedIds = [...new Set(mine.map((m) => m.problemId))];
      if (reviewedIds.length) where.id = { notIn: reviewedIds };
    } else if (stage === 'Archived') {
      if (!isAdmin && !hasArchive && !hasInventory) {
        return sendError(
          res,
          403,
          'FEATURE_LOCKED',
          'Archive access is not assigned to your account.'
        );
      }
      where.stage = 'Archived';
    } else {
      if (!isAdmin && !hasInventory && !(isOwnAuthorQuery && hasWrite)) {
        return sendError(
          res,
          403,
          'FEATURE_LOCKED',
          'Problem bank access is not assigned to your account. Ask your PROSE Manager if you need access to write or review problems.'
        );
      }
      if (author) where.authorId = author;
      if (!stage || stage === 'all' || displayStages.includes(String(stage))) {
        where.stage = { not: 'Archived' };
      } else {
        where.stage = stage;
      }
    }
    if (topic) where.topics = { has: topic };
    if (difficulty) where.difficulty = String(difficulty);
    if (search) {
      where.OR = [
        { id: { contains: search, mode: 'insensitive' } },
        { displayId: { contains: search, mode: 'insensitive' } },
        { displayIdAliases: { has: search } },
        { latex: { contains: search, mode: 'insensitive' } },
      ];
      // Stored IDs are dashed (TW-0017); a dashless query (TW0017) never
      // contains-matches them, so add exact matches on both spellings.
      const idLike = String(search).trim().match(/^([A-Za-z]+)-?(\d+)$/);
      if (idLike) {
        const spellings = [`${idLike[1].toUpperCase()}-${idLike[2]}`, `${idLike[1].toUpperCase()}${idLike[2]}`];
        where.OR.push({ displayId: { in: spellings } }, { displayIdAliases: { hasSome: spellings } });
      }
    }
    // EXFIL CAP: list endpoints previously returned the entire workspace in
    // one unpaginated response (full LaTeX, answers, feedback threads) — the
    // shape that made "all PW content in 3 minutes" a handful of requests.
    // Cap page size; legitimate UI pages are far smaller. Default 50, max 200.
    const MAX_PAGE_SIZE = 200;
    const DEFAULT_PAGE_SIZE = 50;
    const pageSize = Math.min(
      Math.max(parseInt(req.query.limit, 10) || DEFAULT_PAGE_SIZE, 1),
      MAX_PAGE_SIZE
    );
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const problems = await prisma.problem.findMany({
      where,
      include: {
        author: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
        officialPlacements: true,
        feedbacks: {
          select: {
            id: true,
            problemId: true,
            userId: true,
            isEndorsement: true,
            resolved: true,
            resolutionStatus: true,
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
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    // W: one batched membership lookup so every author carries their
    // commemorative badge through the list (registry table, inventory).
    const authorIds = [...new Set(problems.map((p) => p.author?.id).filter(Boolean))];
    const badgeByAuthor = new Map();
    if (authorIds.length) {
      const memberships = await prisma.organizationMembership.findMany({
        where: { organizationId: organization.id, userId: { in: authorIds } },
        select: { userId: true, badge: true, badgeColor: true },
      });
      for (const m of memberships) badgeByAuthor.set(m.userId, m);
    }
    let result = problems.map((p) => {
      const pData = serializeProblem(p);
      const isAuthor = String(p.authorId) === String(req.userId);
      if (!isAdmin) delete pData.answer;
      // A list is a bulk surface: it never carries solutions, not even for an
      // admin. Reading one requires opening the problem, where the blind-review
      // check applies.
      delete pData.solution;
      const membership = badgeByAuthor.get(p.author?.id);
      if (pData.author && membership) {
        pData.author.badge = membership.badge || null;
        pData.author.badgeColor = membership.badgeColor || null;
      }
      pData._displayStatus = computeDisplayStatus(p, managementPolicy.statusRules);
      pData._isAdmin = isAdmin;
      pData._isAuthor = isAuthor;
      pData._userId = req.userId;
      // CONTENT MINIMIZATION (CSO 8f2927d7): list rows no longer carry the
      // full review thread or long-form author notes. The inventory needs the
      // status flags for stage grouping and reviewer names for identification;
      // review bodies load on the per-problem detail endpoint.
      if (Array.isArray(pData.feedbacks)) {
        pData.feedbacks = pData.feedbacks.map((fb) => ({
          id: fb.id,
          problemId: fb.problemId,
          userId: fb.userId,
          user: fb.user
            ? {
                id: fb.user.id,
                name: fb.user.name,
                firstName: fb.user.firstName,
                lastName: fb.user.lastName,
                initials: fb.user.initials,
              }
            : null,
          isEndorsement: fb.isEndorsement,
          resolved: fb.resolved,
          resolutionStatus: fb.resolutionStatus,
        }));
      }
      delete pData.notes;
      delete pData.sourceNotes;
      return pData;
    });
    if (reviewable !== 'true' && stage && stage !== 'all' && displayStages.includes(String(stage))) {
      result = result.filter((p) => p._displayStatus === stage);
    }
    res.json(result);
  } catch (error) {
    console.error('GET /problems error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_ITEMS', 'Failed to fetch items', error);
  }
});

// Get my problems
router.get('/my', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const problems = await prisma.problem.findMany({
      where: { authorId: req.userId, organizationId: organization.id },
      include: { feedbacks: true, officialPlacements: true },
      orderBy: { createdAt: 'desc' },
    });
    const result = problems.map((p) => {
      const row = serializeProblem(p, { viewerId: req.userId });
      // A list is a bulk surface, exactly like GET /problems: it never carries
      // answer keys, solutions, author notes or full review threads. Those load
      // from the per-problem endpoint, where the blind-review check applies.
      delete row.answer;
      delete row.solution;
      delete row.notes;
      delete row.sourceNotes;
      if (Array.isArray(row.feedbacks)) {
        row.feedbacks = row.feedbacks.map((fb) => ({
          id: fb.id,
          problemId: fb.problemId,
          userId: fb.userId,
          user: fb.user
            ? {
                id: fb.user.id,
                name: fb.user.name,
                firstName: fb.user.firstName,
                lastName: fb.user.lastName,
                initials: fb.user.initials,
              }
            : null,
          isEndorsement: fb.isEndorsement,
          resolved: fb.resolved,
          resolutionStatus: fb.resolutionStatus,
        }));
      }
      return {
        ...row,
        _displayStatus: computeDisplayStatus(p, managementPolicy.statusRules),
        _isAuthor: true,
        _userId: req.userId,
      };
    });
    res.json(result);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_ITEMS', 'Failed to fetch items', error);
  }
});

// Problems that have reached official exams.
router.get('/hall-of-fame', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const hasHallOfFame = hasFeatureAccess(req.activeMembership, organization, 'hallOfFame');
    const hasInventory = hasFeatureAccess(req.activeMembership, organization, 'inventory');
    if (!isAdmin && !hasHallOfFame && !hasInventory) {
      return sendError(
        res,
        403,
        'FEATURE_LOCKED',
        'Hall of Fame access is not assigned to your account.'
      );
    }
    const placements = await prisma.officialPlacement.findMany({
      where: { organizationId: organization.id },
      include: {
        problem: {
          include: {
            author: {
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
        exam: { select: { id: true, name: true, nameCiphertext: true, roundType: true, roundName: true } },

      },
      orderBy: { publishedAt: 'desc' },
    });
    res.json(
      placements.map((placement) => {
        const serialized = serializeProblem(placement.problem);
        // Hall of Fame is a list view. Never serialize the full problem row:
        // answer, solution, author notes and source notes are private at this
        // boundary even for members who can browse the archive.
        const safeProblem = serialized
          ? {
              id: serialized.id,
              displayId: serialized.displayId,
              latex: serialized.latex,
              topics: serialized.topics,
              tags: serialized.topics,
              stage: serialized.stage,
              archiveStatus: serialized.archiveStatus,
              difficulty: serialized.difficulty,
              quality: serialized.quality,
              examType: serialized.examType,
              eloRating: serialized.eloRating,
              solveCount: serialized.solveCount,
              endorsements: serialized.endorsements,
              createdAt: serialized.createdAt,
              updatedAt: serialized.updatedAt,
              authorId: serialized.authorId,
              author: serialized.author,
            }
          : serialized;
        return {
          ...placement,
          problem: safeProblem,
          test: placement.exam
            ? { ...placement.exam, name: readEncrypted(placement.exam, 'name', 'nameCiphertext') }
            : placement.exam,
          tournament: null,
        };
      })
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_HALL_OF_FAME', 'Failed to fetch Hall of Fame', error);
  }
});

// Trigger sweep for stale review problems (problems sitting > 1 week without review)
router.post('/sweep-stale-reviews', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const result = await runStaleReviewSweep(prisma, { organizationId: organization.id });
    res.json({ ok: true, ...result });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_SWEEP_STALE_REVIEWS', 'Failed to sweep stale reviews', error);
  }
});

// Get specific problem
router.get('/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const problem = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      include: {
        author: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
        officialPlacements: true,
        feedbacks: {
          include: {
            user: {
              select: {
                firstName: true,
                firstNameCiphertext: true,
                lastName: true,
                lastNameCiphertext: true,
                id: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        lastEditedBy: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
        approvedRevision: { select: { id: true, version: true } },
        approvedFeedback: {
          include: {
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
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    // Duplicate-use warning: how many exams reference this problem (org-scoped).
    const [, latestRevision, usedInExams] = await Promise.all([
      prisma.examProblem.count({
        where: { problemId: problem.id, exam: { organizationId: organization.id } },
      }),
      latestRevisionFor(prisma, problem.id),
      prisma.examProblem.findMany({
        where: { problemId: problem.id, exam: { organizationId: organization.id } },
        select: {
          pinnedVersion: true,
          exam: { select: { id: true, authorId: true, access: true, name: true, lifecycle: true } },
        },
        orderBy: { exam: { createdAt: 'desc' } },
        take: 25,
      }),
    ]);
    const visibleUsedInExams = usedInExams.filter((row) =>
      row.exam
        ? canViewExam({
            exam: row.exam,
            userId: req.userId,
            membership: req.activeMembership,
            organization,
          })
        : false
    );
    const isAuthor = String(problem.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (!isAdmin && !isAuthor) {
      const hasReadAccess =
        hasFeatureAccess(req.activeMembership, organization, 'inventory') ||
        hasFeatureAccess(req.activeMembership, organization, 'feedback') ||
        hasFeatureAccess(req.activeMembership, organization, 'exams') ||
        (problem.stage === 'Archived' && hasFeatureAccess(req.activeMembership, organization, 'archive'));
      if (!hasReadAccess) {
        return sendError(
          res,
          403,
          'FEATURE_LOCKED',
          'Problem bank access is not assigned to your account. Ask your PROSE Manager if you need access to write or review problems.'
        );
      }
    }
    // Blind review still hides the answer and solution: a manager who has not
    // reviewed this problem gets the same key redaction as any other reviewer.
    // The review thread itself is auditable by managers and content.editAny
    // holders, who need it to run the bank.
    const submittedReview = isAuthor
      ? null
      : await prisma.feedback.findFirst({
          where: { problemId: problem.id, userId: req.userId },
          select: { id: true },
        });
    const hasSubmittedReview = Boolean(submittedReview);
    // The review flow shows the solution as soon as the reviewer's own attempt
    // is saved, before they file a verdict. The UI already enforces that gate;
    // the API was still withholding the key until a Feedback row existed, so
    // "Official solution" and "Answer key" rendered empty.
    const submittedAttempt =
      !isAuthor && !hasSubmittedReview && prisma.reviewAttempt
        ? await prisma.reviewAttempt.findFirst({
            where: { problemId: problem.id, userId: req.userId },
            select: { id: true },
          })
        : null;
    const hasSubmittedAttempt = Boolean(submittedAttempt);
    // A member granted `content.editAny` opens the same editor as a manager and
    // the page promises them the review thread, so the API has to send it.
    // Blind review still withholds the answer and solution from them.
    const canReadReviews =
      isAdmin || hasPermission(req.activeMembership, organization, 'content.editAny');
    // The Feedback row carries the verdict; the graded ReviewAttempt carries
    // the work and the correct/incorrect outcome. Only the problem's author
    // gets that evidence attached, so filing a review never reveals another
    // reviewer's reasoning.
    const reviewAttempts =
      isAuthor && problem.feedbacks?.length && prisma.reviewAttempt?.findMany
        ? await prisma.reviewAttempt.findMany({
            where: { problemId: problem.id },
            select: {
              userId: true,
              answer: true,
              answerCiphertext: true,
              work: true,
              workCiphertext: true,
              score: true,
              status: true,
            },
          })
        : [];
    const serialized = serializeProblem(
      {
        ...problem,
        feedbacks: attachReviewAttempts(problem.feedbacks, reviewAttempts),
      },
      { viewerId: req.userId }
    );
    const result = redactProblem(serialized, {
      problem,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
      canReadReviews,
    });
    // Split reveal is the API contract for every role, authors included: the
    // default response never contains answer or solution.
    delete result.answer;
    delete result.solution;
    result.solutionHidden = true;
    result._canSeeSolution = false;
    // The editor uses this boolean to fetch the two fields separately when the
    // caller is allowed to read the key. It never carries the key itself.
    result._canReadKey = canSeeSolution({
      problem,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    /* The page warns before it asks for this. Reading the key without having
       reviewed the problem is an explicit opt-in, never the default payload;
       the review thread stays redacted either way. */
    if (String(req.query?.reveal || '') === '1') {
      const requestedField = String(req.query?.field || '');
      const fields = requestedField === 'answer' || requestedField === 'solution'
        ? [requestedField]
        : ['answer', 'solution'];
      // The server records the reveal for every role, authors included; Scout's
      // context checks this record instead of trusting a client flag.
      markRevealed(req.userId, problem.organizationId, problem.id, fields);
      // Only the explicitly requested fold is returned, for every role. Opening
      // Answer never carries the proof, and opening Solution never carries the
      // answer. Full editor payloads live on the /write and /drafts routes.
      if (fields.includes('answer')) result.answer = serialized.answer ?? null;
      if (fields.includes('solution')) result.solution = serialized.solution ?? null;
      result.solutionHidden = !fields.includes('solution');
      result._canSeeSolution = fields.includes('solution');
      result._revealedFields = fields;
    }
    result._isAuthor = isAuthor;
    result._isAdmin = isAdmin;
    result._displayStatus = computeDisplayStatus(problem, managementPolicy.statusRules);
    result._userId = req.userId;
    // A: collaborative editing metadata (name derived, raw row removed)
    result.lastEditedByName = editorDisplayName(problem.lastEditedBy);
    delete result.lastEditedBy;
    result._viewers = prunePresence(problem.id);
    // A problem used on a private Power Round must not reveal that exam's
    // name or count to every problem reviewer.
    result.usageCount = visibleUsedInExams.length;
    result.usedInExams = visibleUsedInExams
      .map((row) => ({
        id: row.exam.id,
        name: row.exam.name,
        lifecycle: row.exam.lifecycle,
        pinnedVersion: row.pinnedVersion,
      }));
    result.latestRevisionId = latestRevision?.id || null;
    result.latestVersion = latestRevision?.version || null;
    result.approval = approvalProjection({ problem, latest: latestRevision });
    // Raw relations carry ciphertext and the reviewer's full row; only the
    // projection is part of the API contract.
    delete result.approvedFeedback;
    delete result.approvedRevision;
    res.json(result);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_ITEM', 'Failed to fetch item', error);
  }
});

// ── Collaborative editing: stale-write guard (parity with exams) ────────
// Problems carry no dedicated revision counter, so the optimistic-lock token is
// the row's `updatedAt`: the client sends the value it loaded and the UPDATE
// only matches while the row still holds it, so two concurrent saves cannot
// both succeed. Omitting the token (legacy client) writes without a check,
// exactly like exams' `baseRevision` — see PUT /exams/:id.
const parseBaseUpdatedAt = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? NaN : parsed;
};

// Always write a token strictly greater than the one being replaced. Without
// this, a writer that commits inside the same millisecond it read would leave
// `updatedAt` unchanged and let a second concurrent save match the same token.
const nextUpdatedAt = (base) => {
  const now = new Date();
  return base && now.getTime() <= base.getTime() ? new Date(base.getTime() + 1) : now;
};

const claimProblemWrite = async ({ problemId, baseUpdatedAt, data }) => {
  const base = parseBaseUpdatedAt(baseUpdatedAt);
  if (Number.isNaN(base)) return { ok: false, error: 'INVALID_BASE_REVISION' };
  const written = await prisma.problem.updateMany({
    where: base ? { id: problemId, updatedAt: base } : { id: problemId },
    data: { ...data, updatedAt: nextUpdatedAt(base) },
  });
  if (written.count > 0) return { ok: true };
  const current = await prisma.problem.findUnique({
    where: { id: problemId },
    select: { updatedAt: true },
  });
  return current
    ? { ok: false, error: 'STALE_EDIT', currentUpdatedAt: current.updatedAt }
    : { ok: false, error: 'ITEM_NOT_FOUND' };
};

// Update problem
router.put('/:id', authenticate, async (req, res) => {
  try {
    const {
      latex,
      topics,
      quality,
      difficulty: difficultyParam,
      stage,
      solution,
      answer,
      notes,
      sourceNotes,
      examType,

      archiveStatus,
      archiveReason,
      subtasks,
      commitMessage,
      scoutAssisted,
      baseUpdatedAt,
    } = req.body;
    const difficulty = difficultyParam !== undefined ? difficultyParam : quality;
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAuthor = String(existing.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    // Granted edit rights (content.editAny, assignable to any role by a PROSE
    // Manager) open the same editor as authorship — commit message and
    // revision history apply identically downstream.
    const canEditAny =
      isAdmin || hasPermission(req.activeMembership, organization, 'content.editAny');
    if (!isAdmin && !hasFeatureAccess(req.activeMembership, organization, 'write')) {
      return sendError(res, 403, 'FEATURE_LOCKED', 'Problem authoring access is not assigned to your account.');
    }
    if (!isAuthor && !canEditAny) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    // Blind review hides the answer and the worked solution from an editor who
    // has not reviewed this problem. If such a client sends those fields back —
    // typically because its textareas loaded empty — the write would erase
    // content the caller never saw. Refuse it instead of silently blanking the
    // key; a statement-only save is still accepted.
    const submittedReview = await prisma.feedback.findFirst({
      where: { problemId: existing.id, userId: req.userId },
      select: { id: true },
    });
    const submittedAttempt = prisma.reviewAttempt
      ? await prisma.reviewAttempt.findFirst({
          where: { problemId: existing.id, userId: req.userId },
          select: { id: true },
        })
      : null;
    const hasSubmittedReview = Boolean(submittedReview);
    const hasSubmittedAttempt = Boolean(submittedAttempt);
    const canReadSecretFields = canSeeSolution({
      problem: existing,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    const secretFieldsInBody = ['solution', 'answer', 'notes', 'sourceNotes'].filter(
      (field) => req.body[field] !== undefined
    );
    if (secretFieldsInBody.length && !canReadSecretFields) {
      return sendError(
        res,
        403,
        'BLIND_REVIEW_FIELD_LOCKED',
        'The answer and solution stay hidden until you review this problem, so this save cannot change them. Save the statement without those fields.'
      );
    }
    // The item's own bytes are already inside the workspace total, so exclude
    // it — otherwise re-saving an attachment fails near the quota.
    const attachmentError = await checkAttachmentLimits(organization, [latex, solution], {
      excludeProblemId: existing.id,
    });
    if (attachmentError) {
      return sendError(res, attachmentError.status, attachmentError.code, attachmentError.message);
    }
    if (stage !== undefined && !VALID_STAGES.includes(stage)) {
      return sendError(
        res,
        400,
        'INVALID_STAGE_MUST_BE_ONE_OF_VALID_STAGES_JOIN',
        `Invalid stage. Must be one of: ${VALID_STAGES.join(', ')}`
      );
    }
    const updateData = {};
    Object.assign(updateData, problemSecureData({ latex, solution, answer, notes, sourceNotes }));
    let normalizedTopics;
    if (topics !== undefined) {
      normalizedTopics = (Array.isArray(topics) ? topics : [])
        .map((t) => String(t || '').trim())
        .filter(Boolean);
      updateData.topics = normalizedTopics;
      await ensureOrganizationTopics(prisma, organization, normalizedTopics);
    }
    if (difficulty !== undefined) updateData.difficulty = String(difficulty);
    if (stage !== undefined) updateData.stage = stage;
    if (examType !== undefined) updateData.examType = examType;

    if (archiveStatus !== undefined) updateData.archiveStatus = archiveStatus;
    if (archiveReason !== undefined) updateData.archiveReason = archiveReason;
    if (subtasks !== undefined) updateData.subtasks = subtasks;
    const isContentEdit =
      (latex !== undefined && latex !== readEncrypted(existing, 'latex', 'latexCiphertext')) ||
      (solution !== undefined && solution !== readEncrypted(existing, 'solution', 'solutionCiphertext')) ||
      (answer !== undefined && answer !== readEncrypted(existing, 'answer', 'answerCiphertext')) ||
      (subtasks !== undefined && JSON.stringify(subtasks) !== JSON.stringify(existing.subtasks));
    // Tags are classification metadata, not problem content. A tag-only edit
    // must not retract endorsements or knock an endorsed problem back into
    // review; it still stamps the editor and creates the normal revision.
    const isTagEdit =
      topics !== undefined && JSON.stringify(topics) !== JSON.stringify(existing.topics);
    const scoutContentEdit = scoutContentChanged(existing, {
      latex,
      answer,
      solution,
      subtasks,
      examType,
    });
    const scoutRestored =
      archiveStatus !== undefined &&
      archiveStatus === 'Active' &&
      existing.archiveStatus !== 'Active';
    if (scoutContentEdit || scoutRestored) {
      Object.assign(updateData, scoutAuditResetFields());
    }
    if (isContentEdit) {
      updateData.endorsements = 0;
      // Content changed ⇒ it's a different question. An endorsed/HoF problem
      // must not keep its approved look on new content — mark it Needs Review
      // (unless the same edit explicitly set a stage).
      if (stage === undefined && ['Endorsed', 'Hall of Fame'].includes(existing.stage)) {
        updateData.stage = 'Needs Review';
      }
      // A: collaborative editing — stamp who last changed the content and when
      // so co-editors can show "last edited by X" and detect remote changes.
      updateData.lastEditedById = req.userId;
      updateData.lastEditedAt = new Date();
    } else if (isTagEdit) {
      updateData.lastEditedById = req.userId;
      updateData.lastEditedAt = new Date();
    }

    // Capture revision before applying update
    const changes = {};
    const trackedFields = [
      'latex',
      'solution',
      'answer',
      'notes',
      'sourceNotes',
      'topics',
      'difficulty',
      'stage',
      'subtasks',
    ];
    trackedFields.forEach((field) => {
      const newVal =
        field === 'difficulty'
          ? req.body.difficulty !== undefined
            ? req.body.difficulty
            : req.body.quality
          : req.body[field];
      if (newVal !== undefined) {
        let oldVal = field === 'difficulty' ? (existing.difficulty ?? existing.quality) : existing[field];
        // Decrypt encrypted fields before comparison
        if (['latex', 'solution', 'answer', 'notes', 'sourceNotes'].includes(field)) {
          oldVal = readEncrypted(existing, field, `${field}Ciphertext`);
        }
        const normalizedNew = Array.isArray(newVal) ? JSON.stringify(newVal) : String(newVal ?? '');
        const normalizedOld = Array.isArray(oldVal) ? JSON.stringify(oldVal) : String(oldVal ?? '');
        if (normalizedNew !== normalizedOld) {
          changes[field] = {
            old: Array.isArray(oldVal) ? [...oldVal] : oldVal,
            new: Array.isArray(newVal) ? [...newVal] : newVal,
          };
        }
      }
    });

    // A: collaborative editing — reject a save built on a stale view instead of
    // silently overwriting whoever wrote last. The guard is part of the UPDATE
    // statement itself, so the losing writer is told rather than clobbering.
    const claimed = await claimProblemWrite({
      problemId: existing.id,
      baseUpdatedAt,
      data: updateData,
    });
    if (!claimed.ok) {
      if (claimed.error === 'STALE_EDIT') {
        return sendError(
          res,
          409,
          'STALE_REVISION',
          'This item was edited by someone else. Refresh to see the latest changes before continuing.',
          { currentUpdatedAt: claimed.currentUpdatedAt }
        );
      }
      if (claimed.error === 'INVALID_BASE_REVISION') {
        return sendError(
          res,
          400,
          'INVALID_BASE_REVISION',
          'baseUpdatedAt must be an ISO date string.'
        );
      }
      return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    }

    const problem = await prisma.problem.findUnique({
      where: { id: existing.id },
      include: {
        author: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
        lastEditedBy: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    if (Object.keys(changes).length > 0) {
      const trimmedMessage = String(commitMessage || '').trim();
      const scoutHelped = scoutAssisted === true;
      if (trimmedMessage || scoutHelped) {
        changes._meta = {
          ...(changes._meta && typeof changes._meta === 'object' ? changes._meta : {}),
          ...(trimmedMessage ? { message: trimmedMessage } : {}),
          ...(scoutHelped ? { scoutAssisted: true } : {}),
        };
      }
      const lastRevision = await prisma.problemRevision.findFirst({
        where: { problemId: existing.id },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const snapshot = buildRevisionSnapshot(problem);
      await prisma.problemRevision.create({
        data: {
          problemId: existing.id,
          userId: req.userId,
          changes,
          snapshot,
          contentHash: revisionContentHash(snapshot),
          version: (lastRevision?.version ?? 0) + 1,
        },
      });
    }

    if (scoutContentEdit || scoutRestored || archiveStatus !== undefined) {
      await closeScoutFindingsForProblems({
        db: privilegedDb,
        problemIds: [existing.id],
      });
    }

    // A corrected statement must not keep matching its old wording.
    await indexProblemSearch(problem.id).catch(() => {});

    // A: collaborative editing — include the editor's name in the save ack
    // so the client can update "last edited by" without a second fetch. The
    // ack gets the same blind-review redaction as the detail read: a save must
    // never hand back the key the caller could not see.
    const serialized = serializeProblem(problem);
    const result = redactProblem(serialized, {
      problem,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    result.lastEditedByName = editorDisplayName(problem.lastEditedBy);
    delete result.lastEditedBy;
    result._viewers = prunePresence(problem.id);
    res.json(result);
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_ITEM', 'Failed to update item', error);
  }
});

// ── A: collaborative editing — presence ────────────────────────────────
// Lightweight meta for co-editing polls: updatedAt + who last edited +
// active viewers, without pulling the full document (which can be large
// and includes feedbacks).
// GET /problems/:id/transitions
//
// The derived stage, what is blocking it, and the actions this caller may
// take. Read-only: writes stay where they already are (feedback routes derive
// the stage; archive/restore are explicit routes). Surfaces render this
// instead of re-deriving the rule from `stage` literals in JSX.
router.get('/:id/transitions', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const problem = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: {
        id: true,
        authorId: true,
        stage: true,
        endorsements: true,
        archiveStatus: true,
        archiveReason: true,
        feedbacks: { select: { resolved: true, isEndorsement: true } },
        officialPlacements: { select: { id: true } },
      },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAuthor = String(problem.authorId) === String(req.userId);
    const isDirector = canAdministerContent(req.activeMembership, organization);
    const canReview = hasFeatureAccess(req.activeMembership, organization, 'feedback');
    const canBrowse = hasFeatureAccess(req.activeMembership, organization, 'inventory');
    if (!isAuthor && !isDirector && !canReview && !canBrowse) {
      return sendError(
        res,
        403,
        'FEATURE_LOCKED',
        'Problem bank access is not assigned to your account. Ask your PROSE Manager if you need access to write or review problems.'
      );
    }

    const state = describeProblemState(problem, managementPolicy.statusRules);
    const role = resolveProblemRole({ problem, userId: req.userId, isDirector, canReview });
    // A director who authored the problem still counts as its author for
    // review. Do not offer a self-review edge just because their role is more
    // privileged than the feedback rule.
    const allowed = transitionsForRole(state, role)
      .filter((transition) => !(isAuthor && transition.id === 'feedback.leave'))
      .map((transition) => transition.id);
    res.json({
      ...state,
      role,
      allowed,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_READ_PROBLEM_STATE', 'Failed to read problem state', error);
  }
});

router.get('/:id/meta', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: {
        id: true,
        authorId: true,
        stage: true,
        updatedAt: true,
        lastEditedById: true,
        lastEditedAt: true,
        lastEditedBy: {
          select: {
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
          },
        },
      },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAuthor = String(existing.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (!isAdmin && !isAuthor) {
      const hasReadAccess =
        hasFeatureAccess(req.activeMembership, organization, 'inventory') ||
        hasFeatureAccess(req.activeMembership, organization, 'feedback') ||
        hasFeatureAccess(req.activeMembership, organization, 'exams') ||
        (existing.stage === 'Archived' && hasFeatureAccess(req.activeMembership, organization, 'archive'));
      if (!hasReadAccess) {
        return sendError(
          res,
          403,
          'FEATURE_LOCKED',
          'Problem bank access is not assigned to your account.'
        );
      }
    }
    res.json({
      id: existing.id,
      updatedAt: existing.updatedAt,
      lastEditedById: existing.lastEditedById,
      lastEditedAt: existing.lastEditedAt,
      lastEditedByName: editorDisplayName(existing.lastEditedBy),
      _viewers: prunePresence(existing.id),
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_PRESENCE', 'Failed to fetch presence', error);
  }
});

// Heartbeat: marks the caller as actively viewing/editing this problem.
// Prunes expired entries and returns the current viewer list so the caller
// can update its "N viewing" indicator in the same round-trip.
router.post('/:id/presence', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: { id: true },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const me = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
      },
    });
    let viewers = presenceStore.get(existing.id);
    if (!viewers) {
      viewers = new Map();
      presenceStore.set(existing.id, viewers);
    }
    viewers.set(req.userId, { name: editorDisplayName(me), lastSeenAt: Date.now() });
    res.json({ viewers: prunePresence(existing.id) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_UPDATE_PRESENCE', 'Failed to update presence', error);
  }
});

// Read the current viewer list without heartbeating.
router.get('/:id/presence', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: { id: true },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    res.json({ viewers: prunePresence(existing.id) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_PRESENCE', 'Failed to fetch presence', error);
  }
});

// Archive problem (soft delete)
router.put('/:id/archive', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const { reason, archiveStatus, tags } = req.body;
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (String(existing.authorId) !== String(req.userId) && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    const problem = await privilegedDb.problem.update({
      where: { id: existing.id },
      data: {
        stage: 'Archived',
        archiveStatus: archiveStatus || 'Retired',
        archiveReason: reason || null,
        archiveTags: cleanArchiveTags(tags),
        archivedAt: new Date(),
        archivedById: req.userId,
      },
    });
    await closeScoutFindingsForProblems({
      db: privilegedDb,
      problemIds: [existing.id],
    });
    res.json({ message: 'Item archived', problem: serializeProblem(problem) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_ARCHIVE_ITEM', 'Failed to archive item', error);
  }
});

// Transfer problem authorship. The author may hand off their own work;
// a content manager may move any problem at any time (e.g. reassigning a
// departed member's bank). The display ID stays put so existing links,
// mentions, and exam slots keep resolving — only the author changes.
// Feedbacks, revisions, and placements ride along untouched.
router.post('/:id/transfer', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const { toUserId } = req.body || {};
    if (!toUserId) return sendError(res, 400, 'RECIPIENT_REQUIRED', 'Choose who receives this problem.');
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAuthor = String(existing.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (!isAuthor && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Only the author or a manager can transfer this problem.');
    }
    if (String(toUserId) === String(existing.authorId)) {
      return sendError(res, 400, 'ALREADY_THE_AUTHOR', 'That person already authors this problem.');
    }
    const recipient = await prisma.organizationMembership.findFirst({
      where: { userId: String(toUserId), organizationId: organization.id, status: 'approved' },
      include: { user: { select: { id: true, disabled: true } } },
    });
    if (!recipient || !recipient.user || recipient.user.disabled) {
      return sendError(res, 400, 'RECIPIENT_NOT_A_MEMBER', 'The recipient must be an approved member of this workspace.');
    }
    const problem = await privilegedDb.problem.update({
      where: { id: existing.id },
      data: {
        authorId: recipient.user.id,
        lastEditedById: req.userId,
        lastEditedAt: new Date(),
        ...scoutAuditResetFields(),
      },
    });
    await closeScoutFindingsForProblems({
      db: privilegedDb,
      problemIds: [existing.id],
    });
    await privilegedDb.notification
      .create({
        data: {
          userId: recipient.user.id,
          problemId: existing.id,
          organizationId: organization.id,
          title: `A problem was transferred to you`,
          actionPath: `/problem/${encodeURIComponent(existing.id)}`,
          type: 'problem_transferred',
          message: `Item ${existing.displayId || existing.id} is now yours.`,
        },
      })
      .catch(() => {});
    res.json({ message: 'Problem transferred', problem: serializeProblem(problem) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_TRANSFER_ITEM', 'Failed to transfer item', error);
  }
});

// Unarchive problem
router.put('/:id/unarchive', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (String(existing.authorId) !== String(req.userId) && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    const problem = await prisma.problem.update({
      where: { id: existing.id },
      data: {
        stage: 'Idea',
        archiveStatus: 'Active',
        restoredAt: new Date(),
        restoredById: req.userId,
        ...scoutAuditResetFields(),
      },
    });
    await closeScoutFindingsForProblems({
      db: privilegedDb,
      problemIds: [existing.id],
    });
    res.json({ message: 'Item restored', problem: serializeProblem(problem) });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_RESTORE_ITEM', 'Failed to restore item', error);
  }
});

// Get problem revision history
router.get('/:id/revisions', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: { id: true, authorId: true },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    // History is readable by reviewers and directors, but the answer key and
    // solution inside `changes` stay behind the blind-review boundary.
    const isAuthor = String(existing.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const canBrowse =
      hasFeatureAccess(req.activeMembership, organization, 'inventory') ||
      hasFeatureAccess(req.activeMembership, organization, 'feedback') ||
      hasFeatureAccess(req.activeMembership, organization, 'exams');
    if (!isAuthor && !isAdmin && !canBrowse) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    const secretFields = new Set(['answer', 'solution', 'notes', 'sourceNotes']);
    const hasSubmittedReview = isAuthor
      ? false
      : Boolean(
          await prisma.feedback.findFirst({
            where: { problemId: existing.id, userId: req.userId },
            select: { id: true },
          })
        );
    const hasSubmittedAttempt =
      !isAuthor && !hasSubmittedReview && prisma.reviewAttempt
        ? Boolean(
            await prisma.reviewAttempt.findFirst({
              where: { problemId: existing.id, userId: req.userId },
              select: { id: true },
            })
          )
        : false;
    // Mirror the detail route's blind-review boundary. Managers get no bypass:
    // answer/solution need the author or a review/attempt, while the author's
    // private notes/sourceNotes stay author-only.
    const canReadSolution = canSeeSolution({
      problem: existing,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    const canReadField = (field) => {
      if (!secretFields.has(field)) return true;
      if (field === 'notes' || field === 'sourceNotes') return isAuthor;
      return canReadSolution;
    };

    const revisions = await prisma.problemRevision.findMany({
      where: { problemId: existing.id },
      include: {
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
      orderBy: { version: 'desc' },
    });

    res.json(
      revisions.map((rev) => ({
        id: rev.id,
        version: rev.version,
        changes: Object.fromEntries(
          Object.entries(rev.changes || {}).filter(([field]) => canReadField(field))
        ),
        snapshotAvailable: Boolean(rev.snapshot),
        createdAt: rev.createdAt,
        user: {
          id: rev.user.id,
          firstName: readEncrypted(rev.user, 'firstName', 'firstNameCiphertext', rev.user.firstName || ''),
          lastName: readEncrypted(rev.user, 'lastName', 'lastNameCiphertext', rev.user.lastName || ''),
          initials: rev.user.initials,
        },
      }))
    );
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_REVISIONS', 'Failed to fetch revisions', error);
  }
});

// GET /problems/:id/revisions/:version/diff
// Decrypts both snapshots server-side and applies the same blind-review
// redaction as the detail read. Legacy revisions fall back to `changes`.
router.get('/:id/revisions/:version/diff', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const problem = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      select: { id: true, authorId: true, stage: true },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAuthor = String(problem.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const canBrowse =
      hasFeatureAccess(req.activeMembership, organization, 'inventory') ||
      hasFeatureAccess(req.activeMembership, organization, 'feedback') ||
      hasFeatureAccess(req.activeMembership, organization, 'exams');
    if (!isAuthor && !isAdmin && !canBrowse) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    const secretFields = new Set(['answer', 'solution', 'notes', 'sourceNotes']);
    const hasSubmittedReview = isAuthor
      ? false
      : Boolean(
          await prisma.feedback.findFirst({
            where: { problemId: problem.id, userId: req.userId },
            select: { id: true },
          })
        );
    const hasSubmittedAttempt =
      !isAuthor && !hasSubmittedReview && prisma.reviewAttempt
        ? Boolean(
            await prisma.reviewAttempt.findFirst({
              where: { problemId: problem.id, userId: req.userId },
              select: { id: true },
            })
          )
        : false;
    const canReadSolution = canSeeSolution({
      problem,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    const canReadField = (field) => {
      if (!secretFields.has(field)) return true;
      if (field === 'notes' || field === 'sourceNotes') return isAuthor;
      return canReadSolution;
    };
    const version = Number(req.params.version);
    if (!Number.isInteger(version) || version < 1) {
      return sendError(res, 400, 'INVALID_REVISION_VERSION', 'Version must be a positive integer.');
    }

    const current = await prisma.problemRevision.findFirst({
      where: { problemId: problem.id, version },
      select: { id: true, version: true, snapshot: true, changes: true },
    });
    if (!current) return sendError(res, 404, 'REVISION_NOT_FOUND', 'Revision not found.');
    const base = await prisma.problemRevision.findFirst({
      where: { problemId: problem.id, version: version - 1 },
      select: { id: true, version: true, snapshot: true },
    });

    const fields = [];
    const redacted = [];
    // Version 1 of a new problem is its created content, not an edit: show the
    // statement and key it was written with.
    const isCreated = current.changes?._meta?.kind === CREATED_REVISION_KIND;
    if (isCreated) {
      const after = decryptRevisionSnapshot(current.snapshot) || {};
      for (const field of [
        'latex', 'solution', 'answer', 'notes', 'sourceNotes',
        'topics', 'difficulty', 'subtasks', 'examType',
      ]) {
        const newValue = after[field] ?? null;
        if (newValue === null || newValue === '' || (Array.isArray(newValue) && !newValue.length)) {
          continue;
        }
        if (!canReadField(field)) {
          redacted.push(field);
          continue;
        }
        fields.push({ field, before: null, after: newValue });
      }
    } else if (current.snapshot && base?.snapshot) {
      const before = decryptRevisionSnapshot(base.snapshot) || {};
      const after = decryptRevisionSnapshot(current.snapshot) || {};
      for (const field of [
        'latex', 'solution', 'answer', 'notes', 'sourceNotes',
        'topics', 'difficulty', 'subtasks', 'examType',
      ]) {
        const oldValue = before[field] ?? null;
        const newValue = after[field] ?? null;
        if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
        if (!canReadField(field)) {
          redacted.push(field);
          continue;
        }
        fields.push({ field, before: oldValue, after: newValue });
      }
    } else if (!base && current.changes) {
      // Legacy first edit: there is no version before it, so the initial
      // content lives only in the recorded old values. Compare against those
      // instead of an empty snapshot, which would show everything as new.
      for (const [field, delta] of Object.entries(current.changes || {})) {
        if (!delta || typeof delta !== 'object' || !('old' in delta || 'new' in delta)) continue;
        if (!canReadField(field)) {
          redacted.push(field);
          continue;
        }
        fields.push({ field, before: delta.old ?? null, after: delta.new ?? null });
      }
    } else {
      for (const [field, delta] of Object.entries(current.changes || {})) {
        if (!delta || typeof delta !== 'object' || !('old' in delta || 'new' in delta)) continue;
        if (!canReadField(field)) {
          redacted.push(field);
          continue;
        }
        fields.push({ field, before: delta.old ?? null, after: delta.new ?? null });
      }
    }

    res.json({
      version: current.version,
      baseVersion: base?.version ?? null,
      partial: isCreated ? false : !current.snapshot || !base?.snapshot,
      fields,
      redacted,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DIFF_REVISION', 'Failed to compare revisions', error);
  }
});

// POST /problems/:id/revisions/:version/restore
//
// Restores the content captured in a revision snapshot. Stage, archive state
// and moderation metadata are deliberately untouched: this is "put the text
// back", not "rewind the workflow". The restore itself is written as a new
// revision, so it is visible in history and can be undone the same way.
router.post('/:id/revisions/:version/restore', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAuthor = String(existing.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const canEditAny =
      isAdmin || hasPermission(req.activeMembership, organization, 'content.editAny');
    if (!isAdmin && !hasFeatureAccess(req.activeMembership, organization, 'write')) {
      return sendError(res, 403, 'FEATURE_LOCKED', 'Problem authoring access is not assigned to your account.');
    }
    if (!isAuthor && !canEditAny) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }

    const version = Number(req.params.version);
    if (!Number.isInteger(version) || version < 1) {
      return sendError(res, 400, 'INVALID_REVISION_VERSION', 'Version must be a positive integer.');
    }
    const revision = await prisma.problemRevision.findFirst({
      where: { problemId: existing.id, version },
      select: { id: true, version: true, snapshot: true },
    });
    if (!revision) return sendError(res, 404, 'REVISION_NOT_FOUND', 'Revision not found.');
    const snapshot = decryptRevisionSnapshot(revision.snapshot);
    if (!snapshot) {
      return sendError(
        res,
        409,
        'REVISION_SNAPSHOT_UNAVAILABLE',
        'This version was saved before full snapshots were recorded and cannot be restored.'
      );
    }

    const changes = revisionChangesFrom(existing, snapshot);
    if (Object.keys(changes).length === 0) {
      return sendError(res, 409, 'NOTHING_TO_RESTORE', 'This version is already the current content.');
    }

    // Restoring must obey the same blind-review gate as editing: a caller who
    // cannot see the key cannot write hidden solution/answer or the author's
    // private notes through an old snapshot. Managers get no bypass here.
    const hasSubmittedReview = isAuthor
      ? false
      : Boolean(
          await prisma.feedback.findFirst({
            where: { problemId: existing.id, userId: req.userId },
            select: { id: true },
          })
        );
    const hasSubmittedAttempt =
      !isAuthor && !hasSubmittedReview && prisma.reviewAttempt
        ? Boolean(
            await prisma.reviewAttempt.findFirst({
              where: { problemId: existing.id, userId: req.userId },
              select: { id: true },
            })
          )
        : false;
    const canReadSolution = canSeeSolution({
      problem: existing,
      userId: req.userId,
      hasSubmittedReview,
      hasSubmittedAttempt,
    });
    const secretFields = ['answer', 'solution', 'notes', 'sourceNotes'];
    const lockedSecrets = secretFields.filter((field) => {
      if (changes[field] === undefined) return false;
      if (field === 'notes' || field === 'sourceNotes') return !isAuthor;
      return !canReadSolution;
    });
    if (lockedSecrets.length > 0) {
      return sendError(
        res,
        403,
        'BLIND_REVIEW_FIELD_LOCKED',
        'The answer and solution stay hidden until you review this problem, so this restore cannot change them. Restore a version without those fields.'
      );
    }

    const values = revisionRestoreValues(snapshot);
    const attachmentError = await checkAttachmentLimits(
      organization,
      [values.latex, values.solution],
      { excludeProblemId: existing.id }
    );
    if (attachmentError) {
      return sendError(res, attachmentError.status, attachmentError.code, attachmentError.message);
    }

    const updateData = problemSecureData({
      latex: values.latex,
      solution: values.solution,
      answer: values.answer,
      notes: values.notes,
      sourceNotes: values.sourceNotes,
    });
    updateData.topics = values.topics;
    if (values.difficulty !== null) updateData.difficulty = values.difficulty;
    if (values.subtasks !== null) updateData.subtasks = values.subtasks;
    if (values.examType !== null) updateData.examType = values.examType;
    const scoutReset = scoutContentChanged(existing, values);
    if (scoutReset) Object.assign(updateData, scoutAuditResetFields());

    // Use the supplied lock token when present; otherwise lock against the
    // row we read so a concurrent edit cannot slip between read and write.
    const baseUpdatedAt = req.body?.baseUpdatedAt ?? existing.updatedAt;
    const claimed = await claimProblemWrite({
      problemId: existing.id,
      baseUpdatedAt,
      data: updateData,
    });
    if (!claimed.ok) {
      if (claimed.error === 'STALE_EDIT') {
        return sendError(
          res,
          409,
          'STALE_REVISION',
          'This item was edited by someone else. Refresh to see the latest changes before continuing.',
          { currentUpdatedAt: claimed.currentUpdatedAt }
        );
      }
      if (claimed.error === 'INVALID_BASE_REVISION') {
        return sendError(
          res,
          400,
          'INVALID_BASE_REVISION',
          'baseUpdatedAt must be an ISO date string.'
        );
      }
      return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    }

    const updated = await prisma.problem.findUnique({ where: { id: existing.id } });
    const lastRevision = await prisma.problemRevision.findFirst({
      where: { problemId: existing.id },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextSnapshot = buildRevisionSnapshot(updated);
    changes._meta = { message: `Restored version ${version}` };
    const created = await prisma.problemRevision.create({
      data: {
        problemId: existing.id,
        userId: req.userId,
        changes,
        snapshot: nextSnapshot,
        contentHash: revisionContentHash(nextSnapshot),
        version: (lastRevision?.version ?? 0) + 1,
      },
    });

    if (scoutReset) {
      await closeScoutFindingsForProblems({
        db: privilegedDb,
        problemIds: [existing.id],
      });
    }
    await indexProblemSearch(existing.id).catch(() => {});
    res.json({
      message: 'Version restored',
      restoredVersion: version,
      version: created.version,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_RESTORE_REVISION', 'Failed to restore version', error);
  }
});

// Delete problem (hard delete - admin or author)
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (String(existing.authorId) !== String(req.userId) && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    // Published and frozen exam content is part of the official record. A
    // problem in a published/locked exam, a pinned slot, an official placement,
    // or a published problem stage cannot be hard-deleted one click at a time.
    const [examSlots, officialPlacement] = await Promise.all([
      prisma.examProblem.findMany({
        where: { problemId: existing.id },
        select: {
          id: true,
          pinnedRevisionId: true,
          pinnedContent: true,
          exam: { select: { id: true, lifecycle: true, isLocked: true } },
        },
      }),
      prisma.officialPlacement.findFirst({
        where: { problemId: existing.id },
        select: { id: true },
      }),
    ]);
    const blocksDelete = examSlots.some(
      (slot) =>
        ['Published', 'Archived'].includes(String(slot.exam?.lifecycle || '')) ||
        slot.exam?.isLocked === true ||
        Boolean(slot.pinnedRevisionId) ||
        (slot.pinnedContent !== null && slot.pinnedContent !== undefined)
    );
    if (blocksDelete || Boolean(officialPlacement) || isPublishedProblem(existing)) {
      return sendError(
        res,
        409,
        'PROBLEM_IN_USE',
        'This problem is used by a published or frozen exam or is in the Hall of Fame. Remove it from that exam first.'
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.examProblem.deleteMany({ where: { problemId: existing.id } });
      await tx.feedback.deleteMany({ where: { problemId: existing.id } });
      await tx.problem.delete({ where: { id: existing.id } });
    });
    res.json({ message: 'Item deleted' });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_DELETE_ITEM', 'Failed to delete item', error);
  }
});

// ── Elo appeals ─────────────────────────────────────────────────────────
// The old manual override is gone. A rating can only move through an appeal:
// the author writes why, a model proposes a new number and one line of
// evidence, and the appealer explicitly approves or rejects that proposal.
// The model proposal is stored before the decision so a reload cannot apply
// a different number than the one that was shown.
const serializeEloAppeal = (appeal = {}) => ({
  id: appeal.id,
  problemId: appeal.problemId,
  direction: appeal.direction,
  reason: appeal.reason,
  status: appeal.status,
  baseElo: appeal.baseElo,
  proposedElo: appeal.proposedElo,
  confidence: appeal.confidence ?? null,
  explanation: appeal.explanation,
  generatedBy: appeal.generatedBy || null,
  appliedElo: appeal.appliedElo ?? null,
  decidedAt: appeal.decidedAt || null,
  createdAt: appeal.createdAt || null,
});

router.post('/:id/elo-appeals', authenticate, async (req, res) => {
  try {
    const validation = validateEloAppealRequest(req.body || {});
    if (!validation.ok) {
      return sendError(res, 400, validation.code, validation.message);
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
      include: {
        author: { select: { authorElo: true, solveCount: true } },
        feedbacks: {
          select: {
            isEndorsement: true,
            ratings: true,
            timeSpent: true,
            attemptsCount: true,
            hintsUsed: true,
          },
        },
      },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAdmin = canAdministerContent(req.activeMembership, organization);
    if (String(existing.authorId) !== String(req.userId) && !isAdmin) {
      return sendError(
        res,
        403,
        'NOT_AUTHORIZED',
        'Only the problem\'s author or a content manager can appeal its Elo.'
      );
    }

    const currentElo = Math.max(800, Math.min(2800, Math.round(Number(existing.eloRating) || 1500)));
    if (validation.direction === 'higher' && currentElo >= 2800) {
      return sendError(res, 400, 'ELO_AT_CEILING', 'This problem is already at the top of the Elo scale.');
    }
    if (validation.direction === 'lower' && currentElo <= 800) {
      return sendError(res, 400, 'ELO_AT_FLOOR', 'This problem is already at the bottom of the Elo scale.');
    }

    // Five generated proposals per problem per day. One pending appeal at a
    // time: a new submission supersedes the old proposal rather than piling up
    // model calls nobody will decide.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCount = await prisma.eloAppeal.count({
      where: {
        problemId: existing.id,
        requestedById: req.userId,
        createdAt: { gte: since },
      },
    });
    if (recentCount >= ELO_APPEAL_DAILY_LIMIT) {
      return sendError(
        res,
        429,
        'ELO_APPEAL_DAILY_LIMIT',
        `You can appeal this problem ${ELO_APPEAL_DAILY_LIMIT} times a day. Try again tomorrow.`
      );
    }

    await prisma.eloAppeal.updateMany({
      where: {
        problemId: existing.id,
        requestedById: req.userId,
        status: 'pending',
      },
      data: { status: 'superseded' },
    });

    const problemForModel = {
      ...existing,
      latex: readEncrypted(existing, 'latex', 'latexCiphertext', ''),
      solution: readEncrypted(existing, 'solution', 'solutionCiphertext', ''),
      answer: readEncrypted(existing, 'answer', 'answerCiphertext', ''),
    };
    const proposal = await generateEloAppeal(problemForModel, {
      direction: validation.direction,
      reason: validation.reason,
      currentElo,
      authorElo: Number(existing.author?.authorElo) || 1500,
    });

    const appeal = await prisma.eloAppeal.create({
      data: {
        problemId: existing.id,
        requestedById: req.userId,
        direction: validation.direction,
        reason: validation.reason,
        status: 'pending',
        baseElo: currentElo,
        proposedElo: proposal.proposedElo,
        confidence: proposal.confidence,
        explanation: proposal.explanation,
        generatedBy: proposal.source,
      },
    });

    res.status(201).json({ appeal: serializeEloAppeal(appeal) });
  } catch (error) {
    sendError(res, 500, 'ELO_APPEAL_FAILED', 'Failed to generate this Elo appeal', error);
  }
});

router.post('/:id/elo-appeals/:appealId/decide', authenticate, async (req, res) => {
  try {
    const decision = String(req.body?.decision || '').trim().toLowerCase();
    if (decision !== 'approve' && decision !== 'reject') {
      return sendError(res, 400, 'INVALID_ELO_APPEAL_DECISION', 'Choose approve or reject.');
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    const existing = await findProblemByLocator(prisma, req.params.id, {
      where: { organizationId: organization.id },
    });
    if (!existing) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAdmin = canAdministerContent(req.activeMembership, organization);
    const appeal = await prisma.eloAppeal.findFirst({
      where: { id: req.params.appealId, problemId: existing.id },
    });
    if (!appeal) return sendError(res, 404, 'ELO_APPEAL_NOT_FOUND', 'Appeal not found');
    if (String(appeal.requestedById) !== String(req.userId) && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized to decide this appeal');
    }
    if (appeal.status !== 'pending') {
      return sendError(res, 409, 'ELO_APPEAL_DECIDED', 'This appeal has already been decided.');
    }

    const now = new Date();
    if (decision === 'reject') {
      const decided = await prisma.eloAppeal.update({
        where: { id: appeal.id },
        data: { status: 'rejected', decidedById: req.userId, decidedAt: now },
      });
      return res.json({ appeal: serializeEloAppeal(decided) });
    }

    const currentElo = Math.max(800, Math.min(2800, Math.round(Number(existing.eloRating) || 1500)));
    if (Number(appeal.baseElo) !== currentElo) {
      await prisma.eloAppeal.updateMany({
        where: { id: appeal.id, status: 'pending' },
        data: { status: 'superseded' },
      });
      return sendError(
        res,
        409,
        'ELO_APPEAL_STALE',
        'The rating changed after this proposal was generated. File a new appeal to review the current number.'
      );
    }

    const claimed = await prisma.eloAppeal.updateMany({
      where: { id: appeal.id, status: 'pending' },
      data: {
        status: 'approved',
        decidedById: req.userId,
        decidedAt: now,
        appliedElo: appeal.proposedElo,
      },
    });
    if (!claimed.count) {
      return sendError(res, 409, 'ELO_APPEAL_DECIDED', 'This appeal has already been decided.');
    }

    const confidence = clampEloAppealConfidence(appeal.confidence) ?? 0.5;
    const applied = await prisma.problem.updateMany({
      where: { id: existing.id, eloRating: appeal.baseElo },
      data: { eloRating: appeal.proposedElo, eloConfidence: confidence },
    });
    if (!applied.count) {
      // The rating moved between the check above and the write. Put the appeal
      // back so it cannot read as approved without an applied number.
      await prisma.eloAppeal.updateMany({
        where: { id: appeal.id, status: 'approved' },
        data: { status: 'pending', decidedById: null, decidedAt: null, appliedElo: null },
      });
      return sendError(
        res,
        409,
        'ELO_APPEAL_STALE',
        'The rating changed after this proposal was generated. File a new appeal to review the current number.'
      );
    }

    res.json({
      appeal: serializeEloAppeal({
        ...appeal,
        status: 'approved',
        decidedAt: now,
        appliedElo: appeal.proposedElo,
      }),
      problem: {
        id: existing.id,
        eloRating: appeal.proposedElo,
        eloConfidence: confidence,
      },
    });
  } catch (error) {
    sendError(res, 500, 'ELO_APPEAL_DECISION_FAILED', 'Failed to decide this Elo appeal', error);
  }
});

export default router;
