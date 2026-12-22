import express from 'express';
import { notifyFeedbackReviewer } from '../lib/notificationInbox.js';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { computeDisplayStatus } from '../lib/problemDisplayStatus.js';
import { canAdministerContent, getCurrentOrganization } from '../lib/organization.js';
import { getOrganizationManagementPolicy } from '../lib/managementPolicy.js';
import { ACTIVE_WORK_PROBLEM_WHERE, isActiveWorkProblem } from '../lib/problemAvailability.js';
import { pickNextWork } from '../lib/feedbackQueue.js';
import { maybePromoteToContributor } from '../lib/tierProgression.js';
import { checkRate } from '../lib/rateLimit.js';
import { parseReviewPreferences, matchesReviewPreferences } from '../lib/feedbackFilters.js';
import { findProblemByLocator } from '../lib/problemIds.js';
import { feedbackSecureData, reviewAttemptSecureData, serializeFeedback, serializeProblem, serializeReviewAttempt } from '../lib/secureRecords.js';
import { normalizeRubric, RUBRIC_ROWS } from '../lib/feedbackRubric.js';
import { reviewCommentText } from '../lib/reviewText.js';
import { gradeAnswer, gradeAnswerWithAi } from '../lib/reviewGrading.js';
import { calculateEloUpdate } from '../lib/eloEngine.js';
import { readEncrypted } from '../lib/security.js';
import { sendDiscordNotification, DISCORD_COLORS } from '../lib/discord.js';
import { enqueueGradeAttempt } from '../lib/jobs.js';
import { enqueueProblemCalibration } from '../lib/eloCalibration.js';
import {
  applyEndorsementApproval,
  clearApprovalForFeedback,
  latestRevisionFor,
} from '../lib/problemApproval.js';
import { hasNewRevisionSinceReview } from '../lib/reviewRevision.js';
const router = express.Router();

// Queue endpoints only serve reviewers who have not submitted feedback. Return
// an explicit safe projection rather than serializing author and review data.
const serializeBlindQueueProblem = (problem) => {
  const safe = serializeProblem(problem);
  const {
    id, displayId, authorId, author, latex, topics, difficulty, quality, stage,
    eloRating, eloConfidence, createdAt, updatedAt, examType, endorsements, solveCount,
  } = safe;
  // `endorsements` and `solveCount` are how the desk ranks urgency (closest to
  // the endorsement threshold first). They are counters, not ratings: nothing
  // here reveals how a particular reviewer scored the problem.
  const latestRevision = problem.revisions?.[0] || null;
  return {
    id, displayId, authorId, author, latex, topics, difficulty, quality, stage,
    eloRating, eloConfidence, createdAt, updatedAt, examType, endorsements, solveCount,
    // Review binds the revision it saw; without these the verdict would be
    // untracked and could never set approval.
    latestRevisionId: latestRevision?.id ?? null,
    latestVersion: latestRevision?.version ?? null,
    approval: problem.approvedRevisionId
      ? {
          revisionId: problem.approvedRevisionId,
          version: problem.approvedRevision?.version ?? null,
          isCurrent: Boolean(latestRevision && String(problem.approvedRevisionId) === String(latestRevision.id)),
          legacy: false,
        }
      : null,
  };
};

// Random-draw rate limit: 30 draws per rolling minute per user. The Random
// button is cheap to mash and each draw is a full candidate query, so spam
// degrades the database for everyone. Backed by the shared sliding-window
// limiter (lib/rateLimit.js) — same single-instance assumption as the
// presence map, no schema needed.
export const RANDOM_DRAW_LIMIT = 120;
export const RANDOM_DRAW_WINDOW_MS = 60 * 1000;

export const checkRandomDrawLimit = (userId) => {
  const verdict = checkRate(`feedback:random:${String(userId)}`, {
    windowMs: RANDOM_DRAW_WINDOW_MS,
    maxEvents: RANDOM_DRAW_LIMIT,
  });
  if (verdict.allowed) return { allowed: true, retryAfterSec: 0 };
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(verdict.resetMs / 1000)) };
};

/**
 * Sanitizes multi-dimensional review ratings (1-10 range for creativity, difficulty, quality).
 */
export function sanitizeReviewRatings(rawRatings) {
  if (!rawRatings || typeof rawRatings !== 'object') return {};
  const sanitized = {};
  for (const key of ['creativity', 'difficulty', 'quality']) {
    if (rawRatings[key] !== undefined && rawRatings[key] !== null && String(rawRatings[key]).trim() !== '') {
      const val = parseInt(rawRatings[key], 10);
      if (Number.isFinite(val) && val >= 1 && val <= 10) {
        sanitized[key] = val;
      }
    }
  }
  return sanitized;
}

/**
 * Bounded copy of Scout's assessment, stored inside the ratings JSON column
 * (no schema change). Keeps the structured fields the UI can render and the
 * short narrative summary. Deltas are never stored or shown.
 */
export function sanitizeScoutAssessment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (['correct', 'partial', 'wrong'].includes(raw.verdict)) out.verdict = raw.verdict;
  const closeness = Number(raw.closeness);
  if (Number.isFinite(closeness)) out.closeness = Math.max(0, Math.min(100, Math.round(closeness)));
  if (typeof raw.rightTrack === 'boolean') out.rightTrack = raw.rightTrack;
  if (typeof raw.errorType === 'string' && raw.errorType) out.errorType = raw.errorType.slice(0, 60);
  if (typeof raw.maturity === 'string' && raw.maturity) out.maturity = raw.maturity.slice(0, 60);
  if (typeof raw.summary === 'string' && raw.summary.trim()) out.summary = raw.summary.trim().slice(0, 600);
  if (raw.problemIssue && typeof raw.problemIssue === 'object') {
    const issue = {
      flagged: Boolean(raw.problemIssue.flagged),
      severity: ['low', 'medium', 'high'].includes(raw.problemIssue.severity) ? raw.problemIssue.severity : 'medium',
      note: typeof raw.problemIssue.note === 'string' ? raw.problemIssue.note.slice(0, 400) : '',
    };
    out.problemIssue = issue;
  }
  return Object.keys(out).length ? out : null;
}

const rejectOverRandomLimit = (res, retryAfterSec) => {
  res.set('Retry-After', String(retryAfterSec));
  return sendError(
    res,
    429,
    'SLOW_DOWN_RANDOM_DRAWS',
    `Woah, slow your roll! Too many random draws — try again in ${retryAfterSec}s.`
  );
};

// Side effects (counters / stage / author notify) must use the privileged
// client: Problem UPDATE requires app_org_write (managers only), and
// Notification had no INSERT policy — both 500 under RLS for reviewers.
const syncProblemStage = async (problemId, statusRules, db = privilegedDb) => {
  const problem = await db.problem.findUnique({
    where: { id: problemId },
    include: {
      feedbacks: true,
      officialPlacements: { select: { id: true } },
    },
  });
  if (!problem) return null;
  const nextStage = computeDisplayStatus(problem, statusRules);
  if (nextStage === 'Archived' || nextStage === problem.stage) return problem;
  return db.problem.update({
    where: { id: problemId },
    data: { stage: nextStage },
  });
};

