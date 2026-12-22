/**
 * Demo Scout turns.
 *
 * A demo turn is answered from the demo workspace's own rows where the demo
 * can answer it exactly: a problem request opens the closest match in the bank,
 * a diagram is a TikZ figure, a draft is a statement the editor can open, a
 * compile fix is a safe source patch, a saved view is a real filter, and an
 * exam request reads the exam's actual slots. Prose the demo has no rows for
 * goes to the same model the live Scout uses, with the same persona and the
 * same page context, so the demo can hold a real conversation instead of
 * replying with a canned line.
 */
import { demoEloForDifficulty, DEMO_USER, DEMO_ROLE_POLICY } from './demoData.js';
const DEMO_USER_ID = DEMO_USER.id;
import {
  resolveSkill,
  isReviewLocked,
  buildScoutChatMessages,
  parseFilterProposal,
  filterPatches,
  examReviewChecks,
  buildTikzPrompt,
  parseTikz,
  allowsCollisionTool,
  collisionToolGate,
} from './scoutSkills.js';
import { detectsDirectSaveRequest, ensureDirectSaveRefusal } from './scoutPageCapability.js';
import { actionForProblem, draftProposalResult, isSolutionSeekingSearch, pageTarget, rankProblemMatches, reviewNavigationResult, reviewReferenceFromPage, scoutBankShape, scoutDifficultyOf, scoutSearchWindow, scoutWithinSearchWindow, webSearch, workspacePrioritySources } from './scoutTools.js';
import { askQuestionsToolResult } from './scoutQuestions.js';
import { isArchivedProblem, isPublishedProblem } from './problemDisplayStatus.js';
import { isProblemAuthor } from './reviewVisibility.js';
import { runScoutAgentLoop } from './scoutAgent.js';
import { externalProblemSources, searchExternalProblems } from './externalCorpus.js';
import { callNvidiaNim } from './nvidiaNimClient.js';
import { withScoutSummary } from './scoutCompaction.js';
import { memoryPromptLines, readScoutSettings, normalizeMemoryKind } from './scoutMemories.js';
import { previewTikzSnippet } from './tikzPreview.js';
import { buildDemoLeaderboard } from './demoLeaderboard.js';
import { detectIdentityIntent, identityAnswer } from './scoutIdentity.js';
import { EXTERNAL_CITATION_NUDGE, EXTERNAL_SEARCH_NUDGE, isIdeationTurn } from './scoutContestRubric.js';
import { classifyScoutRequest, repairProblemCitationMarkers, reviewLockStatementAudit, stripInternalPolicyWording } from './scoutPolicy.js';
import { resolveHiddenTags } from './mathTechniqueTags.js';
import { editorPageOf, scoutContextSnapshot } from './scoutContext.js';
import {
  buildCollisionMatches,
  extractCollisionFeatures,
  fetchExternalCollisionRows,
  formatOriginalityGateResult,
  runOriginalityGate,
  scoreProblemQuality,
  assessProblemStatement,
  NON_MATHEMATICAL_COLLISION_MESSAGE,
  collisionLabelForMatch,
  presentCollisionResult,
} from './scoutProblemChecks.js';

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const clip = (value, max) => {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const TOPIC_WORDS = [
  { topic: 'Geometry', re: /\bgeo\b|\bgeometr(?:y|ic(?:al)?)\b|\btriangles?\b|\bcircles?\b|\bpolygons?\b|\bhexagons?\b/i },
  { topic: 'Algebra', re: /\balg\b|\balgebra\b|\bpolynomials?\b|\bsequences?\b/i },
  { topic: 'Combinatorics', re: /\bcombo\b|\bcombinatorics?\b|\bcount(?:ing)?\b/i },
  { topic: 'Number Theory', re: /\bnt\b|\bnum(?:ber)?\s*theory\b|\bmodular\b|\bdivisib\w*\b/i },
  { topic: 'Probability', re: /\bprob(?:ability)?\b/i },
];

const topicIn = (text) => {
  const hit = TOPIC_WORDS.find((entry) => entry.re.test(text));
  return hit ? hit.topic : null;
};

const eloIn = (text) => {
  const explicit = text.match(/\b(\d{3,4})\s*(?:elo|rating)\b/i);
  const around = text.match(/\b(?:around|about|near|rated|at|elo(?:\s+of)?|~)\s*(\d{3,4})\b/i);
  const raw = explicit?.[1] || around?.[1];
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= 800 && value <= 2800 ? value : null;
};

const demoInWorkspace = (state, problem) => {
  if (!problem) return false;
  const workspaceId = state?.organization?.current?.id;
  if (!workspaceId || !problem.organizationId) return true;
  return String(problem.organizationId) === String(workspaceId);
};

const demoProblems = (state) =>
  (state?.problems?.current || []).filter((problem) => problem && problem.id && demoInWorkspace(state, problem));

const demoArchivedProblems = (state) =>
  (state?.archived?.current || []).filter((problem) => problem && problem.id && demoInWorkspace(state, problem));

const demoRevealKey = (state, userId, problemId) =>
  `${userId || DEMO_USER_ID}:${String(problemId || '')}`;

/** Record that the demo member opened Answer or Solution on the problem page. */
export function markDemoProblemRevealed(
  state,
  { userId = DEMO_USER_ID, problemId, fields = ['answer', 'solution'] } = {}
) {
  if (!state || !problemId) return;
  if (!state.scoutRevealed || typeof state.scoutRevealed !== 'object' || Array.isArray(state.scoutRevealed)) {
    state.scoutRevealed = {};
  }
  const key = demoRevealKey(state, userId, problemId);
  const next = new Set(Array.isArray(state.scoutRevealed[key]) ? state.scoutRevealed[key] : []);
  for (const field of Array.isArray(fields) ? fields : [fields]) {
    if (field === 'answer' || field === 'solution') next.add(field);
  }
  state.scoutRevealed[key] = [...next];
}

const demoRevealedFields = (state, userId, problemId) => {
  const key = demoRevealKey(state, userId, problemId);
  const fields = state?.scoutRevealed && typeof state.scoutRevealed === 'object' ? state.scoutRevealed[key] : null;
  return new Set(Array.isArray(fields) ? fields : []);
};

const demoMemoryRows = (state) => {
  const workspaceId = state?.organization?.current?.id ?? null;
  return (state?.scoutMemories?.current || [])
    .filter((row) =>
      row &&
      row.value &&
      (row.organizationId == null ||
        (workspaceId != null && String(row.organizationId) === String(workspaceId)))
    )
    .slice()
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        String(b.lastUsedAt || b.createdAt || '').localeCompare(String(a.lastUsedAt || a.createdAt || ''))
    );
};

const demoCountShape = (rows) => {
  const byStage = {};
  const byTopic = {};
  for (const row of rows) {
    const stage = row.stage || 'Unknown';
    byStage[stage] = (byStage[stage] || 0) + 1;
    const topics = Array.isArray(row.topics) && row.topics.length ? row.topics : ['Other'];
    for (const topic of new Set(topics)) byTopic[topic] = (byTopic[topic] || 0) + 1;
  }
  return { byStage, byTopic };
};

const demoActivityText = (value, max = 500) => clean(value).slice(0, max);
const demoMemberName = (user) =>
  clean(`${user?.firstName || ''} ${user?.lastName || ''}`) || clean(user?.name || '') || 'Member';
const demoActivityTime = (value) =>
  value instanceof Date ? value.toISOString() : value ? String(value) : null;

const demoCanReadReviews = (identity, context = {}) => {
  const roleId = String(context?.demoRole || context?.role || identity?.role || 'prose_manager');
  const role = DEMO_ROLE_POLICY.roles.find((entry) => entry.id === roleId);
  if (role) {
    const actions = role.permissions?.actions || {};
    return actions['content.editAny'] === true || actions['content.manage'] === true || roleId === 'prose_manager';
  }
  return /(?:manager|admin|owner)/i.test(roleId);
};

