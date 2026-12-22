/**
 * SCOUT's tool surface.
 *
 * These are tools, not agency. Each one is a named, declarative capability with
 * a fixed shape of input and output. None of them writes to the database and
 * none of them can call another tool: the agent loop chooses read-only tools
 * and returns results or proposals for the user to approve.
 *
 * Privacy rules enforced here, not in the prompt:
 *
 *   - every query is scoped by `organizationId`; a tool never accepts an org id
 *     from the browser;
 *   - problem lookups return statement, topic, stage and rating only. Solution
 *     and answer columns are not even selected;
 *   - a blind-review problem is returned as a reference (display id and page),
 *     which is already visible on the page the user is on.
 */

import { readEncrypted } from './security.js';
import { isReviewLockedContext } from './scoutPolicy.js';
import { problemLookupWhere } from './problemIds.js';
import { contestIdFromContext, editorPageOf } from './scoutContext.js';
import { getOrganizationManagementPolicy } from './managementPolicy.js';
import { scoreLeaderboardRow } from './leaderboardScoring.js';
import { upsertMemory, deleteMemory as removeScoutMemory, listMemories, normalizeMemoryKind } from './scoutMemories.js';
import { ARCHIVED_PROBLEM_STAGES, isArchivedProblem, isPublishedProblem } from './problemDisplayStatus.js';
import { isProblemAuthor } from './reviewVisibility.js';
import { normalizeDraftDifficulty, normalizeDraftTopic, plainDraftStatement, stripEmbeddedAnswer } from './scoutDraft.js';
import { externalProblemSources, isSelfReferentialProseGithubUrl, searchExternalProblems } from './externalCorpus.js';
import {
  findSimilarProblems as runCollisionChecker,
  scoreProblemQuality,
  assessProblemStatement,
  NON_MATHEMATICAL_COLLISION_MESSAGE,
  QUALITY_DIMENSION_IDS,
  HUMAN_TEST_SOLVERS_NOTE,
  collisionLabelForMatch,
  presentCollisionResult,
} from './scoutProblemChecks.js';
import { resolveHiddenTags } from './mathTechniqueTags.js';
import { askQuestionsToolResult } from './scoutQuestions.js';

/**
 * `approval: 'required'` means the assistant may only produce a diff/proposal.
 * `writes: false` is non-negotiable: no tool in this table mutates state.
 */
export const SCOUT_TOOLS = Object.freeze([
  {
    id: 'navigate.problem',
    label: 'Open a problem',
    approval: 'none',
    writes: false,
    input: 'display id or problem reference',
    output: 'a /problem/:id link',
  },
  {
    id: 'navigate.review',
    label: 'Open a problem review page',
    approval: 'none',
    writes: false,
    input: 'display id or problem reference',
    output: 'a /review/:id link',
  },
  {
    id: 'navigate.page',
    label: 'Open a page',
    approval: 'none',
    writes: false,
    input: 'one of the known workspace pages',
    output: 'a route',
  },
  {
    id: 'search.ideas',
    label: 'Search this workspace for an existing idea',
    approval: 'none',
    writes: false,
    input: 'keywords from the idea',
    output: 'up to five problem references, never answers',
  },
  {
    id: 'inspect.reviews',
    label: 'Summarise review state',
    approval: 'none',
    writes: false,
    input: 'a problem reference',
    output: 'counts and stages, never a verdict or solution',
  },
  {
    id: 'propose.tex_cleanup',
    label: 'Propose a TeX cleanup',
    approval: 'required',
    writes: false,
    input: 'statement or exam source',
    output: 'a patch the user applies',
  },
  {
    id: 'propose.difficulty',
    label: 'Propose an easier, harder or clearer version',
    approval: 'required',
    writes: false,
    input: 'statement plus a direction',
    output: 'advice and an optional diff',
  },
  {
    id: 'propose.saved_view',
    label: 'Propose a saved inventory filter',
    approval: 'required',
    writes: false,
    input: 'topics, stages and a rating ceiling',
    output: 'a filter the user saves',
  },
  {
    id: 'propose.exam_slot',
    label: 'Propose a problem for an exam slot',
    approval: 'required',
    writes: false,
    input: 'an exam and its existing slots',
    output: 'candidate references the user places',
  },
  {
    id: 'query.inventory',
    label: 'Count and preview a slice of the inventory',
    approval: 'none',
    writes: false,
    input: 'topic, stage, difficulty or rating band, author, free text',
    output: 'a count, five rows, and an inventory filter the user applies',
  },
  {
    id: 'propose.draft_problem',
    label: 'Draft a new problem or revise the current draft',
    approval: 'required',
    writes: false,
    input: 'statement, solution, answer, topic and difficulty',
    output: 'a draft card the member opens in Write',
  },
  {
    id: 'inspect.memory',
    label: 'List saved memory notes',
    approval: 'none',
    writes: false,
    input: 'the signed-in account',
    output: 'the notes Scout has saved for the member',
  },
  {
    id: 'propose.memory',
    label: 'Propose something to remember',
    approval: 'required',
    writes: false,
    input: 'a kind, a key and a value the member said about their own work',
    output: 'a memory card the member accepts or rejects',
  },
  {
    id: 'propose.instructions',
    label: 'Propose custom instructions',
    approval: 'required',
    writes: false,
    input: 'wording the member asked Scout to keep',
    output: 'an instructions card the member accepts in Settings',
  },
  {
    id: 'propose.questions',
    label: 'Ask up to five multiple-choice questions',
    approval: 'none',
    writes: false,
    input: 'one to five short questions, each with two to six options',
    output: 'a question card with an Other text answer',
  },
]);

export const TOOL_IDS = Object.freeze(SCOUT_TOOLS.map((tool) => tool.id));

/** Known destinations. Anything else is not navigable by the assistant. */
export const SCOUT_PAGES = Object.freeze({
  dashboard: { path: '/dashboard', label: 'Dashboard' },
  inventory: { path: '/inventory', label: 'Problem Inventory' },
  problems: { path: '/inventory', label: 'Problem Inventory' },
  write: { path: '/write', label: 'Problem Editor' },
  review: { path: '/feedback', label: 'Review Queue' },
  feedback: { path: '/feedback', label: 'Review Queue' },
  exams: { path: '/exams', label: 'Exam Assembly' },
  leaderboard: { path: '/leaderboard', label: 'Leaderboard' },
  settings: { path: '/settings', label: 'Settings' },
  inbox: { path: '/inbox', label: 'Inbox' },
  drafts: { path: '/drafts', label: 'Drafts' },
  scratchpad: { path: '/drafts', label: 'Drafts' },
  archive: { path: '/archive', label: 'Archive' },
});

/**
 * Pull a problem reference out of a sentence: MS-0015, ABC-142, #142.
 * A bare number is deliberately not accepted — "problem 3 in section B" is
 * ambiguous, and guessing would take the user to the wrong page.
 */