// GET /feedback/next
//
// The review queue's source. Two shapes, one candidate set:
//   default            the least-reviewed oldest item — deterministic, which
//                      is what a queue wants
//   ?random=1          a uniformly random item from the same pool. This is
//                      what the Review page's Random control asks for: the
//                      deterministic order returned the same problem on every
//                      request, so clicking Random appeared to do nothing.
// ?exclude=<id[,id]> drops items from the draw (the one already on screen)
// so consecutive draws cannot hand back the same problem.
//
// The Review page's preferences ride along as ?topics=… (include list, empty =
// all tags), ?excludeTopics=… and ?diffMin/?diffMax. They used to be sent by
// the client and silently ignored here — the only preference that worked was
// the single-value difficulty filter from Browse.
router.get('/next', authenticate, async (req, res) => {
  try {
    const { difficulty, exclude, random } = req.query;
    const preferences = parseReviewPreferences(req.query);
    const excludedIds = String(exclude || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    const wantsRandom = random === '1' || random === 'true';
    if (wantsRandom) {
      const limit = checkRandomDrawLimit(req.userId);
      if (!limit.allowed) return rejectOverRandomLimit(res, limit.retryAfterSec);
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);

    const alreadyReviewed = await prisma.feedback.findMany({
      where: { userId: req.userId },
      select: { problemId: true },
    });
    const reviewedIds = alreadyReviewed.map((f) => f.problemId);

    const where = {
      organizationId: organization.id,
      ...ACTIVE_WORK_PROBLEM_WHERE,
      authorId: { not: req.userId },
      ...(reviewedIds.length > 0 ? { id: { notIn: reviewedIds } } : {}),
    };
    if (difficulty) where.difficulty = String(difficulty);

    const candidates = await prisma.problem.findMany({
      where,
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
        feedbacks: true,
        officialPlacements: { select: { id: true } },
        revisions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true } },
        approvedRevision: { select: { id: true, version: true } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });

    const problems = candidates.filter((p) => {
      const status = computeDisplayStatus(p, managementPolicy.statusRules);
      if (status === 'Archived' || status === 'Hall of Fame') {
        return false;
      }
      // The deterministic queue skips Needs Review (the author must revise
      // first — sending it back to reviewers is a no-op round-trip). The
      // random draw keeps it as the middle tier: Idea, then Needs Review,
      // then Endorsed.
      if (!wantsRandom && status === 'Needs Review') {
        return false;
      }
      return matchesReviewPreferences(p, preferences);
    });

    let problem = pickNextWork(problems, {
      random: wantsRandom,
      exclude: excludedIds,
      stageOf: (p) => computeDisplayStatus(p, managementPolicy.statusRules),
    });
    if (!problem && wantsRandom && problems.length > 0) {
      problem = pickNextWork(problems, {
        random: true,
        exclude: [],
        stageOf: (p) => computeDisplayStatus(p, managementPolicy.statusRules),
      });
    }
    if (!problem) return res.json(null);
    const result = serializeBlindQueueProblem(problem);
    const isAuthor = String(problem.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    result._isAuthor = isAuthor;
    result._isAdmin = isAdmin;
    result._displayStatus = computeDisplayStatus(problem, managementPolicy.statusRules);
    result._userId = req.userId;
    return res.json(result);
  } catch (error) {
    console.error('GET /feedback/next error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_NEXT_ITEM', 'Failed to fetch next item');
  }
});

// GET /feedback/skip
// Random draw with stage priority: exhausts Idea, then Needs Review, then
// Endorsed (never reviewed by this user in any tier).
// Accepts ?exclude=<problemId> to prevent returning the currently-viewed problem.
router.get('/skip', authenticate, async (req, res) => {
  try {
    const { exclude, difficulty } = req.query;
    const preferences = parseReviewPreferences(req.query);
    const skipLimit = checkRandomDrawLimit(req.userId);
    if (!skipLimit.allowed) return rejectOverRandomLimit(res, skipLimit.retryAfterSec);
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);

    const alreadyReviewed = await prisma.feedback.findMany({
      where: { userId: req.userId },
      select: { problemId: true },
    });
    const reviewedIds = alreadyReviewed.map((f) => f.problemId);

    // Build exclusion list: already-reviewed + currently-viewed problem
    const excludedIds = String(exclude || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    const allExcluded = [...new Set([...reviewedIds, ...excludedIds])];

    const baseWhere = {
      authorId: { not: req.userId },
      organizationId: organization.id,
      ...ACTIVE_WORK_PROBLEM_WHERE,
      ...(allExcluded.length > 0 ? { id: { notIn: allExcluded } } : {}),
    };
    if (difficulty) baseWhere.difficulty = String(difficulty);

    const candidates = await prisma.problem.findMany({
      where: baseWhere,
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
        feedbacks: true,
        officialPlacements: { select: { id: true } },
        revisions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true } },
        approvedRevision: { select: { id: true, version: true } },
      },
    });

    const problems = candidates.filter((p) => {
      const status = computeDisplayStatus(p, managementPolicy.statusRules);
      if (status === 'Archived' || status === 'Hall of Fame') {
        return false;
      }
      return matchesReviewPreferences(p, preferences);
    });

    // Stage-priority draw shared with /next: exhausts Idea, then Needs
    // Review, then Endorsed — uniform within the topmost non-empty tier.
    const pick = pickNextWork(problems, {
      random: true,
      exclude: excludedIds,
      stageOf: (candidate) => computeDisplayStatus(candidate, managementPolicy.statusRules),
    });

    if (!pick) return res.json(null);
    const result = serializeBlindQueueProblem(pick);
    const isAuthor = String(pick.authorId) === String(req.userId);
    const isAdmin = canAdministerContent(req.activeMembership, organization);
    result._isAuthor = isAuthor;
    result._isAdmin = isAdmin;
    result._displayStatus = computeDisplayStatus(pick, managementPolicy.statusRules);
    result._userId = req.userId;
    return res.json(result);
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_FETCH_ANOTHER_ITEM', 'Failed to fetch another item');
  }
});