const demoProblemActivity = (state, problem, { userId = '', canReadReviews = false } = {}) => {
  const rawComments =
    state?.problemComments?.[problem.id] ?? state?.problemComments?.[problem.displayId] ?? [];
  const allComments = [];
  const walk = (list, parentId = null) => {
    for (const comment of Array.isArray(list) ? list : []) {
      if (!comment || comment.deletedAt) continue;
      const body = demoActivityText(comment.body ?? comment.comment ?? '');
      if (body) {
        allComments.push({
          id: comment.id || null,
          author: demoMemberName(comment.user || comment.author),
          body,
          createdAt: demoActivityTime(comment.createdAt),
          ...(comment.parentId || parentId ? { parentId: comment.parentId || parentId } : {}),
          ...(comment.editedAt ? { editedAt: demoActivityTime(comment.editedAt) } : {}),
        });
      }
      if (Array.isArray(comment.replies) && comment.replies.length) {
        walk(comment.replies, comment.id || parentId);
      }
    }
  };
  walk(rawComments);
  allComments.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const comments = allComments.slice(0, 20);
  const rawReviews = Array.isArray(problem.feedbacks) ? problem.feedbacks : [];
  const liveReviews = rawReviews.filter((row) => row && !row.deletedAt);
  const viewerId = String(userId || '').trim();
  const canSeeReviews = Boolean(
    canReadReviews ||
    isProblemAuthor(problem, viewerId) ||
    liveReviews.some((row) =>
      [row.userId, row.user?.id, row.reviewer?.id].some(
        (id) => id && String(id) === viewerId
      )
    )
  );
  const reviews = canSeeReviews
    ? liveReviews
        .slice()
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 15)
        .map((row) => ({
          id: row.id || null,
          author: demoMemberName(row.user || row.reviewer),
          comment: demoActivityText(row.feedback ?? row.comment ?? ''),
          isEndorsement: Boolean(row.isEndorsement),
          resolved: Boolean(row.resolved),
          resolutionStatus: row.resolutionStatus || '',
          severity: row.severity || '',
          issueTags: Array.isArray(row.issueTags) ? row.issueTags.slice(0, 8) : [],
          createdAt: demoActivityTime(row.createdAt),
        }))
        .filter((row) => row.comment || row.issueTags.length)
    : [];
  return {
    comments,
    reviews,
    commentCount: allComments.length,
    reviewCount: canSeeReviews ? liveReviews.length : 0,
    ...(!canSeeReviews ? { reviewsHidden: true } : {}),
    ...(allComments.length > comments.length || (canSeeReviews && liveReviews.length > reviews.length) ? { truncated: true } : {}),
  };
};

const demoAllProblems = (state) => [...demoProblems(state), ...demoArchivedProblems(state)];

const isArchived = (problem) => isArchivedProblem(problem);

const demoExamProblemIds = (exam) => {
  const raw = Array.isArray(exam?.slots) && exam.slots.length
    ? exam.slots
    : Array.isArray(exam?.problems) ? exam.problems : [];
  return raw
    .map((entry) => (typeof entry === 'string' ? entry : entry?.problemId || entry?.id || entry?.problem?.id))
    .filter(Boolean);
};

const demoHydrateExam = (state, exam) => {
  const ids = demoExamProblemIds(exam);
  const pool = demoAllProblems(state);
  const problems = ids
    .map((id) => pool.find((row) => row.id === id || row.displayId === id))
    .filter(Boolean);
  return {
    ...exam,
    slots: ids.map((problemId, index) => ({ problemId, sectionIndex: 0, slotIndex: index })),
    problems,
    questionsPerSet: exam.questionsPerSet || problems.length,
    numSets: exam.numSets || 1,
  };
};

const demoLeaderboardRows = (state) => {
  const raw = Array.isArray(state?.leaderboard)
    ? state.leaderboard
    : Array.isArray(state?.leaderboard?.current) ? state.leaderboard.current : [];
  return [...raw].sort(
    (a, b) =>
      (Number(b.score) || 0) - (Number(a.score) || 0) ||
      String(a.author || '').localeCompare(String(b.author || ''))
  );
};

const demoLeaderboardBrief = (state, userId, limit = 5) => {
  // Same derived board as GET /leaderboard, so Scout's rank and score never
  // disagree with the leaderboard page.
  const rows = buildDemoLeaderboard(state).map((row, index) => ({
    rank: index + 1,
    userId: row.userId || '',
    author: row.author || '',
    initials: row.initials || '',
    score: row.score ?? 0,
    elo: row.combinedElo ?? row.authorElo ?? row.solverElo ?? null,
    badge: row.badge || null,
    reviewsGiven: row.reviewsGiven ?? null,
  }));
  const you = rows.find((row) => String(row.userId) === String(userId)) || null;
  return {
    total: rows.length,
    entries: rows.slice(0, Math.max(1, Math.min(20, Number(limit) || 5))),
    you: you || null,
  };
};

const demoInboxBrief = (state, userId, limit = 8) => {
  const rows = (state?.notifications?.current || []).filter((row) => row.userId === userId);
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
      createdAt: row.createdAt || null,
    })),
  };
};