export function parseProblemReference(message = '') {
  const text = String(message || '');
  // Dashed or not: "MS-0015", "ms0015" and "MS0015" all name the same code.
  // A single letter followed by one digit ("slot P2") is not a problem code.
  const coded = text.match(/\b([A-Za-z]{1,8})-?(\d{2,8})\b/) || text.match(/\b([A-Za-z]{1,8})-(\d{1,8})\b/);
  if (coded) return `${coded[1].toUpperCase()}-${coded[2]}`;
  const hashed = text.match(/(?:^|\s)#(\d{1,8})\b/);
  if (hashed) return `#${hashed[1]}`;
  return '';
}

export function actionForProblem(problem) {
  if (!problem?.id) return null;
  const code = problem.displayId || problem.id;
  return {
    type: 'navigate',
    path: `/problem/${problem.id}`,
    label: `Go to ${code}`,
  };
}

/** Take the member to the review desk for one problem, not its read-only page. */
export function actionForReview(problem) {
  if (!problem?.id) return null;
  const code = problem.displayId || problem.id;
  return {
    type: 'navigate',
    path: `/review/${encodeURIComponent(problem.id)}`,
    label: `Review ${code}`,
  };
}

/** One shared result shape for every review-destination tool branch. */
export function reviewNavigationResult(problem, { elo = problem?.eloRating ?? null } = {}) {
  const action = actionForReview(problem);
  if (!action) return null;
  return {
    payload: {
      found: true,
      code: problem.displayId || problem.id,
      page: 'review',
      url: `/problem/${problem.id}`,
      stage: problem.stage || '',
      topics: Array.isArray(problem.topics) ? problem.topics : [],
      elo: elo == null ? null : Number(elo),
    },
    action,
    allowedIds: [problem.id],
  };
}

/** One shared shape for a non-agentic draft card: live and demo both use it. */
export function draftProposalResult(args = {}, context = {}) {
  const page = String(context?.page || '');
  if (!/^\/(?:write|drafts)(?:\/|$)/.test(page)) {
    return {
      payload: {
        proposed: false,
        error: 'DRAFT_UNAVAILABLE',
        message: 'Draft proposals are available only while a draft editor is open: /write or /drafts.',
      },
    };
  }
  const statement = plainDraftStatement(stripEmbeddedAnswer(String(args?.statement ?? ''))).trim().slice(0, 6000);
  if (!statement) {
    return { payload: { proposed: false, error: 'DRAFT_EMPTY', message: 'A draft needs a statement.' } };
  }
  const solution = String(args?.solution ?? '').trim().slice(0, 6000);
  const answer = String(args?.answer ?? '').trim().slice(0, 200);
  const topic = normalizeDraftTopic(args?.topic);
  const difficulty = normalizeDraftDifficulty(args?.difficulty);
  const proposal = { type: 'draft', statement, solution, answer, topic, difficulty };
  return {
    payload: {
      proposed: true,
      type: 'draft',
      topic,
      difficulty,
      message: 'Draft proposal ready. The member can open it in Write to review or save it; nothing is saved yet.',
    },
    proposal,
  };
}

const SAFE_PROBLEM_SELECT = {
  id: true,
  displayId: true,
  authorId: true,
  latex: true,
  latexCiphertext: true,
  topics: true,
  hiddenTags: true,
  difficulty: true,
  stage: true,
  eloRating: true,
  archiveStatus: true,
  archiveReason: true,
  createdAt: true,
  updatedAt: true,
};

const activityText = (value, max = 500) =>
  String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const activityUserName = (user) => {
  if (!user) return 'Member';
  const first = readEncrypted(user, 'firstName', 'firstNameCiphertext', '');
  const last = readEncrypted(user, 'lastName', 'lastNameCiphertext', '');
  return `${first} ${last}`.trim() || readEncrypted(user, 'name', '', '') || 'Member';
};
const activityTime = (value) =>
  value instanceof Date ? value.toISOString() : value ? String(value) : null;

const ACTIVITY_USER_SELECT = {
  firstName: true,
  firstNameCiphertext: true,
  lastName: true,
  lastNameCiphertext: true,
};

const isResolvedReviewRow = (row) =>
  Boolean(row?.resolved) ||
  ['resolved', 'fixed'].includes(String(row?.resolutionStatus || '').toLowerCase());

/** Open reviewer reports from a scoped problem activity payload. */
export const openProblemReviews = (activity) => {
  const rows = Array.isArray(activity?.reviews) ? activity.reviews : [];
  return rows.filter((row) =>
    row && !row.isEndorsement && !isResolvedReviewRow(row) &&
    (row.comment || (Array.isArray(row.issueTags) && row.issueTags.length))
  );
};

/** Read-only comments and review summary for one problem; never answers or work. */
export const loadProblemActivity = async (db, problem, { userId = '', canReadReviews = false } = {}) => {
  if (!problem?.id) return { comments: [], reviews: [], commentCount: 0, reviewCount: 0 };
  let comments = [];
  let reviews = [];
  let commentCount = 0;
  let reviewCount = 0;
  let truncated = false;
  let reviewsHidden = false;
  if (typeof db?.problemComment?.findMany === 'function') {
    try {
      const rows = await db.problemComment.findMany({
        where: { problemId: problem.id, deletedAt: null },
        select: {
          id: true,
          body: true,
          bodyCiphertext: true,
          parentId: true,
          createdAt: true,
          editedAt: true,
          user: { select: ACTIVITY_USER_SELECT },
        },
        orderBy: { createdAt: 'desc' },
        take: 21,
      });
      const list = Array.isArray(rows) ? rows : [];
      if (list.length > 20) truncated = true;
      comments = list.slice(0, 20).reverse().map((row) => ({
        id: row.id || null,
        author: activityUserName(row.user),
        body: activityText(readEncrypted(row, 'body', 'bodyCiphertext', '')),
        createdAt: activityTime(row.createdAt),
        ...(row.parentId ? { parentId: row.parentId } : {}),
        ...(row.editedAt ? { editedAt: activityTime(row.editedAt) } : {}),
      })).filter((row) => row.body);
      commentCount = comments.length;
      if (typeof db.problemComment?.count === 'function') {
        try {
          commentCount = await db.problemComment.count({
            where: { problemId: problem.id, deletedAt: null },
          });
        } catch {
          /* use the returned count when a count query is unavailable */
        }
      }
    } catch {
      comments = [];
    }
  }
  const viewerId = String(userId || '').trim();
  let canSeeReviews = Boolean(canReadReviews || isProblemAuthor(problem, viewerId));
  if (!canSeeReviews && viewerId && typeof db?.feedback?.findFirst === 'function') {
    try {
      canSeeReviews = Boolean(await db.feedback.findFirst({
        where: { problemId: problem.id, userId: viewerId },
        select: { id: true },
      }));
    } catch {
      canSeeReviews = false;
    }
  }
  if (!canSeeReviews) {
    reviewsHidden = true;
  } else if (typeof db?.feedback?.findMany === 'function') {
    try {
      const rows = await db.feedback.findMany({
        where: { problemId: problem.id },
        select: {
          id: true,
          feedback: true,
          feedbackCiphertext: true,
          issueTags: true,
          severity: true,
          resolutionStatus: true,
          resolved: true,
          isEndorsement: true,
          createdAt: true,
          user: { select: ACTIVITY_USER_SELECT },
        },
        orderBy: { createdAt: 'desc' },
        take: 16,
      });
      const list = Array.isArray(rows) ? rows : [];
      if (list.length > 15) truncated = true;
      reviews = list.slice(0, 15).map((row) => ({
        id: row.id || null,
        author: activityUserName(row.user),
        comment: activityText(readEncrypted(row, 'feedback', 'feedbackCiphertext', '')),
        isEndorsement: Boolean(row.isEndorsement),
        resolved: Boolean(row.resolved),
        resolutionStatus: row.resolutionStatus || '',
        severity: row.severity || '',
        issueTags: Array.isArray(row.issueTags) ? row.issueTags.slice(0, 8) : [],
        createdAt: activityTime(row.createdAt),
      })).filter((row) => row.comment || row.issueTags.length);
      reviewCount = reviews.length;
      if (typeof db.feedback?.count === 'function') {
        try {
          reviewCount = await db.feedback.count({ where: { problemId: problem.id } });
        } catch {
          /* use the returned count when a count query is unavailable */
        }
      }
    } catch {
      reviews = [];
    }
  }
  return {
    comments,
    reviews,
    commentCount,
    reviewCount,
    ...(reviewsHidden ? { reviewsHidden: true } : {}),
    ...(truncated ? { truncated: true } : {}),
  };
};

/**
 * Exact display-id lookup first, then a prefix/substring pass. Always scoped by
 * organization. Returns at most one problem for navigation.
 */
const normalizedCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const codeAliasesOf = (row) =>
  [row?.displayId, ...(Array.isArray(row?.displayIdAliases) ? row.displayIdAliases : [])].filter(Boolean);

/**
 * Web search is for references, not for pulling an answer or solution for a
 * member's problem. A paper title such as "problems and solutions" stays allowed.
 */
export function isSolutionSeekingSearch(query = '') {
  const q = String(query || '');
  if (/\b(?:problems?|questions?|papers?)\s+(?:and|&|with)\s+(?:solutions?|answers?)\b/i.test(q)) return false;
  return /\b(?:answer(?:\s+key)?|answers|solutions?|solve[ds]?|solving|hint|hints|walkthrough|worked\s+solution)\b/i.test(q);
}

export async function findProblemInWorkspace(db, { organizationId, reference, includeArchived = false } = {}) {
  const ref = String(reference || '').trim();
  if (!db?.problem || !organizationId || !ref) return null;

  const select = { ...SAFE_PROBLEM_SELECT, displayIdAliases: true };
  const lookup = problemLookupWhere(ref);

  const primaryClauses = lookup.OR.filter((clause) => !clause.displayIdAliases);
  const aliasClauses = lookup.OR.filter((clause) => clause.displayIdAliases);
  const primaryMatches = (row, target) =>
    [row?.displayId, row?.id]
      .filter(Boolean)
      .some((code) => normalizedCode(code) === target);

  const search = async (base) => {
    // A current display id or row id wins over a historical alias on another
    // row, even if the alias owner comes first in table order.
    let problem = await db.problem.findFirst({
      where: { ...base, OR: primaryClauses },
      select,
    });
    if (!problem && aliasClauses.length) {
      problem = await db.problem.findFirst({
        where: { ...base, ...(aliasClauses.length === 1 ? aliasClauses[0] : { OR: aliasClauses }) },
        select,
      });
    }

    if (!problem) {
      const bare = ref.replace(/^#/, '');
      const rows = await db.problem.findMany({
        where: {
          ...base,
          OR: [
            { displayId: { contains: bare, mode: 'insensitive' } },
            { displayIdAliases: { has: bare } },
          ],
        },
        select,
        take: 8,
      });
      const wanted = normalizedCode(ref);
      const primaryExact = rows.find((row) => primaryMatches(row, wanted));
      const aliasExact = rows.filter((row) =>
        codeAliasesOf(row).some((code) => normalizedCode(code) === wanted)
      );
      problem = primaryExact || (aliasExact.length === 1 ? aliasExact[0] : rows.length === 1 ? rows[0] : null);
    }

    // Fuzzy codes resolve by shape, not by a loose trailing number: dr-5
    // becomes DR-0005, while ms0015 never resolves to an unrelated FM-0002.
    if (!problem) {
      const shape = ref.replace(/^#/, '').match(/^([A-Za-z]{1,4})-?(\d{1,4})$/);
      if (shape) {
        const padded = normalizedCode(`${shape[1]}-${shape[2].padStart(4, '0')}`);
        const rows = await db.problem.findMany({
          where: base,
          select,
          take: 400,
        });
        const byPrimary = rows.filter((row) => primaryMatches(row, padded));
        const matches = byPrimary.length
          ? byPrimary
          : rows.filter((row) =>
              codeAliasesOf(row).some((code) => normalizedCode(code) === padded)
            );
        problem = matches.length === 1 ? matches[0] : null;
      }
    }

    return problem;
  };

  const active = await search({ organizationId, archiveStatus: 'Active' });
  const problem = active || (includeArchived ? await search({ organizationId, archiveStatus: { not: 'Active' } }) : null);
  if (!problem) return null;
  const latex = readEncrypted(problem, 'latex', 'latexCiphertext', '');
  return {
    id: problem.id,
    displayId: problem.displayId || '',
    authorId: problem.authorId || null,
    latex,
    topics: Array.isArray(problem.topics) ? problem.topics : [],
    hiddenTags: resolveHiddenTags(problem, latex),
    difficulty: problem.difficulty ?? null,
    stage: problem.stage || '',
    eloRating: Number.isFinite(Number(problem.eloRating)) ? Number(problem.eloRating) : null,
    archived: isArchivedProblem(problem),
    archiveReason: String(problem.archiveReason || '').slice(0, 200),
    ...(problem.createdAt ? { createdAt: activityTime(problem.createdAt) } : {}),
    ...(problem.updatedAt ? { updatedAt: activityTime(problem.updatedAt) } : {}),
    url: `/problem/${problem.id}`,
  };
}

/** Strip the boilerplate around an idea query; keep the mathematical words. */
export function ideaKeywords(message = '') {
  return String(message || '')
    .toLowerCase()
    .replace(/\b(?:has|have|had|was|were|is|are|been|already|before|written|asked|used|appeared|anyone|anybody|we|i|you|this|that|the|a|an|idea|ideas|problem|problems|question|questions|similar|same|exist|exists|in|on|our|my|me|workspace|beforehand|previously|what|which|can|could|do|does|did|any|there|see|tell|show|list|give|find|inventory|bank)\b/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3)
    .slice(0, 12);
}

const plainText = (latex) =>
  String(latex || '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}$^_\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Ranked keyword search across the caller's own workspace. It uses the same
 * field-weighted BM25 ranker as inventory search: no embeddings, no cross-org
 * index, no answer text.
 */
export async function searchWorkspaceIdeas(db, { organizationId, message, limit = 5 } = {}) {
  const keywords = ideaKeywords(message);
  if (!db?.problem || !organizationId || keywords.length === 0) return { keywords, matches: [] };

  const rows = await db.problem.findMany({
    where: { organizationId },
    select: {
      ...SAFE_PROBLEM_SELECT,
      archiveStatus: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 400,
  });

  const meaningfulKeywords = keywords.filter((keyword) => {
    const normalized = normalizeSearchWord(keyword);
    return normalized.length >= 2 && !SEARCH_STOP_WORDS.has(normalized);
  });
  if (!meaningfulKeywords.length) return { keywords, matches: [] };
  const candidates = rows.map((row) => {
    const statement = plainText(readEncrypted(row, 'latex', 'latexCiphertext', ''));
    return {
      row,
      statement,
      code: row.displayId || '',
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: resolveHiddenTags(row, statement),
    };
  });
  const ranked = rankProblemMatches(meaningfulKeywords.join(' '), candidates);
  const matches = ranked.slice(0, Math.max(1, Math.min(10, Number(limit) || 5))).map(({ candidate, matchedTerms }) => ({
    id: candidate.row.id,
    displayId: candidate.row.displayId || '',
    topics: candidate.topics,
    hiddenTags: candidate.hiddenTags,
    stage: candidate.row.stage || '',
    difficulty: candidate.row.difficulty ?? null,
    eloRating: Number.isFinite(Number(candidate.row.eloRating)) ? Number(candidate.row.eloRating) : null,
    snippet: candidate.statement.slice(0, 180),
    hits: matchedTerms,
    archived: isArchivedProblem(candidate.row),
    url: `/problem/${candidate.row.id}`,
  }));
  return { keywords, matches };
}

/**
 * Review counts for one problem in this workspace. No verdicts, no answers:
 * the assistant may say "three reviews, one endorsement" but never which
 * answer was right.
 */
export async function reviewBrief(db, { organizationId, problemId } = {}) {
  if (!db?.problem || !organizationId || !problemId) return null;
  const problem = await db.problem.findFirst({
    where: { id: String(problemId), organizationId },
    select: {
      id: true,
      displayId: true,
      stage: true,
      eloRating: true,
      eloAttempts: true,
      feedbacks: { select: { isEndorsement: true, ratings: true } },
    },
  });
  if (!problem) return null;

  const feedbacks = Array.isArray(problem.feedbacks) ? problem.feedbacks : [];
  const endorsed = feedbacks.filter((row) => row.isEndorsement).length;
  const graded = feedbacks.filter((row) =>
    ['correct', 'partial', 'wrong'].includes(row?.ratings?.scout?.verdict)
  ).length;

  return {
    id: problem.id,
    displayId: problem.displayId || '',
    stage: problem.stage || '',
    eloRating: problem.eloRating ?? null,
    eloAttempts: problem.eloAttempts ?? 0,
    reviews: feedbacks.length,
    endorsed,
    graded,
  };
}

/* ------------------------------------------------------------------------- *
 * query.inventory — phase 2
 *
 * A deterministic read: the intent parse names the filters, the count and the
 * five rows come from the same org-scoped table the inventory page reads, and
 * the answer is an inventory URL in the page's existing query vocabulary. No
 * model call, no write, and no other workspace's rows.
 * ------------------------------------------------------------------------- */

export const INVENTORY_TOPICS = Object.freeze([
  'Algebra',
  'Geometry',
  'Combinatorics',
  'Number Theory',
  'Other',
]);

export const INVENTORY_STAGES = Object.freeze([
  'Idea',
  'Draft',
  'Needs Review',
  'Ready',
  'Approved',
  'Endorsed',
  'Archived',
]);

const TOPIC_ALIASES = {
  algebra: 'Algebra',
  geometry: 'Geometry',
  combinatorics: 'Combinatorics',
  combinatoric: 'Combinatorics',
  counting: 'Combinatorics',
  'number theory': 'Number Theory',
  numbertheory: 'Number Theory',
  nt: 'Number Theory',
};

const STAGE_ALIASES = {
  idea: 'Idea',
  ideas: 'Idea',
  draft: 'Draft',
  drafts: 'Draft',
  'needs review': 'Needs Review',
  'in review': 'Needs Review',
  review: 'Needs Review',
  ready: 'Ready',
  approved: 'Approved',
  endorsed: 'Endorsed',
  archived: 'Archived',
  archive: 'Archived',
};

const numberFrom = (raw) => {
  const n = Number.parseInt(String(raw ?? '').replace(/[,\s]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
};

/**
 * Parse a sentence into inventory filters. Anything the sentence does not say
 * stays null, so "count them" is answered by the page's current filter rather
 * than by an invented one.
 */
export function parseInventoryIntent(message = '') {
  const q = String(message || '');
  const lower = q.toLowerCase();

  const topics = [];
  for (const [alias, topic] of Object.entries(TOPIC_ALIASES)) {
    if (new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower) && !topics.includes(topic)) {
      topics.push(topic);
    }
  }

  const stages = [];
  for (const [alias, stage] of Object.entries(STAGE_ALIASES)) {
    if (new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower) && !stages.includes(stage)) {
      stages.push(stage);
    }
  }

  let eloMin = null;
  let eloMax = null;
  const between = lower.match(/\bbetween\s+([\d,]+)\s*(?:and|to|-)\s*([\d,]+)/);
  const above = lower.match(/\b(?:above|over|at least|>=?)\s*([\d,]+)/);
  const below = lower.match(/\b(?:below|under|less than|at most|<=?)\s*([\d,]+)/);
  if (between) {
    const a = numberFrom(between[1]);
    const b = numberFrom(between[2]);
    if (a != null && b != null) {
      eloMin = Math.min(a, b);
      eloMax = Math.max(a, b);
    }
  } else {
    if (above) eloMin = numberFrom(above[1]);
    if (below) eloMax = numberFrom(below[1]);
  }

  const attempted = /\b(?:untried|unattempted|not attempted|never attempted)\b/i.test(lower)
    ? false
    : /\b(?:attempted|tried|attempts)\b/i.test(lower)
      ? true
      : null;

  const authorMatch = q.match(/\b(?:by|from|author(?:ed)? by)\s+([A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+)?)/);
  const author = authorMatch ? authorMatch[1] : null;

  const sort = /\boldest\b/i.test(lower) ? 'oldest' : 'newest';

  // Free text is only the words that are not already a filter: leaving
  // "combinatorics 1600" in the text ANDed a topic phrase and a number onto the
  // very filters those words produced, which matched nothing.
  const aliasWords = new Set(
    [...Object.keys(TOPIC_ALIASES), ...Object.keys(STAGE_ALIASES)]
      .flatMap((alias) => alias.split(/\s+/))
      .map((word) => word.toLowerCase())
  );
  const words = q
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 3)
    .filter((word) => !/^\d+$/.test(word))
    .filter((word) => !aliasWords.has(word.toLowerCase()))
    .filter(
      (word) =>
        !/^(?:the|and|all|any|what|which|our|my|we|you|is|do|does|show|find|list|count|how|many|are|there|with|problems?|questions?|question|inventory|workspace|please|give|tell|about|for|from|into|stage|stages|rated|rating|elo|difficulty|under|over|between|above|below|less|than|at|most|least|by|author|authored|oldest|newest|sort|of|to|in|on|can|see|search|take|me|go|open|jump|navigate|head|bring|back|instead|actually|scratch|forget|never|mind|page|ignore|that|this|it|last|thing|stop|previous|prior|anything|something|worth|restore|restoring|archive|archived)$/i.test(
          word
        )
    );
  return { topics, stages, eloMin, eloMax, attempted, author, sort, text: words.join(' ').slice(0, 120) };
}

/** Was a filter actually named? "Count my problems" names none. */
export function hasInventoryFilters(filters = {}) {
  return Boolean(
    filters.topics?.length ||
      filters.stages?.length ||
      filters.eloMin != null ||
      filters.eloMax != null ||
      filters.attempted != null ||
      filters.author ||
      filters.text
  );
}

/** The inventory page's own query vocabulary, so the chip lands on a real filter. */
export function inventoryFilterUrl(filters = {}) {
  const params = new URLSearchParams();
  if (filters.text) params.set('q', filters.text);
  if (filters.topics?.length) params.set('tags', filters.topics.join(','));
  if (filters.stages?.length === 1) params.set('stage', filters.stages[0]);
  if (filters.eloMin != null && filters.eloMax != null) params.set('rating', `${filters.eloMin}-${filters.eloMax}`);
  else if (filters.eloMax != null) params.set('rating', `0-${filters.eloMax}`);
  else if (filters.eloMin != null) params.set('rating', `${filters.eloMin}-9999`);
  if (filters.attempted === false) params.set('mine', '1');
  if (filters.sort === 'oldest') params.set('sort', 'oldest');
  const query = params.toString();
  return query ? `/inventory?${query}` : '/inventory';
}

const inventoryWhere = ({ organizationId, filters = {} }) => {
  const where = { organizationId };
  const archivedOnly = filters.stages?.length === 1 && filters.stages[0] === 'Archived';
  where.archiveStatus = archivedOnly ? { not: 'Active' } : 'Active';
  if (filters.topics?.length) where.topics = { hasSome: filters.topics };
  if (filters.stages?.length) {
    const stages = archivedOnly ? [] : filters.stages.filter((stage) => stage !== 'Archived');
    if (stages.length) where.stage = stages.length === 1 ? stages[0] : { in: stages };
  }
  if (filters.eloMin != null || filters.eloMax != null) {
    where.eloRating = {
      ...(filters.eloMin != null ? { gte: filters.eloMin } : {}),
      ...(filters.eloMax != null ? { lte: filters.eloMax } : {}),
    };
  }
  if (filters.attempted === false) where.eloAttempts = 0;
  if (filters.attempted === true) where.eloAttempts = { gte: 1 };
  // Author names are encrypted at rest, so match them after decrypting in
  // queryInventory instead of filtering the placeholder plaintext columns.
  if (filters.text) {
    // Statement search is a plain contains on the display id and topics; the
    // encrypted statement is decrypted by the caller's own page, not here.
    where.OR = [
      { displayId: { contains: filters.text, mode: 'insensitive' } },
      { topics: { has: filters.text } },
    ];
  }
  return where;
};

/** Dry-run count plus the first `limit` rows, scoped to one workspace. */
export async function queryInventory(db, { organizationId, filters = {}, limit = 5 } = {}) {
  if (!db?.problem || !organizationId) return { count: 0, rows: [] };
  const where = inventoryWhere({ organizationId, filters });
  const cap = Math.max(1, Math.min(5, Number(limit) || 5));
  const select = {
    ...SAFE_PROBLEM_SELECT,
    archiveStatus: true,
    eloAttempts: true,
    author: {
      select: {
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
      },
    },
  };
  const orderBy = filters.sort === 'oldest' ? { createdAt: 'asc' } : { createdAt: 'desc' };
  const authorName = (author) =>
    author
      ? [
          readEncrypted(author, 'firstName', 'firstNameCiphertext', ''),
          readEncrypted(author, 'lastName', 'lastNameCiphertext', ''),
        ]
          .filter(Boolean)
          .join(' ')
          .trim() || null
      : null;
  let count = 0;
  let rows = [];
  if (filters.author) {
    const needle = String(filters.author).trim().toLowerCase();
    const candidates = await db.problem.findMany({
      where,
      select,
      orderBy,
      take: 1000,
    });
    const matched = (Array.isArray(candidates) ? candidates : []).filter((row) =>
      String(authorName(row.author) || '').toLowerCase().includes(needle)
    );
    count = matched.length;
    rows = matched.slice(0, cap);
  } else {
    const result = await Promise.all([
      db.problem.count({ where }),
      db.problem.findMany({ where, select, orderBy, take: cap }),
    ]);
    count = result[0];
    rows = Array.isArray(result[1]) ? result[1] : [];
  }
  return {
    count,
    rows: rows.map((row) => ({
      id: row.id,
      displayId: row.displayId || '',
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: resolveHiddenTags(row, readEncrypted(row, 'latex', 'latexCiphertext', '')),
      stage: row.stage || '',
      difficulty: row.difficulty ?? null,
      eloRating: Number.isFinite(Number(row.eloRating)) ? Number(row.eloRating) : null,
      author: authorName(row.author),
      url: `/problem/${row.id}`,
    })),
  };
}

/** Up to three distinct filter candidates for an ambiguous count request. */
export function inventoryCandidates(filters = {}) {
  const seed = { ...filters };
  const candidates = [];
  if (!seed.topics?.length) candidates.push({ ...seed, topics: ['Algebra'] });
  if (!seed.stages?.length) candidates.push({ ...seed, stages: ['Draft'] });
  if (!seed.eloMax) candidates.push({ ...seed, eloMax: 1300 });
  return candidates.slice(0, 3).map((candidate) => ({
    filters: candidate,
    url: inventoryFilterUrl(candidate),
    label: describeInventoryFilters(candidate),
  }));
}

export function describeInventoryFilters(filters = {}) {
  const bits = [
    filters.topics?.length ? filters.topics.join(', ') : null,
    filters.stages?.length ? filters.stages.join(', ') : null,
    filters.eloMax != null ? `Elo ≤ ${filters.eloMax}` : null,
    filters.eloMin != null ? `Elo ≥ ${filters.eloMin}` : null,
    filters.attempted === false ? 'untried' : filters.attempted === true ? 'attempted' : null,
    filters.author ? `by ${filters.author}` : null,
    filters.text ? `“${filters.text}”` : null,
  ].filter(Boolean);
  return bits.length ? bits.join(' · ') : 'everything active';
}

export default {
  SCOUT_TOOLS,
  findProblemInWorkspace,
  searchWorkspaceIdeas,
  buildWorkspaceSnapshot,
  buildWorkspacePriorities,
  leaderboardBrief,
  inboxBrief,
  examBrief,
  buildScoutSignals,
  findSimilarProblems,
  searchWorkspaceProblems,
  webSearch,
  runScoutTool,
  pageTarget,
  reviewBrief,
  parseProblemReference,
  parseInventoryIntent,
  queryInventory,
  inventoryFilterUrl,
  inventoryCandidates,
  describeInventoryFilters,
};


/* ------------------------------------------------------------------------- *
 * Agent tools — the read-only lookups the model can call mid-turn.
 *
 * Every query is scoped by the organization id resolved from the session, not
 * supplied by the model. None of these tools returns a solution or an answer,
 * and none of them writes: they hand the model facts and a navigation target
 * the member still presses.
 * ------------------------------------------------------------------------- */

const SEARCH_STOP_WORDS = new Set([
  'a', 'about', 'all', 'also', 'am', 'an', 'and', 'any', 'anything', 'are', 'as', 'at',
  'be', 'been', 'being', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing',
  'done', 'each', 'either', 'every', 'find', 'for', 'from', 'get', 'give', 'given', 'got',
  'had', 'has', 'have', 'here', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just',
  'let', 'like', 'list', 'look', 'many', 'may', 'me', 'might', 'more', 'most', 'much',
  'must', 'my', 'need', 'neither', 'no', 'nor', 'not', 'of', 'on', 'only', 'or', 'other',
  'others', 'our', 'ours', 'over', 'please', 'related', 'relation', 'relations',
  'relationship', 'relationships', 'same', 'search', 'see', 'shall', 'show', 'similar',
  'since', 'some', 'something', 'such', 'tell', 'than', 'that', 'the', 'their', 'theirs',
  'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too',
  'under', 'until', 'up', 'us', 'use', 'used', 'using', 'very', 'want', 'was', 'we',
  'were', 'what', 'when', 'where', 'whether', 'which', 'while', 'who', 'whom', 'whose',
  'why', 'will', 'with', 'within', 'without', 'would', 'you', 'your', 'yours',
  // Workspace and workflow words are not mathematical topics by themselves.
  'archive', 'archived', 'bank', 'draft', 'drafts', 'endorsed', 'idea', 'ideas',
  'inventory', 'item', 'items', 'problem', 'problems', 'published', 'question',
  'questions', 'ready', 'restore', 'restoring', 'review', 'reviews', 'status',
  'worth', 'workspace',
  // Generic task verbs do not identify a problem statement.
  'calculate', 'check', 'compute', 'consider', 'determine', 'evaluate', 'prove',
  'solve', 'suppose', 'verify',
]);

const SEARCH_FIELD_WEIGHTS = Object.freeze({
  statement: 1,
  hiddenTags: 1.6,
  topics: 0.5,
});
const SEARCH_FIELD_KEYS = Object.keys(SEARCH_FIELD_WEIGHTS);
const SEARCH_MIN_COVERAGE = 0.4;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

const normalizeSearchWord = (word) => {
  let value = String(word || '').toLowerCase();
  if (value.endsWith("'s")) value = value.slice(0, -2);
  if (value.length > 4 && value.endsWith('ies')) return `${value.slice(0, -3)}y`;
  if (value.length > 4 && /(?:ch|sh|x|z|ss)es$/.test(value)) return value.slice(0, -2);
  if (value.length > 3 && value.endsWith('s') && !value.endsWith('ss')) return value.slice(0, -1);
  return value;
};

const searchTokens = (value) =>
  String(value || '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map(normalizeSearchWord)
    .filter((word) => word.length >= 2 && !SEARCH_STOP_WORDS.has(word));

const searchTokenMatches = (queryWord, documentWord) => {
  if (queryWord === documentWord) return true;
  if (queryWord.length < 5 || documentWord.length < 5) return false;
  return queryWord.slice(0, 5) === documentWord.slice(0, 5);
};

/**
 * Rank workspace problems for relatedness with a small field-weighted BM25
 * scorer. Rare mathematical terms count more than common words, short fields
 * are normalized, and a multi-word query needs at least two matching terms
 * (40% coverage) so one word like "number" cannot pull in unrelated rows.
 */
export function rankProblemMatches(query, candidates = []) {
  const queryTokens = [...new Set(searchTokens(query))].slice(0, 12);
  const compactQuery = normalizedCode(query);
  const entries = candidates.map((candidate) => ({
    candidate,
    fields: {
      statement: searchTokens(candidate.statement || ''),
      hiddenTags: searchTokens((candidate.hiddenTags || []).join(' ')),
      topics: searchTokens((candidate.topics || []).join(' ')),
    },
    codeMatch: compactQuery && normalizedCode(candidate.code || '').includes(compactQuery) ? 1 : 0,
  }));
  if (!queryTokens.length) {
    return entries
      .map(({ candidate, codeMatch }) => ({ candidate, score: 0, matchedTerms: 0, codeMatch }))
      .sort((a, b) => b.codeMatch - a.codeMatch || String(a.candidate.code || '').localeCompare(String(b.candidate.code || '')));
  }
  const documentCount = Math.max(1, entries.length);
  const averageLength = {};
  for (const field of SEARCH_FIELD_KEYS) {
    const total = entries.reduce((sum, entry) => sum + entry.fields[field].length, 0);
    averageLength[field] = total / documentCount || 1;
  }
  const termWeights = new Map();
  for (const term of queryTokens) {
    let documentFrequency = 0;
    for (const entry of entries) {
      const found = SEARCH_FIELD_KEYS.some((field) =>
        entry.fields[field].some((word) => searchTokenMatches(term, word))
      );
      if (found) documentFrequency += 1;
    }
    termWeights.set(term, Math.log(1 + (documentCount - documentFrequency + 0.5) / (documentFrequency + 0.5)));
  }
  const minimumMatched = queryTokens.length <= 1
    ? queryTokens.length
    : Math.max(2, Math.ceil(queryTokens.length * SEARCH_MIN_COVERAGE));
  const ranked = [];
  for (const entry of entries) {
    const matchedTerms = new Set();
    let score = 0;
    for (const term of queryTokens) {
      const idf = termWeights.get(term) || 0;
      let termMatched = false;
      for (const field of SEARCH_FIELD_KEYS) {
        const words = entry.fields[field];
        let frequency = 0;
        for (const word of words) if (searchTokenMatches(term, word)) frequency += 1;
        if (!frequency) continue;
        termMatched = true;
        const lengthNorm = 1 - BM25_B + BM25_B * (words.length / averageLength[field]);
        score += SEARCH_FIELD_WEIGHTS[field] * idf * (frequency * (BM25_K1 + 1)) / (frequency + BM25_K1 * lengthNorm);
      }
      if (termMatched) matchedTerms.add(term);
    }
    if (!entry.codeMatch && matchedTerms.size < minimumMatched) continue;
    const coverage = matchedTerms.size / queryTokens.length;
    score *= 0.6 + 0.4 * coverage;
    if (entry.codeMatch) score += 100 + documentCount;
    ranked.push({ candidate: entry.candidate, score, matchedTerms: matchedTerms.size, codeMatch: entry.codeMatch });
  }
  return ranked.sort((a, b) =>
    b.codeMatch - a.codeMatch ||
    b.score - a.score ||
    String(a.candidate.code || '').localeCompare(String(b.candidate.code || ''))
  );
}

export const SCOUT_ELO_BANDS = Object.freeze([
  { label: 'Under 1200', min: 0, max: 1199 },
  { label: '1200–1399', min: 1200, max: 1399 },
  { label: '1400–1599', min: 1400, max: 1599 },
  { label: '1600–1799', min: 1600, max: 1799 },
  { label: '1800–1999', min: 1800, max: 1999 },
  { label: '2000–2199', min: 2000, max: 2199 },
  { label: '2200–2399', min: 2200, max: 2399 },
  { label: '2400 and up', min: 2400, max: Infinity },
]);

/** Difficulty as a whole number 1-10, or null when unrated/invalid. */
export function scoutDifficultyOf(row) {
  const value = Number.parseInt(row?.difficulty ?? row?.quality, 10);
  return Number.isFinite(value) && value >= 1 && value <= 10 ? value : null;
}

/** One parsed search window for both live and demo search, so limits stay in step. */
export function scoutSearchWindow({
  eloMin = null, eloMax = null, difficultyMin = null, difficultyMax = null, offset = 0, limit = 5,
} = {}) {
  const numberOrNull = (value) => (value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
  const parsedOffset = numberOrNull(offset);
  return {
    eloMin: numberOrNull(eloMin),
    eloMax: numberOrNull(eloMax),
    difficultyMin: numberOrNull(difficultyMin),
    difficultyMax: numberOrNull(difficultyMax),
    skip: parsedOffset == null ? 0 : Math.max(0, Math.floor(parsedOffset)),
    pageSize: Math.max(1, Math.min(8, Number(limit) || 5)),
  };
}

/** Rows without a rating or difficulty fail a filter that asks for one. */
export function scoutWithinSearchWindow(elo, difficulty, range) {
  if (range.eloMin != null && (elo == null || elo < range.eloMin)) return false;
  if (range.eloMax != null && (elo == null || elo > range.eloMax)) return false;
  if (range.difficultyMin != null && (difficulty == null || difficulty < range.difficultyMin)) return false;
  if (range.difficultyMax != null && (difficulty == null || difficulty > range.difficultyMax)) return false;
  return true;
}

/** Same histogram shape as the Inventory bank stats, so Scout and the page agree. */
export function scoutBankShape(rows, eloOf = (row) => (Number.isFinite(Number(row?.eloRating)) ? Number(row.eloRating) : null)) {
  const byDifficulty = {};
  for (let value = 1; value <= 10; value += 1) byDifficulty[`${value}/10`] = 0;
  let unrated = 0;
  const byElo = Object.fromEntries(SCOUT_ELO_BANDS.map((band) => [band.label, 0]));
  for (const row of Array.isArray(rows) ? rows : []) {
    const difficulty = scoutDifficultyOf(row);
    if (difficulty == null) unrated += 1;
    else byDifficulty[`${difficulty}/10`] += 1;
    const elo = Number(eloOf(row));
    if (Number.isFinite(elo) && elo >= 0) {
      const band = SCOUT_ELO_BANDS.find(({ min, max }) => elo >= min && elo <= max);
      if (band) byElo[band.label] += 1;
    }
  }
  if (unrated) byDifficulty.Unrated = unrated;
  return { byDifficulty, byElo };
}

const rowSummary = (row) => {
  const statement = plainText(readEncrypted(row, 'latex', 'latexCiphertext', ''));
  return {
    id: row.id,
    code: row.displayId || '',
    title: statement.slice(0, 140),
    topics: Array.isArray(row.topics) ? row.topics : [],
    hiddenTags: resolveHiddenTags(row, statement),
    stage: row.stage || '',
    difficulty: scoutDifficultyOf(row),
    elo: Number.isFinite(Number(row.eloRating)) ? Number(row.eloRating) : null,
    ...(row.createdAt ? { createdAt: activityTime(row.createdAt) } : {}),
    ...(row.updatedAt ? { updatedAt: activityTime(row.updatedAt) } : {}),
    url: `/problem/${row.id}`,
    archived: isArchivedProblem(row),
  };
};

/** Prisma filter for active, archived or all problems, using the display-status stages. */
const archiveScopeWhere = (scope) => {
  if (scope === 'archived') {
    return {
      OR: [
        { archiveStatus: { not: 'Active' } },
        { stage: { in: [...ARCHIVED_PROBLEM_STAGES] } },
      ],
    };
  }
  if (scope === 'all') return null;
  return { archiveStatus: 'Active', stage: { notIn: [...ARCHIVED_PROBLEM_STAGES] } };
};

/** A problem in another contest is invisible while one contest is in view. */
const visibleInContest = (row, contestId) => {
  if (!contestId) return true;
  const assignments = Array.isArray(row?.examProblemAssignments)
    ? row.examProblemAssignments
    : [];
  return (
    assignments.length === 0 ||
    assignments.some((assignment) => String(assignment?.examId || '') === contestId)
  );
};

const SCOUT_EXAM_BASE_SELECT = Object.freeze({
  id: true,
  name: true,
  nameCiphertext: true,
  competition: true,
  competitionCiphertext: true,
  roundType: true,
  roundName: true,
  lifecycle: true,
  sections: true,
  questionsPerSet: true,
  numSets: true,
  testsolveStatus: true,
  isLocked: true,
  timeLimit: true,
});

/** Declared slot total: section slot counts when present, else questionsPerSet × numSets. */
const expectedExamSlots = (exam) => {
  const sections = Array.isArray(exam?.sections) ? exam.sections : [];
  const declared = sections.reduce((total, section) => total + (Number(section?.slotCount) || 0), 0);
  if (declared > 0) return declared;
  return Math.max(0, Number(exam?.questionsPerSet) || 0) * Math.max(1, Number(exam?.numSets) || 1);
};

/** Counts and recent problems for the model's context, scoped to one workspace. */
export async function buildWorkspaceSnapshot(
  db,
  { organizationId, identity = null, limit = 24, examLimit = 8, context = {} } = {}
) {
  if (!db?.problem || !organizationId) return null;
  const contestId = contestIdFromContext(context || {});
  let rows;
  try {
    rows = await db.problem.findMany({
      where: { organizationId },
      select: { ...SAFE_PROBLEM_SELECT, archiveStatus: true, archiveReason: true, examProblemAssignments: { select: { examId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 400,
    });
  } catch {
    rows = [];
  }
  if (!Array.isArray(rows)) rows = [];
  const workspaceRows = rows.filter(
    (row) => String(row?.organizationId || organizationId) === String(organizationId)
  );
  const timeOf = (row) => {
    const value = new Date(row?.createdAt || 0).getTime();
    return Number.isFinite(value) ? value : 0;
  };
  rows = workspaceRows
    .filter((row) => visibleInContest(row, contestId))
    .sort((a, b) => timeOf(b) - timeOf(a));
  // Match the UI stage predicates: Inventory lists every stage except
  // Archived, and Archive lists stage Archived. Published/Hall of Fame rows
  // stay in inventory and get their own bucket instead of inflating Archive.
  const inventoryRows = workspaceRows.filter((row) => String(row.stage || '') !== 'Archived');
  const archived = workspaceRows
    .filter((row) => String(row.stage || '') === 'Archived')
    .sort((a, b) => timeOf(b) - timeOf(a));
  const publishedRows = inventoryRows.filter((row) => isPublishedProblem(row));
  const active = rows.filter(
    (row) => String(row.stage || '') !== 'Archived' && !isArchivedProblem(row) && !isPublishedProblem(row)
  );
  const topicList = (row) => {
    const topics = Array.isArray(row.topics) && row.topics.length ? row.topics : ['Other'];
    return [...new Set(topics)];
  };
  const byStage = {};
  const byTopic = {};
  for (const row of active) {
    const stage = row.stage || 'Unknown';
    byStage[stage] = (byStage[stage] || 0) + 1;
    for (const topic of topicList(row)) byTopic[topic] = (byTopic[topic] || 0) + 1;
  }
  const inventoryByStage = {};
  const inventoryByTopic = {};
  for (const row of inventoryRows) {
    const stage = row.stage || 'Unknown';
    inventoryByStage[stage] = (inventoryByStage[stage] || 0) + 1;
    for (const topic of topicList(row)) inventoryByTopic[topic] = (inventoryByTopic[topic] || 0) + 1;
  }
  const { byDifficulty, byElo } = scoutBankShape(active);
  let examRows = [];
  if (typeof db?.exam?.findMany === 'function') {
    try {
      examRows = await db.exam.findMany({
        where: { organizationId },
        select: {
          ...SCOUT_EXAM_BASE_SELECT,
          examProblemAssignments: {
            select: {
              problemId: true,
              sectionIndex: true,
              slotIndex: true,
              problem: { select: { displayId: true } },
            },
          },
        },
        take: examLimit,
      });
    } catch {
      examRows = [];
    }
  }
  const exams = (Array.isArray(examRows) ? examRows : []).map((exam) => {
    const assignments = Array.isArray(exam.examProblemAssignments) ? exam.examProblemAssignments : [];
    const expected = expectedExamSlots(exam);
    return {
      id: exam.id,
      name: readEncrypted(exam, 'name', 'nameCiphertext', '') || 'Exam',
      competition: readEncrypted(exam, 'competition', 'competitionCiphertext', ''),
      round: exam.roundName || exam.roundType || '',
      status: exam.lifecycle || '',
      testsolveStatus: exam.testsolveStatus || 'none',
      isLocked: Boolean(exam.isLocked),
      slotted: assignments.length,
      expected,
      emptySlots: expected > assignments.length ? expected - assignments.length : 0,
      problemCodes: assignments.map((a) => a.problem?.displayId || a.problemId).filter(Boolean),
    };
  });
  const tournaments = [...new Set(exams.map((exam) => exam.competition).filter(Boolean))];
  const workspace = {
    ...(identity?.workspace ? { name: identity.workspace } : {}),
    ...(identity?.role ? { role: identity.role } : {}),
    ...(identity?.name ? { user: identity.name } : {}),
  };
  return {
    totalProblems: workspaceRows.length,
    activeProblems: active.length,
    publishedCount: publishedRows.length,
    archivedProblems: archived.length,
    ...(Object.keys(workspace).length ? { workspace } : {}),
    ...(tournaments.length ? { tournaments } : {}),
    inventory: {
      total: inventoryRows.length,
      byStage: inventoryByStage,
      byTopic: inventoryByTopic,
    },
    byStage,
    byTopic,
    byDifficulty,
    byElo,
    problems: active.slice(0, Math.max(1, Math.min(40, Number(limit) || 24))).map((row) => {
      const summary = rowSummary(row);
      return {
        code: summary.code,
        title: summary.title.slice(0, 90),
        topics: summary.topics,
        hiddenTags: summary.hiddenTags,
        stage: summary.stage,
        difficulty: summary.difficulty,
        elo: summary.elo,
        ...(summary.createdAt ? { createdAt: summary.createdAt } : {}),
        ...(summary.updatedAt ? { updatedAt: summary.updatedAt } : {}),
        url: summary.url,
      };
    }),
    archived: archived.slice(0, 10).map((row) => {
      const summary = rowSummary(row);
      return {
        code: summary.code,
        title: summary.title.slice(0, 90),
        topics: summary.topics,
        ...(summary.createdAt ? { createdAt: summary.createdAt } : {}),
        reason: String(row.archiveReason || '').slice(0, 120),
      };
    }),
    exams,
    truncated: workspaceRows.length >= 400,
  };
}

/* ------------------------------------------------------------------------- *
 * Workspace context beyond the inventory: leaderboard, inbox, exam slots and
 * tournaments. Every lookup is scoped to the caller's workspace and returns
 * facts only; nothing here writes.
 * ------------------------------------------------------------------------- */
export async function leaderboardBrief(db, { organizationId, userId = '', limit = 5 } = {}) {
  if (!db?.user || !organizationId) return null;
  let users;
  let policy = getOrganizationManagementPolicy(null);
  try {
    if (typeof db.organization?.findUnique === 'function') {
      const organization = await db.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      });
      policy = getOrganizationManagementPolicy(organization);
    }
  } catch { /* fall back to the default policy */ }
  try {
    users = await db.user.findMany({
      where: { organizationMemberships: { some: { organizationId, status: 'approved' } } },
      select: {
        id: true,
        firstName: true,
        firstNameCiphertext: true,
        lastName: true,
        lastNameCiphertext: true,
        initials: true,
        problems: {
          where: { organizationId },
          select: {
            id: true,
            stage: true,
            archiveStatus: true,
            endorsements: true,
            createdAt: true,
            feedbacks: { select: { resolved: true, isEndorsement: true } },
            officialPlacements: { select: { id: true } },
          },
        },
        feedbacks: { where: { problem: { organizationId } }, select: { id: true } },
      },
      take: 200,
    });
  } catch {
    users = [];
  }
  if (!Array.isArray(users) || !users.length) return null;
  const rows = users.map((user) => {
    const problems = Array.isArray(user.problems) ? user.problems : [];
    const reviews = new Set((Array.isArray(user.feedbacks) ? user.feedbacks : []).map((row) => row?.id).filter(Boolean)).size;
    const scored = scoreLeaderboardRow({ problems, reviewsGiven: reviews, policy });
    return {
      userId: user.id,
      author: [
        readEncrypted(user, 'firstName', 'firstNameCiphertext', ''),
        readEncrypted(user, 'lastName', 'lastNameCiphertext', ''),
      ]
        .filter(Boolean)
        .join(' ')
        .trim(),
      initials: user.initials || '',
      score: scored.score,
      problems: scored.totalProblems,
      reviewsGiven: scored.reviewsGiven,
    };
  }).sort((a, b) => b.score - a.score || String(a.author).localeCompare(String(b.author)));
  const ranked = rows.map((row, index) => ({ rank: index + 1, ...row }));
  const you = ranked.find((row) => String(row.userId) === String(userId)) || null;
  return {
    total: ranked.length,
    entries: ranked.slice(0, Math.max(1, Math.min(20, Number(limit) || 5))),
    you: you ? { rank: you.rank, author: you.author, score: you.score, problems: you.problems, reviewsGiven: you.reviewsGiven } : null,
  };
}

export async function inboxBrief(db, { organizationId, userId = '', limit = 8 } = {}) {
  if (!db?.notification || !userId) return null;
  let rows;
  try {
    rows = await db.notification.findMany({
      where: {
        userId,
        OR: [{ organizationId }, { organizationId: null }],
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
  } catch {
    rows = [];
  }
  if (!Array.isArray(rows)) rows = [];
  const active = rows.filter((row) => !row.archivedAt);
  const unread = active.filter((row) => !row.isRead);
  const archived = rows.filter((row) => row.archivedAt);
  return {
    total: rows.length,
    active: active.length,
    unread: unread.length,
    archived: archived.length,
    items: active.slice(0, Math.max(1, Math.min(20, Number(limit) || 8))).map((row) => ({
      id: row.id,
      type: row.type || 'update',
      title: row.title || String(row.type || 'Update').replace(/_/g, ' '),
      message: String(row.message || '').slice(0, 240),
      isRead: Boolean(row.isRead),
      problemId: row.problemId || null,
      actionPath: row.actionPath || null,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt || null,
    })),
  };
}

export async function examBrief(db, { organizationId, reference = '', context = {} } = {}) {
  if (!db?.exam || !organizationId) return null;
  const ref = String(reference || context?.exam?.examId || context?.examId || '').trim();
  let rows;
  try {
    rows = await db.exam.findMany({
      where: { organizationId },
      select: {
        ...SCOUT_EXAM_BASE_SELECT,
        examProblemAssignments: {
          select: {
            problemId: true,
            sectionIndex: true,
            slotIndex: true,
            problem: {
              select: { id: true, displayId: true, latex: true, latexCiphertext: true, topics: true, stage: true },
            },
          },
        },
      },
      take: 50,
    });
  } catch {
    rows = [];
  }
  if (!Array.isArray(rows) || !rows.length) return null;
  const needle = ref.toLowerCase();
  const examName = (row) => readEncrypted(row, 'name', 'nameCiphertext', '');
  const examCompetition = (row) => readEncrypted(row, 'competition', 'competitionCiphertext', '');
  const exam = (needle && rows.find((row) =>
    String(row.id).toLowerCase() === needle ||
    examName(row).toLowerCase().includes(needle) ||
    examCompetition(row).toLowerCase().includes(needle)
  )) || (needle ? null : rows[0]);
  if (!exam) return null;
  const assignments = Array.isArray(exam.examProblemAssignments) ? exam.examProblemAssignments : [];
  const slots = assignments.map((assignment) => ({
    slot: `${assignment.sectionIndex ?? 0}.${assignment.slotIndex ?? 0}`,
    problemId: assignment.problemId,
    code: assignment.problem?.displayId || assignment.problemId,
    title: plainText(readEncrypted(assignment.problem || {}, 'latex', 'latexCiphertext', '')).slice(0, 140),
    topics: Array.isArray(assignment.problem?.topics) ? assignment.problem.topics : [],
    stage: assignment.problem?.stage || '',
  }));
  const expected = expectedExamSlots(exam);
  return {
    found: true,
    id: exam.id,
    name: examName(exam) || 'Exam',
    competition: examCompetition(exam),
    roundType: exam.roundType || '',
    roundName: exam.roundName || '',
    status: exam.lifecycle || '',
    testsolveStatus: exam.testsolveStatus || 'none',
    isLocked: Boolean(exam.isLocked),
    timeLimit: exam.timeLimit ?? null,
    expected,
    slotted: slots.length,
    emptySlots: expected > slots.length ? expected - slots.length : 0,
    slots,
  };
}

/** Search the active workspace inventory for the model's tool call. */
export async function searchWorkspaceProblems(
  db,
  {
    organizationId, query = '', topic = '', stage = '', eloMin = null, eloMax = null,
    difficultyMin = null, difficultyMax = null, offset = 0, limit = 5, context = {},
    mine = false, viewerId = '', sort = '', scope = 'active',
  } = {}
) {
  if (!db?.problem || !organizationId) return { count: 0, rows: [] };
  if (mine && !viewerId) {
    return {
      count: 0,
      rows: [],
      error: 'MINE_REQUIRES_IDENTITY',
      message: 'A signed-in member is required to filter to problems you wrote.',
    };
  }
  const contestId = contestIdFromContext(context || {});
  const wantedTopics = topic ? [String(topic).toLowerCase()] : [];
  const wantedStages = stage ? [String(stage).toLowerCase()] : [];
  const range = scoutSearchWindow({ eloMin, eloMax, difficultyMin, difficultyMax, offset, limit });
  const requestedScope = String(scope || '').trim().toLowerCase();
  const readScope = ['active', 'archived', 'all'].includes(requestedScope) ? requestedScope : 'active';
  const archivedOnly = (wantedStages.length === 1 && wantedStages[0] === 'archived') || readScope === 'archived';
  const includeArchived = archivedOnly || readScope === 'all';
  const filters = [{ organizationId }];
  if (mine && viewerId) filters.push({ authorId: viewerId });
  const scopeFilter = archivedOnly ? archiveScopeWhere('archived') : readScope === 'all' ? null : archiveScopeWhere('active');
  if (scopeFilter) filters.push(scopeFilter);
  if (contestId) {
    filters.push({
      OR: [
        { examProblemAssignments: { none: {} } },
        { examProblemAssignments: { some: { examId: contestId } } },
      ],
    });
  }
  const where = filters.length === 1 ? filters[0] : { AND: filters };
  const batchSize = 500;
  const maxRows = 10000;
  let rows = [];
  try {
    for (let fetchSkip = 0; fetchSkip < maxRows; fetchSkip += batchSize) {
      const batch = await db.problem.findMany({
        where,
        select: { ...SAFE_PROBLEM_SELECT, archiveStatus: true, examProblemAssignments: { select: { examId: true } } },
        orderBy: { createdAt: 'desc' },
        skip: fetchSkip,
        take: batchSize,
      });
      if (!Array.isArray(batch) || !batch.length) break;
      rows.push(...batch);
      if (batch.length < batchSize) break;
    }
  } catch {
    rows = [];
  }
  rows = rows.filter((row) => String(row?.organizationId || organizationId) === String(organizationId) && visibleInContest(row, contestId));

  const candidates = [];
  for (const row of rows) {
    const archived = isArchivedProblem(row);
    if (archivedOnly ? !archived : (!includeArchived && archived)) continue;
    if (mine && (!viewerId || String(row.authorId || '') !== String(viewerId))) continue;
    const topics = (Array.isArray(row.topics) ? row.topics : []).map((value) => String(value).toLowerCase());
    if (wantedTopics.length && !wantedTopics.some((wanted) => topics.some((value) => value.includes(wanted) || wanted.includes(value)))) {
      continue;
    }
    const rowStage = String(row.stage || '').toLowerCase();
    if (wantedStages.length && !archivedOnly && !wantedStages.some((wanted) => rowStage === wanted || rowStage.includes(wanted))) {
      continue;
    }
    const elo = Number.isFinite(Number(row.eloRating)) ? Number(row.eloRating) : null;
    if (!scoutWithinSearchWindow(elo, scoutDifficultyOf(row), range)) continue;
    const statement = plainText(readEncrypted(row, 'latex', 'latexCiphertext', ''));
    candidates.push({
      row,
      statement,
      code: row.displayId || '',
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: resolveHiddenTags(row, statement),
    });
  }
  const scored = rankProblemMatches(query, candidates).map(({ candidate, score, codeMatch }) => ({
    row: candidate.row,
    statement: candidate.statement,
    score,
    codeMatch,
  }));
  const sortMode = String(sort || '').trim().toLowerCase();
  const byNewest = sortMode === 'newest';
  const byOldest = sortMode === 'oldest';
  const timeOf = (row) => {
    const value = new Date(row?.createdAt || 0).getTime();
    return Number.isFinite(value) ? value : 0;
  };
  scored.sort((a, b) => {
    if (byNewest || byOldest) {
      const diff = timeOf(b.row) - timeOf(a.row);
      if (diff) return byOldest ? -diff : diff;
    }
    return (
      b.codeMatch - a.codeMatch ||
      b.score - a.score ||
      String(a.row.displayId || '').localeCompare(String(b.row.displayId || ''))
    );
  });
  const capped = scored.slice(range.skip, range.skip + range.pageSize);
  return {
    count: scored.length,
    offset: range.skip,
    rows: capped.map((entry) => ({
      ...rowSummary(entry.row),
      title: entry.statement.slice(0, 180),
    })),
  };
}

const SCOUT_BULK_READ_LIMIT = 20;
const SCOUT_BULK_STATEMENT_CHARS = 4000;

const bulkProblemPayload = (problem) => {
  const statement = String(problem?.latex || '');
  const clipped = statement.slice(0, SCOUT_BULK_STATEMENT_CHARS);
  return {
    found: true,
    id: problem.id,
    code: problem.displayId || problem.id,
    statement: clipped,
    ...(statement.length > SCOUT_BULK_STATEMENT_CHARS ? { statementTruncated: true } : {}),
    topics: Array.isArray(problem.topics) ? problem.topics : [],
    hiddenTags: resolveHiddenTags(problem, statement),
    stage: problem.stage || '',
    ...(problem.createdAt ? { createdAt: activityTime(problem.createdAt) } : {}),
    ...(problem.updatedAt ? { updatedAt: activityTime(problem.updatedAt) } : {}),
    url: problem.url || `/problem/${problem.id}`,
    ...(problem.archived ? { archived: true, archiveReason: problem.archiveReason || '' } : {}),
  };
};

/** Read many problems in one call: specific codes or a page of active/archived problems. */
export async function readWorkspaceProblems(
  db,
  { organizationId, references = [], offset = 0, limit = 10, context = {}, scope = 'active' } = {}
) {
  const requestedScope = String(scope || '').toLowerCase();
  const readScope = ['active', 'archived', 'all'].includes(requestedScope) ? requestedScope : 'active';
  if (!db?.problem || !organizationId) {
    return { count: 0, offset: 0, limit: 0, scope: readScope, hasMore: false, nextOffset: null, problems: [] };
  }
  const refs = (Array.isArray(references) ? references : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .slice(0, SCOUT_BULK_READ_LIMIT);
  if (refs.length) {
    const problems = [];
    for (const reference of refs) {
      const found = await findProblemInWorkspace(db, { organizationId, reference, includeArchived: true });
      if (!found) {
        problems.push({ found: false, reference, message: 'No matching problem in this workspace.' });
        continue;
      }
      problems.push(bulkProblemPayload(found));
    }
    return {
      count: problems.filter((problem) => problem.found).length,
      requested: refs.length,
      offset: 0,
      limit: refs.length,
      hasMore: false,
      nextOffset: null,
      problems,
    };
  }
  const pageSize = Math.max(1, Math.min(SCOUT_BULK_READ_LIMIT, Number(limit) || 10));
  const skip = Math.max(0, Math.floor(Number(offset) || 0));
  const contestId = contestIdFromContext(context || {});
  const filters = [{ organizationId }];
  const scopeFilter = archiveScopeWhere(readScope);
  if (scopeFilter) filters.push(scopeFilter);
  if (contestId) {
    filters.push({
      OR: [
        { examProblemAssignments: { none: {} } },
        { examProblemAssignments: { some: { examId: contestId } } },
      ],
    });
  }
  const where = filters.length === 1 ? filters[0] : { AND: filters };
  const select = { ...SAFE_PROBLEM_SELECT, archiveStatus: true, archiveReason: true, examProblemAssignments: { select: { examId: true } } };
  let total = null;
  try {
    if (typeof db.problem.count === 'function') total = await db.problem.count({ where });
  } catch {
    total = null;
  }
  let rows;
  try {
    rows = await db.problem.findMany({
      where,
      select,
      orderBy: { displayId: 'asc' },
      skip,
      take: pageSize + 1,
    });
  } catch {
    rows = [];
  }
  if (!Array.isArray(rows)) rows = [];
  const visible = rows.filter((row) => {
    if (String(row?.organizationId || organizationId) !== String(organizationId)) return false;
    const archived = isArchivedProblem(row);
    if (readScope === 'active' && archived) return false;
    if (readScope === 'archived' && !archived) return false;
    return visibleInContest(row, contestId);
  });
  const hasMore = visible.length > pageSize;
  const page = visible.slice(0, pageSize);
  const nextOffset = hasMore ? skip + page.length : null;
  const count = Number.isFinite(Number(total)) ? Number(total) : skip + page.length + (hasMore ? 1 : 0);
  return {
    count,
    offset: skip,
    limit: pageSize,
    scope: readScope,
    hasMore,
    nextOffset,
    problems: page.map((row) => bulkProblemPayload({
      id: row.id,
      displayId: row.displayId || '',
      latex: readEncrypted(row, 'latex', 'latexCiphertext', ''),
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: Array.isArray(row.hiddenTags) ? row.hiddenTags : [],
      stage: row.stage || '',
      url: `/problem/${row.id}`,
      archived: isArchivedProblem(row),
      archiveReason: row.archiveReason || '',
      createdAt: row.createdAt || null,
      updatedAt: row.updatedAt || null,
    })),
  };
}


/* ------------------------------------------------------------------------- *
 * workspace_priorities and find_similar_problems — deterministic companion
 * lookups. The model does not browse pages to guess what to do: these return
 * a ranked snapshot of review bottlenecks, unfinished drafts, and exam gaps, and
 * keyword-overlap candidates from the caller's own workspace.
 * ------------------------------------------------------------------------- */
export async function buildWorkspacePriorities(db, { organizationId, context = {}, identity = null } = {}) {
  const empty = {
    page: String(context?.page || ''),
    ownNeedsWork: { count: 0, items: [] },
    counts: { ownNeedsWork: 0, review: 0, drafts: 0, examSlots: 0 },
    priorities: [],
  };
  if (!db?.problem || !organizationId) return empty;
  const viewerId = String(identity?.userId || context?.userId || '').trim();
  const select = { ...SAFE_PROBLEM_SELECT, archiveStatus: true, eloAttempts: true, createdAt: true, updatedAt: true };
  let rows;
  try {
    rows = await db.problem.findMany({
      where: { organizationId },
      select,
      orderBy: { createdAt: 'desc' },
      take: 400,
    });
  } catch {
    rows = [];
  }
  if (!Array.isArray(rows)) rows = [];
  const ownReviewWhere = {
    organizationId,
    authorId: viewerId,
    archiveStatus: 'Active',
    stage: { contains: 'review', mode: 'insensitive' },
  };
  let ownRows = [];
  if (viewerId) {
    try {
      ownRows = await db.problem.findMany({
        where: ownReviewWhere,
        select,
        orderBy: { updatedAt: 'desc' },
        take: 200,
      });
    } catch {
      ownRows = [];
    }
  }
  if (!Array.isArray(ownRows)) ownRows = [];
  const active = rows.filter((row) => !isArchivedProblem(row));
  const ownReviewById = new Map();
  for (const row of [...ownRows, ...active]) {
    if (!row || isArchivedProblem(row)) continue;
    if (String(row.organizationId || organizationId) !== String(organizationId)) continue;
    if (!viewerId || String(row.authorId || '') !== viewerId) continue;
    if (!/review/i.test(String(row.stage || ''))) continue;
    const key = row.id || row.displayId || `${row.stage}:${row.createdAt}`;
    if (!ownReviewById.has(key)) ownReviewById.set(key, row);
  }
  const ownNeedsWork = [...ownReviewById.values()].map((row) => {
    const stage = String(row.stage || '');
    const solves = Number(row.eloAttempts) || 0;
    const elo = Number.isFinite(Number(row.eloRating)) ? `Elo ${Math.round(Number(row.eloRating))}` : 'no Elo';
    return {
      kind: 'fix',
      own: true,
      score: 95 - Math.min(30, solves),
      code: row.displayId || row.id,
      reason: `${stage} · your problem · ${elo} · ${solves} solves`,
      path: `/problem/${row.id}/fix`,
    };
  }).sort((a, b) => b.score - a.score || String(a.code).localeCompare(String(b.code)));
  let ownCount = ownNeedsWork.length;
  if (viewerId && typeof db.problem.count === 'function') {
    try {
      const counted = await db.problem.count({ where: ownReviewWhere });
      if (Number.isFinite(Number(counted)) && Number(counted) > ownCount) ownCount = Number(counted);
    } catch { /* count is optional */ }
  }
  const priorities = [];
  for (const row of active) {
    const stage = String(row.stage || '');
    const code = row.displayId || row.id;
    if (/review/i.test(stage)) {
      if (viewerId && String(row.authorId || '') === viewerId) continue;
      priorities.push({
        kind: 'review',
        own: false,
        score: 90 - Math.min(30, Number(row.eloAttempts) || 0),
        code,
        reason: `${stage} · ${Number.isFinite(Number(row.eloRating)) ? `Elo ${Math.round(Number(row.eloRating))}` : 'no Elo'} · ${Number(row.eloAttempts) || 0} solves`,
        path: `/problem/${row.id}`,
      });
    } else if (/draft|idea/i.test(stage)) {
      priorities.push({
        kind: 'draft',
        score: 60,
        code,
        reason: `${stage} · ${(row.topics || []).join(', ') || 'no topic'}`,
        path: `/problem/${row.id}`,
      });
    }
  }
  // Exam slots with fewer slotted problems than declared come next.
  if (typeof db?.exam?.findMany === 'function') {
    try {
      const exams = await db.exam.findMany({
        where: { organizationId },
        select: { id: true, name: true, nameCiphertext: true, questionsPerSet: true, examProblemAssignments: { select: { problemId: true } } },
        take: 12,
      });
      for (const exam of Array.isArray(exams) ? exams : []) {
        const slotted = Array.isArray(exam.examProblemAssignments) ? exam.examProblemAssignments.length : 0;
        const wanted = Number(exam.questionsPerSet) || 0;
        if (wanted > slotted) {
          priorities.push({
            kind: 'exam-slot',
            score: 75,
            code: readEncrypted(exam, 'name', 'nameCiphertext', '') || 'Exam',
            reason: `${wanted - slotted} empty slot${wanted - slotted === 1 ? '' : 's'} (${slotted}/${wanted})`,
            path: '/exams',
          });
        }
      }
    } catch { /* exam table absent in a partial test double */ }
  }
  priorities.sort((a, b) => b.score - a.score || String(a.code).localeCompare(String(b.code)));
  const counts = {
    ownNeedsWork: ownCount,
    review: priorities.filter((row) => row.kind === 'review').length,
    drafts: priorities.filter((row) => row.kind === 'draft').length,
    examSlots: priorities.filter((row) => row.kind === 'exam-slot').length,
  };
  const ownItems = ownNeedsWork.slice(0, 12);
  return {
    page: String(context?.page || ''),
    ownNeedsWork: {
      count: ownCount,
      shown: ownItems.length,
      truncated: ownCount > ownItems.length,
      items: ownItems,
    },
    counts,
    priorities: [...ownNeedsWork.slice(0, 12), ...priorities.slice(0, 6)],
  };
}

export const workspacePrioritySources = (result) =>
  (Array.isArray(result?.priorities) ? result.priorities : []).map((row) => ({
    label: row.code,
    title: row.reason,
    snippet: `Suggested focus: ${row.reason}`,
    path: row.path,
  }));

export async function findSimilarProblems(
  db,
  { organizationId, query = '', reference = '', statement = '', solution = '', mechanism = '', limit = 5, context = {} } = {}
) {
  return runCollisionChecker(db, {
    organizationId,
    query,
    reference,
    statement,
    solution,
    mechanism,
    limit,
    context,
  });
}

/** Live-workspace signal rows for the empty Scout canvas. */
export async function buildScoutSignals(db, { organizationId, context = {}, identity = null } = {}) {
  const result = organizationId
    ? await buildWorkspacePriorities(db, { organizationId, context, identity })
    : { priorities: [], ownNeedsWork: { count: 0, items: [] } };
  const priorities = Array.isArray(result?.priorities) ? result.priorities : [];
  const ownItems = Array.isArray(result?.ownNeedsWork?.items) ? result.ownNeedsWork.items : [];
  const signals = [];
  const own = ownItems.find((row) => row.kind === 'fix') || priorities.find((row) => row.own && row.kind === 'fix');
  const review = priorities.find((row) => row.kind === 'review' && !row.own);
  const exam = priorities.find((row) => row.kind === 'exam-slot');
  const draft = priorities.find((row) => row.kind === 'draft');
  if (own) {
    const count = Number(result?.ownNeedsWork?.count) || ownItems.length || 1;
    signals.push({
      id: 'own-needs-work',
      label: 'Your Problem Needs Work',
      detail: count > 1 ? `${count} of your problems need work · start with ${own.code}` : `Fix ${own.code} (${own.reason})`,
      message: 'What needs work on my own problems?',
      icon: 'review',
    });
  }
  if (review) {
    signals.push({
      id: 'review-blocker',
      label: 'Review Blocker',
      detail: `Audit ${review.code} (${review.reason})`,
      message: `Audit ${review.code} for wording ambiguities and review blockers.`,
      icon: 'review',
    });
  }
  if (exam) {
    signals.push({
      id: 'portfolio-gap',
      label: 'Portfolio Gap',
      detail: `${exam.code}: ${exam.reason}`,
      message: `Check ${exam.code} for empty slots and suggest problems to fill them.`,
      icon: 'exam',
    });
  }
  signals.push({
    id: 'ideation',
    label: 'Ideation',
    detail: 'Pitch a ~1500 Elo Number Theory problem (novelty-checked)',
    message: 'Pitch a new ~1500 Elo Number Theory problem and check for similar problems first.',
    icon: 'idea',
  });
  if (draft) {
    signals.push({
      id: 'draft-unblocker',
      label: 'Draft Unblocker',
      detail: `Check ${draft.code} for similar inventory problems`,
      message: `Check ${draft.code} for duplicate ideas and suggest what to fix next.`,
      icon: 'draft',
    });
  }
  return { suggestions: signals.slice(0, 4), empty: priorities.length === 0 && ownItems.length === 0 };
}

const NAV_PAGES = [
  { path: '/home', label: 'Home', words: ['home', 'dashboard', 'start'] },
  { path: '/inbox', label: 'Inbox', words: ['inbox', 'notifications'] },
  { path: '/inventory', label: 'Problem Inventory', words: ['inventory', 'problems', 'problem bank', 'bank'] },
  { path: '/write', label: 'Write Problem', words: ['write', 'editor', 'new problem'] },
  { path: '/feedback', label: 'Review Queue', words: ['review', 'feedback', 'queue'] },
  { path: '/exams', label: 'Exams', words: ['exams', 'exam', 'booklets', 'packets'] },
  { path: '/drafts', label: 'Drafts', words: ['drafts', 'draft', 'scratchpad'] },
  { path: '/archive', label: 'Archive', words: ['archive'] },
  { path: '/leaderboard', label: 'Leaderboard', words: ['leaderboard', 'rankings'] },
  { path: '/discussions', label: 'Discussions', words: ['discussions'] },
  { path: '/settings', label: 'Settings', words: ['settings', 'preferences', 'appearance'] },
];

/**
 * A review destination that names one problem (a /review/:id path, or text
 * such as "review CP-0001"). Returns the reference so callers can resolve it
 * inside the workspace; a plain "review queue" request returns null and falls
 * through to the queue page.
 */
export function reviewReferenceFromPage(page = '') {
  const raw = String(page || '').trim();
  if (!raw) return null;
  const direct = raw.match(/^\/(?:review|feedback)\/([^/?#]+)\/?(?:[?#].*)?$/i);
  if (direct) {
    let reference = direct[1];
    try {
      reference = decodeURIComponent(reference);
    } catch { /* keep the raw reference */ }
    if (!reference || /^(?:queue|list|all)$/i.test(reference)) return null;
    return { reference };
  }
  if (!/\b(?:review|feedback)\b/i.test(raw) || /\bqueue\b/i.test(raw)) return null;
  const reference = parseProblemReference(raw);
  return reference ? { reference } : null;
}

export function pageTarget(page = '') {
  const value = String(page || '').trim().toLowerCase();
  if (!value) return null;
  const direct = NAV_PAGES.find((entry) => entry.path === value || entry.label.toLowerCase() === value);
  if (direct) return { type: 'navigate', path: direct.path, label: `Go to ${direct.label}` };
  const hit = NAV_PAGES.find((entry) =>
    entry.words.some((word) => new RegExp(`\\b${word.replace(/\s+/g, '\\s+')}\\b`, 'i').test(value))
  );
  return hit ? { type: 'navigate', path: hit.path, label: `Go to ${hit.label}` } : null;
}

/** Execute one read-only agent tool and return its payload plus proved ids. */
export async function runScoutTool(db, { organizationId, name, args = {}, context = {}, identity = null, allowExams = false, viewer = null, canReadReviews = false } = {}) {
  if (name === 'ask_questions') return askQuestionsToolResult(args);
  if (name === 'search_problems') {
    const result = await searchWorkspaceProblems(db, {
      organizationId,
      query: args?.query || '',
      topic: args?.topic || '',
      stage: args?.stage || '',
      eloMin: args?.elo_min ?? null,
      eloMax: args?.elo_max ?? null,
      difficultyMin: args?.difficulty_min ?? null,
      difficultyMax: args?.difficulty_max ?? null,
      offset: args?.offset ?? 0,
      limit: args?.limit ?? 5,
      context,
      mine: args?.mine === true,
      viewerId: String(identity?.userId || '').trim(),
      sort: args?.sort || '',
      scope: args?.scope || 'active',
    });
    return {
      payload: result,
      allowedIds: result.rows.map((row) => row.id),
      sources: result.rows.map((row) => ({
        label: row.code || row.id,
        title: row.title.slice(0, 160),
        snippet: `${(row.topics || []).join(', ') || 'Other'} · ${row.stage || 'stage?'}${row.difficulty != null ? ` · ${row.difficulty}/10` : ''}`,
        path: row.url,
      })),
    };
  }

  if (name === 'get_problems') {
    const result = await readWorkspaceProblems(db, {
      organizationId,
      references: args?.references,
      offset: args?.offset ?? 0,
      limit: args?.limit ?? 10,
      context,
      scope: args?.scope || 'active',
    });
    const problems = Array.isArray(result.problems) ? result.problems : [];
    return {
      payload: {
        ...result,
        problems: problems.map((problem) => {
          const copy = { ...problem };
          delete copy.id;
          return copy;
        }),
      },
      allowedIds: problems.map((problem) => problem.id).filter(Boolean),
      sources: problems
        .filter((problem) => problem.found && problem.code)
        .map((problem) => ({
          label: problem.code,
          title: plainText(problem.statement || '').slice(0, 160),
          snippet: `${(problem.topics || []).join(', ') || 'Other'} · ${problem.archived ? 'Archived' : problem.stage || 'stage?'}`,
          path: problem.url,
        })),
    };
  }

  if (name === 'get_problem' || name === 'open_problem') {
    const reference = String(args?.reference || '').trim();
    const found = await findProblemInWorkspace(db, { organizationId, reference, includeArchived: true });
    if (!found) {
      return {
        payload: {
          found: false,
          reference,
          message: 'No matching problem in this workspace.',
        },
      };
    }
    const statement = String(found.latex || '').slice(0, 1200);
    const activity = await loadProblemActivity(db, found, {
      userId: viewer?.userId || identity?.userId || '',
      canReadReviews,
    });
    const payload = {
      found: true,
      code: found.displayId || found.id,
      statement,
      topics: found.topics,
      hiddenTags: found.hiddenTags,
      stage: found.stage,
      difficulty: found.difficulty ?? null,
      elo: found.eloRating,
      ...(found.createdAt ? { createdAt: found.createdAt } : {}),
      ...(found.updatedAt ? { updatedAt: found.updatedAt } : {}),
      activity,
      ...(found.archived ? { archived: true, archiveReason: found.archiveReason } : {}),
      url: found.url,
    };
    return {
      payload,
      action: name === 'open_problem' ? actionForProblem(found) : undefined,
      allowedIds: [found.id],
      sources: [
        {
          label: found.displayId || found.id,
          title: plainText(statement).slice(0, 160),
          snippet: `${(found.topics || []).join(', ') || 'Other'} · ${found.archived ? 'Archived' : found.stage || 'stage?'}`,
          path: found.url,
        },
      ],
    };
  }

  if (name === 'open_review') {
    const explicit = String(args?.reference || '').trim();
    const reference = explicit || String(context?.problem?.id || context?.problem?.displayId || '').trim();
    if (!reference) {
      return { payload: { found: false, message: 'Give a problem code such as CP-0001 to open its review page.' } };
    }
    const found = await findProblemInWorkspace(db, { organizationId, reference, includeArchived: true });
    if (!found) {
      return {
        payload: { found: false, reference, message: 'No matching problem in this workspace.' },
      };
    }
    const base = reviewNavigationResult(found);
    const statement = String(found.latex || '').slice(0, 1200);
    const source = {
      label: found.displayId || found.id,
      title: plainText(statement).slice(0, 160),
      snippet: `${(found.topics || []).join(', ') || 'Other'} · ${found.stage || 'stage?'}`,
    };
    if (found.archived) {
      return {
        payload: {
          ...base.payload,
          page: 'problem',
          canReview: false,
          archived: true,
          message: 'This problem is archived, so it has no review page. The button opens its problem page instead.',
        },
        action: actionForProblem(found),
        allowedIds: [found.id],
        sources: [{ ...source, path: found.url }],
      };
    }
    const viewerId = String(identity?.userId || context?.userId || '').trim();
    if (viewerId && found.authorId && String(found.authorId) === viewerId) {
      return {
        payload: {
          ...base.payload,
          page: 'problem',
          canReview: false,
          message: 'You wrote this problem, so you cannot review it. The button opens its problem page instead.',
        },
        action: actionForProblem(found),
        allowedIds: [found.id],
        sources: [{ ...source, path: found.url }],
      };
    }
    return {
      ...base,
      sources: [{ ...source, path: base.action.path }],
    };
  }

  if (name === 'navigate') {
    const rawPage = String(args?.page || '').trim();
    const reviewRef = reviewReferenceFromPage(rawPage);
    if (reviewRef) {
      const found = await findProblemInWorkspace(db, { organizationId, reference: reviewRef.reference });
      if (!found) {
        return {
          payload: { found: false, reference: reviewRef.reference, message: 'No matching problem in this workspace.' },
        };
      }
      return reviewNavigationResult(found);
    }
    const target = pageTarget(rawPage);
    if (!target) {
      return {
        payload: {
          found: false,
          message: 'Unknown page. Known pages: home, inbox, inventory, write, review queue, exams, drafts, archive, leaderboard, discussions, settings.',
        },
      };
    }
    return { payload: { found: true, path: target.path, label: target.label }, action: target };
  }

  if (name === 'workspace_overview') {
    const snapshot = await buildWorkspaceSnapshot(db, { organizationId, context, identity });
    if (snapshot && !allowExams) snapshot.exams = [];
    const sources = (snapshot?.problems || []).map((row) => ({
      label: String(row.code || 'Workspace').slice(0, 40),
      title: String(row.title || row.code || 'Workspace problem').slice(0, 160),
      snippet: `${(row.topics || []).join(', ') || 'Other'} · ${row.stage || 'stage?'}`.slice(0, 200),
      path: String(row.url || '').slice(0, 200),
    }));
    const allowedIds = (snapshot?.problems || [])
      .map((row) => String(row.url || '').split('/').filter(Boolean).pop() || '')
      .filter((id) => id && !/^https?:/i.test(id));
    return {
      payload: snapshot || { activeProblems: 0, problems: [], exams: [] },
      allowedIds,
      ...(sources.length ? { sources } : {}),
    };
  }

  if (name === 'toggle_sidebar') {
    return { payload: { applied: true, action: 'toggle_sidebar' }, action: { type: 'toggle_sidebar' }, sideEffect: true };
  }

  if (name === 'open_live_chat') {
    return { payload: { applied: true, action: 'open_live_chat' }, action: { type: 'open_live_chat' }, sideEffect: true };
  }

  if (name === 'leaderboard') {
    const brief = await leaderboardBrief(db, {
      organizationId,
      userId: identity?.userId || context?.userId || '',
      limit: args?.limit ?? 5,
    });
    return { payload: brief || { found: false, message: 'The leaderboard is unavailable in this workspace.' } };
  }

  if (name === 'inbox_overview') {
    const brief = await inboxBrief(db, {
      organizationId,
      userId: identity?.userId || context?.userId || '',
      limit: args?.limit ?? 8,
    });
    return { payload: brief || { found: false, message: 'The inbox is unavailable for this account.' } };
  }

  if (name === 'get_exam') {
    if (!allowExams) {
      return { payload: { found: false, error: 'EXAM_ACCESS_REQUIRED', message: 'Exam access is required.' } };
    }
    const exam = await examBrief(db, {
      organizationId,
      reference: args?.reference || '',
      context,
    });
    if (!exam) return { payload: { found: false, message: 'No matching exam in this workspace.' } };
    return { payload: exam };
  }

  if (name === 'review_state') {
    const reference = String(args?.reference || '').trim();
    const problem = reference
      ? await findProblemInWorkspace(db, { organizationId, reference })
      : context?.problem?.id
        ? { id: context.problem.id, displayId: context.problem.displayId || '' }
        : null;
    if (!problem?.id) {
      return { payload: { found: false, message: 'No problem in view to check.' } };
    }
    const brief = await reviewBrief(db, { organizationId, problemId: problem.id });
    return {
      payload: brief ? { found: true, ...brief } : { found: false, message: 'No review state found.' },
      allowedIds: [problem.id],
    };
  }

  if (name === 'set_ui_theme') {
    const raw = String(args?.preference || '').toLowerCase();
    const preference = ['dark', 'light', 'system'].includes(raw) ? raw : raw === 'toggle' ? 'toggle' : 'dark';
    const action = preference === 'toggle'
      ? { type: 'toggle_theme' }
      : { type: 'set_theme', preference };
    return { payload: { applied: true, action: action.type, preference }, action, sideEffect: true };
  }

  if (name === 'workspace_priorities') {
    const result = await buildWorkspacePriorities(db, { organizationId, context, identity });
    return {
      payload: {
        ...result,
        citations: 'Cite priorities rows only, in order starting at [1]. ownNeedsWork.items repeats rows already in priorities and is not a separate citation list.',
      },
      sources: workspacePrioritySources(result),
    };
  }

  if (name === 'search_external_problems') {
    const query = String(args?.query || '').trim();
    if (isReviewLockedContext(context)) {
      return {
        payload: {
          query,
          results: [],
          error: 'External corpus search is unavailable during a live review (REVIEW_LOCK).',
        },
      };
    }
    const result = await searchExternalProblems(db, {
      query,
      topic: args?.topic || '',
      eloMin: args?.eloMin ?? args?.elo_min ?? null,
      eloMax: args?.eloMax ?? args?.elo_max ?? null,
      limit: args?.limit ?? 5,
    });
    return {
      payload: result,
      sources: externalProblemSources(result.results),
    };
  }

  if (name === 'find_similar_problems') {
    if (isReviewLockedContext(context)) {
      return {
        payload: {
          extracted: { setup: '', givens: '', goal: '', mechanism: '' },
          matches: [],
          count: 0,
          closeCount: 0,
          verdict: 'blocked_review_lock',
          note: 'Collision checking is unavailable during a live review (REVIEW_LOCK).',
          error: 'REVIEW_LOCK',
        },
      };
    }
    const draftStatement = String(
      args?.statement || (context?.draft && (context.draft.latex || context.draft.statement)) || ''
    ).trim();
    const collisionText = draftStatement || String(args?.query || '').trim();
    if (collisionText) {
      const assessment = assessProblemStatement(collisionText);
      const rejectForText = assessment.reason === 'prompt_injection' || Boolean(draftStatement);
      if (!assessment.ok && assessment.reason !== 'empty' && rejectForText) {
        return {
          payload: {
            extracted: { setup: '', givens: '', goal: '', mechanism: '' },
            matches: [],
            count: 0,
            closeCount: 0,
            verdict: 'not_mathematical',
            note: NON_MATHEMATICAL_COLLISION_MESSAGE,
            message: NON_MATHEMATICAL_COLLISION_MESSAGE,
            error: assessment.reason === 'prompt_injection' ? 'PROMPT_INJECTION' : 'NOT_MATHEMATICAL',
            scoreable: false,
          },
        };
      }
    }
    const result = await findSimilarProblems(db, {
      organizationId,
      query: args?.query || '',
      reference: args?.reference || '',
      statement: args?.statement || '',
      solution: args?.solution || '',
      mechanism: args?.mechanism || '',
      limit: args?.limit ?? 5,
      context,
    });
    const workspaceMatches = result.matches.filter((row) => row.sourceKind === 'workspace');
    return {
      payload: presentCollisionResult(result),
      allowedIds: workspaceMatches
        .map((row) => String(row.id || row.url || '').split('/').pop())
        .filter((id) => id && !/^https?:/i.test(id)),
      sources: result.matches.flatMap((row) => {
        if (row.sourceKind === 'external_corpus') {
          return externalProblemSources([row]).map((source) => ({
            ...source,
            snippet: `${(row.techniqueTags || []).join(', ') || 'Archive problem'} · ${collisionLabelForMatch(row)}`.slice(0, 200),
          }));
        }
        return [{
          label: String(row.code || 'Workspace').slice(0, 40),
          title: String(row.title || row.code || 'Workspace problem').slice(0, 160),
          snippet: `${(row.topics || []).join(', ') || 'Other'} · ${row.stage || 'stage?'}${
            row.difficulty != null ? ` · ${row.difficulty}/10` : ''
          } · ${collisionLabelForMatch(row)}`.slice(0, 200),
          path: row.url,
          sourceKind: 'workspace',
        }];
      }),
    };
  }

  if (name === 'score_problem_quality') {
    if (isReviewLockedContext(context)) {
      return {
        payload: {
          error: 'REVIEW_LOCK',
          message: 'Quality scorecard is unavailable during a live review (REVIEW_LOCK).',
          dimensions: [],
          requiresHumanTestSolvers: true,
        },
      };
    }
    const contextDraft = context?.draft && typeof context.draft === 'object' ? context.draft : {};
    const statement = String(
      args?.statement || contextDraft.latex || contextDraft.statement || context?.latex || context?.problem?.latex || ''
    ).trim();
    if (!statement) {
      return {
        payload: {
          error: 'STATEMENT_REQUIRED',
          message: 'Open a draft on /write or /drafts (or pass a statement) before running the quality scorecard.',
          dimensions: [],
          requiresHumanTestSolvers: true,
        },
      };
    }
    const statementAssessment = assessProblemStatement(statement);
    if (!statementAssessment.ok) {
      const result = scoreProblemQuality({ statement }, null);
      return {
        payload: {
          ...result,
          dimensionIds: QUALITY_DIMENSION_IDS,
          humanTestSolversNote: HUMAN_TEST_SOLVERS_NOTE,
        },
      };
    }
    const solution = String(
      args?.solution ||
        contextDraft.solution ||
        (context?.solutionRevealed === true ? context?.solution || context?.problem?.solution || '' : '')
    ).trim();
    const answer = String(
      args?.answer ||
        contextDraft.answer ||
        (context?.answerRevealed === true ? context?.answer || context?.problem?.answer || '' : '')
    ).trim();
    const mechanism = String(args?.mechanism || contextDraft.mechanism || '').trim();
    const collision = await findSimilarProblems(db, {
      organizationId,
      statement,
      solution,
      mechanism,
      query: statement,
      limit: 5,
      context,
      excludeProblemId: context?.problem?.id || '',
    });
    const result = scoreProblemQuality(
      {
        statement,
        solution,
        answer,
        topic: args?.topic || contextDraft.topic || context?.topic || '',
        difficulty: args?.difficulty ?? contextDraft.difficulty ?? context?.difficulty ?? null,
        targetElo: args?.targetElo ?? args?.target_elo ?? context?.elo ?? context?.targetElo ?? null,
        contest: args?.contest || context?.contest || context?.exam?.contest || context?.exam?.name || '',
        round: args?.round || context?.round || '',
        slot: args?.slot ?? context?.slot ?? null,
        context,
      },
      collision
    );
    return {
      payload: {
        ...result,
        dimensionIds: QUALITY_DIMENSION_IDS,
        humanTestSolversNote: HUMAN_TEST_SOLVERS_NOTE,
      },
      allowedIds: (collision.matches || [])
        .filter((row) => row.sourceKind === 'workspace')
        .map((row) => String(row.id || '').split('/').pop())
        .filter(Boolean),
      sources: externalProblemSources(
        (collision.matches || []).filter((row) => row.sourceKind === 'external_corpus')
      ),
    };
  }

  if (name === 'web_search') {
    if (isReviewLockedContext(context)) {
      return { payload: { query: String(args?.query || ''), results: [], error: 'Web search is unavailable during a live review.' } };
    }
    const query = String(args?.query || '');
    if (isSolutionSeekingSearch(query)) {
      return { payload: { query, results: [], error: 'Web search is limited to references and cannot be used to find answers or solutions for a problem.' } };
    }
    const result = await webSearch(query, { limit: args?.limit ?? 4 });
    const safeResults = (Array.isArray(result?.results) ? result.results : []).filter(
      (row) => !isSelfReferentialProseGithubUrl(row?.url)
    );
    return {
      payload: { ...result, results: safeResults },
      sources: safeResults.map((row) => {
        let host = 'Web';
        try { host = new URL(row.url).hostname.replace(/^www\./, ''); } catch { /* keep Web */ }
        return { label: host.slice(0, 40), title: row.title.slice(0, 160), snippet: row.snippet, path: row.url };
      }),
    };
  }

  if (name === 'list_exams') {
    if (!allowExams) {
      return { payload: { exams: [], error: 'EXAM_ACCESS_REQUIRED', message: 'Exam access is required.' } };
    }
    if (typeof db?.exam?.findMany !== 'function' || !organizationId) {
      return { payload: { exams: [] } };
    }
    let rows;
    try {
      rows = await db.exam.findMany({
        where: { organizationId },
        select: { id: true, name: true, nameCiphertext: true, examProblemAssignments: { select: { problemId: true } } },
        take: 12,
      });
    } catch {
      rows = [];
    }
    const exams = (Array.isArray(rows) ? rows : []).map((exam) => ({
      name: readEncrypted(exam, 'name', 'nameCiphertext', '') || 'Exam',
      slotted: Array.isArray(exam.examProblemAssignments) ? exam.examProblemAssignments.length : 0,
    }));
    return { payload: { exams } };
  }

  if (name === 'draft_problem') {
    return draftProposalResult(args, context);
  }


  if (name === 'propose_problem_edit') {
    const page = editorPageOf(context);
    if (!page) {
      return {
        payload: {
          proposed: false,
          error: 'EDIT_UNAVAILABLE',
          message: 'Edit proposals are available only while an editor is open: /write, /drafts, or the Edit Problem screen.',
        },
      };
    }
    const fields = {};
    for (const field of ['statement', 'answer', 'solution', 'tags', 'difficulty']) {
      if (args?.[field] === undefined || args?.[field] === null) continue;
      if (field === 'tags') {
        const tags = Array.isArray(args.tags) ? args.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 8) : [];
        if (tags.length) fields.tags = tags;
      } else if (field === 'difficulty') {
        const n = Number(args[field]);
        if (Number.isFinite(n)) fields[field] = Math.min(10, Math.max(1, Math.round(n)));
      } else {
        const value = String(args[field]);
        if (value.trim()) fields[field] = value.slice(0, 6000);
      }
    }
    if (!Object.keys(fields).length) {
      return { payload: { proposed: false, error: 'EDIT_EMPTY', message: 'No editable fields were provided.' } };
    }
    const pendingFields = context?.pendingProposal?.fields;
    if (pendingFields && typeof pendingFields === 'object' && !Array.isArray(pendingFields)
      && Object.keys(fields).length === Object.keys(pendingFields).length
      && Object.keys(fields).every((key) => JSON.stringify(fields[key]) === JSON.stringify(pendingFields[key]))) {
      return {
        payload: {
          proposed: false,
          error: 'EDIT_ALREADY_PENDING',
          message: 'This exact edit is already waiting in a Draft edit proposal card in this chat. Tell the member to click Approve on that card.',
        },
      };
    }
    const draft = context?.draft || {};
    const draftTags = Array.isArray(draft.tags)
      ? draft.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 8)
      : typeof draft.tags === 'string'
        ? draft.tags.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 8)
        : null;
    const before = {
      statement: String(draft.latex ?? context?.latex ?? context?.problem?.latex ?? ''),
      answer: String(draft.answer ?? context?.answer ?? ''),
      solution: String(draft.solution ?? context?.solution ?? ''),
      ...(draftTags?.length ? { tags: draftTags } : Array.isArray(context?.problem?.topics) && context.problem.topics.length ? { tags: context.problem.topics } : {}),
      ...(draft.difficulty != null ? { difficulty: draft.difficulty } : context?.problem?.difficulty != null ? { difficulty: context.problem.difficulty } : {}),
    };
    const rationale = String(args?.rationale || '').trim().slice(0, 500);
    const target = { page };
    const pendingReviews = openProblemReviews(context?.problemActivity).slice(0, 6).map((row) => ({
      ...(row.author ? { author: String(row.author).slice(0, 80) } : {}),
      ...(row.comment ? { comment: String(row.comment).slice(0, 400) } : {}),
      ...(Array.isArray(row.issueTags) && row.issueTags.length ? { issueTags: row.issueTags.slice(0, 8) } : {}),
    }));
    return {
      payload: {
        proposed: true,
        fields,
        rationale,
        target,
        ...(pendingReviews.length ? {
          openReviews: pendingReviews,
          reviewCheck: 'The proposed fields must contain the actual fix for every open review above. Do not claim a review is fixed in the rationale unless the exact fix is in the proposed fields; if a review says a notation is unexplained, include its explicit definition in the proposed statement or solution.',
        } : {}),
        message: 'Edit proposal ready for review.',
      },
      proposal: { type: 'problem-edit', fields, before, rationale, target },
    };
  }

  if (name === 'list_memory') {
    if (context?.memoryEnabled === false) {
      return { payload: { notes: [], error: 'MEMORY_DISABLED', message: 'Memory is off in Settings → Scout. Turn it on there to save or list notes.' } };
    }
    const userId = identity?.userId || context?.userId || '';
    if (!userId || !db?.scoutMemory || typeof db.scoutMemory.findMany !== 'function') {
      return { payload: { notes: [], error: 'Memory is unavailable for this account.' } };
    }
    try {
      const result = await listMemories(db, { userId, organizationId });
      const notes = result.memories.map((row) => ({
        id: row.id,
        kind: row.kind,
        key: row.key,
        value: row.value,
        pinned: Boolean(row.pinned),
      }));
      return {
        payload: {
          notes,
          count: notes.length,
          message: 'The member can review, edit or clear these notes in Settings → Scout memory.',
        },
      };
    } catch (error) {
      return { payload: { notes: [], error: error?.message || 'Could not read saved notes.' } };
    }
  }

  if (name === 'save_memory') {
    if (context?.memoryEnabled === false) {
      return { payload: { saved: false, error: 'MEMORY_DISABLED', message: 'Memory is off in Settings → Scout. Turn it on there to save notes.' } };
    }
    const userId = identity?.userId || context?.userId || '';
    if (!userId || !db?.scoutMemory) {
      return { payload: { saved: false, error: 'Memory is unavailable for this account.' } };
    }
    const rawKind = ['about', 'instruction', 'workspace', 'format'].includes(String(args?.kind || '')) ? String(args.kind) : 'about';
    const value = String(args?.value || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!value) return { payload: { saved: false, error: 'A note needs a value.' } };
    const kind = normalizeMemoryKind(rawKind, value);
    const key = String(args?.key || value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join('-') || kind).slice(0, 80);
    try {
      const row = await upsertMemory(db, {
        userId, organizationId, kind, key, value, source: 'scout', confidence: 1,
      });
      return { payload: { saved: true, memory: row } };
    } catch (error) {
      return { payload: { saved: false, error: error?.message || 'Could not save that note.' } };
    }
  }

  if (name === 'delete_memory') {
    const userId = identity?.userId || context?.userId || '';
    if (!userId || !db?.scoutMemory) {
      return { payload: { deleted: false, error: 'Memory is unavailable for this account.' } };
    }
    try {
      const id = String(args?.id || '').trim();
      let targetId = id;
      if (!targetId) {
        const key = String(args?.key || '').trim();
        const value = String(args?.value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const rows = typeof db.scoutMemory.findMany === 'function'
          ? await db.scoutMemory.findMany({ where: { userId } })
          : [];
        const match = (Array.isArray(rows) ? rows : []).find((row) =>
          (key && row.key === key) || (value && String(row.value || '').toLowerCase().includes(value))
        );
        targetId = match?.id || '';
      }
      if (!targetId) return { payload: { deleted: false, error: 'No matching memory note was found.' } };
      const deleted = await removeScoutMemory(db, { id: targetId, userId });
      return { payload: { deleted: Boolean(deleted) } };
    } catch (error) {
      return { payload: { deleted: false, error: error?.message || 'Could not delete that note.' } };
    }
  }

  return { payload: { error: 'Unknown tool.' } };
}


/* ------------------------------------------------------------------------- *
 * web_search — external competition references, wikipedia and papers.
 * The result is untrusted web text; the model treats it as data and cites
 * results inline as [1], [2] in the order returned. No API key is required.
 * ------------------------------------------------------------------------- */
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•',
  times: '×', copy: '©', reg: '®', trade: '™', deg: '°', minus: '−', plusmn: '±',
};
const decodeHtml = (value) =>
  String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, ' ')
    .trim();

const decodeDuckUrl = (href) => {
  const raw = String(href || '');
  try {
    const normalized = raw.startsWith('//') ? `https:${raw}` : raw;
    const url = new URL(normalized, 'https://duckduckgo.com');
    const target = url.searchParams.get('uddg');
    if (target) return decodeURIComponent(target);
    if (raw.startsWith('//')) return normalized;
    if (/bing\.com$/i.test(url.hostname) && url.pathname.startsWith('/ck/')) {
      const encoded = url.searchParams.get('u') || '';
      if (encoded.startsWith('a1')) {
        const decoded = Buffer.from(encoded.slice(2), 'base64url').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    }
    return url.toString();
  } catch {
    return /^https?:\/\//i.test(raw) ? raw : '';
  }
};

const SEARCH_STOP = new Set([
  'what', 'which', 'were', 'was', 'the', 'and', 'for', 'with', 'from', 'that', 'this',
  'about', 'does', 'did', 'are', 'can', 'you', 'your', 'have', 'how', 'when', 'where',
  'who', 'why', 'into', 'over', 'under', 'please', 'tell', 'give', 'find', 'show', 'list',
]);
const searchQueryTokens = (query) =>
  String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !/^\d+$/.test(word) && !SEARCH_STOP.has(word))
    .slice(0, 12);

const relevantResult = (query, row) => {
  const tokens = searchQueryTokens(query);
  if (!tokens.length) return true;
  const haystack = `${row?.title || ''} ${row?.snippet || ''} ${row?.url || ''}`.toLowerCase();
  return tokens.some((token) => haystack.includes(token));
};

const cleanSnippet = (value) =>
  decodeHtml(value)
    .replace(/\s*(?:Read more|\.\.\.)\s*$/i, '')
    .slice(0, 260);

const parseDuckHtml = (html, query, limit) => {
  const results = [];
  const seen = new Set();
  const blocks = String(html).split(/<div[^>]*class="[^"]*\bresult\b[^"]*\bresults_links\b[^"]*"/i).slice(1);
  for (const block of blocks) {
    const link =
      block.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
      block.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = decodeDuckUrl(decodeHtml(link[1]));
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const snippet =
      block.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ||
      block.match(/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const row = {
      title: decodeHtml(link[2]).slice(0, 140) || url,
      snippet: cleanSnippet(snippet?.[1] || ''),
      url,
    };
    if (!relevantResult(query, row)) continue;
    seen.add(url);
    results.push(row);
    if (results.length >= Math.max(1, Math.min(8, Number(limit) || 4))) break;
  }
  return results;
};

export async function webSearch(query = '', { limit = 4 } = {}) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!q) return { query: '', results: [], error: 'A search query is required.' };
  if (typeof fetch !== 'function') return { query: q, results: [], error: 'Web search is unavailable here.' };
  const max = Math.max(1, Math.min(6, Number(limit) || 4));
  // DuckDuckGo's HTML endpoint answers a Firefox UA; a Chrome UA is challenged
  // with a 202 that still mentions the query but carries no result links.
  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
  const fetchText = async (url, accept) => {
    const response = await fetch(url, {
      headers: {
        'User-Agent': firefox,
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: accept,
      },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(10000) : undefined,
    });
    if (!response.ok) return '';
    return response.text();
  };
  try {
    const html = await fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=us-en`, 'text/html,application/xhtml+xml');
    let results = html ? parseDuckHtml(html, q, max) : [];
    if (!results.length) {
      // Wikipedia's search API needs no key and covers competition pages
      // (HMMT, AIME, Putnam, ...) when a general engine throttles us.
      try {
        const json = await fetchText(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${max}&format=json&origin=*`,
          'application/json'
        );
        const parsed = JSON.parse(json || '{}');
        const hits = Array.isArray(parsed?.query?.search) ? parsed.query.search : [];
        results = hits
          .map((hit) => ({
            title: String(hit.title || '').slice(0, 140),
            snippet: cleanSnippet(hit.snippet || ''),
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(hit.title || '').replace(/ /g, '_'))}`,
          }))
          .filter((row) => relevantResult(q, row))
          .slice(0, max);
      } catch { /* keep the empty result */ }
    }
    return { query: q, results, ...(results.length ? {} : { error: 'No web results matched that query.' }) };
  } catch (error) {
    return { query: q, results: [], error: error?.name === 'TimeoutError' ? 'Web search timed out.' : 'Web search is unavailable right now.' };
  }
}