// GET /feedback/reviewable
router.get('/reviewable', authenticate, async (req, res) => {
  try {
    const { topic, stage, author, difficulty, search } = req.query;
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const alreadyReviewed = await prisma.feedback.findMany({
      where: { userId: req.userId },
      select: { problemId: true, revisionId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const latestReviewByProblem = new Map();
    for (const fb of alreadyReviewed) {
      if (!latestReviewByProblem.has(fb.problemId)) {
        latestReviewByProblem.set(fb.problemId, fb);
      }
    }
    const andParts = [
      { organizationId: organization.id },
      { authorId: { not: req.userId } },
      ACTIVE_WORK_PROBLEM_WHERE,
      {
        examProblemAssignments: {
          none: {
            exam: {
              OR: [
                { lifecycle: 'Published' },
                { publishedAt: { not: null } },
              ],
            },
          },
        },
      },
    ];
    if (latestReviewByProblem.size > 0) {
      const reviewedProblems = await prisma.problem.findMany({
        where: {
          id: { in: Array.from(latestReviewByProblem.keys()) },
          organizationId: organization.id,
        },
        select: {
          id: true,
          revisions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { id: true, createdAt: true },
          },
        },
      });
      const latestRevisionByProblem = new Map(
        reviewedProblems.map((problem) => [problem.id, problem.revisions?.[0] || null])
      );
      const reviewedProblemIds = Array.from(latestReviewByProblem.entries())
        .filter(([problemId, feedback]) =>
          !hasNewRevisionSinceReview(feedback, latestRevisionByProblem.get(problemId))
        )
        .map(([problemId]) => problemId);
      if (reviewedProblemIds.length) {
        andParts.push({ NOT: { id: { in: reviewedProblemIds } } });
      }
    }
    if (topic) andParts.push({ topics: { has: topic } });
    if (author) andParts.push({ authorId: author });
    if (difficulty) andParts.push({ difficulty: String(difficulty) });
    const searchStr = search ? String(search).trim() : '';
    const idLike = searchStr ? searchStr.match(/^#?([A-Za-z]+)-?(\d+)$/) : null;
    if (searchStr && idLike) {
      const pfx = idLike[1].toUpperCase();
      const num = idLike[2];
      const spellings = [
        `${pfx}-${num}`,
        `${pfx}${num}`,
        `${pfx}-${num.padStart(4, '0')}`,
        `${pfx}${num.padStart(4, '0')}`,
      ];
      andParts.push({
        OR: [
          { id: { contains: searchStr, mode: 'insensitive' } },
          { displayId: { in: spellings } },
          { displayIdAliases: { hasSome: spellings } },
        ],
      });
    } else if (searchStr) {
      andParts.push({
        OR: [
          { id: { contains: searchStr, mode: 'insensitive' } },
          { displayId: { contains: searchStr, mode: 'insensitive' } },
          { displayIdAliases: { has: searchStr } },
        ],
      });
    }
    const where = { AND: andParts };
    // EXFIL CAP: bound the reviewable list the same way as the inventory —
    // full workspace dumps in one response are the shape the attacker used.
    const problems = await prisma.problem.findMany({
      where,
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
        officialPlacements: { select: { id: true } },
        revisions: { orderBy: { version: 'desc' }, take: 1, select: { id: true, version: true } },
        approvedRevision: { select: { id: true, version: true } },
        feedbacks: {
          include: {
            user: {
              select: {
                firstName: true,
                firstNameCiphertext: true,
                lastName: true,
                lastNameCiphertext: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    let result = problems
      .map((p) => {
        const row = {
          ...serializeBlindQueueProblem(p),
          _displayStatus: computeDisplayStatus(p, managementPolicy.statusRules),
          _feedbackCount: p.feedbacks.length,
        };
        return row;
      })
      .filter((p) => p._displayStatus !== 'Archived' && p._displayStatus !== 'Hall of Fame')
      .sort((a, b) => {
        const diff = a._feedbackCount - b._feedbackCount;
        if (diff !== 0) return diff;
        return new Date(a.createdAt) - new Date(b.createdAt);
      });
    if (searchStr && !idLike) {
      const needle = searchStr.toLowerCase();
      const tokens = needle.split(/\s+/).filter(Boolean);
      result = result.filter((p) => {
        const id = (p.displayId || p.id || '').toLowerCase();
        const latex = (p.latex || '').toLowerCase();
        const cleanLatex = latex.replace(/[$[{}\]\\]/g, ' ').replace(/\s+/g, ' ');
        const topics = (p.topics || []).join(' ').toLowerCase();
        const author = `${p.author?.firstName || ''} ${p.author?.lastName || ''} ${p.author?.initials || ''}`.toLowerCase();
        const corpus = `${id} ${latex} ${cleanLatex} ${topics} ${author}`;
        if (corpus.includes(needle)) return true;
        if (tokens.length > 1 && tokens.every((t) => corpus.includes(t))) return true;
        return false;
      });
    }
    if (
      stage &&
      stage !== 'all' &&
      ['Idea', 'Needs Review', 'Endorsed', 'Resolved'].includes(String(stage))
    ) {
      result = result.filter((p) => p._displayStatus === stage);
    } else if (!stage || stage === 'all') {
      result = result.filter((p) => p._displayStatus !== 'Needs Review');
    }
    return res.json(result);
  } catch (error) {
    console.error('GET /feedback/reviewable error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_REVIEWABLE_ITEMS', 'Failed to fetch reviewable items');
  }
});

// GET /feedback/my-feedback
router.get('/my-feedback', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const feedbacks = await prisma.feedback.findMany({
      where: { userId: req.userId, problem: { organizationId: organization.id } },
      include: {
        problem: {
          select: {
            id: true,
            displayId: true,
            latex: true,
            latexCiphertext: true,
            stage: true,
            endorsements: true,
            // Only the flags needed to derive the displayed stage; the review
            // bodies stay out of this bulk projection.
            feedbacks: { select: { id: true, resolved: true, isEndorsement: true } },
            officialPlacements: { select: { id: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const result = feedbacks.map((f) => {
      const safe = serializeFeedback(f);
      const problem = serializeProblem(f.problem);
      delete problem.feedbacks;
      delete problem.officialPlacements;
      return {
        id: f.id,
        problemId: f.problemId,
        problem: {
          ...problem,
          _displayStatus: computeDisplayStatus(f.problem, managementPolicy.statusRules),
        },
        resolved: f.resolved,
        issueTags: f.issueTags || [],
        severity: f.severity,
        resolutionStatus: f.resolutionStatus,
        isEndorsement: f.isEndorsement,
        comment: safe.feedback,
        ratings: f.ratings && typeof f.ratings === 'object' ? f.ratings : null,
        authorReply: safe.authorReply,
        answer: safe.answer,
        work: safe.work,
        needsReview: f.needsReview,
        rubric: f.rubric || null,
        previousComment: safe.previousComment || null,
        createdAt: f.createdAt,
        editedAt: f.editedAt,
      };
    });
    return res.json(result);
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_FETCH_YOUR_FEEDBACK', 'Failed to fetch your feedback');
  }
});

// POST /feedback
router.post('/', authenticate, async (req, res) => {
  try {
    // V2 review submission: { items: [{ text, type }], quality }.
    let body = req.body || {};
    const isV2Review = Array.isArray(body.items);
    if (isV2Review) {
      const items = body.items
        .map((item) => ({
          text: typeof item?.text === 'string' ? item.text.trim() : '',
          type: item?.type === 'Endorse' ? 'Endorse' : 'To do',
        }))
        .filter((item) => item.text);
      if (!items.length) {
        return sendError(res, 400, 'REVIEW_ITEMS_REQUIRED', 'Add at least one feedback item.');
      }
      // The three review scores are optional: a reviewer may leave any slider
      // on "Unsure" and still file, and the payload then carries no quality
      // score at all. A sent score follows the slider's 1-10 scale, the same
      // scale the ratings JSON and author Elo already use — the old 1-5 check
      // rejected every polish score above 5.
      const hasQuality =
        body.quality !== undefined && body.quality !== null && String(body.quality).trim() !== '';
      const qualityNumber = hasQuality ? Number(body.quality) : null;
      if (hasQuality && (!Number.isFinite(qualityNumber) || qualityNumber < 1 || qualityNumber > 10)) {
        return sendError(res, 400, 'QUALITY_INVALID', 'A quality score must be between 1 and 10.');
      }
      body = {
        ...body,
        // The marker is already carried by `isEndorsement`; keeping it in the
        // note made `[Endorse]` show up inside review text and edit boxes.
        feedback: items.map((item) => item.text).join('\n'),
        ratings: {
          ...(body.ratings && typeof body.ratings === 'object' ? body.ratings : {}),
          ...(hasQuality ? { quality: qualityNumber } : {}),
        },
        isEndorsement: items.every((item) => item.type === 'Endorse'),
        work: body.work || 'Reviewed from the review workspace.',
      };
    }
    const {
      problemId,
      answer,
      work,
      feedback,
      timeSpent,
      isEndorsement,
      issueTags,
      severity,
      attemptsCount = 1,
      hintsUsed = 0,
      isCorrect,
      ratings,
      rubric: rawRubric,
      // Scout's holistic verdict on the single attempt. One of
      // 'correct' | 'partial' | 'wrong'. Falls back to isCorrect.
      verdict: rawVerdict,
      // Scout's written assessment (closeness, right track, error type,
      // maturity, problem-issue flag). Stored inside the ratings JSON —
      // no schema change.
      scoutAssessment,
      revisionId: requestedRevisionId,
    } = body;
    if (problemId == null || !String(problemId).trim()) {
      return sendError(res, 400, 'PROBLEM_REQUIRED', 'Choose a problem to review.');
    }
    const VERDICTS = ['correct', 'partial', 'wrong'];
    const verdict = VERDICTS.includes(rawVerdict)
      ? rawVerdict
      : (isCorrect !== undefined ? (isCorrect ? 'correct' : 'wrong') : undefined);
    if (typeof work !== 'string' || !work.trim()) {
      return sendError(res, 400, 'WORK_REQUIRED', 'Show your work before submitting feedback.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const problem = await findProblemByLocator(prisma, problemId, {
      where: { organizationId: organization.id },
      include: { officialPlacements: { select: { id: true } } },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    if (problem.authorId === req.userId) {
      return sendError(res, 403, 'FORBIDDEN', 'Authors cannot review or endorse their own problems.');
    }
    // The review binds the revision the reviewer actually saw. A null value is
    // only for legacy clients; it can never update the approval pointer.
    let boundRevision = null;
    if (requestedRevisionId != null && String(requestedRevisionId).trim()) {
      boundRevision = await prisma.problemRevision.findFirst({
        where: { id: String(requestedRevisionId), problemId: problem.id },
        select: { id: true, version: true, createdAt: true },
      });
      if (!boundRevision) {
        return sendError(
          res,
          400,
          'REVISION_NOT_FOUND',
          'The revision you reviewed is no longer part of this problem. Reload and review the current version.'
        );
      }
    }
    if (!isActiveWorkProblem(problem)) {
      return sendError(
        res,
        400,
        'THIS_ITEM_IS_NO_LONGER_AVAILABLE_FOR_REVIEW',
        'This item is no longer available for review.'
      );
    }
    let attempt = null;
    if (isV2Review) {
      attempt = await prisma.reviewAttempt.findUnique({
        where: { problemId_userId: { problemId: problem.id, userId: req.userId } },
        select: { id: true, score: true, status: true },
      });
      if (!attempt) {
        return sendError(
          res,
          403,
          'ATTEMPT_REQUIRED',
          'Submit your work before reviewing this problem.'
        );
      }
    }

    const resolvedProblemId = problem.id;
    const existing = await prisma.feedback.findFirst({
      where: { problemId: resolvedProblemId, userId: req.userId },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      // Re-review is allowed only when the submitted revision differs from the
      // one previously reviewed. Problem.updatedAt also changes for review-side
      // effects, so it cannot prove that the statement or key changed.
      const problemModifiedSince = hasNewRevisionSinceReview(existing, boundRevision);

      if (!problemModifiedSince) {
        return sendError(
          res,
          400,
          'YOU_HAVE_ALREADY_SUBMITTED_FEEDBACK_FOR_THIS_ITEM',
          'You have already submitted feedback for this version of the problem.'
        );
      }
    }

    const parsedAttempts = Math.max(1, Number(attemptsCount) || 1);
    const parsedHints = Math.max(0, Number(hintsUsed) || 0);
    const sanitizedRatings = sanitizeReviewRatings(ratings);
    // Scout's holistic assessment lives inside the ratings JSON column — no
    // schema change. It carries the verdict + narrative, never a delta.
    const scout = sanitizeScoutAssessment(scoutAssessment);
    const finalRatings = scout ? { ...sanitizedRatings, scout } : sanitizedRatings;
    const rubric = normalizeRubric(rawRubric);

    // The reference row and the approval pointers must land together. Both
    // writes ride the privileged client's transaction because the request-
    // scoped RLS transaction has not committed yet; a separate connection
    // cannot satisfy the approvedFeedbackId foreign key until it does.
    const latestRevision = await latestRevisionFor(privilegedDb, resolvedProblemId);
    const newFeedback = await privilegedDb.$transaction(async (tx) => {
      const created = await tx.feedback.create({
        data: {
          problemId: resolvedProblemId,
          userId: req.userId,
          revisionId: boundRevision?.id ?? null,
          ...feedbackSecureData({ answer: answer || '', work: work || '', feedback: feedback || '' }),
          issueTags: Array.isArray(issueTags) ? issueTags : [],
          severity: severity || (isEndorsement ? 'minor' : 'needs_edit'),
          rubric,
          resolutionStatus: isEndorsement ? 'closed' : 'open',
          timeSpent,
          attemptsCount: parsedAttempts,
          hintsUsed: parsedHints,
          ratings: finalRatings,
          isEndorsement: !!isEndorsement,
          needsReview: !isEndorsement,
          resolved: false,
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
            },
          },
        },
      });
      if (
        isEndorsement &&
        boundRevision &&
        latestRevision &&
        String(latestRevision.id) === String(boundRevision.id)
      ) {
        await tx.problem.update({
          where: { id: resolvedProblemId },
          data: {
            approvedRevisionId: boundRevision.id,
            approvedFeedbackId: created.id,
          },
        });
      }
      return created;
    });

    // Calculate solver and problem Elo updates relative to problem difficulty
    // only AFTER feedback is successfully filed.
    if (attempt && attempt.score != null) {
      try {
        const solverUser = await privilegedDb.user.findUnique({
          where: { id: req.userId },
          select: { id: true, solverElo: true, authorElo: true, eloHistory: true },
        });
        if (solverUser) {
          const score = Number(attempt.score);
          const isCorrect = score >= 0.5;
          const verdict = score >= 0.95 ? 'correct' : score >= 0.5 ? 'partial' : 'wrong';
          const currentProblemElo = Number(problem.eloRating) || 1500;
          const currentSolverElo = Number(solverUser.solverElo) || 1500;
          const eloUpdate = calculateEloUpdate({
            solverElo: currentSolverElo,
            problemElo: currentProblemElo,
            solverSolveCount: 10,
            problemAttempts: Number(problem.eloAttempts) || 1,
            isCorrect,
            verdict,
            hintsUsed: parsedHints,
            attemptsCount: parsedAttempts,
            timeSpent,
          });

          const newSolverElo = eloUpdate.newSolverElo;
          const newProblemElo = eloUpdate.newProblemElo;
          const newCombinedElo = Math.round((newSolverElo + (Number(solverUser.authorElo) || 1500)) / 2);

          await privilegedDb.user.update({
            where: { id: req.userId },
            data: {
              solverElo: newSolverElo,
              combinedElo: newCombinedElo,
              eloHistory: [
                ...(Array.isArray(solverUser.eloHistory) ? solverUser.eloHistory : []).slice(-49),
                {
                  timestamp: new Date().toISOString(),
                  problemId: resolvedProblemId,
                  score,
                  verdict,
                  oldSolverElo: currentSolverElo,
                  newSolverElo,
                },
              ],
            },
          });

          await privilegedDb.problem.update({
            where: { id: resolvedProblemId },
            data: {
              eloRating: newProblemElo,
              eloAttempts: eloUpdate.nextProblemAttempts,
            },
          });
        }
      } catch (eloErr) {
        console.warn('Post-feedback Elo update error:', eloErr?.message);
      }
    }

    const allFeedbacks = await privilegedDb.feedback.findMany({
      where: { problemId: resolvedProblemId },
      select: { ratings: true },
    });
    const sums = { creativity: 0, difficulty: 0, quality: 0 };
    const counts = { creativity: 0, difficulty: 0, quality: 0 };
    for (const fb of allFeedbacks) {
      if (fb.ratings && typeof fb.ratings === 'object') {
        for (const k of ['creativity', 'difficulty', 'quality']) {
          if (typeof fb.ratings[k] === 'number') {
            sums[k] += fb.ratings[k];
            counts[k] += 1;
          }
        }
      }
    }
    const ratingAverages = {};
    for (const k of ['creativity', 'difficulty', 'quality']) {
      if (counts[k] > 0) {
        ratingAverages[k] = Math.round((sums[k] / counts[k]) * 10) / 10;
      }
    }

    await privilegedDb.problem.update({
      where: { id: resolvedProblemId },
      data: {
        ...(isEndorsement ? { endorsements: { increment: 1 } } : { solveCount: { increment: 1 } }),
        ratingAverages,
      },
    });
    // One calibration owner: the model is primary, the deterministic engine is
    // the floor, and the job loads the problem by ID. The browser supplies
    // neither the statement nor the rating nor the testsolves used here.
    enqueueProblemCalibration(resolvedProblemId, {
      db: privilegedDb,
      organizationId: organization.id,
    }).catch((err) => {
      console.warn('ELO calibration background error:', err?.message);
    });

    await syncProblemStage(resolvedProblemId, managementPolicy.statusRules);
    // Newcomer tiers: reviewing/endorsing counts toward auto-conversion —
    // best-effort, never blocks the submit.
    maybePromoteToContributor(prisma, organization, req.userId);
    if (problem.authorId !== req.userId) {
      await privilegedDb.notification.create({
        data: {
          userId: problem.authorId,
          problemId: resolvedProblemId,
          organizationId: problem.organizationId,
          title: isEndorsement ? `Your problem ${problem.displayId || problem.id} was endorsed` : `New review on your problem ${problem.displayId || problem.id}`,
          actionPath: `/problem/${encodeURIComponent(resolvedProblemId)}`,
          type: isEndorsement ? 'problem_endorsed' : 'feedback_received',
          message: isEndorsement
            ? `Item ${problem.displayId || problem.id} was endorsed.`
            : `Item ${problem.displayId || problem.id} received feedback.`,
        },
      });
    }

    // Include the reviewer's name so the committee can follow up for
    // clarification; solve-time and effort metrics remain private.
    const submittedReviewer = serializeFeedback(newFeedback).user;
    const reviewerName =
      [submittedReviewer?.firstName, submittedReviewer?.lastName].filter(Boolean).join(' ') ||
      submittedReviewer?.initials ||
      'Reviewer';
    sendDiscordNotification(prisma, organization.id, {
      event: isEndorsement ? 'newReviews' : (timeSpent ? 'testsolves' : 'newReviews'),
      title: isEndorsement
        ? `Problem Endorsed: [${problem.displayId || problem.id}]`
        : (timeSpent ? `Testsolve Logged: [${problem.displayId || problem.id}]` : `Review Submitted: [${problem.displayId || problem.id}]`),
      description: isEndorsement
        ? 'Problem endorsed for tournament inclusion.'
        : (timeSpent ? 'Testsolve completed and difficulty metrics recorded.' : 'Committee feedback submitted.'),
      path: `/problem/${encodeURIComponent(problem.displayId || problem.id)}`,
      fields: [
        { name: 'Reviewer', value: reviewerName, inline: true },
        { name: 'Status', value: isEndorsement ? 'Endorsed' : (newFeedback.resolutionStatus || 'Submitted'), inline: true },
      ],
      color: isEndorsement ? DISCORD_COLORS.EMERALD : (timeSpent ? DISCORD_COLORS.CYAN : DISCORD_COLORS.INDIGO),
      author: { name: reviewerName },
    }).catch((error) => {
      // The review row is already saved. Log the optional integration failure
      // rather than swallowing it, but do not turn a saved review into a
      // retryable 500.
      console.warn('Discord review notification failed:', error?.message || error);
    });

    return res.json({
      ...serializeFeedback(newFeedback, { viewerId: req.userId }),
      verdict: verdict ?? null,
      scoutAssessment: scout,
    });
  } catch (error) {
    console.error('POST /feedback error:', error);
    return sendError(res, 500, 'FAILED_TO_SUBMIT_FEEDBACK', 'Failed to submit feedback');
  }
});

// GET /feedback/problem/:problemId
router.get('/problem/:problemId', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const problem = await prisma.problem.findFirst({
      where: { id: req.params.problemId, organizationId: organization.id },
      select: { id: true, authorId: true },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');
    // Review content remains hidden until the viewer submits their own review;
    // the reviewer name is visible once the thread is available.
    if (String(problem.authorId) !== String(req.userId)) {
      const submitted = await prisma.feedback.findFirst({
        where: { problemId: problem.id, userId: req.userId },
        select: { id: true },
      });
      if (!submitted) return sendError(res, 403, 'REVIEW_REQUIRED', 'Submit your review before viewing other reviews.');
    }
    res.set('Cache-Control', 'private, no-store');
    const feedbacks = await prisma.feedback.findMany({
      where: {
        problemId: problem.id,
        problem: { organizationId: organization.id },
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
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return res.json(
      feedbacks.map((feedback) => serializeFeedback(feedback, { viewerId: req.userId }))
    );
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_FETCH_FEEDBACK', 'Failed to fetch feedback');
  }
});

// PUT /feedback/:id/reply
router.put('/:id/reply', authenticate, async (req, res) => {
  try {
    const { reply } = req.body;
    if (!reply || reply.trim() === '') {
      return sendError(res, 400, 'REPLY_TEXT_IS_REQUIRED', 'Reply text is required');
    }
    const isAdmin = canAdministerContent(req.activeMembership);
    const organization = await getCurrentOrganization(prisma, req.userId);

    const fb = await prisma.feedback.findUnique({
      where: { id: req.params.id },
      include: { problem: true },
    });
    if (!fb) return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    if (fb.problem.organizationId !== organization.id)
      return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    const isProblemAuthor = String(fb.problem.authorId) === String(req.userId);
    if (!isProblemAuthor && !isAdmin) {
      return sendError(
        res,
        403,
        'NOT_AUTHORIZED_TO_REPLY_TO_THIS_FEEDBACK',
        'Not authorized to reply to this feedback'
      );
    }
    const updated = await prisma.feedback.update({
      where: { id: req.params.id },
      data: { ...feedbackSecureData({ authorReply: reply.trim() }), resolutionStatus: 're_review_requested' },
    });
    await notifyFeedbackReviewer(privilegedDb, fb, req.userId, 'reply');
    return res.json(serializeFeedback(updated, { viewerId: req.userId }));
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_SAVE_REPLY', 'Failed to save reply');
  }
});

// PATCH /feedback/:id
router.patch('/:id', authenticate, async (req, res) => {
  try {
    const { comment, answer, isEndorsement, issueTags, severity, resolutionStatus, rubric, ratings } =
      req.body;
    const isAdmin = canAdministerContent(req.activeMembership);
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const fb = await prisma.feedback.findUnique({
      where: { id: req.params.id },
      include: { problem: true },
    });
    if (!fb) return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    if (fb.problem.organizationId !== organization.id)
      return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    const isCreator = String(fb.userId) === String(req.userId);
    if (!isCreator && !isAdmin) {
      return sendError(
        res,
        403,
        'NOT_AUTHORIZED_TO_EDIT_THIS_FEEDBACK',
        'Not authorized to edit this feedback'
      );
    }
    // A resolved review is still the reviewer's record. They can amend the
    // note and scores after the author resolves it, without reopening it.
    const updateData = {};
    // Rewriting a review must not erase the wording the author already read.
    // Keep the replaced text alongside the new one so the change is auditable
    // from the author's side, not just the reviewer's.
    const currentComment = serializeFeedback(fb, { viewerId: req.userId }).feedback || '';
    if (comment !== undefined) {
      const nextComment = reviewCommentText(comment);
      if (nextComment !== currentComment) {
        Object.assign(updateData, feedbackSecureData({ previousComment: currentComment }));
      }
      Object.assign(updateData, feedbackSecureData({ feedback: nextComment }));
    }
    if (answer !== undefined) Object.assign(updateData, feedbackSecureData({ answer }));
    if (issueTags !== undefined) updateData.issueTags = Array.isArray(issueTags) ? issueTags : [];
    if (severity !== undefined) updateData.severity = severity;
    if (resolutionStatus !== undefined) updateData.resolutionStatus = resolutionStatus;
    if (ratings !== undefined) {
      // Scores are optional and editable after filing. Replace the three
      // visible scores with exactly what the editor sent, while preserving the
      // Scout assessment that shares the same JSON column.
      const existingRatings = fb.ratings && typeof fb.ratings === 'object' ? fb.ratings : {};
      const nextRatings = sanitizeReviewRatings(ratings);
      if (existingRatings.scout) nextRatings.scout = existingRatings.scout;
      updateData.ratings = nextRatings;
    }
    if (rubric !== undefined) {
      const normalized = normalizeRubric(rubric);
      if (!normalized && rubric && typeof rubric === 'object' && Object.keys(rubric).length) {
        return sendError(
          res,
          400,
          'INVALID_RUBRIC',
          `Each rubric row must be one of: ${RUBRIC_ROWS.map((row) => row.key).join(', ')}.`
        );
      }
      updateData.rubric = normalized;
    }

    // Any accepted field is an amendment, so the row records that it was
    // rewritten rather than pretending the first draft was the last word.
    const amended =
      comment !== undefined ||
      answer !== undefined ||
      issueTags !== undefined ||
      severity !== undefined ||
      resolutionStatus !== undefined ||
      rubric !== undefined ||
      ratings !== undefined ||
      isEndorsement !== undefined;
    if (amended) updateData.editedAt = new Date();

    if (isEndorsement !== undefined && isEndorsement !== fb.isEndorsement) {
      updateData.isEndorsement = isEndorsement;
      updateData.needsReview = !isEndorsement;
      const problemId = fb.problemId;
      const problem = fb.problem;

      if (isEndorsement) {
        const newEndorsements = (problem.endorsements || 0) + 1;
        const newSolveCount = Math.max(0, (problem.solveCount || 1) - 1);
        await privilegedDb.problem.update({
          where: { id: problemId },
          data: { endorsements: newEndorsements, solveCount: newSolveCount },
        });
      } else {
        const newEndorsements = Math.max(0, (problem.endorsements || 1) - 1);
        const newSolveCount = (problem.solveCount || 0) + 1;
        await privilegedDb.problem.update({
          where: { id: problemId },
          data: { endorsements: newEndorsements, solveCount: newSolveCount },
        });
      }
    }

    // Commit the amendment before re-deriving the stage: syncProblemStage and
    // the approval pointers run on the privileged client, which must see the
    // new isEndorsement value rather than the pre-amendment row.
    const updated = await privilegedDb.feedback.update({
      where: { id: req.params.id },
      data: updateData,
    });
    if (isEndorsement !== undefined && isEndorsement !== fb.isEndorsement) {
      await syncProblemStage(fb.problemId, managementPolicy.statusRules);
      if (isEndorsement) {
        // An amended review that becomes an endorsement follows the same rule
        // as a new one: only the latest revision can own the approval.
        await applyEndorsementApproval(privilegedDb, {
          problemId: fb.problemId,
          feedbackId: fb.id,
          revisionId: updated.revisionId,
        });
      } else {
        // Clear only when this exact row still owns the pointer. Editing a
        // superseded endorsement must not touch the current approval.
        await clearApprovalForFeedback(privilegedDb, {
          problemId: fb.problemId,
          feedbackId: fb.id,
        });
      }
    }
    return res.json(serializeFeedback(updated, { viewerId: req.userId }));
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_UPDATE_FEEDBACK', 'Failed to update feedback');
  }
});

// PUT /feedback/:id/resolve
router.put('/:id/resolve', authenticate, async (req, res) => {
  try {
    const { comment } = req.body;
    const isAdmin = canAdministerContent(req.activeMembership);
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const fb = await prisma.feedback.findUnique({
      where: { id: req.params.id },
      include: { problem: true },
    });
    if (!fb) return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    if (fb.problem.organizationId !== organization.id)
      return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    const isProblemAuthor = String(fb.problem.authorId) === String(req.userId);
    if (!isProblemAuthor && !isAdmin) {
      return sendError(res, 403, 'NOT_AUTHORIZED', 'Not authorized');
    }
    if (fb.isEndorsement) {
      return sendError(
        res,
        400,
        'CANNOT_RESOLVE_ENDORSEMENT',
        'Endorsements cannot be marked resolved'
      );
    }
    if (!comment || comment.trim() === '') {
      return sendError(
        res,
        400,
        'RESOLUTION_REQUIRES_A_COMMENT_EXPLAINING_WHY',
        'Resolution requires a comment explaining why'
      );
    }
    const updated = await prisma.feedback.update({
      where: { id: req.params.id },
      data: {
        resolved: true,
        resolutionStatus: 'fixed',
        ...feedbackSecureData({ feedback: `${serializeFeedback(fb).feedback}\n\n[Resolution] ${comment}` }),
      },
    });
    await syncProblemStage(fb.problemId, managementPolicy.statusRules);
    if (!fb.resolved) await notifyFeedbackReviewer(privilegedDb, fb, req.userId, 'resolved');
    return res.json(serializeFeedback(updated, { viewerId: req.userId }));
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_RESOLVE_FEEDBACK', 'Failed to resolve feedback');
  }
});

// DELETE /feedback/:id — withdraw your own review, or moderate one away.
//
// Withdrawal is not moderation: it removes the reviewer's own open report so a
// mistake never becomes the author's to-do item. A resolved review is history
// (the author already acted on the sentence), and an endorsement is a counter
// the bank depends on, so a reviewer cannot silently drop either. Managers keep
// the moderation path they always had.
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const isAdmin = canAdministerContent(req.activeMembership);
    const organization = await getCurrentOrganization(prisma, req.userId);
    const fb = await prisma.feedback.findUnique({
      where: { id: req.params.id },
      include: { problem: true },
    });
    if (!fb) return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');
    if (fb.problem.organizationId !== organization.id)
      return sendError(res, 404, 'FEEDBACK_NOT_FOUND', 'Feedback not found');

    const isOwn = String(fb.userId) === String(req.userId);
    if (!isOwn && !isAdmin) {
      return sendError(
        res,
        403,
        'NOT_AUTHORIZED_TO_WITHDRAW_THIS_FEEDBACK',
        'You can only withdraw your own review'
      );
    }
    if (!isAdmin && fb.resolved) {
      return sendError(
        res,
        400,
        'CANNOT_WITHDRAW_RESOLVED_FEEDBACK',
        'This review has already been resolved, so it cannot be withdrawn'
      );
    }
    if (!isAdmin && fb.isEndorsement) {
      return sendError(
        res,
        400,
        'CANNOT_WITHDRAW_ENDORSEMENT',
        "An endorsement counts toward the problem's stage; ask a manager to remove it"
      );
    }

    const problemId = fb.problemId;
    const problem = fb.problem;
    // A withdrawal clears the approval only if this endorsement is the one the
    // problem points at. Deleting a different endorsement leaves it intact.
    if (fb.isEndorsement && String(problem.approvedFeedbackId) === String(fb.id)) {
      await privilegedDb.$transaction([
        privilegedDb.problem.updateMany({
          where: { id: problemId, approvedFeedbackId: fb.id },
          data: { approvedRevisionId: null, approvedFeedbackId: null },
        }),
        privilegedDb.feedback.delete({ where: { id: fb.id } }),
      ]);
    } else {
      await privilegedDb.feedback.delete({ where: { id: fb.id } });
    }

    // Counters mirror what was actually removed. A review is not a solve, so
    // withdrawing one only re-derives the stage.
    const updateData = {};
    if (fb.isEndorsement) {
      updateData.endorsements = Math.max(0, problem.endorsements - 1);
    }
    const remainingReviews = await prisma.feedback.count({
      where: { problemId, resolved: false, isEndorsement: false },
    });
    const endorsements = updateData.endorsements ?? problem.endorsements ?? 0;
    if (fb.isEndorsement) {
      updateData.stage = remainingReviews > 0 ? 'Needs Review' : endorsements > 0 ? 'Endorsed' : 'Idea';
    } else if (remainingReviews === 0) {
      updateData.stage = endorsements > 0 ? 'Endorsed' : 'Resolved';
    }
    if (Object.keys(updateData).length) {
      await privilegedDb.problem.update({ where: { id: problemId }, data: updateData });
    }
    // Only an endorsement can own the approval pointer; a plain review delete
    // cannot change it. Withdrawing/moderating the approved endorsement clears
    // the pointer pair; any other delete leaves the current approval alone.
    return res.json({ ok: true, problemId, message: 'Feedback successfully removed' });
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_DELETE_FEEDBACK', 'Failed to delete feedback');
  }
});

/* ── Review attempts ──────────────────────────────────────────────────── */
// One attempt per reviewer per problem, recorded before the solution is
// revealed. A second POST is rejected rather than overwriting the graded row.
router.post('/:problemId/attempt', authenticate, async (req, res) => {
  try {
    const { work = '', answer = '', images = [] } = req.body || {};
    if (!String(work).trim() || !String(answer).trim()) {
      return sendError(res, 400, 'WORK_AND_ANSWER_REQUIRED', 'Add your work and an answer before submitting.');
    }
    if (!Array.isArray(images) || images.length > 5) {
      return sendError(res, 400, 'TOO_MANY_IMAGES', 'Attach at most five images.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const problem = await findProblemByLocator(prisma, req.params.problemId, {
      where: { organizationId: organization.id },
      select: { id: true, authorId: true, answer: true, answerCiphertext: true, solution: true, solutionCiphertext: true, stage: true, archiveStatus: true },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found.');
    if (String(problem.authorId) === String(req.userId)) {
      return sendError(res, 403, 'FORBIDDEN', 'Authors cannot review their own problems.');
    }
    if (!isActiveWorkProblem(problem)) {
      return sendError(res, 400, 'THIS_ITEM_IS_NO_LONGER_AVAILABLE_FOR_REVIEW', 'This item is no longer available for review.');
    }
    const existing = await prisma.reviewAttempt.findUnique({
      where: { problemId_userId: { problemId: problem.id, userId: req.userId } },
    });
    const ownReview = await prisma.feedback.findFirst({
      where: { problemId: problem.id, userId: req.userId },
      select: { id: true },
    });
    if (ownReview) {
      return sendError(res, 409, 'REVIEW_ALREADY_SUBMITTED', 'You already reviewed this problem.');
    }
    const officialAnswer = readEncrypted(problem, 'answer', 'answerCiphertext', problem.answer || '');
    const solution = readEncrypted(problem, 'solution', 'solutionCiphertext', problem.solution || '');
    const grade = await gradeAnswerWithAi({ answer, officialAnswer, work, solution });

    // Allow retry / updating unsubmitted placeholder attempts (e.g. testing an answer then skipping)
    const isPlaceholderAttempt = existing && /^(test|testing|asdf|skip|none)$/i.test(String(existing.answer || '').trim());
    if (existing && (req.body?.retry || req.query?.retry || isPlaceholderAttempt)) {
      const updated = await prisma.reviewAttempt.update({
        where: { id: existing.id },
        data: {
          ...reviewAttemptSecureData({ work, answer, summary: grade.summary }),
          images: images.slice(0, 5),
          score: grade.score,
          status: grade.status,
          gradedAt: new Date(),
        },
      });
      return res.status(200).json({
        attemptId: updated.id,
        score: grade.score,
        summary: grade.summary,
        status: grade.status,
        isArithmeticError: Boolean(grade.isArithmeticError),
        appealedAt: null,
      });
    }

    if (existing) {
      return res.status(409).json({
        error: { code: 'ATTEMPT_ALREADY_RECORDED', message: 'This attempt has already been recorded.' },
        attemptId: existing.id,
      });
    }
    const created = await prisma.reviewAttempt.create({
      data: {
        problemId: problem.id,
        userId: req.userId,
        organizationId: organization.id,
        ...reviewAttemptSecureData({ work, answer, summary: grade.summary }),
        images: images.slice(0, 5),
        score: grade.score,
        status: grade.status,
        gradedAt: new Date(),
      },
    });
    enqueueGradeAttempt(created.id, { db: privilegedDb }).catch((err) => {
      console.warn('enqueueGradeAttempt background error:', err?.message);
    });
    return res.status(201).json({
      attemptId: created.id,
      score: grade.score,
      summary: grade.summary,
      status: grade.status,
      isArithmeticError: Boolean(grade.isArithmeticError),
      appealedAt: null,
    });
  } catch (error) {
    console.error('POST /feedback/:problemId/attempt error:', error);
    return sendError(res, 500, 'FAILED_TO_RECORD_ATTEMPT', 'Failed to record the attempt.');
  }
});

// A reviewer can replace the automatic verdict when the grader is unavailable
// or they believe it missed the work. The attempt still belongs to the caller;
// only the score/status are changed.
router.patch('/attempts/:attemptId/grade', authenticate, async (req, res) => {
  try {
    const correct = req.body?.correct;
    if (typeof correct !== 'boolean') {
      return sendError(res, 400, 'CORRECT_REQUIRED', 'Choose whether the attempt was correct.');
    }
    const attempt = await prisma.reviewAttempt.findFirst({
      where: { id: req.params.attemptId, userId: req.userId },
      select: {
        id: true,
        problemId: true,
        answer: true,
        work: true,
        answerCiphertext: true,
        workCiphertext: true,
      },
    });
    if (!attempt) return sendError(res, 404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');

    let score = 0;
    let summary = 'Marked incorrect by reviewer.';
    let isArithmetic = false;

    if (correct === true) {
      score = 1;
      summary = 'Marked correct by reviewer.';
    } else {
      const rawAnswer = readEncrypted(attempt, 'answer', 'answerCiphertext', attempt.answer || '');
      const rawWork = readEncrypted(attempt, 'work', 'workCiphertext', attempt.work || '');
      const problem = await prisma.problem.findUnique({
        where: { id: attempt.problemId },
        select: { answer: true, answerCiphertext: true, solution: true, solutionCiphertext: true },
      });
      const officialAnswer = readEncrypted(problem || {}, 'answer', 'answerCiphertext', problem?.answer || '');
      const officialSolution = readEncrypted(problem || {}, 'solution', 'solutionCiphertext', problem?.solution || '');

      const aiGrade = await gradeAnswerWithAi({
        answer: rawAnswer,
        officialAnswer,
        work: rawWork,
        solution: officialSolution,
      });

      if (aiGrade?.isArithmeticError) {
        score = typeof aiGrade.score === 'number' ? aiGrade.score : 0.7;
        isArithmetic = true;
        summary = aiGrade.summary || 'AI Grader: Minor arithmetic error — underlying reasoning is sound.';
      } else {
        score = 0;
        summary = aiGrade?.summary || 'Marked incorrect by reviewer.';
      }
    }

    const secure = reviewAttemptSecureData({ summary });
    const updated = await prisma.reviewAttempt.update({
      where: { id: attempt.id },
      data: {
        score,
        status: 'graded',
        gradedAt: new Date(),
        summary: secure.summary,
        summaryCiphertext: secure.summaryCiphertext,
      },
    });
    return res.json({
      attemptId: updated.id,
      score: updated.score,
      summary,
      status: updated.status,
      isArithmeticError: isArithmetic,
    });
  } catch (error) {
    console.error('PATCH /feedback/attempts/:attemptId/grade error:', error);
    return sendError(res, 500, 'FAILED_TO_GRADE_ATTEMPT', 'Failed to save the grade.');
  }
});

// Discard an attempt when a user skips without filing feedback (e.g. testing an answer).
router.delete('/attempts/:attemptId/unsubmitted', authenticate, async (req, res) => {
  try {
    const attempt = await prisma.reviewAttempt.findFirst({
      where: { id: req.params.attemptId, userId: req.userId },
      select: { id: true, problemId: true },
    });
    if (!attempt) return res.json({ ok: true, deleted: false });

    const feedback = await prisma.feedback.findFirst({
      where: { problemId: attempt.problemId, userId: req.userId },
      select: { id: true },
    });
    if (feedback) {
      return sendError(res, 400, 'FEEDBACK_ALREADY_SUBMITTED', 'Cannot discard attempt after feedback has been filed.');
    }

    await prisma.reviewAttempt.delete({ where: { id: attempt.id } });
    return res.json({ ok: true, deleted: true });
  } catch (error) {
    console.error('DELETE /feedback/attempts/:attemptId/unsubmitted error:', error);
    return sendError(res, 500, 'FAILED_TO_DISCARD_ATTEMPT', 'Failed to discard attempt.');
  }
});

// The reviewer's own attempt for a problem (reload recovery).
router.get('/problem/:problemId/attempt-stats', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const problem = await prisma.problem.findFirst({
      where: { id: req.params.problemId, organizationId: organization.id },
      select: { id: true, authorId: true, solveCount: true },
    });
    if (!problem) return sendError(res, 404, 'ITEM_NOT_FOUND', 'Item not found');

    const isAuthor = String(problem.authorId) === String(req.userId);
    if (!isAuthor) {
      const own = await prisma.reviewAttempt.findUnique({
        where: { problemId_userId: { problemId: problem.id, userId: req.userId } },
        select: { id: true },
      });
      if (!own) {
        return sendError(
          res,
          403,
          'ATTEMPT_REQUIRED',
          'Submit your own attempt before seeing how others did.'
        );
      }
    }

    // Only count attempts where feedback was actually filed! Discarded/skip attempts do not alter stats.
    const feedbacks = await prisma.feedback.findMany({
      where: { problemId: problem.id },
      select: { userId: true },
    });
    const feedbackUserIds = new Set(feedbacks.map((f) => f.userId));

    const attempts = await prisma.reviewAttempt.findMany({
      where: { problemId: problem.id },
      select: { userId: true, answer: true, answerCiphertext: true, score: true },
    });
    const confirmedAttempts = feedbacks.length > 0
      ? attempts.filter((a) => !a.userId || feedbackUserIds.has(a.userId))
      : attempts;

    // Cluster by normalized answer so "42", "$42$" and "42." are one entry.
    const clusters = new Map();
    let solved = 0;
    for (const attempt of confirmedAttempts) {
      if (Number(attempt.score) >= 0.5) {
        solved += 1;
        continue;
      }
      const raw = readEncrypted(attempt, 'answer', 'answerCiphertext', '') || '';
      const key = String(raw).trim().toLowerCase().replace(/[\s$.,]+/g, '');
      if (!key) continue;
      const entry = clusters.get(key) || { answer: String(raw).trim().slice(0, 120), count: 0 };
      entry.count += 1;
      clusters.set(key, entry);
    }

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      attempts: confirmedAttempts.length,
      solved,
      wrongAnswers: [...clusters.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    });
  } catch (error) {
    console.error('GET /feedback/problem/:problemId/attempt-stats error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_ATTEMPT_STATS', 'Failed to fetch test-solve stats');
  }
});

router.get('/attempts/mine/:problemId', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const problem = await findProblemByLocator(prisma, req.params.problemId, {
      where: { organizationId: organization.id },
      select: { id: true },
    });
    res.set('Cache-Control', 'private, no-store');
    if (!problem) return res.json(null);
    const attempt = await prisma.reviewAttempt.findFirst({
      where: {
        userId: req.userId,
        organizationId: organization.id,
        problemId: problem.id,
      },
    });
    if (!attempt) return res.json(null);
    const safe = serializeReviewAttempt(attempt, { viewerId: req.userId });
    return res.json({
      attemptId: safe.id,
      work: safe.work,
      answer: safe.answer,
      score: safe.score,
      summary: safe.summary,
      status: safe.status,
      appealedAt: safe.appealedAt,
    });
  } catch (error) {
    console.error('GET /feedback/attempts/mine error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_ATTEMPT', 'Failed to fetch the attempt.');
  }
});

// A recorded attempt reveals the author's key, so an accidental submit must be
// reversible before the reviewer files a verdict. The attempt is the reviewer's
// own work; once a review exists, the attempt is evidence for it and stays put.
router.delete('/attempts/:attemptId', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const attempt = await prisma.reviewAttempt.findFirst({
      where: {
        id: req.params.attemptId,
        userId: req.userId,
        organizationId: organization.id,
      },
      select: { id: true, problemId: true },
    });
    if (!attempt) {
      return sendError(res, 404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');
    }

    const filedReview = await prisma.feedback.findFirst({
      where: { problemId: attempt.problemId, userId: req.userId },
      select: { id: true },
    });
    if (filedReview) {
      return sendError(
        res,
        409,
        'REVIEW_ALREADY_SUBMITTED',
        'Your review is already filed, so its attempt can no longer be discarded.'
      );
    }

    await prisma.reviewAttempt.deleteMany({
      where: { id: attempt.id, userId: req.userId, organizationId: organization.id },
    });
    return res.json({ ok: true });
  } catch (error) {
    console.error('DELETE /feedback/attempts/:attemptId error:', error);
    return sendError(res, 500, 'FAILED_TO_DISCARD_ATTEMPT', 'Failed to discard the attempt.');
  }
});

// Own attempt, or the problem's author. A manager may inspect another person's
// attempt only with a written justification; solution fields stay omitted.
router.get('/attempts/:attemptId', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const attempt = await prisma.reviewAttempt.findFirst({
      where: { id: req.params.attemptId, organizationId: organization.id },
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
        problem: {
          select: {
            id: true, displayId: true, authorId: true, latex: true, latexCiphertext: true,
            solution: true, solutionCiphertext: true, answer: true, answerCiphertext: true,
          },
        },
      },
    });
    if (!attempt) return sendError(res, 404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');
    const isOwner = String(attempt.userId) === String(req.userId);
    const isProblemAuthor = String(attempt.problem?.authorId) === String(req.userId);
    const justification = String(req.query.justification || '').trim();
    if (!isOwner && !isProblemAuthor) {
      if (!canAdministerContent(req.activeMembership, organization)) {
        return sendError(res, 403, 'ATTEMPT_FORBIDDEN', 'You cannot read this attempt.');
      }
      if (justification.length < 10) {
        return sendError(res, 403, 'JUSTIFICATION_REQUIRED', 'Explain why you need to read this attempt.');
      }
    }
    const safe = serializeReviewAttempt(attempt, { viewerId: req.userId });
    if (safe.problem) {
      const problem = safe.problem;
      const maySeeSolution = isOwner || isProblemAuthor;
      safe.problem = {
        id: problem.id,
        displayId: problem.displayId,
        latex: problem.latex,
        ...(maySeeSolution
          ? { solution: problem.solution, answer: problem.answer }
          : { solutionHidden: true }),
      };
    }
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      ...safe,
      attemptId: safe.id,
      justification: isOwner || isProblemAuthor ? undefined : justification,
    });
  } catch (error) {
    console.error('GET /feedback/attempts/:attemptId error:', error);
    return sendError(res, 500, 'FAILED_TO_FETCH_ATTEMPT', 'Failed to fetch the attempt.');
  }
});

// One appeal per attempt. The re-grade replaces the first score.
router.post('/attempts/:attemptId/appeal', authenticate, async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3 || reason.length > 1000) {
      return sendError(res, 400, 'APPEAL_REASON_REQUIRED', 'Explain your appeal in 1,000 characters or fewer.');
    }
    const organization = await getCurrentOrganization(prisma, req.userId);
    const attempt = await prisma.reviewAttempt.findFirst({
      where: { id: req.params.attemptId, userId: req.userId, organizationId: organization.id },
      include: {
        problem: { select: { id: true, authorId: true, answer: true, answerCiphertext: true } },
      },
    });
    if (!attempt) return sendError(res, 404, 'ATTEMPT_NOT_FOUND', 'Attempt not found.');
    if (attempt.appealedAt) {
      return sendError(res, 409, 'APPEAL_ALREADY_FILED', 'This attempt has already been appealed once.');
    }
    const officialAnswer = readEncrypted(attempt.problem || {}, 'answer', 'answerCiphertext', attempt.problem?.answer || '');
    const answer = readEncrypted(attempt, 'answer', 'answerCiphertext', attempt.answer || '');
    const grade = gradeAnswer({ answer, officialAnswer, appealed: true });
    const updated = await prisma.reviewAttempt.update({
      where: { id: attempt.id },
      data: {
        ...reviewAttemptSecureData({ appealReason: reason, summary: grade.summary }),
        score: grade.score,
        status: grade.status,
        appealedAt: new Date(),
        gradedAt: new Date(),
      },
    });
    return res.json({ score: grade.score, summary: grade.summary, status: grade.status, appealedAt: updated.appealedAt });
  } catch (error) {
    console.error('POST /feedback/attempts/:attemptId/appeal error:', error);
    return sendError(res, 500, 'FAILED_TO_APPEAL_ATTEMPT', 'Failed to submit the appeal.');
  }
});

export default router;