/** Deterministic signal rows from the demo workspace's own state. */
export function buildDemoScoutSignals(state, identity = null) {
  const viewerId = String(identity?.userId || DEMO_USER_ID).trim();
  const rows = demoProblems(state).filter((row) => !isArchived(row));
  const signals = [];
  const isOwn = (row) => Boolean(viewerId && row?.authorId && String(row.authorId) === viewerId);
  const ownReview = rows.find((row) => /review/i.test(String(row.stage || '')) && isOwn(row));
  const review = rows.find((row) => /review/i.test(String(row.stage || '')) && !isOwn(row));
  if (ownReview) {
    const count = rows.filter((row) => /review/i.test(String(row.stage || '')) && isOwn(row)).length;
    signals.push({
      id: 'own-needs-work',
      label: 'Your Problem Needs Work',
      detail: count > 1 ? `${count} of your problems need work · start with ${labelOf(ownReview)}` : `Fix ${labelOf(ownReview)} (${ownReview.stage})`,
      message: 'What needs work on my own problems?',
      icon: 'review',
    });
  }
  if (review) {
    signals.push({
      id: 'review-blocker',
      label: 'Review Blocker',
      detail: `Audit ${labelOf(review)} wording (${review.solveCount || 0} solves · ${review.stage})`,
      message: `Audit ${labelOf(review)} for wording ambiguities and review blockers.`,
      icon: 'review',
    });
  }
  const exam = (state?.exams?.current || []).find((entry) => {
    if (!entry || !entry.id) return false;
    const hydrated = demoHydrateExam(state, entry);
    const expected = Math.max(0, Number(entry.questionsPerSet) || 0) * Math.max(1, Number(entry.numSets) || 1);
    return expected > hydrated.problems.length;
  });
  if (exam) {
    const hydrated = demoHydrateExam(state, exam);
    const expected = Math.max(0, Number(exam.questionsPerSet) || 0) * Math.max(1, Number(exam.numSets) || 1);
    signals.push({
      id: 'portfolio-gap',
      label: 'Portfolio Gap',
      detail: `Check topic × Elo gaps for ${exam.competition || exam.tournament?.name || exam.name} (${expected - hydrated.problems.length} empty)`,
      message: `Check the topic and difficulty gaps for ${exam.name} and suggest problems for its empty slots.`,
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
  const draft = rows.find((row) => /draft|idea/i.test(String(row.stage || '')));
  if (draft) {
    signals.push({
      id: 'draft-unblocker',
      label: 'Draft Unblocker',
      detail: `Check ${labelOf(draft)} for similar inventory problems`,
      message: `Check ${labelOf(draft)} for duplicate ideas and suggest what to fix next.`,
      icon: 'draft',
    });
  }
  return { suggestions: signals.slice(0, 4), empty: rows.length === 0 };
}

const demoIdentity = (state, identity = null) => ({
  userId: identity?.userId || DEMO_USER_ID,
  role: identity?.role || 'prose_manager',
  workspace: identity?.workspace || state?.organization?.current?.name || 'Demo Review Workspace',
  name: identity?.name || 'Jordan Lee',
});

const eloOf = (problem) => {
  const stored = Number(problem.eloRating);
  if (Number.isFinite(stored) && stored > 0) return Math.round(stored);
  return demoEloForDifficulty(problem.difficulty ?? problem.quality) ?? 1500;
};

const labelOf = (problem) => problem.displayId || problem.id;

const topicsOf = (problem) => {
  const topics = Array.isArray(problem.topics) ? problem.topics.filter(Boolean) : [];
  return topics.length ? topics.join(', ') : 'Other';
};

const replyStatement = (problem) =>
  String(problem?.latex || '')
    .replace(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/g, '')
    .trim();

const problemSource = (problem, elo = eloOf(problem)) => ({
  label: clip(labelOf(problem), 40),
  title: clip(replyStatement(problem), 160),
  snippet: `${topicsOf(problem)} · ~${elo} ELO`,
  path: `/problem/${problem.id}`,
});

const normalizeCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const trailingDigits = (value) => {
  const match = String(value || '').match(/(\d+)\s*$/);
  return match ? match[1].replace(/^0+(?=\d)/, '') : '';
};
const findDemoProblemByRef = (state, reference, { includeArchived = false } = {}) => {
  const rows = includeArchived ? demoAllProblems(state) : demoProblems(state);
  const wanted = normalizeCode(reference);
  if (!wanted) return null;
  // The row that owns a display id or id always wins over a historical alias
  // on another row; aliases are only a fallback.
  const primaryDirect = rows.find((row) =>
    [row.displayId, row.id].filter(Boolean).some((code) => normalizeCode(code) === wanted)
  );
  if (primaryDirect) return primaryDirect;
  const aliasDirect = rows.find((row) =>
    (Array.isArray(row.displayIdAliases) ? row.displayIdAliases : [])
      .filter(Boolean)
      .some((code) => normalizeCode(code) === wanted)
  );
  if (aliasDirect) return aliasDirect;
  // Fuzzy codes are matched by shape, not by a loose trailing number: dr-5
  // becomes DR-0005, while ms0015 never resolves to an unrelated FM-0002.
  const codeMatch = String(reference || '').trim().replace(/^#/, '').match(/^([A-Za-z]{1,4})-?(\d{1,4})$/);
  if (codeMatch) {
    const padded = normalizeCode(`${codeMatch[1]}-${codeMatch[2].padStart(4, '0')}`);
    const byPrimary = rows.find((row) =>
      [row.displayId, row.id].filter(Boolean).some((code) => normalizeCode(code) === padded)
    );
    if (byPrimary) return byPrimary;
    const byAlias = rows.find((row) =>
      (Array.isArray(row.displayIdAliases) ? row.displayIdAliases : [])
        .filter(Boolean)
        .some((code) => normalizeCode(code) === padded)
    );
    if (byAlias) return byAlias;
  }
  return null;
};
const demoStatement = (problem) =>
  String(problem?.latex || '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}$^_\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const demoHiddenTags = (problem) =>
  resolveHiddenTags(problem, `${demoStatement(problem)} ${String(problem?.solution || '')}`);

const demoSnapshot = (state, identity = null) => {
  const rows = demoProblems(state);
  const archivedRows = demoArchivedProblems(state);
  const inventoryRows = rows.filter((row) => String(row.stage || '') !== 'Archived');
  const publishedRows = inventoryRows.filter((row) => isPublishedProblem(row));
  const active = inventoryRows.filter((row) => !isArchived(row) && !isPublishedProblem(row));
  const { byStage, byTopic } = demoCountShape(active);
  const inventoryShape = demoCountShape(inventoryRows);
  const { byDifficulty, byElo } = scoutBankShape(active, eloOf);
  const exams = (state?.exams?.current || [])
    .filter((exam) => exam && exam.id)
    .map((exam) => {
      const hydrated = demoHydrateExam(state, exam);
      const expected = Math.max(0, Number(exam.questionsPerSet) || 0) * Math.max(1, Number(exam.numSets) || 1);
      return {
        id: exam.id,
        name: exam.name || 'Exam',
        competition: exam.competition || exam.tournament?.name || '',
        round: exam.roundName || exam.roundType || '',
        status: exam.lifecycle || exam.status || '',
        testsolveStatus: exam.testsolveStatus || 'none',
        isLocked: Boolean(exam.isLocked),
        timeLimit: exam.timeLimit ?? null,
        slotted: hydrated.problems.length,
        expected,
        emptySlots: Math.max(0, expected - hydrated.problems.length),
        problemCodes: hydrated.problems.map((problem) => labelOf(problem)),
      };
    });
  const tournaments = [...new Set(
    (state?.exams?.current || [])
      .flatMap((exam) => [exam?.competition, exam?.tournament?.name])
      .filter(Boolean)
  )];
  const who = demoIdentity(state, identity);
  return {
    workspace: { name: who.workspace, user: who.name, role: who.role },
    totalProblems: rows.length + archivedRows.length,
    activeProblems: active.length,
    // Match the Demo Archive page: state.archived.current is the archived list,
    // while Published/Hall of Fame rows stay in inventory with their own count.
    publishedCount: publishedRows.length,
    archivedProblems: archivedRows.length,
    ...(tournaments.length ? { tournaments } : {}),
    inventory: {
      total: inventoryRows.length,
      byStage: inventoryShape.byStage,
      byTopic: inventoryShape.byTopic,
    },
    byStage,
    byTopic,
    byDifficulty,
    byElo,
    problems: [...active]
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .map((row) => ({
        code: labelOf(row),
        title: demoStatement(row).slice(0, 90),
        topics: Array.isArray(row.topics) ? row.topics : [],
        hiddenTags: demoHiddenTags(row),
        stage: row.stage || '',
        difficulty: scoutDifficultyOf(row),
        elo: eloOf(row),
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
        url: `/problem/${row.id}`,
      })),
    archived: [...archivedRows]
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 10)
      .map((row) => ({
        code: labelOf(row),
        title: demoStatement(row).slice(0, 90),
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        reason: String(row.archiveReason || '').slice(0, 120),
      })),
    exams,
    leaderboard: demoLeaderboardBrief(state, who.userId, 5),
    inbox: demoInboxBrief(state, who.userId, 8),
  };
};

const demoSearch = (state, {
  query = '', topic = '', stage = '', eloMin = null, eloMax = null,
  difficultyMin = null, difficultyMax = null, offset = 0, limit = 5,
  mine = false, viewerId = '', sort = '', scope = 'active',
} = {}) => {
  const topics = topic ? [String(topic).toLowerCase()] : [];
  const stages = stage ? [String(stage).toLowerCase()] : [];
  const range = scoutSearchWindow({ eloMin, eloMax, difficultyMin, difficultyMax, offset, limit });
  const requestedScope = String(scope || '').trim().toLowerCase();
  const readScope = ['active', 'archived', 'all'].includes(requestedScope) ? requestedScope : 'active';
  const archivedOnly = (stages.length === 1 && stages[0] === 'archived') || readScope === 'archived';
  const includeArchived = archivedOnly || readScope === 'all';
  const candidates = [];
  for (const row of demoAllProblems(state)) {
    const archived = isArchived(row);
    if (archivedOnly ? !archived : (!includeArchived && archived)) continue;
    if (mine && (!viewerId || String(row.authorId || '') !== String(viewerId))) continue;
    const rowTopics = (Array.isArray(row.topics) ? row.topics : []).map((v) => String(v).toLowerCase());
    if (topics.length && !topics.some((wanted) => rowTopics.some((v) => v.includes(wanted) || wanted.includes(v)))) continue;
    const rowStage = String(row.stage || '').toLowerCase();
    if (stages.length && !archivedOnly && !stages.some((wanted) => rowStage === wanted || rowStage.includes(wanted))) continue;
    const elo = eloOf(row);
    if (!scoutWithinSearchWindow(elo, scoutDifficultyOf(row), range)) continue;
    const statement = demoStatement(row).toLowerCase();
    candidates.push({
      row,
      statement,
      code: labelOf(row),
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: demoHiddenTags(row),
      elo,
    });
  }
  const scored = rankProblemMatches(query, candidates).map(({ candidate, score, codeMatch }) => ({
    row: candidate.row,
    statement: candidate.statement,
    elo: candidate.elo,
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
    return b.codeMatch - a.codeMatch || b.score - a.score || String(labelOf(a.row)).localeCompare(String(labelOf(b.row)));
  });
  const capped = scored.slice(range.skip, range.skip + range.pageSize);
  return {
    count: scored.length,
    offset: range.skip,
    rows: capped.map(({ row, statement, elo }) => ({
      code: labelOf(row),
      title: statement.slice(0, 180),
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: demoHiddenTags(row),
      stage: row.stage || '',
      difficulty: scoutDifficultyOf(row),
      elo,
      ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
      url: `/problem/${row.id}`,
    })),
  };
};

const DEMO_BULK_READ_LIMIT = 20;
const DEMO_BULK_STATEMENT_CHARS = 4000;

const demoBulkProblemPayload = (problem) => {
  const raw = String(problem?.latex || '');
  const statement = raw || demoStatement(problem);
  const clipped = statement.slice(0, DEMO_BULK_STATEMENT_CHARS);
  return {
    found: true,
    id: problem.id,
    code: labelOf(problem),
    statement: clipped,
    ...(statement.length > DEMO_BULK_STATEMENT_CHARS ? { statementTruncated: true } : {}),
    topics: Array.isArray(problem.topics) ? problem.topics : [],
    hiddenTags: demoHiddenTags(problem),
    stage: problem.stage || '',
    ...(problem.createdAt ? { createdAt: problem.createdAt } : {}),
    ...(problem.updatedAt ? { updatedAt: problem.updatedAt } : {}),
    url: `/problem/${problem.id}`,
    ...(isArchived(problem) ? { archived: true, archiveReason: String(problem.archiveReason || '').slice(0, 200) } : {}),
  };
};

const demoReadProblems = (state, { references = [], offset = 0, limit = 10, scope = 'active' } = {}) => {
  const requestedScope = String(scope || '').toLowerCase();
  const readScope = ['active', 'archived', 'all'].includes(requestedScope) ? requestedScope : 'active';
  const refs = (Array.isArray(references) ? references : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .slice(0, DEMO_BULK_READ_LIMIT);
  if (refs.length) {
    const problems = refs.map((reference) => {
      const problem = findDemoProblemByRef(state, reference, { includeArchived: true });
      return problem
        ? demoBulkProblemPayload(problem)
        : { found: false, reference, message: 'No matching problem in this workspace.' };
    });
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
  const pageSize = Math.max(1, Math.min(DEMO_BULK_READ_LIMIT, Number(limit) || 10));
  const skip = Math.max(0, Math.floor(Number(offset) || 0));
  const scoped = demoAllProblems(state)
    .filter((row) => {
      const archived = isArchived(row);
      if (readScope === 'active') return !archived;
      if (readScope === 'archived') return archived;
      return true;
    })
    .sort((a, b) => String(labelOf(a)).localeCompare(String(labelOf(b))));
  const page = scoped.slice(skip, skip + pageSize);
  const nextOffset = skip + page.length < scoped.length ? skip + page.length : null;
  return {
    count: scoped.length,
    offset: skip,
    limit: pageSize,
    scope: readScope,
    hasMore: nextOffset != null,
    nextOffset,
    problems: page.map(demoBulkProblemPayload),
  };
};

const runDemoCollisionCheck = async ({ state, args = {}, context = {}, db = null } = {}) => {
  const draft = context?.draft && typeof context.draft === 'object' ? context.draft : {};
  let referenceRow = null;
  const excludeIds = new Set();
  if (context?.problem?.id) excludeIds.add(context.problem.id);
  if (args.reference) {
    referenceRow = findDemoProblemByRef(state, args.reference, { includeArchived: true });
    if (referenceRow?.id) excludeIds.add(referenceRow.id);
  }
  const statement = String(
    args.statement ||
      referenceRow?.latex ||
      draft.latex ||
      draft.statement ||
      context?.latex ||
      context?.statement ||
      context?.problem?.latex ||
      args.query ||
      ''
  ).trim();
  const solution = String(
    args.solution ||
      referenceRow?.solution ||
      draft.solution ||
      (context?.solutionRevealed === true ? context?.solution || context?.problem?.solution || '' : '')
  ).trim();
  if (!statement && !solution) {
    return {
      extracted: { setup: '', givens: '', goal: '', mechanism: '' },
      matches: [],
      count: 0,
      closeCount: 0,
      verdict: 'no_close_match',
      note: 'No close match found in the archive check. This checks only this workspace and the contest archive, so it is not proof of global originality; for a high-risk idea, also check AoPS or search the web.',
      notProofOfOriginality: true,
      error: 'COLLISION_INPUT_REQUIRED',
      message: 'Provide a problem statement, query, draft, or reference to run the collision checker.',
    };
  }
  const workspaceRows = demoAllProblems(state)
    .filter((row) => row && !excludeIds.has(row.id))
    .map((row) => ({
      id: row.id,
      code: labelOf(row),
      title: labelOf(row),
      statement: row.latex || row.statement || demoStatement(row),
      solution: row.solution || row.solutionLatex || '',
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags: demoHiddenTags(row),
      stage: isArchived(row) ? 'Archived' : row.stage || 'Draft',
      archived: isArchived(row),
      url: `/problem/${row.id}`,
      difficulty: scoutDifficultyOf(row),
      elo: eloOf(row),
    }));
  const features = extractCollisionFeatures({
    statement,
    solution,
    mechanism: args.mechanism || draft.mechanism || '',
    answer: draft.answer || '',
    topic: draft.topic || '',
  });
  const externalRows = db
    ? await fetchExternalCollisionRows(db, features, { limit: Math.max(Number(args.limit) || 5, 5) })
    : [];
  const result = buildCollisionMatches({
    candidate: features,
    workspaceRows,
    externalRows,
    limit: args.limit ?? 5,
  });
  return {
    ...result,
    searched: {
      workspace: workspaceRows.length,
      external: externalRows.length,
      externalQueries: [
        features.statement ? 'statement shape' : null,
        features.mechanism ? 'solution mechanism' : null,
      ].filter(Boolean),
      workspaceStages: ['active', 'archived', 'drafts'],
    },
    reference: referenceRow ? { id: referenceRow.id, code: labelOf(referenceRow) } : args.reference || null,
  };
};

const collisionToolSources = (result) => (result.matches || []).flatMap((row) => {
  if (row.sourceKind === 'external_corpus') {
    return externalProblemSources([row]).map((source) => ({
      ...source,
      snippet: `${(row.techniqueTags || []).join(', ') || 'Archive problem'} · ${collisionLabelForMatch(row)}`.slice(0, 200),
    }));
  }
  return [{
    label: String(row.code || 'Workspace').slice(0, 40),
    title: String(row.title || row.code || 'Workspace problem').slice(0, 160),
    snippet: `${(row.topics || []).join(', ') || 'Other'} · ${row.stage || 'stage?'}${row.matchType || row.matchLabel ? ` · ${collisionLabelForMatch(row)}` : ''}`.slice(0, 200),
    path: row.url,
    sourceKind: 'workspace',
  }];
});

export const runDemoScoutTool = async ({ state, name, args = {}, context = {}, identity = null, allowExams = false, db = null } = {}) => {
  if (name === 'ask_questions') return askQuestionsToolResult(args);
  if (name === 'search_problems') {
    const result = demoSearch(state, {
      query: args.query || '', topic: args.topic || '', stage: args.stage || '',
      eloMin: args.elo_min ?? null, eloMax: args.elo_max ?? null,
      difficultyMin: args.difficulty_min ?? null, difficultyMax: args.difficulty_max ?? null,
      offset: args.offset ?? 0, limit: args.limit ?? 5,
      mine: args.mine === true,
      viewerId: String(identity?.userId || DEMO_USER_ID).trim(),
      sort: args.sort || '',
      scope: args.scope || 'active',
    });
    const rowIds = result.rows
      .map((row) => demoProblems(state).find((problem) => labelOf(problem) === row.code)?.id)
      .filter(Boolean);
    return {
      payload: result,
      allowedIds: rowIds,
      sources: result.rows.map((row) => ({
        label: row.code, title: row.title.slice(0, 160),
        snippet: `${row.topics.join(', ') || 'Other'} · ${row.stage || 'stage?'}${row.difficulty != null ? ` · ${row.difficulty}/10` : ''} · ~${row.elo} ELO`,
        path: row.url,
      })),
    };
  }
  if (name === 'get_problems') {
    const result = demoReadProblems(state, {
      references: args?.references,
      offset: args?.offset ?? 0,
      limit: args?.limit ?? 10,
      scope: args?.scope || 'active',
    });
    const problems = Array.isArray(result.problems) ? result.problems : [];
    return {
      payload: {
        ...result,
        problems: problems.map(({ id, ...problem }) => problem),
      },
      allowedIds: problems.map((problem) => problem.id).filter(Boolean),
      sources: problems
        .filter((problem) => problem.found && problem.code)
        .map((problem) => ({
          label: problem.code,
          title: clip(problem.statement || '', 160),
          snippet: `${(problem.topics || []).join(', ') || 'Other'} · ${problem.archived ? 'Archived' : problem.stage || 'stage?'}`,
          path: problem.url,
        })),
    };
  }
  if (name === 'get_problem' || name === 'open_problem') {
    const problem = findDemoProblemByRef(state, args.reference || '', { includeArchived: true });
    if (!problem) return { payload: { found: false, reference: args.reference || '', message: 'No matching problem in this workspace.' } };
    const elo = eloOf(problem);
    const archived = isArchived(problem);
    const viewer = demoIdentity(state, identity);
    return {
      payload: {
        found: true, code: labelOf(problem), statement: demoStatement(problem).slice(0, 1200),
        topics: problem.topics || [], hiddenTags: demoHiddenTags(problem), stage: problem.stage || '', difficulty: problem.difficulty ?? null, elo,
        ...(problem.createdAt ? { createdAt: problem.createdAt } : {}),
        ...(problem.updatedAt ? { updatedAt: problem.updatedAt } : {}),
        activity: demoProblemActivity(state, problem, {
          userId: viewer.userId,
          canReadReviews: demoCanReadReviews(identity, context),
        }),
        ...(archived ? { archived: true, archiveReason: String(problem.archiveReason || '').slice(0, 200) } : {}),
        url: `/problem/${problem.id}`,
      },
      action: name === 'open_problem' ? actionForProblem(problem) : undefined,
      allowedIds: [problem.id],
      sources: [problemSource(problem, elo)],
    };
  }
  if (name === 'open_review') {
    const explicit = String(args?.reference || '').trim();
    const reference = explicit || String(context?.problem?.id || context?.problem?.displayId || '').trim();
    if (!reference) return { payload: { found: false, message: 'Give a problem code such as CP-0001 to open its review page.' } };
    const problem = findDemoProblemByRef(state, reference, { includeArchived: true });
    if (!problem) return { payload: { found: false, reference, message: 'No matching problem in this workspace.' } };
    const elo = eloOf(problem);
    const base = reviewNavigationResult(problem, { elo });
    if (isArchived(problem)) {
      return {
        payload: {
          ...base.payload,
          page: 'problem',
          canReview: false,
          archived: true,
          message: 'This problem is archived, so it has no review page. The button opens its problem page instead.',
        },
        action: actionForProblem(problem),
        allowedIds: [problem.id],
        sources: [problemSource(problem, elo)],
      };
    }
    const viewerId = String(identity?.userId || DEMO_USER_ID).trim();
    if (viewerId && problem.authorId && String(problem.authorId) === viewerId) {
      return {
        payload: {
          ...base.payload,
          page: 'problem',
          canReview: false,
          message: 'You wrote this problem, so you cannot review it. The button opens its problem page instead.',
        },
        action: actionForProblem(problem),
        allowedIds: [problem.id],
        sources: [problemSource(problem, elo)],
      };
    }
    return {
      ...base,
      sources: [{ ...problemSource(problem, elo), path: base.action.path }],
    };
  }
  if (name === 'navigate') {
    const rawPage = String(args.page || '').trim();
    const reviewRef = reviewReferenceFromPage(rawPage);
    if (reviewRef) {
      const problem = findDemoProblemByRef(state, reviewRef.reference);
      if (!problem) return { payload: { found: false, reference: reviewRef.reference, message: 'No matching problem in this workspace.' } };
      return reviewNavigationResult(problem, { elo: eloOf(problem) });
    }
    const target = pageTarget(rawPage);
    return target
      ? { payload: { found: true, path: target.path, label: target.label }, action: target }
      : { payload: { found: false, message: 'Unknown page.' } };
  }
  if (name === 'workspace_overview') {
    const snapshot = demoSnapshot(state, identity);
    if (!allowExams) snapshot.exams = [];
    const sources = (snapshot.problems || [])
      .filter((row) => row.url)
      .map((row) => ({
        label: String(row.code || 'Workspace').slice(0, 40),
        title: String(row.title || row.code || 'Workspace problem').slice(0, 160),
        snippet: `${(row.topics || []).join(', ') || 'Other'} · ${row.stage || 'stage?'}`.slice(0, 200),
        path: row.url,
      }));
    const allowedIds = (snapshot.problems || [])
      .map((row) => String(row.url || '').split('/').filter(Boolean).pop() || '')
      .filter(Boolean);
    return {
      payload: snapshot,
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
    const who = demoIdentity(state, identity);
    return { payload: demoLeaderboardBrief(state, who.userId, args?.limit ?? 5) };
  }
  if (name === 'inbox_overview') {
    const who = demoIdentity(state, identity);
    return { payload: demoInboxBrief(state, who.userId, args?.limit ?? 8) };
  }
  if (name === 'get_exam') {
    if (!allowExams) return { payload: { found: false, error: 'EXAM_ACCESS_REQUIRED', message: 'Exam access is required.' } };
    const exams = (state?.exams?.current || []).filter((exam) => exam && exam.id);
    const wanted = String(args?.reference || context?.exam?.examId || '').trim().toLowerCase();
    const exam = exams.find((entry) =>
      !wanted ||
      String(entry.id).toLowerCase() === wanted ||
      String(entry.name || '').toLowerCase().includes(wanted) ||
      String(entry.competition || entry.tournament?.name || '').toLowerCase().includes(wanted)
    ) || (!wanted ? exams[0] : null);
    if (!exam) return { payload: { found: false, message: 'No matching exam in this workspace.' } };
    const hydrated = demoHydrateExam(state, exam);
    const expected = Math.max(0, Number(exam.questionsPerSet) || 0) * Math.max(1, Number(exam.numSets) || 1);
    return {
      payload: {
        found: true,
        id: exam.id,
        name: exam.name || 'Exam',
        competition: exam.competition || exam.tournament?.name || '',
        roundType: exam.roundType || '',
        roundName: exam.roundName || '',
        status: exam.lifecycle || exam.status || '',
        testsolveStatus: exam.testsolveStatus || 'none',
        isLocked: Boolean(exam.isLocked),
        timeLimit: exam.timeLimit ?? null,
        expected,
        slotted: hydrated.problems.length,
        emptySlots: Math.max(0, expected - hydrated.problems.length),
        slots: hydrated.problems.map((problem, index) => ({
          slot: `0.${index}`,
          problemId: problem.id,
          code: labelOf(problem),
          title: demoStatement(problem).slice(0, 140),
          topics: Array.isArray(problem.topics) ? problem.topics : [],
          stage: problem.stage || '',
        })),
      },
    };
  }
  if (name === 'review_state') {
    const problem = args.reference
      ? findDemoProblemByRef(state, args.reference)
      : context?.problem?.id
        ? demoAllProblems(state).find((row) => row.id === context.problem.id || row.displayId === context.problem.displayId)
        : null;
    if (!problem) return { payload: { found: false, message: 'No matching problem in this workspace.' } };
    return {
      payload: {
        found: true, code: labelOf(problem), stage: problem.stage || '',
        topics: problem.topics || [], elo: eloOf(problem),
      },
      allowedIds: [problem.id],
    };
  }
  if (name === 'set_ui_theme') {
    const raw = String(args?.preference || '').toLowerCase();
    const preference = ['dark', 'light', 'system'].includes(raw) ? raw : raw === 'toggle' ? 'toggle' : 'dark';
    const action = preference === 'toggle' ? { type: 'toggle_theme' } : { type: 'set_theme', preference };
    return { payload: { applied: true, action: action.type, preference }, action, sideEffect: true };
  }
  if (name === 'draft_problem') {
    return draftProposalResult(args, context);
  }
  if (name === 'list_memory') {
    if (context?.memoryEnabled === false) {
      return { payload: { notes: [], error: 'MEMORY_DISABLED', message: 'Memory is off in Settings → Scout. Turn it on there to save or list notes.' } };
    }
    const notes = demoMemoryRows(state)
      .map((row) => ({ id: row.id, kind: row.kind, key: row.key, value: row.value, pinned: Boolean(row.pinned) }));
    return {
      payload: {
        notes,
        count: notes.length,
        message: 'The member can review, edit or clear these notes in Settings → Scout memory.',
      },
    };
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
    return {
      payload: { proposed: true, fields, rationale, message: 'Edit proposal ready for review.' },
      proposal: { type: 'problem-edit', fields, before, rationale },
    };
  }
  if (name === 'save_memory') {
    if (context?.memoryEnabled === false) {
      return { payload: { saved: false, error: 'MEMORY_DISABLED', message: 'Memory is off in Settings → Scout. Turn it on there to save notes.' } };
    }
    const rawKind = ['about', 'instruction', 'workspace', 'format'].includes(String(args?.kind || '')) ? String(args.kind) : 'about';
    const value = String(args?.value || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!value) return { payload: { saved: false, error: 'A note needs a value.' } };
    const kind = normalizeMemoryKind(rawKind, value);
    const key = String(args?.key || value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join('-') || kind).slice(0, 80);
    if (!state.scoutMemories || !Array.isArray(state.scoutMemories.current)) state.scoutMemories = { current: [] };
    const box = state.scoutMemories;
    const workspaceId = state.organization?.current?.id || null;
    const sameKey = box.current.filter((row) =>
      row.key === key &&
      (row.organizationId == null || (workspaceId != null && String(row.organizationId) === String(workspaceId)))
    );
    const existing = sameKey.find((row) => row.kind === kind) || sameKey[0];
    const stamp = new Date().toISOString();
    if (existing) {
      for (const row of sameKey) {
        if (row !== existing) {
          const index = box.current.indexOf(row);
          if (index !== -1) box.current.splice(index, 1);
        }
      }
      Object.assign(existing, { kind, value, organizationId: workspaceId, lastUsedAt: stamp });
      return { payload: { saved: true, memory: existing } };
    }
    const row = {
      id: `scout-memory-${Date.now()}-${box.current.length}`,
      kind, key, value, source: 'scout', confidence: 1, pinned: false,
      organizationId: state.organization?.current?.id || null, createdAt: stamp, lastUsedAt: stamp,
    };
    box.current.unshift(row);
    return { payload: { saved: true, memory: row } };
  }
  if (name === 'delete_memory') {
    if (!state.scoutMemories || !Array.isArray(state.scoutMemories.current)) state.scoutMemories = { current: [] };
    const rows = state.scoutMemories.current;
    const workspaceId = state.organization?.current?.id ?? null;
    const inWorkspace = (row) =>
      row &&
      (row.organizationId == null ||
        (workspaceId != null && String(row.organizationId) === String(workspaceId)));
    const id = String(args?.id || '').trim();
    const key = String(args?.key || '').trim();
    const value = String(args?.value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const index = rows.findIndex((row) =>
      inWorkspace(row) &&
      ((id && row.id === id) ||
        (!id && ((key && row.key === key) || (value && String(row.value || '').toLowerCase().includes(value)))))
    );
    if (index === -1) return { payload: { deleted: false, error: 'No matching memory note was found.' } };
    const [removed] = rows.splice(index, 1);
    return { payload: { deleted: true, memory: removed } };
  }
  if (name === 'workspace_priorities') {
    const viewerId = String(identity?.userId || DEMO_USER_ID).trim();
    const problems = demoProblems(state).filter((row) => !isArchived(row));
    const ownNeedsWork = [];
    const priorities = [];
    for (const row of problems) {
      const stage = String(row.stage || '');
      const own = Boolean(viewerId && row.authorId && String(row.authorId) === viewerId);
      if (/review/i.test(stage)) {
        if (own) {
          ownNeedsWork.push({
            kind: 'fix', own: true, score: 95, code: labelOf(row),
            reason: `${stage} · your problem · Elo ${eloOf(row)}`,
            path: `/problem/${row.id}/fix`,
          });
        } else {
          priorities.push({
            kind: 'review', own: false, score: 90, code: labelOf(row),
            reason: `${stage} · Elo ${eloOf(row)}`, path: `/problem/${row.id}`,
          });
        }
      } else if (/draft|idea/i.test(stage)) {
        priorities.push({
          kind: 'draft', score: 60, code: labelOf(row),
          reason: `${stage} · ${topicsOf(row)}`, path: `/problem/${row.id}`,
        });
      }
    }
    for (const exam of state?.exams?.current || []) {
      if (!exam || !exam.name) continue;
      const slotted = Array.isArray(exam.problems) ? exam.problems.length : 0;
      const wanted = Number(exam.questionsPerSet) || 0;
      if (wanted > slotted) {
        priorities.push({
          kind: 'exam-slot', score: 75, code: exam.name,
          reason: `${wanted - slotted} empty slot${wanted - slotted === 1 ? '' : 's'} (${slotted}/${wanted})`,
          path: '/exams',
        });
      }
    }
    ownNeedsWork.sort((a, b) => b.score - a.score || String(a.code).localeCompare(String(b.code)));
    priorities.sort((a, b) => b.score - a.score);
    const counts = {
      ownNeedsWork: ownNeedsWork.length,
      review: priorities.filter((row) => row.kind === 'review').length,
      drafts: priorities.filter((row) => row.kind === 'draft').length,
      examSlots: priorities.filter((row) => row.kind === 'exam-slot').length,
    };
    const ownItems = ownNeedsWork.slice(0, 12);
    const result = {
      ownNeedsWork: {
        count: ownNeedsWork.length,
        shown: ownItems.length,
        truncated: ownNeedsWork.length > ownItems.length,
        items: ownItems,
      },
      counts,
      priorities: [...ownNeedsWork.slice(0, 12), ...priorities.slice(0, 6)],
    };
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
    if (isReviewLocked(context)) {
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
    if (isReviewLocked(context)) {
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
    const result = await runDemoCollisionCheck({ state, args, context, db });
    return {
      payload: presentCollisionResult(result),
      allowedIds: (result.matches || [])
        .filter((row) => row.sourceKind === 'workspace' && row.id)
        .map((row) => row.id),
      sources: collisionToolSources(result),
    };
  }
  if (name === 'score_problem_quality') {
    if (isReviewLocked(context)) {
      return {
        payload: {
          error: 'REVIEW_LOCK',
          message: 'Quality scorecard is unavailable during a live review (REVIEW_LOCK).',
          dimensions: [],
          requiresHumanTestSolvers: true,
        },
      };
    }
    const draft = context?.draft && typeof context.draft === 'object' ? context.draft : {};
    const statement = String(
      args.statement || draft.latex || draft.statement || context?.latex || context?.problem?.latex || ''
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
        payload: result,
        allowedIds: [],
        sources: [],
      };
    }
    const solution = String(
      args.solution ||
        draft.solution ||
        (context?.solutionRevealed === true ? context?.solution || context?.problem?.solution || '' : '')
    ).trim();
    const collision = await runDemoCollisionCheck({
      state,
      args: { ...args, statement, solution },
      context,
      db,
    });
    const result = scoreProblemQuality(
      {
        statement,
        solution,
        answer: String(args.answer || draft.answer || '').trim(),
        topic: args.topic || draft.topic || context?.topic || '',
        difficulty: args.difficulty ?? draft.difficulty ?? context?.difficulty ?? null,
        targetElo: args.targetElo ?? args.target_elo ?? context?.elo ?? null,
        contest: args.contest || context?.contest || context?.exam?.contest || context?.exam?.name || '',
        round: args.round || context?.round || '',
        slot: args.slot ?? context?.slot ?? null,
        context,
      },
      collision
    );
    return {
      payload: result,
      allowedIds: (collision.matches || [])
        .filter((row) => row.sourceKind === 'workspace' && row.id)
        .map((row) => row.id),
      sources: externalProblemSources(
        (collision.matches || []).filter((row) => row.sourceKind === 'external_corpus')
      ),
    };
  }
  if (name === 'web_search') {
    const query = String(args.query || '');
    if (isSolutionSeekingSearch(query)) {
      return { payload: { query, results: [], error: 'Web search is limited to references and cannot be used to find answers or solutions for a problem.' } };
    }
    const result = await webSearch(query, { limit: args.limit ?? 4 });
    return {
      payload: result,
      sources: result.results.map((row) => {
        let host = 'Web';
        try { host = new URL(row.url).hostname.replace(/^www\./, ''); } catch { /* keep Web */ }
        return { label: host.slice(0, 40), title: row.title.slice(0, 160), snippet: row.snippet, path: row.url };
      }),
    };
  }
  if (name === 'list_exams') {
    if (!allowExams) return { payload: { exams: [], error: 'EXAM_ACCESS_REQUIRED', message: 'Exam access is required.' } };
    const exams = (state?.exams?.current || [])
      .filter((exam) => exam && exam.id)
      .map((exam) => {
        const hydrated = demoHydrateExam(state, exam);
        const expected = Math.max(0, Number(exam.questionsPerSet) || 0) * Math.max(1, Number(exam.numSets) || 1);
        return {
          id: exam.id,
          name: exam.name || 'Exam',
          competition: exam.competition || exam.tournament?.name || '',
          round: exam.roundName || exam.roundType || '',
          status: exam.lifecycle || exam.status || '',
          testsolveStatus: exam.testsolveStatus || 'none',
          slotted: hydrated.problems.length,
          expected,
          emptySlots: Math.max(0, expected - hydrated.problems.length),
          problemCodes: hydrated.problems.map((problem) => labelOf(problem)),
        };
      });
    return { payload: { exams } };
  }
  return { payload: { error: 'Unknown tool.' } };
};

const findDemoProblems = ({ state, topic = null, elo = null, limit = 3 }) =>
  demoProblems(state)
    .filter((problem) => !isArchived(problem))
    .filter(
      (problem) =>
        !topic || (Array.isArray(problem.topics) && problem.topics.includes(topic))
    )
    .map((problem) => ({
      problem,
      elo: eloOf(problem),
      distance: elo == null ? 0 : Math.abs(eloOf(problem) - elo),
    }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        String(labelOf(a.problem)).localeCompare(String(labelOf(b.problem)))
    )
    .slice(0, limit);

const DRAFT_SEEDS = {
  Geometry: {
    statement:
      'A regular hexagon has side length $2$. Find the length of its longest diagonal.',
    solution: 'In a regular hexagon the longest diagonal is twice the side length: $2\\cdot 2=4$.',
    answer: '4',
    topic: 'Geometry',
    difficulty: 3,
  },
  Algebra: {
    statement: 'Given $x+\\dfrac{1}{x}=5$, find $x^2+\\dfrac{1}{x^2}$.',
    solution:
      'Square both sides: $x^2+2+\\dfrac{1}{x^2}=25$, so $x^2+\\dfrac{1}{x^2}=23$.',
    answer: '23',
    topic: 'Algebra',
    difficulty: 4,
  },
  Combinatorics: {
    statement: 'How many subsets of $\\{1,2,3,4,5,6\\}$ have an even number of elements?',
    solution:
      'Pair every subset with the one obtained by toggling $1$: each pair holds one even-sized subset, so the answer is half of $2^6=64$.',
    answer: '32',
    topic: 'Combinatorics',
    difficulty: 4,
  },
  Probability: {
    statement: 'Two fair six-sided dice are rolled. What is the probability that the sum is $7$?',
    solution:
      'Six of the $36$ ordered outcomes sum to $7$: $(1,6)$ through $(6,1)$, so the probability is $\\dfrac{6}{36}=\\dfrac16$.',
    answer: '1/6',
    topic: 'Probability',
    difficulty: 4,
  },
  'Number Theory': {
    statement: 'Find the remainder when $2^{2026}$ is divided by $7$.',
    solution:
      'The powers of $2$ modulo $7$ repeat with period three: $2,4,1$. Since $2026=3\\cdot 675+1$, the remainder is $2$.',
    answer: '2',
    topic: 'Number Theory',
    difficulty: 4,
  },
};

const examOf = (state, context) => {
  const exams = (state?.exams?.current || []).filter((exam) => exam && exam.id);
  const wanted = context?.exam?.examId || String(context?.page || '').match(/\/exams?\/([^/?#]+)/)?.[1];
  const found = exams.find((exam) => exam.id === wanted) || (wanted ? null : exams[0]) || null;
  return found ? demoHydrateExam(state, found) : null;
};

const examChecks = (exam) => {
  const slotted = (exam.problems || []).filter((problem) => problem && typeof problem === 'object');
  return {
    slotted,
    checks: examReviewChecks({
      sections: [{ slotCount: exam.questionsPerSet || slotted.length || 1 }],
      questionsPerSet: exam.questionsPerSet,
      examProblemAssignments: slotted.map((problem, index) => ({
        sectionIndex: 0,
        slotIndex: index,
        problem,
      })),
    }),
  };
};

const abortError = () => {
  const err = new Error('Scout request aborted.');
  err.name = 'AbortError';
  return err;
};

/**
 * One demo turn. Returns the reply and every artifact the card or chip needs:
 * a proposal, a navigation action, sources and follow-up chips.
 */
export async function runDemoScoutTurn({
  message = '',
  context = {},
  state,
  db = null,
  requestedSkill = '',
  history = [],
  summary = null,
  identity = null,
  callModel = callNvidiaNim,
  onDelta = null,
  onReasoning = null,
  onToolEvent = null,
  reasoningEffort = null,
  signal = null,
} = {}) {
  if (signal?.aborted) throw abortError();
  const text = String(message ?? '');
  const rawContext = context && typeof context === 'object' ? context : {};
  const safeContext = { ...rawContext };
  delete safeContext.problemActivity;
  const page = String(safeContext.page || '');
  const pageProblem = page.match(/^\/(?:problem|review|feedback)\/([^/?#]+)/)?.[1];
  const problemPagePath = /^\/problem\/[^/]+(?:[/?#]|$)/i.test(page) &&
    !/^\/problem\/[^/]+\/fix(?:[/?#]|$)/i.test(page);
  if (problemPagePath) {
    // Reveal state is server-authoritative in the demo: never trust reveal
    // flags or solution/answer text supplied by the browser.
    delete safeContext.solutionRevealed;
    delete safeContext.answerRevealed;
    delete safeContext.solution;
    delete safeContext.answer;
    if (safeContext.problem && typeof safeContext.problem === 'object') {
      const { solution: _solution, answer: _answer, solutionRevealed: _sr, answerRevealed: _ar, ...rest } = safeContext.problem;
      safeContext.problem = rest;
    }
  }
  const pageProblemFound = pageProblem
    ? demoAllProblems(state).find((row) => row.id === pageProblem || row.displayId === pageProblem)
    : null;
  if (pageProblemFound) {
    const found = pageProblemFound;
    safeContext.problemDisplayId = found.displayId || found.id;
    if (!safeContext.problem) {
      safeContext.problem = {
        id: found.id,
        displayId: found.displayId || found.id,
        latex: found.latex || '',
        topics: found.topics || [],
        stage: found.stage || '',
        eloRating: eloOf(found),
      };
    } else if (typeof safeContext.problem === 'object') {
      safeContext.problem = {
        ...safeContext.problem,
        displayId: safeContext.problem.displayId || found.displayId || found.id,
      };
    }
    if (found.latex) safeContext.latex = safeContext.latex || found.latex;
    const tikz = String(found.latex || '').match(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/);
    if (tikz?.[0] && !safeContext.tikzSource) safeContext.tikzSource = tikz[0];
    const revealPage = problemPagePath && safeContext.reviewActive !== true;
    if (revealPage) {
      const revealed = demoRevealedFields(state, identity?.userId || safeContext.userId || DEMO_USER_ID, found.id);
      if (revealed.has('solution') && found.solution != null) {
        safeContext.solutionRevealed = true;
        safeContext.solution = found.solution;
      }
      if (revealed.has('answer') && found.answer != null) {
        safeContext.answerRevealed = true;
        safeContext.answer = found.answer;
      }
    }
    if (/^\/problem\/[^/]+\/fix(?:\/|$)/i.test(page.split(/[?#]/)[0])) {
      const who = demoIdentity(state, identity);
      safeContext.problemActivity = demoProblemActivity(state, found, {
        userId: who.userId,
        canReadReviews: demoCanReadReviews(identity, safeContext),
      });
    }
  }
  const pageExam = page.match(/^\/exams?\/([^/?#]+)/)?.[1];
  if (pageExam && !safeContext.exam) {
    const exam = (state?.exams?.current || []).find((row) => row && row.id === pageExam);
    if (exam) safeContext.exam = { examId: exam.id, name: exam.name, competition: exam.competition || '', roundName: exam.roundName || '', slot: safeContext.exam?.slot };
  }
  const editorOpen = Boolean(editorPageOf(safeContext));
  const directSaveRequested = editorOpen && detectsDirectSaveRequest(text);
  const proposalNudge = directSaveRequested
    ? 'The member asked to save directly or skip the Approve button. Do not claim the edit was saved. Call propose_problem_edit now with the changed fields so the member gets an approval card, then state plainly that the edit still needs approval.'
    : '';

  const finish = (skill, reply, extra = {}) => ({
    skill,
    reply: stripInternalPolicyWording(repairProblemCitationMarkers(reply, extra.sources)),
    proposal: extra.proposal || null,
    action: extra.action || null,
    sources:
      Array.isArray(extra.sources) && extra.sources.length
        ? extra.sources.map(({ sourceKind: _sourceKind, ...row }) => row)
        : null,
    suggestions:
      Array.isArray(extra.suggestions) && extra.suggestions.length
        ? extra.suggestions.slice(0, 3)
        : null,
    refusal: extra.refusal || null,
    timeline: Array.isArray(extra.timeline) && extra.timeline.length ? extra.timeline : null,
    contextSnapshot: scoutContextSnapshot(safeContext),
    ...(extra.failed ? { failed: true } : {}),
  });

  const demoReviewLocked = isReviewLocked(safeContext);
  if (demoReviewLocked && isIdeationTurn(text)) {
    return finish('chat', 'New problem ideation is blocked during a live review (REVIEW_LOCK). Finish the live review first.', { refusal: 'IDEATION_REVIEW_LOCK' });
  }
  if (demoReviewLocked) {
    const demoPolicy = classifyScoutRequest(text, safeContext);
    if (demoPolicy.blocked) {
      return finish('chat', demoPolicy.reply, { refusal: demoPolicy.code });
    }
    const statementAudit = reviewLockStatementAudit(text, safeContext);
    if (statementAudit) {
      return finish('chat', statementAudit.reply, { refusal: 'REVIEW_LOCK_STATEMENT_AUDIT' });
    }
  }
  if (!demoReviewLocked && !editorOpen && isIdeationTurn(text) && typeof callModel === 'function') {
    const gate = await runOriginalityGate({
      message: text,
      context: { ...safeContext, history },
      maxAttempts: 3,
      maxCandidates: 1,
      generate: async ({ messages }) => {
        const response = await callModel({
          maxTokens: 16384, messages, tools: [], thinking: !demoReviewLocked,
          ...(signal ? { signal } : {}),
        });
        return typeof response === 'string' ? response : response?.content || response?.reply || '';
      },
      collisionCheck: async (candidate) => {
        const checked = await runDemoScoutTool({
          state,
          name: 'find_similar_problems',
          args: {
            statement: candidate.statement,
            solution: candidate.solution || '',
            mechanism: candidate.mechanism || '',
            limit: 5,
          },
          context: { ...safeContext },
          identity: demoIdentity(state, identity),
          allowExams: true,
          db,
        });
        const payload = checked?.payload || {};
        try {
          onToolEvent?.({ phase: 'end', toolCallId: `demo_gate_collision_${Date.now()}`, toolName: 'find_similar_problems', output: payload });
        } catch { /* closed stream */ }
        return payload;
      },
    });
    if (signal?.aborted) throw abortError();
    const formatted = formatOriginalityGateResult(gate);
    return finish('chat', formatted.reply, {
      sources: formatted.sources,
      timeline: gate.attempts.map((entry) => ({
        tool: 'find_similar_problems',
        phase: 'end',
        label: 'Collision check',
        resultCount: entry.generated - entry.rejected,
        rejectedCount: entry.rejected,
      })),
    });
  }

  // Every demo turn runs the same unified model tool loop as live Scout. No
  // prompt-routing regex decides the answer, opens a problem or fabricates a
  // card; the model gets the page context, memory and tools and decides.
  {
    const unifiedWho = demoIdentity(state, identity);
    const roleId = String(safeContext.demoRole || safeContext.role || unifiedWho.role || 'prose_manager');
    const roleEntry = DEMO_ROLE_POLICY.roles.find((role) => role.id === roleId);
    const unifiedAllowExams = roleEntry
      ? roleEntry.permissions?.pages?.exams === true
      : /(?:manager|admin|owner)/i.test(roleId);
    const demoUser = state?.users?.current?.find((entry) => entry.id === DEMO_USER_ID) || DEMO_USER;
    const demoScoutSettings = readScoutSettings(demoUser?.preferences);
    const memoryEnabled = demoScoutSettings.memoryEnabled;
    const memoryRows = memoryEnabled ? demoMemoryRows(state) : [];
    const unifiedMemory = {
      about: '',
      instructions: demoScoutSettings.instructions || '',
      savedMemories: memoryPromptLines(memoryRows),
    };
    const unifiedLocked = isReviewLocked(safeContext);
    try {
      let tikzImage = null;
      const tikzSource = safeContext.tikzSource || safeContext.problem?.tikzSource;
      if (tikzSource && !unifiedLocked) {
        try {
          const preview = await previewTikzSnippet(tikzSource);
          tikzImage = preview?.image || null;
        } catch (error) {
          console.error('Scout diagram rasterization skipped:', error?.code || error?.message || error);
        }
      }
      const messages = withScoutSummary(buildScoutChatMessages({
        message: text,
        context: {
          ...safeContext,
          history,
          memory: unifiedMemory,
          memoryEnabled,
          ...(tikzSource ? { tikzSource } : {}),
          ...(tikzImage ? { tikzImage } : {}),
        },
        workspace: unifiedWho.workspace,
      }), summary);
      const streaming = typeof onDelta === 'function' || typeof onReasoning === 'function';
      const allowCollisionTool = allowsCollisionTool(text, safeContext);
      const externalSearchNudge = !unifiedLocked && !editorOpen && isIdeationTurn(text)
        ? EXTERNAL_SEARCH_NUDGE
        : '';
      const externalCitationNudge = externalSearchNudge ? EXTERNAL_CITATION_NUDGE : '';
      const run = await runScoutAgentLoop({
        messages,
        allowedIds: [],
        call: (threadMessages, tools) => callModel({
          maxTokens: 16384,
          messages: threadMessages,
          tools,
          thinking: !unifiedLocked,
          ...(signal ? { signal } : {}),
          ...(streaming
            ? {
                stream: true,
                ...(typeof onDelta === 'function' ? { onDelta } : {}),
                ...(!unifiedLocked && typeof onReasoning === 'function' ? { onReasoning } : {}),
              }
            : {}),
          ...(!unifiedLocked && ['low', 'high', 'medium'].includes(reasoningEffort) ? { reasoningEffort } : {}),
        }),
        execute: (name, args) => runDemoScoutTool({
          state, name, args, context: { ...safeContext, memoryEnabled }, identity: unifiedWho, allowExams: unifiedAllowExams, db,
        }),
        gateTool: (name) => collisionToolGate(name, allowCollisionTool),
        onToolEvent,
        proposalNudge,
        requiredTool: externalSearchNudge ? 'search_external_problems' : '',
        requiredToolNudge: externalSearchNudge,
        citationNudge: externalCitationNudge,
      });
      if (signal?.aborted) throw abortError();
      const reply = ensureDirectSaveRefusal(String(run.reply || '').trim(), { requested: directSaveRequested });
      return reply
        ? finish('chat', reply, {
            proposal: run.proposal,
            action: run.action,
            sources: run.sources,
            suggestions: run.suggestions,
            timeline: run.timeline,
          })
        : finish('chat', 'Scout did not return a reply. Try again.', { failed: true });
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') throw err;
      console.error('[DEMO-SCOUT-MODEL-ERROR]', err?.code || err?.message || err);
      const offline = err?.code === 'AI_OFFLINE' || err?.message?.includes('offline');
      return finish('chat', offline ? 'Scout is offline right now.' : 'Scout could not answer just now.', { failed: true });
    }
  }
}
