import express from 'express';
import { PROTECTED_MANAGER_PERMISSIONS, ROLE_ACTIONS } from '../lib/organization.js';
import { calculateInitialProblemElo } from '../lib/eloEngine.js';
import { deterministicEloAppeal, validateEloAppealRequest } from '../lib/eloAppeal.js';
import { executeTwoPassEloBackfill, calibrateProblemWithAi, calibratePersonWithAi } from '../lib/backfillEloEngine.js';
import { bulkNotificationAction, isArchiveExpired, notificationCategory, presentNotification } from '../lib/notificationInbox.js';
import { normalizeProfilePhoto } from '../lib/profilePhoto.js';
import { parseReviewPreferences, matchesReviewPreferences } from '../lib/feedbackFilters.js';
import { previewTikzSnippet } from '../lib/tikzPreview.js';
import { sendError } from '../lib/apiError.js';
import { getDiscussionArchiveDays } from '../lib/discussionSettings.js';
import { buildThreadCreatedNotification, buildThreadReopenedNotification } from './discussions/discordThreads.js';
import { redactProblem } from '../lib/reviewVisibility.js';
import { isReviewLocked } from '../lib/scoutSkills.js';
import { SCOUT_MAX_MESSAGE, SCOUT_MESSAGE_TOO_LONG_ERROR } from '../lib/scoutMessageLimits.js';
import { restoreScoutTurnContext, retargetScoutWriteMessage, scoutContextSnapshot } from '../lib/scoutContext.js';
import { sourceUrlFrames } from '../lib/scoutSourceFrames.js';
import { buildDemoLeaderboard, demoManagementPolicy } from '../lib/demoLeaderboard.js';
import { reviewCommentText } from '../lib/reviewText.js';
import { normalizeExamAccess } from '../lib/examAccess.js';
import { gradeAnswer } from '../lib/reviewGrading.js';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import {
  DEMO_ADMIN_STATS,
  DEMO_ARCHIVED,
  DEMO_DISCUSSION_BOARDS,
  DEMO_DISCUSSION_CONVERSATIONS,
  DEMO_DISCUSSION_POSTS,
  DEMO_EXAMS,
  DEMO_HALL_OF_FAME,
  DEMO_LEADERBOARD,
  DEMO_MY_FEEDBACK,
  DEMO_NOTIFICATIONS,
  DEMO_ORGANIZATION,
  DEMO_OWNER_WORKSPACES,
  DEMO_PLATFORM_PRICING,
  DEMO_PROBLEMS,
  DEMO_ROLE_POLICY,
  ISO_UTC,
  DEMO_SEED_FROZEN_AT,
  DEMO_SUPPORT_TICKETS,
  DEMO_VIEWS,
  DEMO_TOPICS,
  DEMO_USER,
  DEMO_USERS,
  demoEloForDifficulty,
} from '../lib/demoData.js';
import { DEFAULT_MANAGEMENT_POLICY, normalizeManagementPolicy, pointsForStatus } from '../lib/managementPolicy.js';
import { computeDisplayStatus } from '../lib/problemDisplayStatus.js';
import { buildImportReport } from '../lib/csvImport.js';
import { parseZipProblems, splitTexProblems } from '../lib/sourceImport.js';
import { countProblemsByTag } from '../lib/tagCounts.js';
import { callNvidiaNim } from '../lib/nvidiaNimClient.js';
import { buildSkepticPrompt, isTrivialMathematicalContent } from '../lib/prompts/skepticEditor.js';
import { sanitizeAiOutput, scanInboundTOS } from '../middleware/aiSecurityGuard.js';
import { buildDemoAuthorDossier } from '../lib/authorMemory.js';
import {
  INSTRUCTIONS_MAX,
  SCOUT_MEMORY_KINDS,
  normalizeMemoryKind,
  readScoutSettings,
  shapeMemory,
  validateScoutSettings,
  writeScoutSettings,
} from '../lib/scoutMemories.js';
import { runDemoScoutTurn, buildDemoScoutSignals, markDemoProblemRevealed } from '../lib/demoScout.js';
import { privilegedDb } from '../lib/db.js';
import { normalizeScoutAttachments } from '../lib/scoutAttachments.js';
import { turnEvents } from '../lib/scoutReports.js';
import { compactThread, contextAfterRevision, messagesAfterSummary, shouldCompact } from '../lib/scoutCompaction.js';
import {
  SCOUT_CAPS,
  ScoutThreadError,
  cleanTitle,
  planTurnRevision,
  shapeMessage,
  shapeThread,
  titleFromMessage,
  generateScoutTitle,
} from '../lib/scoutThreads.js';

const router = express.Router();
/**
 * Demo payload clock (HANDOFF-2026-08-23 §6): one monotonic anchor per
 * process, minute-truncated. All demo CONTENT timestamps derive from it so
 * successive requests render identically (stable screenshots). Session
 * bookkeeping (pruning, expiry, unique ids) intentionally keeps the real
 * clock — see pruneDemoSessions / POST /session.
 */
let __demoClockAnchor = null;
let __demoClockAnchoredAt = 0;
const demoClock = () => {
  // Anchored per process, refreshed when stale: timestamps stay stable
  // across the burst of requests that render one session (stable
  // screenshots), but a long-lived process must not stamp a brand-new
  // reviewer action with a days-old time.
  const now = Date.now();
  if (__demoClockAnchor === null || now - __demoClockAnchoredAt > 5 * 60 * 1000) {
    __demoClockAnchor = Math.floor(now / 60000) * 60000;
    __demoClockAnchoredAt = now;
  }
  return __demoClockAnchor;
};

const demoSessions = new Map();
const demoTitleCandidates = new Map();
const demoPdfStore = new Map();
const DEMO_PDF_TTL_MS = 60 * 60 * 1000;
const DEMO_PDF_MAX_ENTRIES = 200;
const DEMO_BUDGET_WINDOW_MS = 10 * 60 * 1000;
const DEMO_GLOBAL_BUDGET_LIMITS = { ai: 90, compile: 100, tikz: 150 };
const demoGlobalBudgets = new Map();
const DEMO_SCOUT_SNAPSHOT_MAX_THREADS = 50;
const DEMO_SCOUT_SNAPSHOT_MAX_MESSAGES = 200;
const DEMO_SCOUT_SNAPSHOT_MAX_MEMORIES = 200;
const DEMO_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const DEMO_JWT_SECRET = process.env.JWT_SECRET || 'prose-local-demo-secret';
// ponytail: structuredClone is native (Node 17+); the old JSON round-trip
// cloned plain JSON fixtures — structuredClone covers the same data.
const clone = (value) => structuredClone(value);

const emptyDemoIntegrity = (state) => ({
  totals: {
    duplicateKeyGroups: 0,
    keySwapRevisions: 0,
    emptiedSolutions: 0,
    problemsWithoutHistory: 0,
    problems: state.problems?.current?.length || 0,
    revisions: Object.values(state.revisions?.byProblemId || {}).reduce(
      (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
      0
    ),
    organizations: 1,
  },
  duplicateKeys: [],
  keySwaps: [],
  emptiedSolutions: [],
  noHistory: [],
  cached: false,
  generatedAt: new Date(demoClock()).toISOString(),
});

const consumeDemoBudget = (state, kind, limit) => {
  const now = Date.now();
  if (!state.demoBudget || now - state.demoBudget.startedAt > DEMO_BUDGET_WINDOW_MS) {
    state.demoBudget = { startedAt: now, compile: 0, tikz: 0, ai: 0 };
  }
  const used = Number(state.demoBudget[kind]) || 0;
  if (used >= limit) return false;
  state.demoBudget[kind] = used + 1;
  return true;
};

const consumeDemoGlobalBudget = (ip, kind) => {
  const limit = DEMO_GLOBAL_BUDGET_LIMITS[kind];
  if (!limit) return true;
  const now = Date.now();
  if (demoGlobalBudgets.size > 5000) {
    for (const [key, entry] of demoGlobalBudgets.entries()) {
      if (now - entry.startedAt > DEMO_BUDGET_WINDOW_MS) demoGlobalBudgets.delete(key);
    }
  }
  const key = String(ip || 'unknown');
  let entry = demoGlobalBudgets.get(key);
  if (!entry || now - entry.startedAt > DEMO_BUDGET_WINDOW_MS) {
    entry = { startedAt: now, compile: 0, tikz: 0, ai: 0 };
    demoGlobalBudgets.set(key, entry);
  }
  const used = Number(entry[kind]) || 0;
  if (used >= limit) return false;
  entry[kind] = used + 1;
  return true;
};

const recordDemoAiAudit = (state, entry) => {
  if (!state.demoAiAudit || !Array.isArray(state.demoAiAudit.current)) {
    state.demoAiAudit = { current: [] };
  }
  state.demoAiAudit.current.unshift({
    id: `demo-ai-audit-${randomUUID()}`,
    createdAt: new Date(demoClock()).toISOString(),
    ...entry,
  });
  state.demoAiAudit.current = state.demoAiAudit.current.slice(0, 100);
};

const demoScoutSnapshot = (state) => ({
  threads: Array.isArray(state.scoutThreads?.current) ? state.scoutThreads.current : [],
  memories: Array.isArray(state.scoutMemories?.current) ? state.scoutMemories.current : [],
});

const cleanDemoScoutSnapshot = (raw) => {
  const source = raw && typeof raw === 'object' ? raw : {};
  const threads = Array.isArray(source.threads)
    ? source.threads
        .filter((thread) => thread && typeof thread === 'object' && typeof thread.id === 'string' && thread.id.trim())
        .slice(0, DEMO_SCOUT_SNAPSHOT_MAX_THREADS)
        .map((thread) => ({
          id: String(thread.id).slice(0, 120),
          title: typeof thread.title === 'string' ? thread.title.slice(0, 200) : 'New chat',
          kind: typeof thread.kind === 'string' ? thread.kind.slice(0, 24) : 'chat',
          pinnedAt: typeof thread.pinnedAt === 'string' ? thread.pinnedAt : null,
          archivedAt: typeof thread.archivedAt === 'string' ? thread.archivedAt : null,
          summary: typeof thread.summary === 'string' ? thread.summary.slice(0, 4000) : null,
          summaryThroughTurn: Number(thread.summaryThroughTurn) || 0,
          tokens: Number(thread.tokens) || 0,
          lastMessageAt: typeof thread.lastMessageAt === 'string' ? thread.lastMessageAt : null,
          messages: Array.isArray(thread.messages)
            ? thread.messages
                .filter((message) => message && typeof message === 'object')
                .slice(-DEMO_SCOUT_SNAPSHOT_MAX_MESSAGES)
                .map((message) => ({
                  id: typeof message.id === 'string' && message.id ? message.id.slice(0, 120) : `scout-message-${randomUUID()}`,
                  role: message.role === 'assistant' ? 'assistant' : 'user',
                  content: typeof message.content === 'string' ? message.content.slice(0, 20000) : '',
                  trace: message.trace && typeof message.trace === 'object' ? message.trace : {},
                  actions: message.actions && typeof message.actions === 'object' ? message.actions : {},
                  refusalCode: message.refusalCode || null,
                  createdAt: typeof message.createdAt === 'string' ? message.createdAt : new Date(demoClock()).toISOString(),
                }))
            : [],
        }))
    : [];
  const memories = Array.isArray(source.memories)
    ? source.memories
        .filter((memory) => memory && typeof memory === 'object' && typeof memory.id === 'string' && memory.id.trim())
        .slice(0, DEMO_SCOUT_SNAPSHOT_MAX_MEMORIES)
        .map((memory) => ({
          ...memory,
          id: String(memory.id).slice(0, 120),
          userId: DEMO_USER.id,
          organizationId: null,
          key: typeof memory.key === 'string' ? memory.key.slice(0, 120) : '',
          value: typeof memory.value === 'string' ? memory.value.slice(0, 2000) : '',
          kind: SCOUT_MEMORY_KINDS.includes(memory.kind) ? memory.kind : 'about',
        }))
    : [];
  return { threads, memories };
};

const applyDemoScoutSnapshot = (state, raw) => {
  const snapshot = cleanDemoScoutSnapshot(raw);
  if (!snapshot.threads.length && !snapshot.memories.length) return;
  const organizationId = state.organization.current?.id || DEMO_ORGANIZATION.id;
  const now = new Date(demoClock()).toISOString();
  state.scoutThreads = {
    current: snapshot.threads.map((thread) => ({
      ...thread,
      userId: DEMO_USER.id,
      organizationId,
      title: thread.title || 'New chat',
      lastMessageAt: thread.lastMessageAt || now,
    })),
    lastStamp: 0,
  };
  state.scoutMemories = {
    current: snapshot.memories.map((memory) => ({ ...memory, organizationId })),
  };
};

const DEMO_PERMISSION_CATALOG = ROLE_ACTIONS;

const DEMO_PAGE_KEYS = [
  'dashboard',
  'write',
  'inventory',
  'feedback',
  'exams',
  'discussions',
  'archive',
  'hallOfFame',
  'leaderboard',
  'admin',
];
const DEMO_PROTECTED_PERMISSIONS = PROTECTED_MANAGER_PERMISSIONS;

const ok = (data, config = {}, status = 200) => ({ data, status, headers: {}, config });
const fail = (status, data, config = {}) => {
  const error = new Error(data?.error || 'Demo request failed');
  error.response = { status, data };
  error.config = config;
  throw error;
};

const matchesRoute = (url, pattern) => {
  const re = new RegExp(`^${pattern.replace(/:[^/]+/g, '([^/]+)')}(?:\\?.*)?$`);
  const match = url.match(re);
  return match ? match.slice(1) : null;
};

const parseQS = (url) => {
  const qIdx = url.indexOf('?');
  if (qIdx === -1) return {};
  const params = {};
  new URLSearchParams(url.slice(qIdx + 1)).forEach((value, key) => {
    params[key] = value;
  });
  return params;
};

/* Demo Scout conversations live in the session state, like every other demo
   write. The app talks to the same /ai/scout/threads and /ai/scout/turns paths
   it uses in production, so the row is not fed a client-only fixture. `lastStamp`
   gives each turn a strictly increasing time even when several arrive in the
   same millisecond; recency must survive a burst. */
const demoScoutBox = (state) => {
  if (!state.scoutThreads || !Array.isArray(state.scoutThreads.current)) {
    state.scoutThreads = { current: [], lastStamp: 0 };
  }
  return state.scoutThreads;
};

const demoScoutStamp = (state) => {
  const box = demoScoutBox(state);
  const stamp = Math.max(Date.now(), Number(box.lastStamp) || 0) + 1;
  box.lastStamp = stamp;
  return new Date(stamp).toISOString();
};

const demoScoutThreads = (state) =>
  demoScoutBox(state).current.filter(
    (thread) =>
      thread.userId === DEMO_USER.id &&
      thread.organizationId === state.organization.current?.id
  );

const demoScoutThread = (state, threadId) =>
  demoScoutThreads(state).find((thread) => thread.id === String(threadId)) || null;

const demoScoutMessage = (role, content, createdAt, trace = null) => ({
  id: `scout-message-${randomUUID()}`,
  role,
  content,
  trace:
    trace && typeof trace === 'object'
      ? trace
      : role === 'assistant'
        ? { skill: 'chat' }
        : {},
  actions: {},
  refusalCode: null,
  createdAt,
});

/* Every message this demo session has stored, across the account's threads.
   Proposal decisions and ratings look a reply up here, the same way production
   scopes the read through the caller's own threads. */
const demoScoutMessages = (state) =>
  demoScoutThreads(state).flatMap((thread) =>
    (thread.messages || []).map((message) => ({ thread, message }))
  );

const demoScoutMemories = (state) => {
  if (!state.scoutMemories || !Array.isArray(state.scoutMemories.current)) {
    state.scoutMemories = { current: [] };
  }
  return state.scoutMemories;
};

const createDemoScoutThread = (state, { title = null, kind = 'chat' } = {}) => {
  const now = demoScoutStamp(state);
  const thread = {
    id: `scout-thread-${randomUUID()}`,
    userId: DEMO_USER.id,
    organizationId: state.organization.current.id,
    title: cleanTitle(title) || 'New chat',
    kind: typeof kind === 'string' && kind.trim() ? kind.trim().slice(0, 24) : 'chat',
    pinnedAt: null,
    archivedAt: null,
    summary: null,
    summaryThroughTurn: 0,
    tokens: 0,
    lastMessageAt: now,
    messages: [],
  };
  demoScoutBox(state).current.unshift(thread);
  return thread;
};

const demoScoutTime = (value) => {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
};

const roleForDemoUser = (user) => {
  if (user.id === DEMO_USER.id) return 'prose_manager';
  return user.role || (user.isAdmin ? 'admin' : 'contributor');
};

const demoMembershipFor = (user, organization = DEMO_ORGANIZATION) => {
  const roleId = roleForDemoUser(user);
  const role =
    (organization.settings?.rolePolicy || organization.rolePolicy || DEMO_ROLE_POLICY).roles.find(
      (item) => item.id === roleId
    ) || DEMO_ROLE_POLICY.roles[0];
  return {
    role: role.id,
    roleLabel: role.label,
    roleRank: role.rank,
    roleDefinition: role,
    status: user.status || 'approved',
    pageAccess: role.permissions?.pages || {},
    permissions: role.permissions?.actions || {},
    manualOverride: role.id === 'prose_manager',
    onboardingComplete: user.membership?.onboardingComplete ?? false,
    featureAccess: {
      ...(role.permissions?.pages || {}),
      tournamentSettings: role.id === 'prose_manager',
    },
  };
};

const serializeDemoUser = (user, organization = DEMO_ORGANIZATION) => {
  const membership = demoMembershipFor(user, organization);
  const effectivePageAccess = {
    ...membership.pageAccess,
    ...(user.pageAccess || {}),
  };
  // Scout is on by default for every account, so the demo can try the
  // assistant, its page and its settings immediately. The account switch still
  // works: a demo visitor can turn it off and the next session read says so.
  const scoutEnabled = user?.preferences?.scoutEnabled !== false;
  return {
    ...user,
    scoutEnabled,
    emailVerified: true,
    role: roleForDemoUser(user),
    status: user.status || 'approved',
    membership: {
      ...membership,
      pageAccess: effectivePageAccess,
      manualOverride: user.manualOverride ?? membership.manualOverride,
    },
    pageAccess: effectivePageAccess,
    manualOverride: user.manualOverride ?? (roleForDemoUser(user) === 'prose_manager'),
  };
};

const findProblem = (allProblems, locator) =>
  allProblems.find(
    (problem) =>
      problem.id === locator ||
      problem.displayId === locator ||
      (problem.displayIdAliases || []).includes(locator)
  );

const findProblemIndex = (list, locator) =>
  list.findIndex(
    (problem) =>
      problem.id === locator ||
      problem.displayId === locator ||
      (problem.displayIdAliases || []).includes(locator)
  );

// The demo's own review lives in `myFeedback`; seeded reviews live on the
// problem. Readers need one merged thread, keyed by id, so the detail page and
// the review desk see the same rows. Older fixtures carry only `reviewer`;
// project it onto the `user`/`userId` shape the live API returns so the detail
// page can recognize the viewer's own review instead of printing “Teammate”.
const normalizeDemoFeedback = (row) => {
  if (!row) return row;
  const reviewer = row.user || row.reviewer || null;
  if (!reviewer) return row;
  return { ...row, userId: row.userId || reviewer.id, user: reviewer };
};

const demoFeedbacksFor = (state, problem) => {
  if (!problem) return [];
  const rows = (problem.feedbacks || []).map(normalizeDemoFeedback);
  const seen = new Set(rows.map((row) => String(row.id)));
  for (const entry of state.myFeedback?.current || []) {
    const problemId = entry.problemId || entry.problem?.id;
    if (String(problemId) !== String(problem.id)) continue;
    if (seen.has(String(entry.id))) continue;
    rows.push(normalizeDemoFeedback(entry));
    seen.add(String(entry.id));
  }
  return rows;
};

const sanitizeDemoRatings = (raw) => {
  if (!raw || typeof raw !== 'object') return {};
  const scores = {};
  for (const key of ['creativity', 'difficulty', 'quality']) {
    const value = Number(raw[key]);
    if (Number.isFinite(value) && value >= 1 && value <= 10) scores[key] = Math.round(value);
  }
  return scores;
};

const hydrateExam = (exam, problems, users = DEMO_USERS) => {
  const allProblems = problems.active.concat(problems.archived);
  const problemIds = (exam.slots || exam.problems || [])
    .map((entry) => (typeof entry === 'string' ? entry : entry?.problemId || entry?.id))
    .filter(Boolean);
  const slots = exam.slots || problemIds.map((problemId) => ({ problemId }));
  const hydratedProblems = problemIds.map((id) => findProblem(allProblems, id)).filter(Boolean);
  const leadIds = Array.isArray(exam.leadIds)
    ? exam.leadIds.filter(Boolean)
    : exam.leadId
      ? [exam.leadId]
      : exam.lead?.id
        ? [exam.lead.id]
        : [];
  const leads = leadIds.map((id) => users.find((user) => user.id === id)).filter(Boolean);
  return {
    ...exam,
    id: exam.id,
    priority: exam.priority || 'None',
    targetDate: exam.targetDate || null,
    leadIds,
    leads,
    leadId: leadIds[0] || null,
    lead: leads[0] || null,
    slots,
    problems: hydratedProblems,
    author: exam.author || exam.createdBy || users.find((user) => user.id === exam.authorId) || DEMO_USER,
  };
};

const serializeDemoExam = (exam) => {
  if (!exam) return exam;
  const safe = {
    ...exam,
    problems: Array.isArray(exam.problems) ? exam.problems : [],
    slots: Array.isArray(exam.slots) ? exam.slots : [],
  };
  // The revision log is a demo-state detail; it travels through the history
  // route, never inside an exam payload.
  delete safe._revisions;
  // ── Bridge old demo shape → post-rename client shape ───────────────────
  // The exam builder (ExamDetail/ExamManager) reads `sections`,
  // `examProblemAssignments`, `lifecycle`, and `assignedCount`; the demo data
  // predates the test→exam migration and only carries `numSets`/
  // `questionsPerSet`/`slots`/`problems`/`status`. Emit BOTH shapes so the
  // builder renders correctly.
  if (!Array.isArray(safe.sections) || safe.sections.length === 0) {
    const slotCount = Math.max(1, safe.questionsPerSet || safe.problems.length || 10);
    safe.sections = [{ name: '', slotCount }];
  }

  const slotEntries =
    Array.isArray(exam.slots) && exam.slots.length
      ? exam.slots
      : (Array.isArray(exam.problems) ? exam.problems : []).map((p) =>
          typeof p === 'string' ? { problemId: p } : { problemId: p?.id }
        );

  safe.examProblemAssignments = slotEntries
    .map((entry, slotIndex) => {
      const problemId = typeof entry === 'string' ? entry : entry?.problemId || entry?.id;
      if (!problemId) return null;
      const problem =
        entry?.problem ||
        (Array.isArray(safe.problems)
          ? safe.problems.find((p) => p?.id === problemId || p?.displayId === problemId)
          : undefined);
      return {
        id: `demo-assign-${exam.id}-${slotIndex}`,
        problemId,
        sectionIndex: entry?.sectionIndex ?? 0,
        slotIndex: entry?.slotIndex ?? slotIndex,
        problem: problem || null,
        pinnedVersion: entry?.pinnedVersion ?? null,
        // The pinned snapshot is what the paper prints. Keep it on the
        // assignment so the builder and the manifest can show exactly what
        // is fixed into this slot, even after the bank problem moves on.
        pinnedContent: entry?.pinnedContent ?? null,
        // C v2: packet structure — pass through the hint/dependency fields so
        // the builder's packet controls work in demo mode.
        hintOrder: entry?.hintOrder ?? null,
        hintText: entry?.hintText ?? null,
        dependsOn: entry?.dependsOn ?? null,
        revealDelay: entry?.revealDelay ?? null,
      };
    })
    .filter(Boolean);

  safe.assignedCount = safe.assignedCount ?? safe.examProblemAssignments.length;

  const STATUS_TO_LIFECYCLE = {
    draft: 'Draft',
    review: 'Review',
    published: 'Published',
    archived: 'Archived',
  };
  safe.lifecycle =
    safe.lifecycle || STATUS_TO_LIFECYCLE[String(safe.status || 'draft').toLowerCase()] || 'Draft';

  safe.driftMap = safe.driftMap || {};
  // Demo mode has one authenticated viewer, so every sample paper is fully
  // manageable. New documents still start private, and the Share dialog writes
  // through the demo access route below so the choice survives the session.
  safe.access = normalizeExamAccess(safe.access);
  safe.viewerAccess = {
    role: 'author',
    visibility: safe.access.visibility,
    legacy: false,
    canView: true,
    canEdit: true,
    canComment: true,
    canManageAccess: true,
  };

  return safe;
};

const demoProblemSnapshot = (problem) => {
  if (!problem || typeof problem !== 'object') return problem;
  return {
    ...problem,
    topics: Array.isArray(problem.topics) ? [...problem.topics] : problem.topics,
    files: Array.isArray(problem.files) ? problem.files.map((file) => ({ ...file })) : problem.files,
  };
};

const demoExamSlotEntries = (exam) => {
  if (!exam) return [];
  if (Array.isArray(exam.slots) && exam.slots.length) return exam.slots;
  return (Array.isArray(exam.problems) ? exam.problems : []).map((problem) =>
    typeof problem === 'string' ? { problemId: problem } : { problemId: problem?.id }
  );
};

const demoExamProblemIds = (exam) =>
  demoExamSlotEntries(exam)
    .map((entry) => (typeof entry === 'string' ? entry : entry?.problemId || entry?.id))
    .filter(Boolean);

const demoLatestProblemVersion = (state, problem) => {
  if (!problem) return null;
  return ensureDemoRevisions(state, problem)[0]?.version || 1;
};

// A paper is a set of pinned problem snapshots, not a live view of the bank.
// The seed predates version pinning, so the first read freezes each slot at
// the content it currently carries. Later bank edits then surface as drift
// until the slot is deliberately re-pinned.
const prepareDemoExam = (exam, state) => {
  if (!exam) return exam;
  const pool = state.problems.current.concat(state.archived.current);
  const byProblemId = new Map(
    (Array.isArray(exam.problems) ? exam.problems : [])
      .filter((problem) => problem && typeof problem === 'object' && problem.id)
      .map((problem) => [problem.id, problem])
  );
  const slots = demoExamSlotEntries(exam).map((entry, index) => {
    const problemId = typeof entry === 'string' ? entry : entry?.problemId || entry?.id;
    const live = findProblem(pool, problemId);
    if (!live) return { ...entry, problemId, sectionIndex: entry?.sectionIndex ?? 0, slotIndex: entry?.slotIndex ?? index };
    const latestVersion = demoLatestProblemVersion(state, live);
    const stored = entry?.pinnedContent || entry?.problem || byProblemId.get(problemId) || live;
    let pinnedVersion = Number(entry?.pinnedVersion);
    if (!Number.isFinite(pinnedVersion) || pinnedVersion < 1) {
      pinnedVersion = latestVersion;
      // An exam seeded before pinning carries a snapshot from an earlier
      // edit. If its timestamp predates the bank, it is one version behind.
      if (
        stored?.updatedAt &&
        live.updatedAt &&
        stored.updatedAt !== live.updatedAt
      ) {
        pinnedVersion = Math.max(1, latestVersion - 1);
      }
    }
    return {
      ...entry,
      problemId: live.id,
      sectionIndex: entry?.sectionIndex ?? 0,
      slotIndex: entry?.slotIndex ?? index,
      pinnedVersion,
      pinnedContent: demoProblemSnapshot(stored),
      problem: live,
    };
  });
  const driftMap = {};
  for (const slot of slots) {
    if (!slot.problemId || !slot.pinnedContent) continue;
    const live = findProblem(pool, slot.problemId);
    if (!live) continue;
    const latestVersion = demoLatestProblemVersion(state, live);
    const contentMoved =
      slot.pinnedContent.updatedAt &&
      live.updatedAt &&
      slot.pinnedContent.updatedAt !== live.updatedAt;
    if (slot.pinnedVersion < latestVersion || contentMoved) {
      driftMap[slot.problemId] = {
        pinnedVersion: slot.pinnedVersion,
        latestVersion,
      };
    }
  }
  exam.slots = slots;
  exam.problems = slots.map((slot) => slot.pinnedContent).filter(Boolean);
  exam.driftMap = driftMap;
  return exam;
};

const demoPersonName = (person) =>
  `${person?.firstName || ''} ${person?.lastName || ''}`.trim() || 'Workspace member';

const demoDefaultScratchpad = () => ({
  content: `% PROSE Drafts\n% Private LaTeX drafts synced to your cloud account.\n% Write freely. Use "Turn into problem" when an idea is ready.\n\n\\section*{Problem Ideas}\n\nEvaluate the improper integral\n\\[\n  \\int_0^\\infty \\frac{\\ln(1+x^2)}{1+x^2} \\, dx\n\\]\nand justify each exchange of limits.\n\n\\vspace{1em}\n\\noindent\nLet $ABC$ be an acute triangle with circumcircle $\\Gamma$ and orthocenter $H$.\nThe tangent to $\\Gamma$ at $A$ intersects the line $BC$ at $P$.\nProve that the midpoint of $AH$ lies on the radical axis of the circumcircles of $\\triangle ABH$ and $\\triangle ACH$.\n`,
  files: [
    {
      id: 'draft-inradius',
      name: 'Inradius of AIB',
      tags: ['Geometry', 'To revisit'],
      content: `% Inradius of triangle AIB\nLet $I$ be the incenter of $\\triangle ABC$,\nand let the incircle touch $BC$ at $X$.\n\nFor $a=13$, $b=14$, $c=15$:\n\\[\n  \\Delta = \\sqrt{21 \\cdot 6 \\cdot 7 \\cdot 8} = 84.\n\\]\n\nThen $r = \\Delta/s = 4$ and $BX = s-b = 7$.\n\nIn $\\triangle AIB$,\n\\[\n  \\angle AIB = 90^\\circ + \\frac{C}{2}.\n\\]\n\nThe inradius of $\\triangle AIB$ still needs a clean formula.\n`,
      updatedAt: new Date(demoClock() - 2 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-frog',
      name: 'Frog jumps',
      tags: ['Combinatorics'],
      content: `% Frog jumps\nA frog starts at 0 and moves $+1$, $-1$, $+2$, or $-2$.\n\nHow many paths reach 12 in exactly 10 jumps?\n`,
      updatedAt: new Date(demoClock() - 26 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-bash',
      name: 'Bash this sum',
      tags: ['Algebra', 'Ideas'],
      content: `% Sum ideas\nEvaluate\n\\[\n  \\sum_{k=1}^{n} \\frac{k}{k^4 + k^2 + 1}.\n\\]\nwithout calculus.\n`,
      updatedAt: new Date(demoClock() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-ceva',
      name: 'Ceva in disguise',
      tags: ['Geometry', 'Ideas'],
      content: `% Ceva in disguise\nLet $D,E,F$ lie on $BC,CA,AB$ of $\\triangle ABC$.\nThe cevians $AD,BE,CF$ meet at $P$.\n\nSuppose $BD:DC = CE:EA = AF:FB = 2:1$.\nFind $[DEF]/[ABC]$ and the barycentric coordinates of $P$.\n\nThe ratio pattern should collapse to a single parameter.\n`,
      updatedAt: new Date(demoClock() - 7 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-lattice',
      name: 'Lattice points on a hyperbola',
      tags: ['Number Theory', 'To revisit'],
      content: `% Lattice points on a hyperbola\nHow many integer pairs $(x,y)$ satisfy\n\\[\n  xy - 2x - 2y = 2026?\n\\]\n\nTry completing the product before counting divisors.\nThe parity of the factors may remove half the candidates.\n`,
      updatedAt: new Date(demoClock() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-functional',
      name: 'Functional equation on the rationals',
      tags: ['Algebra', 'Proof'],
      content: `% Functional equation on the rationals\nFind every $f:\\mathbb Q\\to\\mathbb Q$ such that\n\\[\n  f(x+y)+f(x-y)=2f(x)+2f(y)\n\\]\nfor all rational $x,y$.\n\nCheck the constant and linear candidates first, then try to prove there is no wild solution on $\\mathbb Q$.\n`,
      updatedAt: new Date(demoClock() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-jokers',
      name: 'Two jokers in a deck',
      tags: ['Probability', 'Combinatorics'],
      content: `% Two jokers in a deck\nA standard deck has two indistinguishable jokers added.\nFive cards are dealt.\n\nWhat is the probability that the hand contains exactly one joker and no two cards share a rank?\n\nDecide whether to count the jokers as a rank of their own before choosing the denominator.\n`,
      updatedAt: new Date(demoClock() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'draft-seven-circles',
      name: 'Seven circles in a hexagon',
      tags: ['Geometry', 'Diagram'],
      content: `% Seven circles in a hexagon\nA regular hexagon of side $2$ contains one central circle and six congruent circles tucked into its corners, each tangent to two sides and the center circle.\n\nFind the radius of the small circles. A clean diagram will make the angle chase obvious.\n`,
      updatedAt: new Date(demoClock() - 12 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ],
  activeFileId: 'draft-inradius',
  updatedAt: null,
});

const demoScratchpadFor = (state, userId) => {
  const person = state.users.current.find((user) => user.id === userId);
  const prefs =
    person?.preferences && typeof person.preferences === 'object' ? person.preferences : {};
  if (prefs.scratchpad) return prefs.scratchpad;
  return userId === DEMO_USER.id ? demoDefaultScratchpad() : { content: '', files: [], activeFileId: '', updatedAt: null };
};

const demoSharedDraftFiles = (state) => {
  const shares = (state.draftShares?.current || []).filter(
    (share) => share.recipientId === DEMO_USER.id
  );
  return shares.flatMap((share) => {
    const owner = state.users.current.find((user) => user.id === share.ownerId);
    const file = demoScratchpadFor(state, share.ownerId).files.find(
      (entry) => String(entry.id) === String(share.draftId)
    );
    if (!owner || !file) return [];
    return [
      {
        ...file,
        ownerId: owner.id,
        canEdit: share.canEdit === true && !file.problem,
        sharedAt: share.createdAt,
        sharedBy: {
          id: owner.id,
          name: demoPersonName(owner),
          initials: owner.initials || null,
        },
      },
    ];
  });
};

const serializeConfig = (organization) => ({
  appName: 'PROSE',
  topics: organization.topics || DEMO_TOPICS,
  organization,
  problemIdPolicies: [
    'global_number',
    'initials_sequence',
    'topic_sequence',
    'author_name_sequence',
    'round_slot',
  ],
  examTypes: organization.answerTypes || [
    'Numerical Response',
    'Exact Expression',
    'Proof',
    'Multi-part Proof',
    'Estimation',
    'Multiple Choice',
    'Written Response',
    'Code',
    'Design / Diagram',
    'File / Link Submission',
    'Rubric-scored',
  ],
});

const demoProblemStatus = (problem) => {
  if (!problem) return 'Idea';
  if (
    problem.stage === 'Hall of Fame' ||
    problem.stage === 'Published' ||
    problem.archiveStatus === 'Hall of Fame' ||
    problem.archiveStatus === 'Officially used' ||
    problem.archiveStatus === 'Published' ||
    (problem.officialPlacements || []).length
  )
    return 'Hall of Fame';
  if (
    problem.stage === 'Archived' ||
    problem.archiveStatus === 'Archived' ||
    problem.archiveStatus === 'Retired'
  )
    return 'Archived';
  const feedbacks = problem.feedbacks || [];
  // “In review” is a real desk state even before anyone has filed feedback.
  // Once feedback exists, derive the status from its current review state.
  if (!feedbacks.length && (problem.stage === 'In review' || problem.stage === 'In Review')) {
    return 'In review';
  }
  const unresolved = feedbacks.some(
    (feedback) =>
      !feedback.isEndorsement &&
      !feedback.resolved &&
      !['resolved', 'fixed'].includes(String(feedback.resolutionStatus || '').toLowerCase())
  );
  const endorsements = Math.max(
    Number(problem.endorsements) || 0,
    feedbacks.filter((feedback) => feedback.isEndorsement).length
  );
  if (unresolved) return 'Needs Review';
  if (endorsements > 0) return 'Endorsed';
  if (feedbacks.some((feedback) => !feedback.isEndorsement)) return 'Resolved';
  return 'Idea';
};

// The inventory sends UI stage names (Draft, Ready, Needs a fix …), while the
// demo's internal status vocabulary uses Idea/Endorsed/Needs Review. Map the
// two so the new stage filters do not return an empty list.
const DEMO_STAGE_ALIASES = {
  Draft: 'Idea',
  'In review': 'In review',
  'Needs a fix': 'Needs Review',
  Fixed: 'Resolved',
  Ready: 'Endorsed',
  Published: 'Hall of Fame',
};
const wantedDemoStage = (stage) => DEMO_STAGE_ALIASES[stage] || stage;

// A list row carries only what a list renders. The demo mirrors the real
// GET /problems and /problems/my minimization so the sandbox does not hand
// back answer keys, solutions, author notes or full review threads.
const demoProblemListRow = (problem) => {
  if (!problem) return problem;
  const row = { ...problem };
  delete row.solution;
  delete row.answer;
  delete row.notes;
  delete row.sourceNotes;
  row.feedbacks = (problem.feedbacks || []).map((feedback) => ({
    id: feedback.id,
    problemId: feedback.problemId,
    isEndorsement: feedback.isEndorsement,
    resolved: feedback.resolved,
  }));
  row._displayStatus = demoProblemStatus(problem);
  row._isAuthor = problem.authorId === DEMO_USER.id;
  row._userId = DEMO_USER.id;
  row._reviewedByMe = (problem.feedbacks || []).some(
    (feedback) => feedback.userId === DEMO_USER.id || feedback.user?.id === DEMO_USER.id
  );
  return row;
};

const isProblemOnPublishedExam = (state, problem) => {
  if (!state?.exams?.current || !problem) return false;
  return state.exams.current.some((exam) => {
    const isExamPublished =
      exam.status === 'published' ||
      exam.lifecycle === 'Published' ||
      Boolean(exam.publishedAt);
    if (!isExamPublished) return false;
    const problemIds = (exam.slots || exam.problems || exam.examProblemAssignments || []).map(
      (entry) => (typeof entry === 'string' ? entry : entry?.problemId || entry?.id)
    ).filter(Boolean);
    return problemIds.includes(problem.id) || problemIds.includes(problem.displayId);
  });
};

const isActiveWorkProblem = (problem, state = null) => {
  if (!problem) return false;
  const status = demoProblemStatus(problem);
  if (['Archived', 'Hall of Fame', 'Published'].includes(status)) return false;
  if (['Archived', 'Hall of Fame', 'Published'].includes(problem.stage)) return false;
  const archiveStatus = String(problem.archiveStatus || 'Active').toLowerCase();
  if (archiveStatus !== 'active') return false;
  if (problem.publishedAt || problem.isPublished) return false;
  if (Array.isArray(problem.officialPlacements) && problem.officialPlacements.length > 0) return false;
  if (state && isProblemOnPublishedExam(state, problem)) return false;
  return true;
};

const applyProblemFilters = (state, qs) => {
  const all = qs.stage === 'Archived' ? [...state.archived.current] : [...state.problems.current];
  let pool = all;

  if (qs.author) pool = pool.filter((problem) => problem.authorId === qs.author);
  if (qs.topic) pool = pool.filter((problem) => (problem.topics || []).includes(qs.topic));
  if (qs.difficulty)
    pool = pool.filter(
      (problem) => String(problem.difficulty ?? problem.quality) === String(qs.difficulty)
    );
  if (qs.reviewable === 'true')
    pool = pool.filter((problem) => problem.authorId !== DEMO_USER.id && isActiveWorkProblem(problem));
  if (qs.search) {
    const query = String(qs.search).trim().toLowerCase();
    const needleBare = query.replace(/[-#\s]/g, '');
    const tokens = query.split(/\s+/).filter(Boolean);
    pool = pool.filter((problem) => {
      const id = (problem.displayId || '').toLowerCase();
      const idBare = id.replace(/[-#\s]/g, '');
      if (id === query || (needleBare && idBare === needleBare) || id.includes(query) || (needleBare && idBare.includes(needleBare))) return true;
      const author = demoAuthorName(problem).toLowerCase();
      const latex = (problem.latex || '').toLowerCase();
      const cleanLatex = latex.replace(/[$[{}\]\\]/g, ' ').replace(/\s+/g, ' ');
      const topics = (problem.topics || []).join(' ').toLowerCase();
      const corpus = `${id} ${idBare} ${author} ${latex} ${cleanLatex} ${topics}`;
      if (corpus.includes(query)) return true;
      if (tokens.length > 1 && tokens.every((t) => corpus.includes(t))) return true;
      return false;
    });
  }
  if (qs.stage && !['all', 'Archived'].includes(qs.stage)) {
    const wanted = wantedDemoStage(qs.stage);
    pool = pool.filter((problem) => demoProblemStatus(problem) === wanted);
  }

  return pool;
};

const applyFeedbackFilters = (state, qs) => {
  let pool = state.problems.current.filter(
    (problem) => problem.authorId !== DEMO_USER.id && isActiveWorkProblem(problem, state)
  );
  if (qs.exclude) {
    const excludedIds = String(qs.exclude)
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    pool = pool.filter(
      (problem) => !excludedIds.includes(problem.id) && !excludedIds.includes(problem.displayId)
    );
  }
  if (qs.topic) pool = pool.filter((problem) => (problem.topics || []).includes(qs.topic));
  // Review preferences (include/exclude tags + difficulty range) share the
  // real route's matcher so the sandbox filters exactly like production.
  if (qs.topics || qs.excludeTopics || qs.diffMin || qs.diffMax) {
    const preferences = parseReviewPreferences(qs);
    pool = pool.filter((problem) => matchesReviewPreferences(problem, preferences));
  }
  if (qs.stage && qs.stage !== 'all') {
    const wanted = wantedDemoStage(qs.stage);
    pool = pool.filter((problem) => demoProblemStatus(problem) === wanted);
  }
  if (qs.difficulty)
    pool = pool.filter(
      (problem) => String(problem.difficulty ?? problem.quality) === String(qs.difficulty)
    );
  if (qs.search) {
    const query = qs.search.toLowerCase();
    pool = pool.filter(
      (problem) =>
        (problem.id || '').toLowerCase().includes(query) ||
        (problem.displayId || '').toLowerCase().includes(query) ||
        (problem.latex || '').toLowerCase().includes(query)
    );
  }
  return pool.map(demoProblemListRow);
};

const buildUserProfile = (state, userId) => {
  const user = state.users.current.find((entry) => entry.id === userId);
  if (!user) return null;
  const allProblems = state.problems.current.concat(state.archived.current);
  const problems = allProblems.filter((problem) => problem.authorId === userId);
  const feedbacks = allProblems.flatMap((problem) =>
    (problem.feedbacks || [])
      .filter((feedback) => feedback.userId === userId || feedback.user?.id === userId)
      .map((feedback) => ({
        ...feedback,
        problemId: problem.id,
        problem: {
          ...problem,
          feedbacks: problem.feedbacks || [],
          endorsements:
            problem.endorsements ||
            (problem.feedbacks || []).filter((f) => f.isEndorsement).length,
          difficulty: problem.difficulty ?? problem.quality ?? 5,
        },
      }))
  );
  return {
    ...user,
    problems,
    feedbacks,
  };
};

const buildUserStats = (state, userId) => {
  const rows = buildDemoLeaderboard(state);
  const entry = rows.find((row) => row.userId === userId);
  if (!entry) return null;
  return {
    userId,
    badges: entry.badges,
    score: entry.score,
    totalProblems: entry.totalProblems,
    reviewsGiven: entry.reviewsGiven,
    rank: rows.findIndex((row) => row.userId === userId) + 1,
    total: rows.length,
    managementPolicy: demoManagementPolicy(state),
  };
};

const demoUserById = (state, userId) => state.users.current.find((user) => user.id === userId) || null;

const DEMO_DISCUSSION_REACTIONS = ['Agree', 'Check', 'Useful', 'Flag', '👍', '❤️', '✅', '❓', '🚩', '💡', '🔥'];

// Seeded posts carry mention labels (`I-0007`, an exam name), not mentions
// rows. Resolve them against live demo state so the client links to the
// canonical row instead of re-parsing the label itself.
const demoResolveMentions = (state, post) => {
  const tokens = new Set((post.mentionTokens || []).map((token) => String(token || '').trim()).filter(Boolean));
  (post.comments || []).forEach((comment) => {
    String(comment.body || '').replace(/@\[([^\]]+)\]/g, (_, token) => {
      const clean = String(token || '').trim();
      if (clean) tokens.add(clean);
      return '';
    });
  });
  return [...tokens].map((token) => {
    const problem = state.problems.current
      .concat(state.archived.current)
      .find(
        (entry) =>
          entry.id === token ||
          entry.displayId === token ||
          (entry.displayIdAliases || []).includes(token)
      );
    if (problem) {
      return {
        id: `${post.id}-${token}`,
        token,
        label: problem.displayId || problem.id,
        kind: 'problem',
        problem: { id: problem.id, displayId: problem.displayId || problem.id },
      };
    }
    const exam = state.exams.current.find(
      (entry) => entry.name === token || `${entry.competition} — ${entry.name}` === token
    );
    if (exam) {
      return {
        id: `${post.id}-${token}`,
        token,
        label: exam.name || token,
        kind: 'exam',
        test: { id: exam.id, name: exam.name || token, competition: exam.competition || '' },
      };
    }
    return { id: `${post.id}-${token}`, token, label: token, kind: 'unresolved' };
  });
};

const serializeDemoDiscussionPost = (state, post) => {
  const board = state.discussions.boards.find((entry) => entry.id === post.boardId) || null;
  const comments = (post.comments || []).map((comment) => ({
    ...comment,
    postId: post.id,
    parentId: comment.parentId || null,
    author: comment.isDeleted ? null : demoUserById(state, comment.authorId),
    body: comment.isDeleted ? '[deleted by author]' : comment.body,
    votes: {
      score: (comment.votes || []).reduce((sum, vote) => sum + vote.value, 0),
      mine: (comment.votes || []).find((vote) => vote.userId === DEMO_USER.id)?.value || 0,
      up: (comment.votes || []).filter((vote) => vote.value > 0).length,
      down: (comment.votes || []).filter((vote) => vote.value < 0).length,
    },
    reactions: DEMO_DISCUSSION_REACTIONS.map((reaction) => {
      const entries = (comment.reactions || []).filter((entry) => entry.reaction === reaction);
      return {
        reaction,
        count: entries.length,
        mine: entries.some((entry) => entry.userId === DEMO_USER.id),
        userIds: entries.map((entry) => entry.userId),
      };
    }),
  }));
  return {
    ...post,
    board,
    author: post.isDeleted ? null : demoUserById(state, post.authorId),
    title: post.isDeleted ? '[deleted by author]' : post.title,
    body: post.isDeleted ? '[deleted by author]' : post.body,
    comments,
    commentCount: comments.length,
    mentions: demoResolveMentions(state, post),
    votes: {
      score: (post.votes || []).reduce((sum, vote) => sum + vote.value, 0),
      mine: (post.votes || []).find((vote) => vote.userId === DEMO_USER.id)?.value || 0,
      up: (post.votes || []).filter((vote) => vote.value > 0).length,
      down: (post.votes || []).filter((vote) => vote.value < 0).length,
    },
    reactions: DEMO_DISCUSSION_REACTIONS.map((reaction) => {
      const entries = (post.reactions || []).filter((entry) => entry.reaction === reaction);
      return {
        reaction,
        count: entries.length,
        mine: entries.some((entry) => entry.userId === DEMO_USER.id),
        userIds: entries.map((entry) => entry.userId),
      };
    }),
  };
};

const serializeDemoConversation = (state, conversation) => ({
  ...conversation,
  members: (conversation.memberIds || [])
    .map((id) => demoUserById(state, id))
    .filter(Boolean)
    .map((user) => ({
      id: user.id,
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
      initials: user.initials,
    })),
  messages: (conversation.messages || []).map((message) => ({
    ...message,
    body: message.isDeleted ? '[deleted by author]' : message.body,
    sender: message.isDeleted ? null : demoUserById(state, message.senderId),
  })),
  unread: (conversation.messages || []).filter((message) => message.senderId !== DEMO_USER.id).length,
});

const sortDemoDiscussionPosts = (posts, sort) => {
  if (sort === 'new') return posts.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (sort === 'top')
    return posts.sort(
      (a, b) => b.votes.score - a.votes.score || String(b.createdAt).localeCompare(String(a.createdAt))
    );
  if (sort === 'hot')
    return posts.sort((a, b) => b.votes.score * 2 + b.commentCount - (a.votes.score * 2 + a.commentCount));
  return posts.sort((a, b) =>
    String(b.lastActivityAt || b.createdAt).localeCompare(String(a.lastActivityAt || a.createdAt))
  );
};

const nextProblemId = (problems) => `I-${String(problems.length + 1).padStart(4, '0')}`;

const demoSlugPart = (value, fallback) => {
  const cleaned = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
  return cleaned || fallback;
};

const demoTopicCode = (topic) => {
  const value = String(topic || '').trim();
  if (!value) return 'GEN';
  const known = {
    Writing: 'WRT',
    Design: 'DSN',
    Engineering: 'ENG',
    Strategy: 'STR',
    Operations: 'OPS',
    Research: 'RES',
    Puzzle: 'PUZ',
  };
  if (known[value]) return known[value];
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length > 1)
    return words
      .map((word) => word[0])
      .join('')
      .slice(0, 4)
      .toUpperCase();
  return demoSlugPart(value, 'GEN').slice(0, 4);
};

const demoEffectivePolicy = (organization) => {
  const policy = organization.problemIdPolicy || 'global_number';
  return policy === 'round_slot' ? 'global_number' : policy;
};

const demoDisplayPrefix = (organization, problem) => {
  const policy = demoEffectivePolicy(organization);
  if (policy === 'initials_sequence')
    return demoSlugPart(problem.author?.initials, organization.problemIdPrefix || 'I');
  if (policy === 'topic_sequence') return demoTopicCode(problem.topics?.[0]);
  if (policy === 'author_name_sequence')
    return demoSlugPart(problem.author?.lastName, problem.author?.initials || 'AUTHOR').slice(0, 12);
  return demoSlugPart(organization.problemIdPrefix, 'I');
};

const demoFormatDisplayId = (prefix, sequence, organization) => {
  const width = demoEffectivePolicy(organization) === 'topic_sequence' ? 3 : 4;
  return `${prefix}-${String(sequence).padStart(width, '0')}`;
};

const demoGenerateDisplayId = (state, problem) => {
  const organization = state.organization.current;
  const prefix = demoDisplayPrefix(organization, problem);
  const allProblems = state.problems.current.concat(state.archived.current);
  const max = allProblems.reduce((current, existing) => {
    const match = String(existing.displayId || '').match(
      new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-?(\\d+)$`, 'i')
    );
    const value = match ? Number(match[1]) : null;
    return value && value > current ? value : current;
  }, 0);
  return demoFormatDisplayId(prefix, max + 1, organization);
};

const regenerateDemoProblemIds = (state) => {
  const organization = state.organization.current;
  const allProblems = state.problems.current
    .concat(state.archived.current)
    .sort(
      (a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || '')) ||
        String(a.id).localeCompare(String(b.id))
    );
  const counters = {};
  const planned = new Map();
  allProblems.forEach((problem) => {
    const prefix = demoDisplayPrefix(organization, problem);
    counters[prefix] = (counters[prefix] || 0) + 1;
    planned.set(problem.id, demoFormatDisplayId(prefix, counters[prefix], organization));
  });
  const finalOwners = new Map([...planned.entries()].map(([id, display]) => [display, id]));
  let changed = 0;

  const apply = (problem) => {
    const nextDisplayId = planned.get(problem.id) || problem.displayId || problem.id;
    if (problem.displayId !== nextDisplayId) changed += 1;
    const aliases = new Set(problem.displayIdAliases || []);
    if (problem.displayId && problem.displayId !== nextDisplayId) aliases.add(problem.displayId);
    aliases.delete(nextDisplayId);
    [...aliases].forEach((alias) => {
      const finalOwner = finalOwners.get(alias);
      if (finalOwner && finalOwner !== problem.id) aliases.delete(alias);
    });
    return { ...problem, displayId: nextDisplayId, displayIdAliases: [...aliases] };
  };

  state.problems.current = state.problems.current.map(apply);
  state.archived.current = state.archived.current.map(apply);
  const allUpdated = state.problems.current.concat(state.archived.current);
  state.hall.current = state.hall.current.map((placement) => {
    const problem = allUpdated.find((entry) => entry.id === placement.problemId);
    return problem ? { ...placement, problem } : placement;
  });
  state.exams.current = state.exams.current.map((exam) =>
    hydrateExam(exam, { active: state.problems.current, archived: state.archived.current })
  );
  return { changed, total: allProblems.length };
};

const demoAuthorName = (problem) => {
  const author = problem?.author;
  if (!author) return 'Unknown';
  return [author.firstName, author.lastName].filter(Boolean).join(' ').trim() || author.initials || 'Unknown';
};

const demoCandidateCard = (problem, similarity = null) => ({
  id: problem.id,
  displayId: problem.displayId || problem.id,
  latex: (problem.latex || '').slice(0, 400),
  topics: problem.topics || [],
  difficulty: problem.difficulty ?? problem.quality,
  quality: problem.difficulty ?? problem.quality,
  stage: problem.stage,
  solveCount: problem.solveCount || 0,
  endorsements: problem.endorsements || 0,
  author: demoAuthorName(problem),
  reuseCount: (problem.officialPlacements || []).length,
  similarity,
});

// Mirror the real /stats/cockpit shape (server/src/routes/stats.js) so the
// Director Cockpit renders populated in demo mode instead of the empty `[]`
// the proxy's fallback returned.
const demoProblemElo = (problem) => {
  if (Number.isFinite(Number(problem.eloRating))) return Math.round(Number(problem.eloRating));
  return demoEloForDifficulty(problem.difficulty ?? problem.quality) ?? 1500;
};

const buildDemoCockpit = (state, config = {}) => {
  const currentUserId = config?.user?.id || DEMO_USER.id;
  const problems = state.problems.current.concat(state.archived.current);
  let written = 0;
  let inReview = 0;
  let endorsed = 0;
  let idea = 0;
  let archived = 0;
  const monthBuckets = new Map();
  const bucketFor = (date) => {
    const d = new Date(date);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const touchBucket = (key) => {
    if (!monthBuckets.has(key)) monthBuckets.set(key, { written: 0, inReview: 0, endorsed: 0 });
    return monthBuckets.get(key);
  };

  for (const problem of problems) {
    const status = demoProblemStatus(problem);
    if (status === 'Archived') {
      archived += 1;
      continue;
    }
    written += 1;
    const bucket = touchBucket(bucketFor(problem.createdAt));
    bucket.written += 1;
    if (status === 'Endorsed' || status === 'Hall of Fame') {
      endorsed += 1;
      bucket.endorsed += 1;
    } else if (status === 'Needs Review') {
      inReview += 1;
      bucket.inReview += 1;
    } else {
      idea += 1;
    }
  }

  const exams = state.exams.current;
  const examsAssembling = exams.filter((e) => !e.isLocked && e.status !== 'published').length;
  const testsolveInvites = (state.testsolveInvites?.current || [])
    .filter((invite) => invite.userId === currentUserId)
    .map((invite) => {
      const exam = exams.find((entry) => entry.id === invite.examId);
      const submitted = [...(state.testsolveSessions?.values() || [])].some(
        (session) =>
          session.examId === invite.examId &&
          session.userId === currentUserId &&
          Boolean(session.submittedAt)
      );
      return exam && exam.isLocked && exam.testsolveStatus === 'active' && !submitted
        ? {
            id: invite.id,
            examId: exam.id,
            examName: exam.name,
            timeLimit: exam.timeLimit || 60,
            password: exam.testsolvePassword || '',
            createdAt: invite.createdAt,
          }
        : null;
    })
    .filter(Boolean);

  const months = Array.from(monthBuckets.keys()).sort();
  const nowKey = bucketFor(new Date(demoClock()));
  if (months.length === 0) months.push(nowKey);
  if (!months.includes(nowKey)) {
    months.push(nowKey);
    months.sort();
  }
  const timeline = months.map((key) => ({
    month: key,
    now: key === nowKey,
    written: monthBuckets.get(key)?.written || 0,
    inReview: monthBuckets.get(key)?.inReview || 0,
    endorsed: monthBuckets.get(key)?.endorsed || 0,
  }));

  const writerMap = new Map();
  for (const problem of problems) {
    const status = demoProblemStatus(problem);
    if (status === 'Archived' || !problem.authorId) continue;
    if (!writerMap.has(problem.authorId)) {
      // S: names + commemorative badge for the demo writer board (matches the
      // live /stats/cockpit payload).
      const demoUser = demoUserById(state, problem.authorId);
      writerMap.set(problem.authorId, {
        wrote: 0,
        reviewed: 0,
        endorsed: 0,
        name: demoUser
          ? [demoUser.firstName, demoUser.lastName].filter(Boolean).join(' ').trim() || 'Anonymous'
          : 'Anonymous',
        badge: demoUser?.badge || null,
        badgeColor: demoUser?.badgeColor || null,
      });
    }
    const entry = writerMap.get(problem.authorId);
    entry.wrote += 1;
    if (status === 'Endorsed' || status === 'Hall of Fame') entry.endorsed += 1;
    entry.reviewed += (problem.feedbacks || []).length;
  }

  // Cockpit v2 attention queue — mirrors routes/stats.js.
  const attention = {
    awaitingReview: inReview,
    pendingMembers: 1,
    assembling: exams
      .filter((e) => !e.isLocked && e.status !== 'published')
      .slice(0, 3)
      .map((e) => ({
        id: e.id,
        name: e.name,
        filled: (e.examProblemAssignments || e.problems || []).length,
        total: (e.sections || []).reduce((n, s) => n + (Number(s?.slotCount) || 0), 0),
      })),
  };

  const demoAttempts = state.reviewAttempts?.current || [];
  const reviewedAttemptProblemIds = new Set(
    demoAttempts.map((a) => a.problemId || a.displayId)
  );

  const hasAnyReview = (p) =>
    (p.feedbacks || []).length > 0 ||
    (Array.isArray(p.endorsements) ? p.endorsements.length > 0 : (p.endorsements || 0) > 0) ||
    reviewedAttemptProblemIds.has(p.id) ||
    reviewedAttemptProblemIds.has(p.displayId);

  const reviewQueue = problems
    .filter(
      (p) =>
        p.authorId !== currentUserId &&
        !hasAnyReview(p) &&
        demoProblemStatus(p) !== 'Endorsed' &&
        demoProblemStatus(p) !== 'Resolved' &&
        demoProblemStatus(p) !== 'Archived' &&
        demoProblemStatus(p) !== 'Hall of Fame' &&
        (demoProblemStatus(p) === 'Needs Review' || (p.stage || '').toLowerCase().includes('review'))
    )
    .slice(0, 6)
    .map((p) => {
      const demoUser = demoUserById(state, p.authorId);
      return {
        id: p.id,
        displayId: p.displayId || `#${p.id.slice(0, 6)}`,
        latex: p.latex || p.content || '',
        authorName: demoUser ? `${demoUser.firstName} ${demoUser.lastName}`.trim() : 'Alice Chen',
        authorId: p.authorId,
        topics: p.topics || ['Algebra'],
        difficulty: p.difficulty ?? p.quality ?? 6,
        quality: p.difficulty ?? p.quality ?? 6,
        eloRating: demoProblemElo(p),
        endorsements: Array.isArray(p.endorsements) ? p.endorsements.length : (p.endorsements || 0),
        feedbacksCount: (p.feedbacks || []).length,
        createdAt: p.createdAt || new Date(demoClock()).toISOString(),
      };
    });

  const myProblems = problems
    .slice(0, 4)
    .map((p) => {
      const status = demoProblemStatus(p);
      const fbs = p.feedbacks || [];
      const unresolvedFbs = fbs.filter((fb) => !fb.isEndorsement && !fb.resolved);
      const unresolvedCount = unresolvedFbs.length;
      const lastUnresolved = unresolvedFbs[unresolvedFbs.length - 1];
      const lastFeedback = lastUnresolved?.feedback || lastUnresolved?.comment || null;
      const lastFeedbackUser = lastUnresolved?.user;
      const lastFeedbackAuthor = lastFeedbackUser
        ? `${lastFeedbackUser.firstName} ${lastFeedbackUser.lastName}`.trim() || 'Marcus Vance'
        : (lastFeedback ? 'Marcus Vance' : null);
      return {
        id: p.id,
        displayId: p.displayId || `#${p.id.slice(0, 6)}`,
        latex: p.latex || p.content || '',
        status,
        topics: p.topics || ['Geometry'],
        difficulty: p.difficulty ?? p.quality ?? 5,
        quality: p.difficulty ?? p.quality ?? 5,
        eloRating: demoProblemElo(p),
        feedbacksCount: fbs.length,
        unresolvedCount,
        lastFeedback,
        lastFeedbackAuthor,
        lastFeedbackAt: (lastUnresolved?.createdAt) || p.updatedAt || p.createdAt || new Date(demoClock()).toISOString(),
        createdAt: p.createdAt || new Date(demoClock()).toISOString(),
      };
    });

  const needsReview = myProblems.filter((p) => p.status === 'Needs Review' || p.unresolvedCount > 0);

  const demoProblemLabel = (problemId) => {
    const match = DEMO_PROBLEMS.find((p) => p.id === problemId);
    return match?.displayId || problemId;
  };

  // Activity feed rows must carry a `description`: Cockpit.jsx renders
  // act.description || act.message || 'Workspace update', so rows without one
  // collapse into identical "Workspace update" placeholders. Events mirror the
  // seed records (authors, feedback state, exam versions) and stay on the
  // demo clock so successive renders are identical.
  const recentActivity = [
    {
      id: 'act-1',
      type: 'endorsement',
      problemId: 'I-0001',
      displayId: demoProblemLabel('I-0001'),
      userName: 'Ben Okafor',
      description: `Ben Okafor endorsed ${demoProblemLabel('I-0001')} after checking the recurrence by hand`,
      createdAt: new Date(demoClock() - 12 * 60 * 1000).toISOString(),
    },
    {
      id: 'act-2',
      type: 'submission',
      problemId: 'I-0003',
      displayId: demoProblemLabel('I-0003'),
      userName: 'Chloe Park',
      description: `Chloe Park submitted ${demoProblemLabel('I-0003')} (committee count) for review`,
      createdAt: new Date(demoClock() - 35 * 60 * 1000).toISOString(),
    },
    {
      id: 'act-3',
      type: 'revision_requested',
      problemId: 'I-0004',
      displayId: demoProblemLabel('I-0004'),
      userName: 'David Reyes',
      description: `David Reyes requested revisions on ${demoProblemLabel('I-0004')} over the congruence note`,
      createdAt: new Date(demoClock() - 70 * 60 * 1000).toISOString(),
    },
    {
      id: 'act-4',
      type: 'latex_edit',
      problemId: 'I-0010',
      displayId: demoProblemLabel('I-0010'),
      userName: 'Gabriel Stone',
      description: `Gabriel Stone edited LaTeX on ${demoProblemLabel('I-0010')} to require an exact-form answer`,
      createdAt: new Date(demoClock() - 150 * 60 * 1000).toISOString(),
    },
    {
      id: 'act-5',
      type: 'discussion_resolved',
      problemId: 'I-0010',
      displayId: demoProblemLabel('I-0010'),
      userName: 'Jordan Lee',
      description: `Jordan Lee resolved the ${demoProblemLabel('I-0010')} wording thread in PROSE/items`,
      createdAt: new Date(demoClock() - 155 * 60 * 1000).toISOString(),
    },
    {
      id: 'act-6',
      type: 'exam_updated',
      problemId: null,
      displayId: null,
      userName: 'Alice Chen',
      description: 'Alice Chen locked version 2 of Demo 2026 — Review Run',
      createdAt: new Date(demoClock() - 320 * 60 * 1000).toISOString(),
    },
  ];

  const demoExam = exams[0] || null;
  const history = [
    {
      id: 'you-1',
      type: 'feedback',
      problemId: 'I-0001',
      displayId: demoProblemLabel('I-0001'),
      description: `You reviewed ${demoProblemLabel('I-0001')}`,
      createdAt: new Date(demoClock() - 45 * 60 * 1000).toISOString(),
    },
    demoExam
      ? {
          id: 'you-2',
          type: 'testsolve',
          examId: demoExam.id,
          description: `You testsolved “${typeof demoExam.name === 'string' ? demoExam.name : 'Demo 2026 — Review Run'}”`,
          createdAt: new Date(demoClock() - 3 * 60 * 60 * 1000).toISOString(),
        }
      : null,
    {
      id: 'you-3',
      type: 'revision',
      problemId: 'I-0003',
      displayId: demoProblemLabel('I-0003'),
      description: `You edited ${demoProblemLabel('I-0003')}`,
      createdAt: new Date(demoClock() - 26 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 'you-4',
      type: 'endorsement',
      problemId: 'I-0010',
      displayId: demoProblemLabel('I-0010'),
      description: `You endorsed ${demoProblemLabel('I-0010')}`,
      createdAt: new Date(demoClock() - 50 * 60 * 60 * 1000).toISOString(),
    },
  ].filter(Boolean);

  return {
    syncedAt: new Date(demoClock()).toISOString(),
    strip: {
      written,
      inReview,
      endorsed,
      idea,
      archived,
      examsAssembling,
      totalExams: exams.length,
    },
    attention,
    testsolveInvites,
    needsReview,
    reviewQueue,
    myProblems,
    recentActivity,
    history,
    timeline,
    currentUserElo: {
      solverElo: DEMO_USER.solverElo ?? 1491,
      authorElo: DEMO_USER.authorElo ?? 1534,
      combinedElo: Math.round(((DEMO_USER.solverElo ?? 1491) + (DEMO_USER.authorElo ?? 1534)) / 2),
    },
    writers: Array.from(writerMap.entries())
      .map(([authorId, counts]) => ({ authorId, ...counts }))
      .sort((a, b) => b.wrote - a.wrote)
      .slice(0, 20),
  };
};

const handleGet = async (url, state, config) => {
  const qs = { ...parseQS(url), ...(config.params || {}) };
  const urlBase = url.split('?')[0];

  // The public demo is not a platform-operator surface. Owner routes return
  // demo-safe demo data only when explicitly allowed by the test harness; the
  // public proxy never exposes them.
  if (urlBase.startsWith('/prose-owner')) {
    return fail(403, { error: 'The owner control panel is not available in the public demo.' }, config);
  }

  const demoUser = state.users.current.find((entry) => entry.id === DEMO_USER.id) || DEMO_USER;

  if (urlBase === '/ai/scout/health') {
    return ok(
      { success: true, waiting: 0, running: 0, retryAfterMs: 0 },
      config
    );
  }

  if (urlBase === '/ai/scout/memories') {
    return ok(
      {
        success: true,
        memories: demoScoutMemories(state).current.map(shapeMemory),
        settings: readScoutSettings(demoUser?.preferences),
        instructionsMax: INSTRUCTIONS_MAX,
      },
      config
    );
  }

  if (urlBase === '/ai/scout/signals') {
    return ok({ success: true, ...buildDemoScoutSignals(state, { userId: DEMO_USER.id }) }, config);
  }

  if (urlBase === '/ai/scout/threads') {
    const limit = Math.min(Math.max(Number(qs.limit) || SCOUT_CAPS.threads, 1), 50);
    const rows = demoScoutThreads(state)
      .slice()
      .sort(
        (a, b) =>
          (b.pinnedAt ? 1 : 0) - (a.pinnedAt ? 1 : 0) ||
          demoScoutTime(b.lastMessageAt) - demoScoutTime(a.lastMessageAt) ||
          String(b.id).localeCompare(String(a.id))
      )
      .slice(0, limit);
    // Name a new chat with the model on the first list read after its first
    // turn; fall back to the opening text when the naming call fails.
    for (const row of rows) {
      const candidate = demoTitleCandidates.get(row.id);
      if (!candidate) continue;
      demoTitleCandidates.delete(row.id);
      if (
        !consumeDemoBudget(state, 'ai', 30) ||
        !consumeDemoGlobalBudget(config.ip, 'ai')
      ) {
        continue;
      }
      const title = await generateScoutTitle({
        message: candidate.message,
        reply: '',
        fallback: row.title || candidate.fallback,
        callModel: (options) => callNvidiaNim(options),
      });
      if (title && title !== row.title) row.title = title;
    }
    return ok(
      {
        success: true,
        threads: rows.map(shapeThread),
        nextCursor: null,
        cap: SCOUT_CAPS.threads,
      },
      config
    );
  }

  const demoScoutThreadMatch = matchesRoute(urlBase, '/ai/scout/threads/:id');
  if (demoScoutThreadMatch) {
    const thread = demoScoutThread(state, demoScoutThreadMatch[0]);
    if (!thread) return fail(404, { error: 'That conversation no longer exists.' }, config);
    return ok(
      {
        success: true,
        thread: {
          ...shapeThread(thread),
          summary: thread.summary || null,
          messages: (thread.messages || []).map(shapeMessage),
        },
        cap: SCOUT_CAPS.messages,
      },
      config
    );
  }

  if (urlBase === '/auth/me')
    return ok({ user: serializeDemoUser(demoUser, state.organization.current) }, config);
  if (urlBase === '/auth/logout')
    return ok({ message: 'Logged out', success: true }, config);
  if (urlBase.startsWith('/auth/validate-team-code/')) {
    return ok(
      {
        valid: true,
        name: state.organization.current?.name || 'Demo Review Workspace',
        shortName: state.organization.current?.shortName || 'Demo',
        logoUrl: state.organization.current?.logoUrl || null,
      },
      config
    );
  }
  if (urlBase === '/auth/lookup-account') {
    return ok({ exists: true, isOwner: false }, config);
  }
  if (urlBase === '/auth/password-reset/consume') {
    const token = String(qs.token || '');
    if (!token) return fail(400, { error: 'Invalid or expired link.' }, config);
    return ok(
      {
        resetSessionToken: `demo-reset-session-${Date.now()}`,
        expiresAt: new Date(demoClock() + 10 * 60 * 1000).toISOString(),
        message: 'Reset session ready.',
      },
      config
    );
  }
  if (urlBase === '/config') return ok(serializeConfig(state.organization.current), config);
  if (urlBase === '/organizations/current') return ok(state.organization.current, config);

  if (urlBase === '/workspace/code')
    return ok({ tournamentCode: state.organization.current.tournamentCode || 'DEMO-TEAM-2026' }, config);
  if (urlBase === '/workspace/roles') {
    return ok(
      {
        rolePolicy: state.organization.current.settings?.rolePolicy || DEMO_ROLE_POLICY,
        history: state.organization.current.settings?.rolePolicyHistory || [],
        permissionCatalog: DEMO_PERMISSION_CATALOG,
        pageKeys: DEMO_PAGE_KEYS,
        protectedPermissions: DEMO_PROTECTED_PERMISSIONS,
      },
      config
    );
  }
  if (urlBase === '/workspace/management') {
    return ok(
      {
        managementPolicy: normalizeManagementPolicy(
          state.organization.current.managementPolicy || state.organization.current.settings?.managementPolicy
        ),
        minimumAcceptedProblems: state.organization.current.minimumAcceptedProblems || 0,
        history: state.organization.current.settings?.managementPolicyHistory || [],
      },
      config
    );
  }
  if (urlBase === '/support/tickets') return ok(state.supportTickets.current, config);
  if (urlBase === '/prose-owner/workspaces') return ok(state.owner.workspaces, config);
  if (urlBase === '/prose-owner/users') {
    const search = String(config?.params?.search || config?.params?.query || '').trim().toLowerCase();
    const allUsers = state.owner.users || [];
    const filtered = search
      ? allUsers.filter(
          (u) =>
            u.name.toLowerCase().includes(search) ||
            u.email.toLowerCase().includes(search) ||
            (u.workspaces || []).some((w) => w.name?.toLowerCase().includes(search) || w.slug?.toLowerCase().includes(search))
        )
      : allUsers;
    return ok(filtered, config);
  }
  if (urlBase === '/prose-owner/pricing') return ok(state.owner.pricing, config);
  if (urlBase === '/prose-owner/data-integrity') return ok(state.owner.dataIntegrity || emptyDemoIntegrity(state), config);
  if (urlBase === '/prose-owner/audit-log') {
    const aiEntries = state.demoAiAudit?.current || [];
    const combined = [...aiEntries, ...(state.owner.audit || [])].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return ok({ entries: combined }, config);
  }
  if (urlBase === '/prose-owner/ai-audit') {
    return ok(
      {
        entries: state.demoAiAudit?.current || [],
        activeSuspensions: state.owner.activeSuspensions || [],
      },
      config
    );
  }
  if (urlBase === '/prose-owner/ai-strike-reset') {
    const { userId } = config?.body || {};
    state.owner.activeSuspensions = (state.owner.activeSuspensions || []).filter((entry) => entry.userId !== userId);
    recordDemoAiAudit(state, { eventType: 'owner.ai_strike_reset', message: `AI strikes reset for ${userId}.`, severity: 'info' });
    return ok({ success: true, message: 'AI strikes reset.', activeSuspensions: state.owner.activeSuspensions }, config);
  }
  if (urlBase === '/prose-owner/owner-code')
    return ok({ set: true, hint: state.owner.code.slice(-4) }, config);
  if (urlBase === '/prose-owner/maintenance')
    return ok({ active: Boolean(state.owner.maintenance) }, config);
  if (urlBase === '/prose-owner/me')
    return ok({ owner: true, visibleTenantContent: false, setupOnly: true }, config);
  if (urlBase === '/discussions/summary') {
    return ok(
      {
        paid: true,
        plan: { id: 'pro', name: 'National', status: 'active', expiresAt: null },
        boards: state.discussions.boards,
        requests: state.discussions.requests,
        archiveAfterDays: getDiscussionArchiveDays(state.organization.current.settings),
        members: state.users.current.map((user) => ({
          id: user.id,
          name: `${user.firstName} ${user.lastName}`,
          email: user.email,
          initials: user.initials,
          role: roleForDemoUser(user),
        })),
        counts: {
          posts: state.discussions.posts.filter((post) => !post.isTeamChat && !post.isDeleted && !post.isArchived).length,
          replies: state.discussions.posts
            .filter((post) => !post.isTeamChat && !post.isDeleted)
            .reduce((sum, post) => sum + (post.comments || []).length, 0),
          archived: state.discussions.posts.filter((post) => !post.isTeamChat && !post.isDeleted && post.isArchived).length,
          conversations: state.discussions.conversations.length,
        },
      },
      config
    );
  }
  if (urlBase === '/discussions/team-chat') {
    const demoPresence = state.presence || {
      path: '/dashboard',
      title: 'Dashboard',
    };
    const online = state.users.current.map((user, idx) => {
      const isSelf = user.id === DEMO_USER.id;
      const currentPath = isSelf
        ? demoPresence.path
        : idx === 1
        ? '/problem/prob-1'
        : idx === 2
        ? '/exams'
        : null;
      const currentTitle = isSelf
        ? demoPresence.title
        : idx === 1
        ? 'Problem #1 (Algebra)'
        : idx === 2
        ? 'Exam Builder'
        : null;
      const isOnline = isSelf ? true : idx < 3;
      return {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        initials: user.initials,
        role: roleForDemoUser(user),
        online: isOnline,
        currentPath,
        currentTitle,
        lastActiveAt: isOnline ? new Date(demoClock()).toISOString() : new Date(demoClock() - 25 * 60 * 1000).toISOString(),
      };
    });
    return ok(
      {
        posts: state.discussions.posts
          .filter((post) => {
            if (!post.isTeamChat || post.isArchived || post.isDeleted) return false;
            const requestedPath =
              typeof qs.path === 'string' && qs.path ? String(qs.path).slice(0, 255) : null;
            if ((post.channelPath || null) !== requestedPath) return false;
            const postTime = new Date(post.createdAt || 0).getTime();
            return !postTime || demoClock() - postTime <= 24 * 60 * 60 * 1000;
          })
          .map((post) => serializeDemoDiscussionPost(state, post)),
        online: online.filter((m) => m.online),
        members: online,
      },
      config
    );
  }
  // The Discussions page calls GET /discussions (no /posts suffix). Without
  // this handler the request fell through to the catch-all `[]` and the page
  // rendered empty. Mirror serializePost's shape via
  // serializeDemoDiscussionPost, excluding team-chat rows like the real route.
  if (urlBase === '/discussions') {
    const archived = qs.archive === 'true';
    const posts = state.discussions.posts
      .filter((post) => !post.isTeamChat && !post.isDeleted && !!post.isArchived === archived)
      .map((post) => serializeDemoDiscussionPost(state, post));
    return ok(sortDemoDiscussionPosts(posts, qs.sort || 'activity'), config);
  }
  if (urlBase === '/discussions/posts') {
    const board = qs.board || 'all';
    const archived = qs.archive === 'true';
    let posts = state.discussions.posts.filter(
      (post) => !post.isTeamChat && !post.isDeleted && !!post.isArchived === archived
    );
    if (board && board !== 'all') {
      const foundBoard = state.discussions.boards.find((entry) => entry.slug === board || entry.id === board);
      posts = posts.filter((post) => post.boardId === foundBoard?.id);
    }
    if (qs.tag) posts = posts.filter((post) => (post.tags || []).includes(qs.tag));
    if (qs.q) {
      const query = qs.q.toLowerCase();
      posts = posts.filter((post) =>
        `${post.title} ${post.body} ${(post.tags || []).join(' ')} ${(post.mentionTokens || []).join(' ')}`
          .toLowerCase()
          .includes(query)
      );
    }
    return ok(
      sortDemoDiscussionPosts(
        posts.map((post) => serializeDemoDiscussionPost(state, post)),
        qs.sort || 'activity'
      ),
      config
    );
  }
  if (urlBase === '/discussions/conversations') {
    return ok(
      state.discussions.conversations.map((conversation) => serializeDemoConversation(state, conversation)),
      config
    );
  }
  if (urlBase === '/user/notifications') {
    state.notifications.current = state.notifications.current.filter((n) => !isArchiveExpired(n));
    const own = state.notifications.current.filter((n) => n.userId === DEMO_USER.id);
    const active = own.filter((n) => !n.archivedAt);
    const archived = own.filter((n) => n.archivedAt);
    let list = qs.state === 'all' ? own : qs.state === 'archive' ? archived : active;
    if (qs.unread === 'true') list = list.filter((n) => !n.isRead);
    if (qs.category) list = list.filter((n) => notificationCategory(n.type) === qs.category);
    const search = String(qs.search || '').trim().toLowerCase();
    if (search) list = list.filter((n) => `${n.title || ''} ${n.message || ''} ${n.problem?.displayId || ''}`.toLowerCase().includes(search));
    list = [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const offset = Math.max(Number.parseInt(qs.offset, 10) || 0, 0);
    const limit = Math.min(Math.max(Number.parseInt(qs.limit, 10) || 25, 1), 100);
    const notifications = list.slice(offset, offset + limit).map(presentNotification);
    return ok(qs.inbox === 'true' ? {
      notifications, total: list.length, hasMore: offset + limit < list.length,
      unreadCount: active.filter((n) => !n.isRead).length,
      activeCount: active.length, archiveCount: archived.length,
    } : notifications, config);
  }
  if (urlBase === '/views') return ok({ views: state.views.current }, config);
  if (urlBase === '/user/scratchpad') {
    const me = state.users.current.find((user) => user.id === DEMO_USER.id);
    const prefs = me?.preferences && typeof me.preferences === 'object' ? me.preferences : {};
    const scratchpad = prefs.scratchpad || demoDefaultScratchpad();
    return ok({ ...scratchpad, sharedFiles: demoSharedDraftFiles(state) }, config);
  }

  const demoDraftShareMatch = matchesRoute(urlBase, '/user/drafts/:id/shares');
  if (demoDraftShareMatch) {
    const draftId = demoDraftShareMatch[0];
    const scratchpad = demoScratchpadFor(state, DEMO_USER.id);
    const draft = (scratchpad.files || []).find((file) => String(file.id) === String(draftId));
    if (!draft) return fail(404, { error: 'Draft not found.' }, config);
    const rows = (state.draftShares?.current || []).filter(
      (share) => share.ownerId === DEMO_USER.id && String(share.draftId) === String(draftId)
    );
    const byId = new Map(
      state.users.current
        .filter((person) => person.id !== DEMO_USER.id)
        .map((person) => [person.id, person])
    );
    return ok(
      {
        shares: rows.map((share) => {
          const person = byId.get(share.recipientId);
          return {
            userId: share.recipientId,
            name: demoPersonName(person),
            initials: person?.initials || null,
            canEdit: draft.problem ? false : share.canEdit === true,
            sharedAt: share.createdAt,
          };
        }),
        candidates: [...byId.values()]
          .map((person) => ({
            userId: person.id,
            name: demoPersonName(person),
            initials: person.initials || null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        supportsEdit: !draft.problem,
      },
      config
    );
  }

  if (urlBase === '/user/profile') return ok(demoUser, config);
  const userProfileMatch = matchesRoute(urlBase, '/user/:id');
  if (userProfileMatch) {
    const profile = buildUserProfile(state, userProfileMatch[0]);
    return profile ? ok(profile, config) : fail(404, { error: 'User not found.' }, config);
  }
  const userStatsMatch = matchesRoute(urlBase, '/stats/user/:id');
  if (userStatsMatch) {
    const stats = buildUserStats(state, userStatsMatch[0]);
    return stats ? ok(stats, config) : fail(404, { error: 'User not found.' }, config);
  }

  if (urlBase === '/admin/stats') return ok(DEMO_ADMIN_STATS, config);
  if (urlBase === '/admin/system-health') {
    return ok(
      {
        organization: state.organization.current,
        status: 'ok',
        dataSource: 'sample workspace',
        counts: {
          users: state.users.current.length,
          problems: state.problems.current.length,
          tests: state.exams.current.length,
          feedback: state.problems.current.reduce(
            (sum, problem) => sum + (problem.feedbacks || []).length,
            0
          ),
          placements: state.hall.current.length,
        },
      },
      config
    );
  }
  if (urlBase === '/workspace/roster') {
    return ok(
      DEMO_USERS.map((user) => ({
        userId: user.id,
        name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'Member',
        initials: user.initials || null,
      })),
      config
    );
  }
  if (urlBase === '/admin/users' || urlBase === '/users' || urlBase === '/workspace/members')
    return ok(
      state.users.current.map((user) => serializeDemoUser(user, state.organization.current)),
      config
    );

  const userMatch = matchesRoute(urlBase, '/users/:id');
  if (userMatch) return ok(state.users.current.find((user) => user.id === userMatch[0]) || null, config);

  if (urlBase === '/problems/my')
    return ok(
      state.problems.current
        .filter((problem) => problem.authorId === DEMO_USER.id)
        .map(demoProblemListRow),
      config
    );
  if (urlBase === '/problems/hall-of-fame') return ok(state.hall.current, config);
  if (urlBase === '/problems/archived')
    return ok(state.archived.current.map(demoProblemListRow), config);
  if (urlBase === '/problems/review')
    return ok(
      state.problems.current
        .filter((problem) => problem.authorId !== DEMO_USER.id)
        .map(demoProblemListRow),
      config
    );
  if (matchesRoute(urlBase, '/organizations/:id/tag-counts'))
    return ok(countProblemsByTag(state.problems.current), config);
  if (urlBase === '/problems/inventory' || urlBase === '/problems' || urlBase === '/problem')
    return ok(applyProblemFilters(state, qs).map(demoProblemListRow), config);

  // Global ⌘K content search — mirrors routes/search.js. Demo fixtures store
  // latex/name as plaintext, so we match content directly in addition to the
  // indexable ids/topics/types the encrypted real route uses.
  if (urlBase === '/search') {
    const query = String(qs.q || '').trim();
    if (!query)
      return ok(
        { problems: [], exams: [], topics: [], people: [], conversations: [] },
        config
      );
    const qLower = query.toLowerCase();
    const needleBare = qLower.replace(/[-#\s]/g, '');
    const tokens = qLower.split(/\s+/).filter(Boolean);

    const allProblems = state.problems.current.concat(state.archived.current);
    const matchedPeople = state.users.current
      .filter((u) => {
        const name = [u.firstName, u.lastName].filter(Boolean).join(' ').toLowerCase();
        const initials = String(u.initials || '').toLowerCase();
        const email = String(u.email || '').toLowerCase();
        return name.includes(qLower) || initials.includes(qLower) || email.includes(qLower);
      })
      .slice(0, 8)
      .map((u) => ({
        id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.initials,
        initials: u.initials,
        role: u.role || 'member',
      }));

    const matchedAuthorIds = new Set(matchedPeople.map((u) => u.id));

    const problemRank = (p) => {
      const displayId = String(p.displayId || '').toLowerCase();
      const bare = displayId.replace(/[-#\s]/g, '');
      const rawId = String(p.id || '').toLowerCase();
      const rawBare = rawId.replace(/[-#\s]/g, '');
      const aliases = (p.displayIdAliases || []).map((a) => String(a).toLowerCase());
      const aliasesBare = aliases.map((a) => a.replace(/[-#\s]/g, ''));
      if (
        displayId === qLower ||
        rawId === qLower ||
        aliases.includes(qLower) ||
        (needleBare && (bare === needleBare || rawBare === needleBare || aliasesBare.includes(needleBare)))
      )
        return 6;
      if (displayId.startsWith(qLower) || (needleBare && bare.startsWith(needleBare))) return 5;
      if (displayId.includes(qLower) || (needleBare && bare.includes(needleBare))) return 4;
      if (matchedAuthorIds.has(p.authorId)) return 3;
      return 1;
    };

    const matchedProblems = allProblems
      .filter((p) => {
        const id = (p.displayId || '').toLowerCase();
        const idBare = id.replace(/[-#\s]/g, '');
        const rawId = (p.id || '').toLowerCase();
        const rawBare = rawId.replace(/[-#\s]/g, '');
        const aliases = (p.displayIdAliases || []).map((a) => String(a).toLowerCase());
        const aliasesBare = aliases.map((a) => a.replace(/[-#\s]/g, ''));

        // ID matches
        if (
          id === qLower ||
          rawId === qLower ||
          aliases.includes(qLower) ||
          (needleBare && (idBare === needleBare || rawBare === needleBare || aliasesBare.includes(needleBare))) ||
          id.includes(qLower) ||
          rawId.includes(qLower) ||
          aliases.some((a) => a.includes(qLower)) ||
          (needleBare && (idBare.includes(needleBare) || rawBare.includes(needleBare) || aliasesBare.some((a) => a.includes(needleBare))))
        ) {
          return true;
        }

        if (matchedAuthorIds.has(p.authorId)) return true;

        const author = demoAuthorName(p).toLowerCase();
        const latex = (p.latex || '').toLowerCase();
        const cleanLatex = latex.replace(/[$[{}\]\\]/g, ' ').replace(/\s+/g, ' ');
        const topics = (p.topics || []).join(' ').toLowerCase();
        const notes = (p.notes || '').toLowerCase();
        const corpus = `${id} ${idBare} ${rawId} ${rawBare} ${author} ${latex} ${cleanLatex} ${topics} ${notes}`;
        if (corpus.includes(qLower)) return true;
        if (tokens.length > 1 && tokens.every((t) => corpus.includes(t))) return true;
        return false;
      })
      .sort((a, b) => problemRank(b) - problemRank(a))
      .slice(0, 15)
      .map((p) => ({
        id: p.id,
        displayId: p.displayId,
        topics: p.topics,
        examType: p.examType,
        stage: p.stage,
        eloRating: p.eloRating,
        snippet: (p.latex || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        author: demoAuthorName(p),
      }));

    const allTopics = new Set([
      ...(state.organization.current?.topics || []),
      ...(state.organization.current?.tagGroups?.subject || []),
    ]);
    allProblems.forEach((p) => (p.topics || []).forEach((t) => allTopics.add(t)));
    const matchedTopics = [...allTopics]
      .filter((t) => String(t).toLowerCase().includes(qLower))
      .sort()
      .slice(0, 10);

    const matchedConversations = state.discussions.conversations
      .filter((conversation) => (conversation.memberIds || []).includes(DEMO_USER.id))
      .map((conversation) => {
        const others = (conversation.memberIds || [])
          .filter((id) => id !== DEMO_USER.id)
          .map((id) => demoUserById(state, id))
          .filter(Boolean);
        const title =
          conversation.title ||
          others.map((user) => `${user.firstName} ${user.lastName}`).join(', ') ||
          'Conversation';
        const haystack = `${conversation.title || ''} ${others
          .map((user) => `${user.firstName} ${user.lastName}`)
          .join(' ')}`.toLowerCase();
        if (!haystack.includes(qLower)) return null;
        return {
          id: conversation.id,
          title,
          isGroup: conversation.isGroup,
          memberCount: (conversation.memberIds || []).length,
          members: others
            .map((user) => `${user.firstName} ${user.lastName}`)
            .slice(0, 3),
          lastMessageAt: conversation.lastMessageAt,
        };
      })
      .filter(Boolean)
      .slice(0, 8);

    const matchedExams = state.exams.current
      .filter(
        (e) =>
          (e.name || '').toLowerCase().includes(qLower) ||
          (e.roundType || '').toLowerCase().includes(qLower) ||
          (e.roundName || '').toLowerCase().includes(qLower)
      )
      .slice(0, 8)
      .map((e) => ({
        id: e.id,
        name: e.name,
        roundType: e.roundType,
        roundName: e.roundName,
      }));

    return ok(
      {
        problems: matchedProblems,
        exams: matchedExams,
        topics: matchedTopics,
        people: matchedPeople,
        conversations: matchedConversations,
      },
      config
    );
  }

  const commentsMatch = matchesRoute(urlBase, '/problems/:id/comments');
  if (commentsMatch) {
    const problemId = commentsMatch[0];
    const list = state.problemComments?.[problemId] || [];
    return ok(list, config);
  }

  const commentMatch = matchesRoute(urlBase, '/problems/:id/comments/:commentId');
  if (commentMatch) return ok({ id: commentMatch[1], problemId: commentMatch[0] }, config);

  const revisionDiffMatch =
    matchesRoute(urlBase, '/problems/:id/revisions/:version/diff') ||
    matchesRoute(urlBase, '/problem/:id/revisions/:version/diff');
  if (revisionDiffMatch) {
    const found = findProblem(state.problems.current.concat(state.archived.current), revisionDiffMatch[0]);
    if (!found) return fail(404, { error: 'Item not found' }, config);
    const revisions = ensureDemoRevisions(state, found);
    const version = Number(revisionDiffMatch[1]);
    const current = revisions.find((revision) => Number(revision.version) === version);
    if (!current) return fail(404, { error: 'Revision not found.' }, config);
    const base = revisions.find((revision) => Number(revision.version) === version - 1) || null;
    const secretFields = new Set(['answer', 'solution', 'notes', 'sourceNotes']);
    const submitted = (found.feedbacks || []).some(
      (feedback) =>
        String(feedback.userId || feedback.user?.id || '') === String(DEMO_USER.id)
    );
    const canReadKey = String(found.authorId) === String(DEMO_USER.id) || submitted;
    const fields = [];
    const redacted = [];
    Object.entries(current.changes || {}).forEach(([field, delta]) => {
      if (
        field.startsWith('_') ||
        !delta ||
        typeof delta !== 'object' ||
        !('old' in delta || 'new' in delta)
      ) {
        return;
      }
      if (!canReadKey && secretFields.has(field)) {
        redacted.push(field);
        return;
      }
      fields.push({ field, before: delta.old ?? null, after: delta.new ?? null });
    });
    return ok(
      {
        version: current.version,
        baseVersion: base?.version ?? null,
        partial: false,
        fields,
        redacted,
      },
      config
    );
  }

  const revisionsMatch =
    matchesRoute(urlBase, '/problems/:id/revisions') || matchesRoute(urlBase, '/problem/:id/revisions');
  if (revisionsMatch) {
    const found = findProblem(state.problems.current.concat(state.archived.current), revisionsMatch[0]);
    if (!found) return fail(404, { error: 'Item not found' }, config);
    return ok(ensureDemoRevisions(state, found), config);
  }

  if (urlBase === '/billing/entitlement') {
    return ok(
      {
        plan: {
          id: 'pro',
          name: 'National',
          status: 'active',
          cycle: 'yearly',
          trialEndsAt: null,
          expiresAt: null,
        },
        limits: { members: 150, problems: 10000, exams: 50 },
        atLimit: false,
        paymentProvider: 'helcim',
        isDemo: true,
      },
      config
    );
  }

  const problemMetaMatch = matchesRoute(urlBase, '/problems/:id/meta');
  if (problemMetaMatch) {
    const found = findProblem(state.problems.current.concat(state.archived.current), problemMetaMatch[0]);
    if (!found) return fail(404, { error: 'Item not found' }, config);
    return ok(
      {
        id: found.id,
        updatedAt: found.updatedAt || new Date(demoClock()).toISOString(),
        lastEditedById: found.lastEditedById || null,
        lastEditedAt: found.lastEditedAt || found.updatedAt || null,
        lastEditedByName: found.lastEditedByName || `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim(),
        _viewers: [{ userId: DEMO_USER.id, name: `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim() }],
      },
      config
    );
  }

  const problemMatch = matchesRoute(urlBase, '/problems/:id') || matchesRoute(urlBase, '/problem/:id');
  if (problemMatch) {
    const found = findProblem(state.problems.current.concat(state.archived.current), problemMatch[0]);
    if (!found) return fail(404, { error: 'Item not found' }, config);
    const usageCount = state.exams.current.filter((exam) =>
      demoExamProblemIds(exam).some((id) => id === found.id || id === found.displayId)
    ).length;
    const isAuthor = String(found.authorId) === String(DEMO_USER.id);
    const feedbacks = demoFeedbacksFor(state, found);
    const hasSubmittedReview = feedbacks.some(
      (feedback) =>
        String(feedback.userId || feedback.user?.id || '') === String(DEMO_USER.id)
    );
    const result = redactProblem(
      {
        ...found,
        feedbacks,
        usageCount,
        lastEditedByName: found.lastEditedByName || `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim(),
        _viewers: [{ userId: DEMO_USER.id, name: `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim() }],
      },
      { problem: found, userId: DEMO_USER.id, hasSubmittedReview, canReadReviews: true }
    );
    // Split reveal: nothing leaks before the explicit reveal request. The
    // default payload carries no answer or solution; ?reveal=1&field=answer
    // returns only the answer and never the proof.
    delete result.answer;
    delete result.solution;
    result.solutionHidden = true;
    result._canSeeSolution = false;
    const revealedField = String(qs.field || '');
    if (String(qs.reveal || '') === '1') {
      const fields = revealedField === 'answer' || revealedField === 'solution'
        ? [revealedField]
        : ['answer', 'solution'];
      markDemoProblemRevealed(state, { userId: DEMO_USER.id, problemId: found.id, fields });
      if (fields.includes('answer')) result.answer = found.answer ?? null;
      if (fields.includes('solution')) result.solution = found.solution ?? null;
      result.solutionHidden = !fields.includes('solution');
      result._canSeeSolution = fields.includes('solution');
      result._revealedFields = fields;
    }
    result._isAuthor = isAuthor;
    // The demo visitor is the workspace manager, so the problem page offers
    // the Edit action and can open the editor the same way the live app does.
    result._isAdmin = true;
    result._canReadKey = true;
    return ok(result, config);
  }

  if (urlBase === '/feedback/my-feedback') {
    // Mirror the live projection: every review carries the problem it belongs
    // to, including the stage the problem reads as right now. Older demo
    // fixtures only stored problemId, which left My Reviews with no stage.
    // The reviewed problem can sit outside the active and archived lists (a
    // retired fixture, for one), so the seed itself is the last stop. Without
    // it My Reviews received a review with no problem and printed a dash for
    // the stage.
    const findProblem = (problemId) => {
      const matches = (problem) =>
        problem.id === problemId || problem.displayId === problemId;
      return (
        state.problems.current.find(matches) ||
        state.archived.current.find(matches) ||
        DEMO_PROBLEMS.find(matches)
      );
    };
    return ok(
      state.myFeedback.current.map((entry) => {
        const problem = entry.problem || findProblem(entry.problemId);
        if (!problem) return entry;
        return {
          ...entry,
          problem: {
            ...demoProblemListRow(problem),
            _displayStatus: demoProblemStatus(problem),
          },
        };
      }),
      config
    );
  }
  if (urlBase === '/feedback/reviewable') return ok(applyFeedbackFilters(state, qs), config);
  if (urlBase === '/feedback/next' || urlBase === '/feedback/skip') {
    let pool = applyFeedbackFilters(state, qs);
    if (!pool.length && qs.exclude && urlBase === '/feedback/next') {
      const withoutExclude = { ...qs };
      delete withoutExclude.exclude;
      const fullPool = applyFeedbackFilters(state, withoutExclude);
      if (fullPool.length > 0) {
        pool = fullPool;
      }
    }
    if (!pool.length) return ok(null, config);
    const wantsRandom = qs.random === '1' || qs.random === 'true' || urlBase === '/feedback/skip';
    const index = wantsRandom ? Math.floor(Math.random() * pool.length) : 0;
    return ok(pool[index] || null, config);
  }
  const attemptMineMatch = matchesRoute(urlBase, '/feedback/attempts/mine/:problemId');
  if (attemptMineMatch) {
    const pid = attemptMineMatch[0];
    const attempts = state.reviewAttempts?.current || [];
    const found = attempts.find(
      (a) =>
        (a.userId === config.user?.id || a.userId === 'demo-user' || a.userId === DEMO_USER.id) &&
        (a.problemId === pid || a.displayId === pid)
    );
    if (!found) return ok(null, config);
    return ok(
      {
        attemptId: found.id,
        score: found.score,
        summary: found.summary,
        status: found.status,
        appealedAt: found.appealedAt,
      },
      config
    );
  }

  const attemptDetailMatch = matchesRoute(urlBase, '/feedback/attempts/:attemptId');
  if (attemptDetailMatch) {
    const aid = attemptDetailMatch[0];
    const attempts = state.reviewAttempts?.current || [];
    const found = attempts.find((a) => a.id === aid);
    if (!found) return fail(404, { error: 'Attempt not found.' }, config);
    const problem = findProblem(
      state.problems.current.concat(state.archived.current),
      found.problemId || found.displayId
    );
    return ok(
      {
        ...found,
        attemptId: found.id,
        problem: problem
          ? {
              id: problem.id,
              displayId: problem.displayId,
              latex: problem.latex,
              solution: problem.solution,
              answer: problem.answer,
            }
          : null,
      },
      config
    );
  }

  // The review desk calls `/feedback/problem/:id`; resolve that before the
  // two-segment alias below, which would otherwise read "problem" as the id
  // and return an empty thread.
  const feedbackProblemMatch = matchesRoute(urlBase, '/feedback/problem/:problemId');
  if (feedbackProblemMatch) {
    const found = findProblem(
      state.problems.current.concat(state.archived.current),
      feedbackProblemMatch[0]
    );
    return ok(demoFeedbacksFor(state, found), config);
  }

  const feedbackByProblemMatch = matchesRoute(urlBase, '/feedback/:problemId');
  if (feedbackByProblemMatch) {
    const found = findProblem(
      state.problems.current.concat(state.archived.current),
      feedbackByProblemMatch[0]
    );
    return ok(demoFeedbacksFor(state, found), config);
  }

  if (urlBase === '/tests' || urlBase === '/exams')
    return ok(state.exams.current.map(serializeDemoExam), config);
  // Export eligibility must resolve before the /exams/:id matcher below, which
  // would otherwise read 'export-eligibility' as an exam id.
  if (urlBase === '/exams/export-eligibility') {
    return ok(
      {
        ok: true,
        plan: { name: 'Demo', features: { watermarkExports: false, acknowledgementRequired: true } },
        usage: {},
        limits: {},
        watermarkExports: false,
        acknowledgementRequired: true,
      },
      config
    );
  }
  const manifestMatch = matchesRoute(urlBase, '/exams/:id/manifest');
  if (manifestMatch) {
    const exam = state.exams.current.find((entry) => entry.id === manifestMatch[0]);
    if (!exam) return fail(404, { error: 'Exam not found.' }, config);
    prepareDemoExam(exam, state);
    const slots = (exam.slots || []).map((slot, index) => {
      const content = slot.pinnedContent || {};
      const pinnedVersion = slot.pinnedVersion ?? null;
      const latestVersion = demoLatestProblemVersion(
        state,
        findProblem(state.problems.current.concat(state.archived.current), slot.problemId)
      );
      return {
        assignmentId: `demo-assign-${exam.id}-${index}`,
        sectionIndex: slot.sectionIndex ?? 0,
        slotIndex: slot.slotIndex ?? index,
        problemId: slot.problemId,
        displayId: content.displayId || slot.problem?.displayId || null,
        pinnedRevisionId: pinnedVersion ? `rev-${slot.problemId}-${pinnedVersion}` : null,
        pinnedVersion,
        latestVersion,
        approval: {
          state: 'approved',
          approvedVersion: pinnedVersion,
          approvedRevisionId: pinnedVersion ? `rev-${slot.problemId}-${pinnedVersion}` : null,
        },
        readiness: {
          contentSource: 'pinned',
          missingStatement: !String(content.latex ?? content.text ?? '').trim(),
          missingAnswer: !String(content.answer ?? '').trim(),
          missingSolution: !String(content.solution ?? '').trim(),
        },
        exception: null,
      };
    });
    const warnings = slots.filter(
      (slot) =>
        slot.readiness.missingStatement ||
        slot.readiness.missingAnswer ||
        slot.readiness.missingSolution ||
        (slot.pinnedVersion ?? 0) < (slot.latestVersion ?? 0)
    ).length;
    return ok(
      {
        exam: {
          id: exam.id,
          name: exam.name,
          lifecycle: exam.lifecycle || 'Draft',
          revision: exam.revision || 1,
        },
        generatedAt: new Date(demoClock()).toISOString(),
        slots,
        warnings,
      },
      config
    );
  }

  const testMatch = matchesRoute(urlBase, '/tests/:id') || matchesRoute(urlBase, '/exams/:id');
  if (testMatch) {
    const found = state.exams.current.find((exam) => exam.id === testMatch[0]);
    if (!found) return fail(404, { error: 'Set not found' }, config);
    prepareDemoExam(found, state);
    const usageByProblemId = {};
    for (const assignment of found.examProblemAssignments || []) {
      if (!assignment.problemId) continue;
      usageByProblemId[assignment.problemId] = state.exams.current.filter(
        (exam) =>
          exam.id !== found.id &&
          demoExamProblemIds(exam).some((id) => id === assignment.problemId)
      ).length;
    }
    return ok({ ...serializeDemoExam(found), usageByProblemId }, config);
  }

  const problemSearchMatch = matchesRoute(urlBase, '/exams/:id/problems/search');
  if (problemSearchMatch) {
    const q = String(qs.q || '')
      .trim()
      .toLowerCase();
    const stage = String(qs.stage || '');
    const tags = Array.isArray(qs.tags) ? qs.tags : qs.tags ? [qs.tags] : [];
    const pool = state.problems.current.concat(state.archived.current);
    const results = pool.filter((p) => {
      if (
        q &&
        !`${p.displayId || ''} ${p.latex || ''} ${(p.topics || []).join(' ')}`.toLowerCase().includes(q)
      )
        return false;
      if (stage && p.stage !== stage && p.archiveStatus !== stage) return false;
      if (tags.length && !tags.some((t) => (p.topics || []).includes(t))) return false;
      return true;
    });
    return ok(results, config);
  }

  const testCommentsMatch = matchesRoute(urlBase, '/tests/:id/comments');
  if (testCommentsMatch) return ok([], config);


  if (urlBase === '/stats/leaderboard' || urlBase === '/leaderboard') {
    return ok(
      {
        leaderboard: buildDemoLeaderboard(state),
        managementPolicy: normalizeManagementPolicy(
          state.organization.current.managementPolicy || state.organization.current.settings?.managementPolicy
        ),
      },
      config
    );
  }

  const testsolveConfigMatch = matchesRoute(urlBase, '/exams/:id/testsolve/config');
  if (testsolveConfigMatch) {
    const exam = state.exams.current.find((entry) => entry.id === testsolveConfigMatch[0]);
    if (!exam) return fail(404, { error: 'Exam not found.' }, config);
    return ok(
      {
        password: exam.testsolvePassword || '',
        timeLimit: exam.timeLimit || null,
      },
      config
    );
  }

  if (urlBase === '/testsolve/invitations') {
    const invites = (state.testsolveInvites?.current || [])
      .filter((invite) => invite.userId === DEMO_USER.id && !invite.acceptedAt)
      .map((invite) => {
        const exam = state.exams.current.find((entry) => entry.id === invite.examId);
        return exam && exam.isLocked && exam.testsolveStatus === 'active'
          ? {
              id: invite.id,
              examId: exam.id,
              examName: exam.name,
              timeLimit: exam.timeLimit || 60,
              password: exam.testsolvePassword || '',
              createdAt: invite.createdAt,
            }
          : null;
      })
      .filter(Boolean);
    return ok(invites, config);
  }

  if (urlBase === '/stats/cockpit') return ok(buildDemoCockpit(state), config);

  if (urlBase === '/registry/status') {
    const ids = String(qs.ids || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 200);
    const statuses = {};
    ids.forEach((id) => {
      statuses[id] = 'indexed';
    });
    return ok({ statuses, embeddingConfigured: false }, config);
  }

  const registrySimilarMatch = matchesRoute(urlBase, '/registry/similar/:problemId');
  if (registrySimilarMatch) {
    const pool = state.problems.current.concat(state.archived.current);
    const source = findProblem(pool, registrySimilarMatch[0]);
    if (!source) return fail(404, { error: 'Problem not found.' }, config);
    const sourceTopics = new Set(source.topics || []);
    const candidates = pool
      .filter((p) => p.id !== source.id && p.displayId !== source.displayId)
      .map((p) => {
        const overlap = (p.topics || []).filter((t) => sourceTopics.has(t)).length;
        const similarity = overlap / Math.max(1, (p.topics || []).length + sourceTopics.size - overlap);
        return { card: demoCandidateCard(p, similarity), similarity };
      })
      .filter((entry) => entry.similarity > 0)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 8);
    return ok(
      {
        source: demoCandidateCard(source, 1),
        sourceStatus: 'indexed',
        fallback: true,
        embeddingConfigured: false,
        candidates: candidates.map((entry) => entry.card),
      },
      config
    );
  }

  // Exam revision history lives on the read path; the restore side is a
  // mutation. A GET here used to fall through to the empty-[] fallback.
  const examRevisionsMatch = matchesRoute(urlBase, '/exams/:id/revisions');
  if (examRevisionsMatch) {
    const exam = state.exams.current.find((entry) => entry.id === examRevisionsMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    return ok([...(exam._revisions || [])].reverse(), config);
  }

  const demoTestsolveSessionMatch = matchesRoute(urlBase, '/testsolve/session/:sessionId');
  if (demoTestsolveSessionMatch) {
    const session = state.testsolveSessions?.get(demoTestsolveSessionMatch[0]);
    if (!session) return fail(404, { error: 'Session not found.' }, config);
    const exam = state.exams.current.find((entry) => entry.id === session.examId);
    if (!exam) return fail(404, { error: 'Set not found.' }, config);
    const problems = (exam.slots || []).map((slot, index) => {
      const problem = state.problems.current.find((entry) => entry.id === slot.problemId) ||
        state.archived.current.find((entry) => entry.id === slot.problemId);
      return {
        problemId: slot.problemId,
        sectionIndex: 0,
        slotIndex: index,
        label: `Q${index + 1}`,
        latex: problem?.latex || '',
        topics: problem?.topics || [],
      };
    });
    return ok({
      sessionId: session.id,
      examId: exam.id,
      solverName: session.solverName,
      problems,
      timeLimit: exam.timeLimit || 60,
      startedAt: session.startedAt,
      testName: exam.name,
      description: exam.description || '',
    }, config);
  }

  return ok([], config);
};

const demoRevisionUser = () => ({
  id: DEMO_USER.id,
  firstName: DEMO_USER.firstName,
  lastName: DEMO_USER.lastName,
  initials: DEMO_USER.initials,
});

const demoBuildRevisionChanges = (before, after, commitMessage, scoutAssisted = false) => {
  const changes = {};
  const readLatex = (record) => String(record?.latex ?? record?.text ?? '');
  if (readLatex(after) !== readLatex(before)) {
    changes.latex = { old: readLatex(before), new: readLatex(after) };
  }
  ['solution', 'answer'].forEach((field) => {
    const oldVal = String(before?.[field] ?? '');
    const newVal = String(after?.[field] ?? '');
    if (newVal !== oldVal) changes[field] = { old: before?.[field] ?? '', new: after?.[field] ?? '' };
  });
  const oldTopics = JSON.stringify(before?.topics || []);
  const newTopics = JSON.stringify(after?.topics || []);
  if (oldTopics !== newTopics) {
    changes.topics = { old: [...(before?.topics || [])], new: [...(after?.topics || [])] };
  }
  const oldDifficulty = String(before?.difficulty ?? before?.quality ?? '');
  const newDifficulty = String(after?.difficulty ?? after?.quality ?? '');
  if (oldDifficulty !== newDifficulty) {
    changes.difficulty = { old: before?.difficulty ?? before?.quality ?? '', new: after?.difficulty ?? after?.quality ?? '' };
  }
  const trimmed = String(commitMessage || '').trim();
  if (trimmed || scoutAssisted === true) {
    changes._meta = {
      ...(trimmed ? { message: trimmed } : {}),
      ...(scoutAssisted === true ? { scoutAssisted: true } : {}),
    };
  }
  return changes;
};

const ensureDemoRevisions = (state, problem) => {
  if (!state.revisions) state.revisions = { byProblemId: {} };
  if (!state.revisions.byProblemId[problem.id]?.length) {
    state.revisions.byProblemId[problem.id] = [
      {
        id: `rev-${problem.id}-1`,
        version: 1,
        changes: {
          latex: { old: '', new: problem.latex || problem.text || '' },
          ...(problem.solution ? { solution: { old: '', new: problem.solution } } : {}),
          ...(problem.answer ? { answer: { old: '', new: problem.answer } } : {}),
          _meta: { message: 'Initial version' },
        },
        createdAt: problem.createdAt || new Date(demoClock()).toISOString(),
        user: demoRevisionUser(),
      },
    ];
  }
  return state.revisions.byProblemId[problem.id];
};

const appendDemoRevision = (state, before, after, commitMessage, scoutAssisted = false) => {
  const changes = demoBuildRevisionChanges(before, after, commitMessage, scoutAssisted);
  if (Object.keys(changes).filter((key) => !key.startsWith('_')).length === 0) return null;
  const list = ensureDemoRevisions(state, after);
  const nextVersion = (list[0]?.version || 0) + 1;
  const revision = {
    id: `rev-${after.id}-${nextVersion}`,
    version: nextVersion,
    changes,
    createdAt: new Date(demoClock()).toISOString(),
    user: demoRevisionUser(),
  };
  state.revisions.byProblemId[after.id] = [revision, ...list];
  return revision;
};

const handleMutation = async (method, url, body, state, config) => {
  const urlBase = url.split('?')[0];

  if (urlBase.startsWith('/prose-owner')) {
    return fail(403, { error: 'The owner control panel is not available in the public demo.' }, config);
  }

  if (method === 'post' && urlBase === '/compile') {
    if (!consumeDemoBudget(state, 'compile', 25) || !consumeDemoGlobalBudget(config.ip, 'compile')) {
      return fail(429, { error: 'The demo compile limit was reached. Try again in a few minutes.' }, config);
    }
    if (String(body?.latex || '').length > 250000) {
      return fail(413, { error: 'This document is too large for the demo compiler.' }, config);
    }
  }
  if (method === 'post' && urlBase === '/preview/tikz') {
    if (!consumeDemoBudget(state, 'tikz', 40) || !consumeDemoGlobalBudget(config.ip, 'tikz')) {
      return fail(429, { error: 'The demo diagram limit was reached. Try again in a few minutes.' }, config);
    }
    if (String(body?.code || '').length > 30000) {
      return fail(413, { error: 'This diagram is too large for the demo previewer.' }, config);
    }
  }
  if (method === 'post' && (urlBase.startsWith('/ai/') || urlBase === '/ai/chat')) {
    if (!consumeDemoBudget(state, 'ai', 30) || !consumeDemoGlobalBudget(config.ip, 'ai')) {
      return fail(429, { error: 'The demo AI limit was reached. Try again in a few minutes.' }, config);
    }
    if (String(body?.message || body?.latex || '').length > 60000) {
      return fail(413, { error: 'This request is too large for the demo AI.' }, config);
    }
  }

  if ((urlBase === '/events/client-error' || urlBase === '/events') && method === 'post') {
    return ok({ ok: true }, config);
  }

  if (method === 'post' && ['/ai/scout/turns', '/ai/scout', '/ai/chat'].includes(urlBase)) {
    // Remembering lives in the model tool loop (save_memory / delete_memory),
    // so demo memory rows are stored in the session state like production.
    const rawMessage = typeof body?.message === 'string' ? body.message : '';
    const input = rawMessage.trim();
    const revision = body?.revision;
    if (!input && !body?.skill && !['retry', 'delete'].includes(revision?.mode)) {
      return fail(400, { error: 'Message is required.' }, config);
    }
    if (rawMessage.length > SCOUT_MAX_MESSAGE) return fail(400, { error: SCOUT_MESSAGE_TOO_LONG_ERROR }, config);
    const thread = body?.threadId ? demoScoutThread(state, body.threadId) : null;
    if (body?.threadId && !thread) return fail(404, { error: 'That conversation no longer exists.' }, config);
    let replacement = null;
    if (revision) {
      if (!thread || (revision.mode === 'edit' && !input)) return fail(400, { error: 'Choose a saved message.' }, config);
      try {
        replacement = planTurnRevision(thread, revision);
      } catch (error) {
        if (!(error instanceof ScoutThreadError)) throw error;
        return fail(error.status, { error: { code: error.code, message: error.message } }, config);
      }
      if (replacement.mode === 'delete') {
        const summaryState = contextAfterRevision(thread, replacement.prior);
        Object.assign(thread, summaryState, { tokens: 0 });
        thread.messages = [...replacement.prior];
        thread.lastMessageAt = demoScoutStamp(state);
        return ok({
          success: true, deleted: true, threadId: thread.id, turnId: null, reply: '',
          proposal: null, action: null, sources: null, suggestions: null, archived: [],
          compaction: null,
          thread: { ...shapeThread(thread), summary: thread.summary || null, messages: thread.messages.map(shapeMessage) },
        }, config);
      }
    }
    const message = replacement?.mode === 'retry' ? replacement.question.content : input;
    if (scanInboundTOS(message).violated) return fail(400, { error: 'This message was blocked.' }, config);
    const rows = thread?.messages || [];
    if (!replacement && rows.length + 2 > SCOUT_CAPS.messages) {
      return fail(409, { error: 'This conversation is full. Start a new chat.' }, config);
    }
    const prior = replacement?.prior || rows;
    const summaryState = contextAfterRevision(thread, prior);
    const tailId = rows.at(-1)?.id;
    const parsedAttachments = normalizeScoutAttachments(body?.attachments);
    if (!parsedAttachments.ok) return fail(400, { error: parsedAttachments.error }, config);
    const imageAttachments = parsedAttachments.attachments;
    const suppliedContext = body?.context && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : {};
    const restoredContext = await restoreScoutTurnContext({ suppliedContext, replacement, prior });
    const turn = await runDemoScoutTurn({
      message,
      context: {
        ...restoredContext,
        ...(imageAttachments.length ? { attachments: imageAttachments } : {}),
      },
      state,
      db: privilegedDb,
      requestedSkill: body?.skill,
      history: messagesAfterSummary(summaryState, prior).slice(-12),
      summary: summaryState.summary,
      identity: {
        userId: DEMO_USER.id,
        role: (() => {
          const requestedRole = body?.context?.demoRole || body?.context?.role || body?.role;
          return DEMO_ROLE_POLICY.roles.some((role) => role.id === requestedRole)
            ? requestedRole
            : (state.demoRole || 'prose_manager');
        })(),
        workspace: state.organization.current?.name || DEMO_ORGANIZATION.name,
        name: `${DEMO_USER.firstName || ''} ${DEMO_USER.lastName || ''}`.trim(),
      },
      onDelta: typeof config?.onDelta === 'function' ? config.onDelta : null,
      onReasoning: typeof config?.onReasoning === 'function' ? config.onReasoning : null,
      onToolEvent: typeof config?.onEvent === 'function' ? config.onEvent : null,
      reasoningEffort: body?.reasoningEffort === 'deep' || body?.reasoningEffort === 'high'
        ? 'high'
        : body?.reasoningEffort === 'fast' || body?.reasoningEffort === 'low' ? 'low' : null,
      ...(config?.signal ? { signal: config.signal } : {}),
    });
    if (config?.signal?.aborted) {
      const err = new Error('Scout request aborted.');
      err.name = 'AbortError';
      throw err;
    }
    if (replacement && turn.failed) return fail(503, { error: turn.reply }, config);
    if (thread && (!demoScoutThread(state, thread.id) || (replacement && thread.messages.at(-1)?.id !== tailId))) {
      return fail(409, { error: 'This chat changed. Reopen it and try again.' }, config);
    }
    const target = thread || createDemoScoutThread(state, { title: titleFromMessage(message) });
    const trace = turnEvents({
      skill: turn.skill, proposal: turn.proposal, action: turn.action,
      refusal: turn.refusal, sources: turn.sources, suggestions: turn.suggestions,
      timeline: turn.timeline,
    });
    const contextSnapshot = turn.contextSnapshot === undefined
      ? scoutContextSnapshot(restoredContext)
      : (turn.contextSnapshot && typeof turn.contextSnapshot === 'object' ? turn.contextSnapshot : {});
    const questionTrace = {
      ...(imageAttachments.length ? { attachments: imageAttachments } : {}),
      ...(Object.keys(contextSnapshot).length ? { context: contextSnapshot } : {}),
    };
    if (replacement) {
      Object.assign(target, summaryState, { tokens: 0 });
      if (replacement.mode === 'retry' && replacement.question && Object.keys(questionTrace).length) {
        // Backfill a legacy retry question with the restored snapshot so later
        // turns and reloads do not depend on recovering it again.
        replacement.question.trace = {
          ...(replacement.question.trace && typeof replacement.question.trace === 'object' ? replacement.question.trace : {}),
          ...questionTrace,
        };
      }
      target.messages = [...prior, ...(replacement.mode === 'retry' ? [replacement.question] : [])];
    }
    if (replacement?.mode !== 'retry') {
      target.messages.push(demoScoutMessage(
        'user', message, demoScoutStamp(state),
        Object.keys(questionTrace).length ? questionTrace : null
      ));
    }
    const now = demoScoutStamp(state);
    const reply = demoScoutMessage('assistant', turn.reply, now, trace);
    target.messages.push(reply);
    if (!thread) {
      demoTitleCandidates.set(target.id, {
        message,
        fallback: titleFromMessage(message),
      });
    }
    if (!target.title || target.title === 'New chat') target.title = titleFromMessage(message);
    target.lastMessageAt = now;
    let compaction = { compacted: false, folded: 0 };
    if (shouldCompact(messagesAfterSummary(target, target.messages))) {
      // The demo keeps the same bounded context without another provider call.
      compaction = await compactThread({ scoutThread: { update: ({ data }) => Object.assign(target, data) } }, {
        thread: target, messages: target.messages,
      });
    }
    return ok({
      success: true, skill: turn.skill, threadId: target.id, turnId: reply.id,
      reply: turn.reply, proposal: turn.proposal, action: turn.action, sources: turn.sources,
      suggestions: turn.suggestions, timeline: turn.timeline, archived: [], compaction,
      thread: { ...shapeThread(target), summary: target.summary, messages: target.messages.map(shapeMessage) },
    }, config);
  }

  // A proposal card is decided once. The decision is stored on the message so
  // a reload shows the same disabled buttons and a second click is a 409.
  const demoScoutDecisionMatch = matchesRoute(urlBase, '/ai/scout/messages/:id/actions');
  if (method === 'patch' && demoScoutDecisionMatch) {
    const decision = String(body?.decision || '').toLowerCase();
    if (!['accept', 'reject', 'apply', 'request_changes'].includes(decision)) {
      return fail(
        400,
        { error: { code: 'INVALID_DECISION', message: 'Choose accept, reject, ask for changes or apply.' } },
        config
      );
    }
    const reason = String(body?.reason || '').slice(0, 500);
    const proposalId = String(body?.proposalId || '').slice(0, 80);
    if (!proposalId) {
      return fail(
        400,
        { error: { code: 'PROPOSAL_REQUIRED', message: 'A proposal is required.' } },
        config
      );
    }
    const found = demoScoutMessages(state).find(
      ({ message }) => message.id === demoScoutDecisionMatch[0] && message.role === 'assistant'
    );
    if (!found) {
      return fail(
        404,
        { error: { code: 'MESSAGE_NOT_FOUND', message: 'That reply is not in your conversations.' } },
        config
      );
    }
    const actions =
      found.message.actions && typeof found.message.actions === 'object'
        ? found.message.actions
        : {};
    if (actions[proposalId]) {
      return fail(
        409,
        {
          success: false,
          error: { code: 'ALREADY_DECIDED', message: 'That proposal was already decided.' },
          actions,
        },
        config
      );
    }
    const next = {
      ...actions,
      [proposalId]: { decision, ...(reason ? { reason } : {}), at: new Date(demoClock()).toISOString() },
    };
    found.message.actions = next;
    return ok({ success: true, actions: next }, config);
  }

  // A thumbs up or down is a record on the reply, never a proposal decision.
  const demoScoutFeedbackMatch = matchesRoute(urlBase, '/ai/scout/turns/:id/feedback');
  if (method === 'post' && demoScoutFeedbackMatch) {
    const rating = String(body?.rating || '').toLowerCase();
    if (rating !== 'up' && rating !== 'down') {
      return fail(
        400,
        { error: { code: 'INVALID_FEEDBACK', message: 'Say whether the reply was helpful: up or down.' } },
        config
      );
    }
    const reason =
      typeof body?.reason === 'string'
        ? body.reason.replace(/\s+/g, ' ').trim().slice(0, 300)
        : '';
    const found = demoScoutMessages(state).find(
      ({ message }) => message.id === demoScoutFeedbackMatch[0]
    );
    if (!found) {
      return fail(
        404,
        { error: { code: 'TURN_NOT_FOUND', message: 'That reply is not in this workspace.' } },
        config
      );
    }
    const feedback = { rating, reason: reason || null, at: new Date(demoClock()).toISOString() };
    found.message.actions = {
      ...(found.message.actions && typeof found.message.actions === 'object'
        ? found.message.actions
        : {}),
      feedback,
    };
    return ok({ success: true, feedback }, config);
  }

  // Accepting a memory card or adding a note in Settings stores the note on
  // the demo account, so it shows in Settings → Scout for the rest of the
  // session. There is no note cap.
  if (method === 'post' && urlBase === '/ai/scout/memories') {
    const value = String(body?.value || '').trim().slice(0, 400);
    if (!value) return fail(400, { error: 'A note is required.' }, config);
    const demoUser = state.users.current.find((entry) => entry.id === DEMO_USER.id) || DEMO_USER;
    if (!readScoutSettings(demoUser?.preferences).memoryEnabled) {
      return fail(
        409,
        { error: { code: 'MEMORY_DISABLED', message: 'Memory is off in Settings → Scout.' } },
        config
      );
    }
    const box = demoScoutMemories(state);
    const rawKind = SCOUT_MEMORY_KINDS.includes(body?.kind) ? body.kind : 'about';
    const kind = normalizeMemoryKind(rawKind, value);
    const key = String(body?.key || rawKind).slice(0, 80);
    const organizationId = state.organization?.current?.id || null;
    const stamp = new Date(demoClock()).toISOString();
    const sameKey = box.current.filter(
      (row) => row.key === key &&
        (row.organizationId == null || (organizationId != null && String(row.organizationId) === String(organizationId)))
    );
    const existing = sameKey.find((row) => row.kind === kind) || sameKey[0];
    if (existing) {
      for (const row of sameKey) {
        if (row !== existing) {
          const index = box.current.indexOf(row);
          if (index !== -1) box.current.splice(index, 1);
        }
      }
      Object.assign(existing, { kind, value, organizationId, lastUsedAt: stamp });
      return ok({ success: true, memory: shapeMemory(existing) }, config);
    }
    const row = {
      id: `scout-memory-${randomUUID()}`,
      kind,
      key,
      value,
      source: 'scout',
      confidence: 1,
      pinned: false,
      organizationId,
      createdAt: stamp,
      lastUsedAt: stamp,
    };
    box.current.unshift(row);
    return ok({ success: true, memory: shapeMemory(row) }, config);
  }

  const demoMemoryMatch = matchesRoute(urlBase, '/ai/scout/memories/:id');
  if (demoMemoryMatch && method === 'delete') {
    const box = demoScoutMemories(state);
    const index = box.current.findIndex((row) => String(row.id) === String(demoMemoryMatch[0]));
    if (index === -1) {
      return fail(
        404,
        { error: { code: 'MEMORY_NOT_FOUND', message: 'That note is not yours.' } },
        config
      );
    }
    box.current.splice(index, 1);
    return ok({ success: true, deleted: true }, config);
  }

  if (demoMemoryMatch && method === 'patch') {
    const box = demoScoutMemories(state);
    const row = box.current.find((entry) => String(entry.id) === String(demoMemoryMatch[0]));
    if (!row) {
      return fail(
        404,
        { error: { code: 'MEMORY_NOT_FOUND', message: 'That note is not yours.' } },
        config
      );
    }
    if (body?.value !== undefined) {
      const value = String(body.value || '').replace(/\s+/g, ' ').trim().slice(0, 400);
      if (!value) return fail(400, { error: 'A note needs a value.' }, config);
      row.value = value;
      if (row.kind === 'format') row.kind = normalizeMemoryKind(row.kind, value);
    }
    if (body?.pinned !== undefined) row.pinned = Boolean(body.pinned);
    return ok({ success: true, memory: shapeMemory(row) }, config);
  }

  if (method === 'post' && urlBase === '/ai/scout/threads') {
    const thread = createDemoScoutThread(state, { title: body?.title, kind: body?.kind });
    return ok(
      { success: true, thread: shapeThread(thread), archived: [], cap: SCOUT_CAPS.threads },
      config
    );
  }

  const demoScoutThreadMatch = matchesRoute(urlBase, '/ai/scout/threads/:id');
  if (demoScoutThreadMatch && method === 'patch') {
    const thread = demoScoutThread(state, demoScoutThreadMatch[0]);
    if (!thread) return fail(404, { error: 'That conversation no longer exists.' }, config);
    if (body?.title !== undefined) {
      const title = cleanTitle(body.title);
      if (!title) return fail(400, { error: 'A thread title cannot be empty.' }, config);
      thread.title = title;
    }
    if (body?.pinned !== undefined) {
      thread.pinnedAt = body.pinned ? thread.pinnedAt || new Date().toISOString() : null;
    }
    if (body?.archived !== undefined) {
      thread.archivedAt = body.archived ? thread.archivedAt || new Date().toISOString() : null;
    }
    return ok({ success: true, thread: shapeThread(thread) }, config);
  }

  if (demoScoutThreadMatch && method === 'delete') {
    const thread = demoScoutThread(state, demoScoutThreadMatch[0]);
    if (!thread) return fail(404, { error: 'That conversation no longer exists.' }, config);
    state.scoutThreads.current = state.scoutThreads.current.filter((row) => row.id !== thread.id);
    return ok({ success: true, deleted: true }, config);
  }

  if (urlBase === '/admin/backfill-elo' && method === 'post') {
    const result = await executeTwoPassEloBackfill({
      isDryRun: Boolean(body?.dryRun),
      inMemoryState: state,
    });
    return ok({
      success: true,
      message: 'AI two-pass ELO backfill completed successfully.',
      ...result,
    }, config);
  }

  if (urlBase === '/user/password' && method === 'post') {
    return fail(410, { error: 'Password changes are disabled in the public demo.' }, config);
  }

  if (urlBase === '/user/email' && method === 'post') {
    return fail(410, { error: 'Email changes are disabled in the public demo.' }, config);
  }

  const managerResetLinkMatch = matchesRoute(urlBase, '/admin/users/:id/password-reset-link');
  if (managerResetLinkMatch && method === 'post') {
    return ok(
      {
        resetUrl: `${config.demoOrigin || process.env.CLIENT_URL || 'http://localhost:5173'}/reset?token=demo-reset-${managerResetLinkMatch[0]}`,
        expiresAt: new Date(demoClock() + 10 * 60 * 1000).toISOString(),
        message: 'Reset link generated. It expires in 10 minutes and can be opened once.',
      },
      config
    );
  }

  if (urlBase === '/auth/password-reset/complete' && method === 'post') {
    if (
      !body.resetSessionToken ||
      !body.email ||
      !body.initials ||
      !body.tournamentCode ||
      !body.newPassword ||
      !body.confirmPassword
    ) {
      return fail(400, { error: 'All fields are required.' }, config);
    }
    if (body.newPassword !== body.confirmPassword) {
      return fail(400, { error: 'Passwords do not match.' }, config);
    }
    if (body.newPassword.length < 8) {
      return fail(400, { error: 'New password must be at least 8 characters.' }, config);
    }
    return ok({ message: 'Password reset complete. You can now log in.' }, config);
  }

  const managerPasswordMatch = matchesRoute(urlBase, '/admin/users/:id/password');
  if (managerPasswordMatch && method === 'post') {
    return fail(
      410,
      { error: 'Temporary password setting is disabled. Generate a reset link instead.' },
      config
    );
  }

  // In demo mode, remove the target user from state.users.current while keeping authored work.
  const adminAccountDeleteMatch = matchesRoute(urlBase, '/admin/users/:id/account');
  const adminUserDeleteMatch =
    matchesRoute(urlBase, '/admin/users/:id') || matchesRoute(urlBase, '/workspace/members/:id');
  if ((adminAccountDeleteMatch || adminUserDeleteMatch) && method === 'delete') {
    const targetId = (adminAccountDeleteMatch || adminUserDeleteMatch)[0];
    if (targetId === DEMO_USER.id) {
      return fail(400, { error: 'You cannot delete your own account.' }, config);
    }
    const idx = state.users.current.findIndex((user) => user.id === targetId);
    if (idx === -1) return fail(404, { error: 'User not found.' }, config);

    state.users.current.splice(idx, 1);
    return ok(
      {
        message: 'Account permanently deleted. Authored work stays in the workspace as “Deleted user”.',
        supabaseIdentityDeleted: true,
        deleted: { id: targetId },
      },
      config
    );
  }


  const adminUserRefreshMatch = matchesRoute(urlBase, '/admin/users/:id/refresh');
  if (adminUserRefreshMatch && method === 'post') {
    const idx = state.users.current.findIndex((user) => user.id === adminUserRefreshMatch[0]);
    if (idx === -1) return fail(404, { error: 'User not found.' }, config);
    state.users.current[idx].status = 'approved';
    state.users.current[idx].disabled = false;
    return ok(
      {
        message: 'Account refreshed and synced with identity provider.',
        supabaseIdentityLinked: true,
        user: serializeDemoUser(state.users.current[idx], state.organization.current),
      },
      config
    );
  }

  const adminUserMatch =
    matchesRoute(urlBase, '/admin/users/:id') || matchesRoute(urlBase, '/workspace/members/:id');
  if (adminUserMatch && method === 'patch') {
    const idx = state.users.current.findIndex((user) => user.id === adminUserMatch[0]);
    if (idx === -1) return fail(404, { error: 'User not found.' }, config);
    const nextInitials = body.initials
      ? String(body.initials).trim().toUpperCase().slice(0, 4)
      : state.users.current[idx].initials;
    let initialsCollisionWarning = null;
    if (body.initials) {
      const duplicateMember = state.users.current.find(
        (u) =>
          u.id !== adminUserMatch[0] &&
          (u.initials || '').toUpperCase() === nextInitials
      );
      if (duplicateMember) {
        const otherName =
          [duplicateMember.firstName, duplicateMember.lastName].filter(Boolean).join(' ') ||
          'another member';
        initialsCollisionWarning = `Note: Author code "${nextInitials}" is also assigned to ${otherName}.`;
      }
    }
    state.users.current[idx] = {
      ...state.users.current[idx],
      initials: nextInitials,
      role:
        body.role ||
        state.users.current[idx].role ||
        (state.users.current[idx].isAdmin ? 'admin' : 'contributor'),
      status: body.status || (body.disabled ? 'disabled' : state.users.current[idx].status || 'approved'),
      disabled: body.status === 'disabled' || body.disabled === true,
      pageAccess: body.pageAccess || state.users.current[idx].pageAccess || {},
      manualOverride: body.manualOverride ?? state.users.current[idx].manualOverride,
    };
    return ok(
      {
        ...serializeDemoUser(state.users.current[idx], state.organization.current),
        initialsCollisionWarning,
      },
      config
    );
  }
  if (adminUserMatch && method === 'delete') {
    const idx = state.users.current.findIndex((user) => user.id === adminUserMatch[0]);
    if (idx === -1) return fail(404, { error: 'User not found.' }, config);
    state.users.current.splice(idx, 1);
    return ok({ message: 'Workspace access removed.' }, config);
  }

  const orgSettingsMatch = matchesRoute(urlBase, '/organizations/:id/settings');
  if (orgSettingsMatch && method === 'patch') {
    const patchSettings = body.settings || {};
    if (patchSettings.discussions?.archiveAfterDays !== undefined) {
      const values = [3, 7, 14];
      const days = Number(patchSettings.discussions.archiveAfterDays);
      patchSettings.discussions = {
        ...patchSettings.discussions,
        archiveAfterDays: values.includes(days) ? days : 7,
      };
    }
    const nextSettings =
      body.settings !== undefined
        ? {
            ...(state.organization.current.settings || {}),
            ...patchSettings,
            ...(patchSettings.discussions
              ? {
                  discussions: {
                    ...(state.organization.current.settings?.discussions || {}),
                    ...patchSettings.discussions,
                  },
                }
              : {}),
          }
        : state.organization.current.settings;
    state.organization.current = { ...state.organization.current, ...body, settings: nextSettings };
    return ok(state.organization.current, config);
  }
  const orgDiscordTestMatch = matchesRoute(urlBase, '/organizations/:id/discord/test');
  if (orgDiscordTestMatch && method === 'post') {
    const webhookUrl = body?.webhookUrl || state.organization.current.settings?.discord?.webhookUrl;
    if (!webhookUrl) return fail(400, { error: 'Please provide a Discord webhook URL.' }, config);
    if (
      !webhookUrl.startsWith('https://discord.com/api/webhooks/') &&
      !webhookUrl.startsWith('https://canary.discord.com/api/webhooks/')
    ) {
      return fail(400, { error: 'Webhook URL must start with https://discord.com/api/webhooks/' }, config);
    }
    try {
      if (typeof fetch !== 'undefined') {
        fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'PROSE',
            embeds: [
              {
                title: 'Discord Webhook Connected',
                description: `PROSE notifications are connected for **${state.organization.current.name}**.\n\nYou will receive updates for new problems, reviews, testsolves, and reminders.`,
                color: 0x5865f2,
                fields: [
                  { name: 'Workspace', value: state.organization.current.name, inline: true },
                  { name: 'Status', value: 'Active & Verified', inline: true },
                ],
                footer: { text: 'PROSE • Demo Workspace' },
                timestamp: new Date().toISOString(),
              },
            ],
          }),
        }).catch(() => {});
      }
    } catch (_) {}
    return ok({ success: true, message: 'Test message sent to Discord!' }, config);
  }
  if (urlBase === '/workspace/code/rotate' && method === 'post') {
    state.organization.current = {
      ...state.organization.current,
      tournamentCode: body.tournamentCode,
      tournamentCodeConfigured: true,
    };
    return ok(
      { ok: true, tournamentCode: body.tournamentCode, organization: state.organization.current },
      config
    );
  }
  if (urlBase === '/workspace/managers' && method === 'post') {
    const emails = Array.isArray(body.emails) ? body.emails : [body.email].filter(Boolean);
    return ok(
      {
        results: emails.map((email) => ({
          email,
          status: state.users.current.some(
            (user) => user.email?.toLowerCase() === String(email).toLowerCase()
          )
            ? 'assigned'
            : 'needs_account',
        })),
      },
      config
    );
  }
  if (urlBase === '/workspace/roles' && method === 'patch') {
    const current = state.organization.current.settings?.rolePolicy || DEMO_ROLE_POLICY;
    const now = new Date(demoClock()).toISOString();
    const history = [
      { id: `demo-roles-${Date.now()}`, savedAt: now, savedBy: DEMO_USER.id, rolePolicy: current },
      ...(state.organization.current.settings?.rolePolicyHistory || []),
    ].slice(0, 12);
    const rolePolicy = body.rolePolicy || body;
    state.organization.current = {
      ...state.organization.current,
      rolePolicy,
      settings: {
        ...(state.organization.current.settings || {}),
        rolePolicy,
        rolePolicyHistory: history,
      },
    };
    return ok(
      {
        rolePolicy,
        history,
        permissionCatalog: DEMO_PERMISSION_CATALOG,
        pageKeys: DEMO_PAGE_KEYS,
        protectedPermissions: DEMO_PROTECTED_PERMISSIONS,
      },
      config
    );
  }
  if (urlBase === '/workspace/roles/restore' && method === 'post') {
    const history = state.organization.current.settings?.rolePolicyHistory || [];
    const entry = history.find((item) => item.id === body.historyId);
    if (!entry) return fail(404, { error: 'Saved role policy not found.' }, config);
    const rolePolicy = entry.rolePolicy || entry.policy || DEMO_ROLE_POLICY;
    state.organization.current = {
      ...state.organization.current,
      rolePolicy,
      settings: {
        ...(state.organization.current.settings || {}),
        rolePolicy,
        rolePolicyHistory: history,
      },
    };
    return ok(
      {
        rolePolicy,
        history,
        permissionCatalog: DEMO_PERMISSION_CATALOG,
        pageKeys: DEMO_PAGE_KEYS,
        protectedPermissions: DEMO_PROTECTED_PERMISSIONS,
      },
      config
    );
  }
  if (urlBase === '/workspace/management' && method === 'patch') {
    const current = normalizeManagementPolicy(
      state.organization.current.managementPolicy || state.organization.current.settings?.managementPolicy
    );
    const now = new Date(demoClock()).toISOString();
    const history = [
      { id: `demo-policy-${Date.now()}`, savedAt: now, savedBy: DEMO_USER.id, policy: current },
      ...(state.organization.current.settings?.managementPolicyHistory || []),
    ].slice(0, 12);
    const managementPolicy = normalizeManagementPolicy(body.managementPolicy || body);
    const minAccepted =
      body.minimumAcceptedProblems !== undefined
        ? Math.max(0, parseInt(body.minimumAcceptedProblems, 10) || 0)
        : body.managementPolicy?.minimumAcceptedProblems !== undefined
        ? Math.max(0, parseInt(body.managementPolicy.minimumAcceptedProblems, 10) || 0)
        : state.organization.current.minimumAcceptedProblems;
    state.organization.current = {
      ...state.organization.current,
      managementPolicy,
      minimumAcceptedProblems: minAccepted,
      settings: {
        ...(state.organization.current.settings || {}),
        managementPolicy,
        managementPolicyHistory: history,
      },
    };
    return ok(
      {
        organization: state.organization.current,
        managementPolicy,
        minimumAcceptedProblems: state.organization.current.minimumAcceptedProblems,
        history,
      },
      config
    );
  }
  if (urlBase === '/workspace/management/reset' && method === 'post') {
    const current = normalizeManagementPolicy(
      state.organization.current.managementPolicy || state.organization.current.settings?.managementPolicy
    );
    const now = new Date(demoClock()).toISOString();
    const history = [
      { id: `demo-policy-${Date.now()}`, savedAt: now, savedBy: DEMO_USER.id, policy: current },
      ...(state.organization.current.settings?.managementPolicyHistory || []),
    ].slice(0, 12);
    const managementPolicy = normalizeManagementPolicy(DEFAULT_MANAGEMENT_POLICY);
    state.organization.current = {
      ...state.organization.current,
      managementPolicy,
      settings: {
        ...(state.organization.current.settings || {}),
        managementPolicy,
        managementPolicyHistory: history,
      },
    };
    return ok({ organization: state.organization.current, managementPolicy, history }, config);
  }
  if (urlBase === '/workspace/management/restore' && method === 'post') {
    const history = state.organization.current.settings?.managementPolicyHistory || [];
    const entry = history.find((item) => item.id === body.historyId);
    if (!entry) return fail(404, { error: 'Saved policy not found.' }, config);
    const managementPolicy = normalizeManagementPolicy(entry.policy);
    state.organization.current = {
      ...state.organization.current,
      managementPolicy,
      settings: {
        ...(state.organization.current.settings || {}),
        managementPolicy,
        managementPolicyHistory: history,
      },
    };
    return ok({ organization: state.organization.current, managementPolicy, history }, config);
  }
  if (urlBase === '/workspace/deletion/approve' && method === 'post') {
    state.organization.current = {
      ...state.organization.current,
      deletionStatus: 'pending_deletion',
      deletionReversibleUntil: new Date(demoClock() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
    return ok(state.organization.current, config);
  }
  if (urlBase === '/workspace/deletion/cancel' && method === 'post') {
    state.organization.current = {
      ...state.organization.current,
      deletionStatus: 'active',
      deletionReversibleUntil: null,
    };
    return ok(state.organization.current, config);
  }
  if (urlBase === '/support/tickets' && method === 'post') {
    const now = new Date(demoClock()).toISOString();
    const ticket = {
      id: `support-demo-${Date.now()}`,
      organizationId: state.organization.current.id,
      userId: DEMO_USER.id,
      subject: body.subject || 'Feedback',
      body: body.body || '',
      category: body.category || 'feedback',
      status: 'open',
      currentPath: body.currentPath || '',
      createdAt: now,
      updatedAt: now,
      organization: state.organization.current,
      user: DEMO_USER,
      messages: [
        {
          id: `support-message-demo-${Date.now()}`,
          ticketId: `support-demo-${Date.now()}`,
          authorId: DEMO_USER.id,
          authorRole: 'user',
          body: body.body || '',
          createdAt: now,
          author: DEMO_USER,
        },
      ],
    };
    ticket.messages[0].ticketId = ticket.id;
    state.supportTickets.current = [ticket, ...state.supportTickets.current];
    return ok(ticket, config);
  }
  const supportMessageMatch = matchesRoute(urlBase, '/support/tickets/:id/messages');
  if (supportMessageMatch && method === 'post') {
    const idx = state.supportTickets.current.findIndex((ticket) => ticket.id === supportMessageMatch[0]);
    if (idx === -1) return fail(404, { error: 'Ticket not found.' }, config);
    const now = new Date(demoClock()).toISOString();
    const ticket = {
      ...state.supportTickets.current[idx],
      status: body.status || 'in_progress',
      updatedAt: now,
      messages: [
        ...(state.supportTickets.current[idx].messages || []),
        {
          id: `support-message-demo-${Date.now()}`,
          ticketId: supportMessageMatch[0],
          authorId: DEMO_USER.id,
          authorRole: 'prose_manager',
          body: body.body || '',
          createdAt: now,
          author: DEMO_USER,
        },
      ],
    };
    state.supportTickets.current[idx] = ticket;
    return ok(ticket, config);
  }
  const supportPatchMatch = matchesRoute(urlBase, '/support/tickets/:id');
  if (supportPatchMatch && method === 'patch') {
    const idx = state.supportTickets.current.findIndex((ticket) => ticket.id === supportPatchMatch[0]);
    if (idx === -1) return fail(404, { error: 'Ticket not found.' }, config);
    state.supportTickets.current[idx] = {
      ...state.supportTickets.current[idx],
      status: body.status || state.supportTickets.current[idx].status,
      updatedAt: new Date(demoClock()).toISOString(),
    };
    return ok(state.supportTickets.current[idx], config);
  }
  if (supportPatchMatch && method === 'delete') {
    const idx = state.supportTickets.current.findIndex((ticket) => ticket.id === supportPatchMatch[0]);
    if (idx === -1) return fail(404, { error: 'Ticket not found.' }, config);
    const [removed] = state.supportTickets.current.splice(idx, 1);
    return ok({ ok: true, id: removed.id }, config);
  }

  // Owner controls are demo-safe only. The public proxy rejects /prose-owner
  // before this point; these handlers stay local and never touch production.
  const ownerWorkspaceMessageMatch = matchesRoute(urlBase, '/prose-owner/workspaces/:id/message');
  const ownerWorkspacePlanMatch = matchesRoute(urlBase, '/prose-owner/workspaces/:id/plan');
  const ownerWorkspaceAccessMatch = matchesRoute(urlBase, '/prose-owner/workspaces/:id/access');
  const ownerWorkspaceManagersMatch = matchesRoute(urlBase, '/prose-owner/workspaces/:id/managers');
  const ownerWorkspaceDeleteRequestMatch = matchesRoute(
    urlBase,
    '/prose-owner/workspaces/:id/delete-request'
  );
  const ownerWorkspaceCancelDeletionMatch = matchesRoute(
    urlBase,
    '/prose-owner/workspaces/:id/cancel-deletion'
  );
  const ownerWorkspaceRecoveryMatch = matchesRoute(
    urlBase,
    '/prose-owner/workspaces/:id/account-recovery-link'
  );
  const ownerManagerRemoveMatch = matchesRoute(urlBase, '/prose-owner/workspaces/:id/managers/:membershipId');
  const ownerUserResetPasswordMatch = matchesRoute(urlBase, '/prose-owner/users/:id/reset-password');
  const ownerUserRevokeSessionsMatch = matchesRoute(urlBase, '/prose-owner/users/:id/revoke-sessions');
  const ownerUserStatusMatch = matchesRoute(urlBase, '/prose-owner/users/:id/status');

  const findOwnerWorkspace = (id) => state.owner.workspaces.find((workspace) => workspace.id === id);
  const replaceOwnerWorkspace = (workspace) => {
    const idx = state.owner.workspaces.findIndex((entry) => entry.id === workspace.id);
    if (idx !== -1) state.owner.workspaces[idx] = workspace;
  };
  const pushOwnerAudit = (eventType, message, metadata = {}) => {
    state.owner.audit.unshift({
      id: `owner-audit-demo-${Date.now()}-${state.owner.audit.length}`,
      eventType,
      message,
      severity: 'info',
      actorName: 'Owner',
      createdAt: new Date(demoClock()).toISOString(),
      metadata,
    });
    state.owner.audit = state.owner.audit.slice(0, 50);
  };

  if (urlBase === '/prose-owner/owner-code/rotate' && method === 'post') {
    state.owner.code = `DEMO-OWNER-${Math.floor(1000 + Math.random() * 9000)}`;
    pushOwnerAudit('owner.code.rotated', 'Owner rotated the platform owner code.');
    return ok({ code: state.owner.code }, config);
  }

  if (urlBase === '/prose-owner/maintenance' && method === 'post') {
    state.owner.maintenance = Boolean(body?.active);
    pushOwnerAudit(
      state.owner.maintenance ? 'owner.maintenance.on' : 'owner.maintenance.off',
      state.owner.maintenance
        ? 'Owner ENABLED maintenance mode: the entire platform is now locked.'
        : 'Owner disabled maintenance mode: the platform is open again.'
    );
    return ok({ active: state.owner.maintenance }, config);
  }

  if (urlBase === '/prose-owner/pricing' && method === 'patch') {
    state.owner.pricing = {
      ...state.owner.pricing,
      ...(body || {}),
      updatedAt: new Date(demoClock()).toISOString(),
    };
    return ok(state.owner.pricing, config);
  }

  if (ownerUserResetPasswordMatch && method === 'post') {
    const user = (state.owner.users || []).find((u) => u.id === ownerUserResetPasswordMatch[0]);
    if (!user) return fail(404, { error: 'User not found.' }, config);
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    pushOwnerAudit('auth.password_reset', `Password reset triggered by owner for user ${user.email}. All sessions revoked.`, { targetUserId: user.id });
    return ok({ ok: true, message: `Password reset initiated for ${user.email}. Sessions have been revoked.` }, config);
  }

  if (ownerUserRevokeSessionsMatch && method === 'post') {
    const user = (state.owner.users || []).find((u) => u.id === ownerUserRevokeSessionsMatch[0]);
    if (!user) return fail(404, { error: 'User not found.' }, config);
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    pushOwnerAudit('auth.sessions_revoked', `All active sessions revoked by owner for ${user.email} (sessionVersion ${user.sessionVersion}).`, { targetUserId: user.id });
    return ok({ ok: true, sessionVersion: user.sessionVersion, message: `All active sessions revoked for ${user.email}.` }, config);
  }

  if (ownerUserStatusMatch && method === 'post') {
    const user = (state.owner.users || []).find((u) => u.id === ownerUserStatusMatch[0]);
    if (!user) return fail(404, { error: 'User not found.' }, config);
    const nextDisabled = body?.disabled !== undefined ? Boolean(body.disabled) : !user.disabled;
    user.disabled = nextDisabled;
    if (nextDisabled) user.sessionVersion = (user.sessionVersion || 0) + 1;
    pushOwnerAudit('owner.user_status_changed', `User ${user.email} was ${nextDisabled ? 'suspended' : 'activated'} by owner.`, { targetUserId: user.id, disabled: nextDisabled });
    return ok({ ok: true, user, message: `User ${user.email} ${nextDisabled ? 'suspended' : 'activated'}.` }, config);
  }

  if (ownerWorkspaceMessageMatch && method === 'post') {
    const workspace = findOwnerWorkspace(ownerWorkspaceMessageMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    pushOwnerAudit(
      'owner.workspace.message',
      `Owner messaged ${workspace.managerCount} manager(s) of ${workspace.name}.`,
      { workspaceId: workspace.id, workspaceName: workspace.name }
    );
    return ok({ delivered: workspace.managerCount }, config);
  }

  if (ownerWorkspacePlanMatch && method === 'patch') {
    const workspace = findOwnerWorkspace(ownerWorkspacePlanMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const updated = {
      ...workspace,
      billing: {
        ...workspace.billing,
        planId: String(body.planId || workspace.billing.planId || 'free').toLowerCase(),
        status: body.status || workspace.billing.status || 'active',
        cycle: body.cycle || workspace.billing.cycle || 'monthly',
        trialEndsAt: Object.prototype.hasOwnProperty.call(body, 'trialEndsAt')
          ? body.trialEndsAt || null
          : workspace.billing.trialEndsAt || null,
        expiresAt: Object.prototype.hasOwnProperty.call(body, 'expiresAt')
          ? body.expiresAt || null
          : workspace.billing.expiresAt || null,
        updatedAt: new Date(demoClock()).toISOString(),
      },
      updatedAt: new Date(demoClock()).toISOString(),
    };
    replaceOwnerWorkspace(updated);
    pushOwnerAudit('owner.workspace.plan', `Owner set ${workspace.name} to ${updated.billing.planId}.`, {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      planId: updated.billing.planId,
    });
    return ok(updated, config);
  }

  if (ownerWorkspaceAccessMatch && method === 'patch') {
    const workspace = findOwnerWorkspace(ownerWorkspaceAccessMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const status = ['active', 'paused', 'banned'].includes(body.status) ? body.status : 'active';
    const updated = {
      ...workspace,
      access: {
        status,
        message: status === 'active' ? '' : String(body.message || '').trim(),
        reason: status === 'active' ? '' : String(body.reason || '').trim(),
        updatedAt: new Date(demoClock()).toISOString(),
      },
      updatedAt: new Date(demoClock()).toISOString(),
    };
    replaceOwnerWorkspace(updated);
    pushOwnerAudit('owner.workspace.access', `Owner updated access for ${workspace.name} to ${status}.`, {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      status,
    });
    return ok(updated, config);
  }

  if (ownerWorkspaceManagersMatch && method === 'post') {
    const workspace = findOwnerWorkspace(ownerWorkspaceManagersMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const emails = Array.isArray(body.emails) ? body.emails : [body.email].filter(Boolean);
    const results = emails.map((email) => ({
      email,
      status: 'assigned',
    }));
    const updated = {
      ...workspace,
      managers: [
        ...workspace.managers,
        ...results.map((result) => ({
          membershipId: `mem-demo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          email: result.email,
          status: 'approved',
          approvedAt: new Date(demoClock()).toISOString(),
        })),
      ],
      managerCount: workspace.managerCount + results.length,
    };
    replaceOwnerWorkspace(updated);
    return ok({ results, workspace: updated }, config);
  }

  if (ownerManagerRemoveMatch && method === 'delete') {
    const workspace = findOwnerWorkspace(ownerManagerRemoveMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const updated = {
      ...workspace,
      managers: workspace.managers.filter((manager) => manager.membershipId !== ownerManagerRemoveMatch[1]),
    };
    updated.managerCount = updated.managers.length;
    replaceOwnerWorkspace(updated);
    return ok(updated, config);
  }

  if (ownerWorkspaceDeleteRequestMatch && method === 'post') {
    const workspace = findOwnerWorkspace(ownerWorkspaceDeleteRequestMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const updated = {
      ...workspace,
      deletionStatus: 'pending_deletion',
      deletionRequestedAt: new Date(demoClock()).toISOString(),
      deletionApprovedAt: new Date(demoClock()).toISOString(),
      deletionReversibleUntil: new Date(demoClock() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
    replaceOwnerWorkspace(updated);
    return ok(updated, config);
  }

  if (ownerWorkspaceCancelDeletionMatch && method === 'post') {
    const workspace = findOwnerWorkspace(ownerWorkspaceCancelDeletionMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const updated = {
      ...workspace,
      deletionStatus: 'active',
      deletionRequestedAt: null,
      deletionApprovedAt: null,
      deletionReversibleUntil: null,
    };
    replaceOwnerWorkspace(updated);
    return ok(updated, config);
  }

  if (ownerWorkspaceRecoveryMatch && method === 'post') {
    const workspace = findOwnerWorkspace(ownerWorkspaceRecoveryMatch[0]);
    if (!workspace) return fail(404, { error: 'Workspace not found.' }, config);
    const email = String(body.email || '').trim().toLowerCase();
    if (!email) return fail(400, { error: 'Enter the member email.' }, config);
    const token = `demo-recovery-${randomUUID()}`;
    const recoveryUrl = `${config.demoOrigin || process.env.CLIENT_URL || 'http://localhost:5173'}/reset?token=${encodeURIComponent(token)}`;
    pushOwnerAudit('owner.account.recovery_link', `Recovery link generated for ${email} in ${workspace.name}.`, {
      workspaceId: workspace.id,
      email,
    });
    return ok(
      {
        url: recoveryUrl,
        recoveryUrl,
        expiresAt: new Date(demoClock() + 30 * 60 * 1000).toISOString(),
        message: 'Recovery link created. Share it directly with the member.',
      },
      config
    );
  }

  if (urlBase === '/prose-owner/ratings/reset' && method === 'post') {
    const dryRun = Boolean(body?.dryRun);
    const problems = state.problems.current.length + state.archived.current.length;
    const usersUpdated = state.users.current.length;
    if (!dryRun) {
      pushOwnerAudit('owner.ratings.reset', 'Owner reset problem and member Elo in demo state.');
    }
    return ok(
      {
        ok: true,
        dryRun,
        problems,
        usersUpdated,
        graded: 0,
        ungraded: 0,
        message: dryRun ? 'Preview complete; nothing written.' : 'Elo ratings reset in demo state.',
      },
      config
    );
  }

  if (urlBase === '/prose-owner/data-integrity') {
    return ok({ ...emptyDemoIntegrity(state), cached: true }, config);
  }

  if (urlBase === '/prose-owner/workspaces' && method === 'post') {
    const now = new Date(demoClock()).toISOString();
    const workspace = {
      id: `ws-demo-${Date.now()}`,
      slug: String(body.slug || 'demo-workspace')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-'),
      name: String(body.name || 'Demo Workspace').trim(),
      shortName: String(body.shortName || 'Demo').trim(),
      logoUrl: '',
      tournamentCodeConfigured: true,
      deletionStatus: 'active',
      deletionRequestedAt: null,
      deletionApprovedAt: null,
      deletionReversibleUntil: null,
      creationSource: 'owner_created',
      setupStatus: null,
      allowedEmailDomains: Array.isArray(body.allowedEmailDomains) ? body.allowedEmailDomains : [],
      minimumAcceptedProblems: Number(body.minimumAcceptedProblems) || 0,
      billing: {
        planId: 'pro',
        status: 'trialing',
        lapsed: false,
        trialExpired: false,
        cycle: 'monthly',
        trialEndsAt: new Date(demoClock() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        expiresAt: new Date(demoClock() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        updatedAt: now,
        grandfathered: false,
      },
      createdAt: now,
      updatedAt: now,
      managerCount: 0,
      memberCount: 0,
      managers: [],
    };
    const managerEmails = Array.isArray(body.managerEmails) ? body.managerEmails : [];
    const managerResults = managerEmails.map((email) => ({ email, status: 'assigned' }));
    state.owner.workspaces = [workspace, ...state.owner.workspaces];
    pushOwnerAudit('owner.workspace.created', `Owner created workspace ${workspace.name}.`, {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
    });
    return ok({ ...workspace, managerResults }, config);
  }

  if (urlBase === '/discussions/attachments' && method === 'post') {
    // Demo has no real file store. Return a data-URL key so BrandingSettings
    // (and discussion chips) can preview/persist without hitting storage.
    const demoLogoKey =
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">' +
          '<rect width="128" height="128" rx="24" fill="#2774AE"/>' +
          '<text x="64" y="78" text-anchor="middle" font-family="IBM Plex Sans,system-ui,sans-serif" font-size="52" font-weight="700" fill="#FFD100">P</text>' +
          '</svg>'
      );
    return ok(
      {
        attachment: {
          key: demoLogoKey,
          name: 'demo-logo.svg',
          size: demoLogoKey.length,
          kind: 'image/svg+xml',
        },
      },
      config
    );
  }

  const notifyDemoUserMentions = (text, postId, postTitle) => {
    if (!state.notifications?.current) return;
    const foundTokens = [];
    String(text || '').replace(/@\[([^\]]+)\]|(?<=^|[\s(])@([A-Za-z0-9_.:-]+)/g, (_, b, p) => {
      const val = (b || p || '').trim().toLowerCase();
      if (val) foundTokens.push(val);
      return '';
    });
    if (!foundTokens.length) return;
    state.users.current.forEach((u) => {
      const name = `${u.firstName} ${u.lastName}`.trim().toLowerCase();
      const first = (u.firstName || '').toLowerCase();
      const match = foundTokens.some(
        (t) => t === name || t === first || (u.initials && t === u.initials.toLowerCase())
      );
      if (match && u.id !== DEMO_USER.id) {
        state.notifications.current.unshift({
          id: `notif-${Date.now()}-${u.id}`,
          userId: u.id,
          organizationId: state.organization.current.id,
          type: 'discussion_mention',
          title: `${DEMO_USER.firstName} ${DEMO_USER.lastName} mentioned you in discussions`,
          message: postTitle
            ? `${DEMO_USER.firstName} mentioned you in "${postTitle}"`
            : `${DEMO_USER.firstName} mentioned you in a comment`,
          actionPath: `/discussions/${postId}`,
          isRead: false,
          archivedAt: null,
          createdAt: new Date(demoClock()).toISOString(),
        });
      }
    });
  };

  const sendDemoDiscordEvent = (options) => {
    if (!options) return;
    const discord = state.organization.current.settings?.discord;
    if (!discord?.enabled || !discord?.webhookUrl) return;
    if (discord.events?.[options.event] === false) return;
    if (!/^https:\/\/(canary\.|ptb\.)?discord\.com\/api\/webhooks\//.test(discord.webhookUrl)) return;
    if (typeof fetch !== 'function') return;
    fetch(discord.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'PROSE',
        embeds: [
          {
            title: String(options.title || 'PROSE Notification').slice(0, 256),
            description: options.description ? String(options.description).slice(0, 2048) : undefined,
            url: options.url || undefined,
            color: Number(options.color) || 0x5865f2,
            author: options.author?.name ? { name: String(options.author.name).slice(0, 256) } : undefined,
            fields: Array.isArray(options.fields)
              ? options.fields.map((field) => ({
                  name: String(field.name).slice(0, 256),
                  value: String(field.value || '—').slice(0, 1024),
                  inline: Boolean(field.inline),
                }))
              : undefined,
            footer: { text: `PROSE • ${state.organization.current.name || 'Math Contest Platform'}` },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    }).catch(() => {});
  };
  const demoThreadBase = config.demoOrigin || process.env.CLIENT_URL || 'http://localhost:5173';
  const demoUserName = `${DEMO_USER.firstName || ''} ${DEMO_USER.lastName || ''}`.trim() || 'Member';
  const demoProblemCodes = (serializedPost) => [
    ...new Set(
      (serializedPost?.mentions || [])
        .filter((mention) => mention.kind === 'problem')
        .map((mention) => mention.problem?.displayId || mention.label || mention.token)
        .filter(Boolean)
    ),
  ];

  // The Discussions page posts new threads to bare /discussions; accept it as
  // an alias of /discussions/posts so creation works in demo mode.
  if ((urlBase === '/discussions/posts' || urlBase === '/discussions') && method === 'post') {
    const board =
      state.discussions.boards.find((entry) => entry.id === body.boardId || entry.slug === body.boardSlug) ||
      null;
    const tokens = [];
    `${body.title || ''}\n${body.body || ''}`.replace(/@\[([^\]]+)\]|(?<=^|[\s(])@([A-Za-z0-9_.:-]+)/g, (_, b, p) => {
      const t = (b || p || '').trim();
      if (t) tokens.push(t);
      return '';
    });
    const post = {
      id: `disc-post-${Date.now()}`,
      organizationId: state.organization.current.id,
      boardId: board?.id || null,
      authorId: DEMO_USER.id,
      title: body.title || 'Discussion',
      body: body.body || '',
      attachment: typeof body.attachment === 'object' ? body.attachment : null,
      tags: Array.isArray(body.tags) ? body.tags : [],
      mentionTokens: [...new Set(tokens)],
      votes: [],
      reactions: [],
      comments: [],
      isArchived: false,
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
      lastActivityAt: new Date(demoClock()).toISOString(),
    };
    state.discussions.posts.unshift(post);
    notifyDemoUserMentions(`${post.title}\n${post.body}`, post.id, post.title);
    const serialized = serializeDemoDiscussionPost(state, post);
    sendDemoDiscordEvent(
      buildThreadCreatedNotification({
        title: post.title,
        body: post.body,
        tags: post.tags,
        authorName: demoUserName,
        problemCodes: demoProblemCodes(serialized),
        mentions: serialized.mentions || [],
        postId: post.id,
        baseUrl: demoThreadBase,
      })
    );
    return ok(serialized, config);
  }

  const discussionCommentMatch = matchesRoute(urlBase, '/discussions/posts/:id/comments');
  // Reply alias: the page posts to /discussions/:id/comments.
  const discussionCommentAliasMatch =
    discussionCommentMatch || matchesRoute(urlBase, '/discussions/:id/comments');
  if (discussionCommentAliasMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionCommentAliasMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    const wasArchived = Boolean(post.isArchived);
    let parentId = body.parentId || null;
    if (parentId === post.id) parentId = null;
    const comment = {
      id: `disc-comment-${Date.now()}`,
      authorId: DEMO_USER.id,
      parentId,
      body: body.body || '',
      attachment: typeof body.attachment === 'object' ? body.attachment : null,
      votes: [],
      reactions: [],
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
    };
    post.comments = [...(post.comments || []), comment];
    post.lastActivityAt = new Date(demoClock()).toISOString();
    if (wasArchived) {
      post.isArchived = false;
      post.archivedAt = null;
      post.archivedById = null;
    }
    notifyDemoUserMentions(comment.body, post.id, post.title);
    const serializedPost = serializeDemoDiscussionPost(state, post);
    if (wasArchived) {
      sendDemoDiscordEvent(
        buildThreadReopenedNotification({
          title: post.title,
          tags: post.tags,
          problemCodes: demoProblemCodes(serializedPost),
          mentions: serializedPost.mentions || [],
          actorName: demoUserName,
          postId: post.id,
          viaReply: true,
          baseUrl: demoThreadBase,
        })
      );
    }
    const serializedComment = serializedPost.comments.find((entry) => entry.id === comment.id);
    return ok({ ...serializedComment, reopened: wasArchived }, config);
  }


  const discussionPostVoteMatch = matchesRoute(urlBase, '/discussions/posts/:id/vote');
  if (discussionPostVoteMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostVoteMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.votes = (post.votes || []).filter((vote) => vote.userId !== DEMO_USER.id);
    const value = Number(body.value) > 0 ? 1 : Number(body.value) < 0 ? -1 : 0;
    if (value) post.votes.push({ userId: DEMO_USER.id, value });
    return ok({ ok: true }, config);
  }

  const discussionCommentVoteMatch = matchesRoute(urlBase, '/discussions/comments/:id/vote');
  if (discussionCommentVoteMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === discussionCommentVoteMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === discussionCommentVoteMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    comment.votes = (comment.votes || []).filter((vote) => vote.userId !== DEMO_USER.id);
    const value = Number(body.value) > 0 ? 1 : Number(body.value) < 0 ? -1 : 0;
    if (value) comment.votes.push({ userId: DEMO_USER.id, value });
    return ok({ ok: true }, config);
  }

  const discussionPostReactionMatch = matchesRoute(urlBase, '/discussions/posts/:id/reactions');
  if (discussionPostReactionMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostReactionMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    const reaction = body.reaction || 'Useful';
    const exists = (post.reactions || []).some(
      (entry) => entry.userId === DEMO_USER.id && entry.reaction === reaction
    );
    post.reactions = exists
      ? (post.reactions || []).filter(
          (entry) => !(entry.userId === DEMO_USER.id && entry.reaction === reaction)
        )
      : [...(post.reactions || []), { userId: DEMO_USER.id, reaction }];
    return ok({ active: !exists }, config);
  }

  const discussionCommentReactionMatch = matchesRoute(urlBase, '/discussions/comments/:id/reactions');
  if (discussionCommentReactionMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === discussionCommentReactionMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === discussionCommentReactionMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    const reaction = body.reaction || 'Useful';
    const exists = (comment.reactions || []).some(
      (entry) => entry.userId === DEMO_USER.id && entry.reaction === reaction
    );
    comment.reactions = exists
      ? (comment.reactions || []).filter(
          (entry) => !(entry.userId === DEMO_USER.id && entry.reaction === reaction)
        )
      : [...(comment.reactions || []), { userId: DEMO_USER.id, reaction }];
    return ok({ active: !exists }, config);
  }

  const discussionPostArchiveMatch = matchesRoute(urlBase, '/discussions/posts/:id/archive');
  if (discussionPostArchiveMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostArchiveMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.isArchived = true;
    post.archivedAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const discussionPostUnarchiveMatch = matchesRoute(urlBase, '/discussions/posts/:id/unarchive');
  if (discussionPostUnarchiveMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostUnarchiveMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    const wasArchived = Boolean(post.isArchived);
    post.isArchived = false;
    post.archivedAt = null;
    post.lastActivityAt = new Date(demoClock()).toISOString();
    const serialized = serializeDemoDiscussionPost(state, post);
    if (wasArchived) {
      sendDemoDiscordEvent(
        buildThreadReopenedNotification({
          title: post.title,
          tags: post.tags,
          problemCodes: demoProblemCodes(serialized),
          mentions: serialized.mentions || [],
          actorName: demoUserName,
          postId: post.id,
          baseUrl: demoThreadBase,
        })
      );
    }
    return ok(serialized, config);
  }

  const discussionPostDeleteMatch = matchesRoute(urlBase, '/discussions/posts/:id');
  if (discussionPostDeleteMatch && method === 'delete') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostDeleteMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.isDeleted = true;
    post.deletedAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const discussionCommentDeleteMatch = matchesRoute(urlBase, '/discussions/comments/:id');
  if (discussionCommentDeleteMatch && method === 'delete') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === discussionCommentDeleteMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === discussionCommentDeleteMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    comment.isDeleted = true;
    comment.deletedAt = new Date(demoClock()).toISOString();
    return ok(
      serializeDemoDiscussionPost(state, post).comments.find((entry) => entry.id === comment.id),
      config
    );
  }

  const discussionPostPatchMatch = matchesRoute(urlBase, '/discussions/posts/:id');
  if (discussionPostPatchMatch && method === 'patch') {
    const post = state.discussions.posts.find((entry) => entry.id === discussionPostPatchMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    if (body.title !== undefined) post.title = String(body.title).trim().slice(0, 200);
    if (body.body !== undefined) post.body = String(body.body).trim().slice(0, 8000);
    post.updatedAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const discussionCommentPatchMatch = matchesRoute(urlBase, '/discussions/comments/:id');
  if (discussionCommentPatchMatch && method === 'patch') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === discussionCommentPatchMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === discussionCommentPatchMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    if (body.body !== undefined) comment.body = String(body.body).trim().slice(0, 8000);
    comment.updatedAt = new Date(demoClock()).toISOString();
    return ok(
      serializeDemoDiscussionPost(state, post).comments.find((entry) => entry.id === comment.id),
      config
    );
  }

  /* ── Live presence heartbeat ── */
  if (urlBase === '/discussions/presence' && method === 'post') {
    state.presence = {
      path: String(body.path || ''),
      title: String(body.title || ''),
      updatedAt: demoClock(),
    };
    return ok({ ok: true }, config);
  }

  /* ── Team chat (workspace drawer) — free, plain-text, in-memory only. ── */
  // Live TikZ diagrams render in demo too — same sandboxed compiler as prod.
  if (urlBase === '/preview/tikz' && method === 'post') {
    try {
      return ok(await previewTikzSnippet(String(body.code || '')), config);
    } catch (error) {
      const code = error.code || (error.status === 503 ? 'TECTONIC_MISSING' : 'TIKZ_COMPILE_FAILED');
      const message = (error.message || 'Diagram preview failed.').slice(0, 1000);
      return fail(error.status || 500, { error: { code, message } }, config);
    }
  }

  if (urlBase === '/discussions/team-chat' && method === 'post') {
    const text = String(body.body || '')
      .trim()
      .slice(0, 8000);
    const attachment = typeof body.attachment === 'object' ? body.attachment : null;
    const title = String(body.title || text.slice(0, 60) || (attachment?.name || 'Team message'))
      .trim()
      .slice(0, 200);
    if (!text && !attachment) return fail(400, { error: 'Message body is required.' }, config);
    const post = {
      id: `disc-team-chat-${Date.now()}`,
      organizationId: state.organization.current.id,
      boardId: null,
      authorId: DEMO_USER.id,
      title,
      body: text,
      attachment,
      tags: [],
      mentionTokens: [],
      votes: [],
      reactions: [],
      comments: [],
      isTeamChat: true,
      channelPath:
        typeof body.channelPath === 'string' && body.channelPath.startsWith('/')
          ? body.channelPath.slice(0, 255)
          : null,
      tournamentCode:
        String(body.tournamentCode || '')
          .trim()
          .slice(0, 64) || null,
      isArchived: false,
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
      lastActivityAt: new Date(demoClock()).toISOString(),
    };
    state.discussions.posts.unshift(post);
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const teamChatCommentMatch = matchesRoute(urlBase, '/discussions/team-chat/:id/comments');
  if (teamChatCommentMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatCommentMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    const text = String(body.body || '')
      .trim()
      .slice(0, 8000);
    if (!text) return fail(400, { error: 'Reply body is required.' }, config);
    const comment = {
      id: `disc-team-comment-${Date.now()}`,
      authorId: DEMO_USER.id,
      parentId: body.parentId || null,
      body: text,
      votes: [],
      reactions: [],
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
    };
    post.comments = [...(post.comments || []), comment];
    post.lastActivityAt = new Date(demoClock()).toISOString();
    return ok(
      serializeDemoDiscussionPost(state, post).comments.find((entry) => entry.id === comment.id),
      config
    );
  }

  const teamChatPostReactionMatch = matchesRoute(urlBase, '/discussions/team-chat/:id/reactions');
  if (teamChatPostReactionMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatPostReactionMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    const reaction = String(body.reaction || '👍');
    const exists = (post.reactions || []).some(
      (entry) => entry.userId === DEMO_USER.id && entry.reaction === reaction
    );
    post.reactions = exists
      ? (post.reactions || []).filter(
          (entry) => !(entry.userId === DEMO_USER.id && entry.reaction === reaction)
        )
      : [...(post.reactions || []), { userId: DEMO_USER.id, reaction }];
    return ok({ active: !exists }, config);
  }

  const teamChatCommentReactionMatch = matchesRoute(urlBase, '/discussions/team-chat/comments/:id/reactions');
  if (teamChatCommentReactionMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === teamChatCommentReactionMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === teamChatCommentReactionMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    const reaction = String(body.reaction || '👍');
    const exists = (comment.reactions || []).some(
      (entry) => entry.userId === DEMO_USER.id && entry.reaction === reaction
    );
    comment.reactions = exists
      ? (comment.reactions || []).filter(
          (entry) => !(entry.userId === DEMO_USER.id && entry.reaction === reaction)
        )
      : [...(comment.reactions || []), { userId: DEMO_USER.id, reaction }];
    return ok({ active: !exists }, config);
  }

  const teamChatPostArchiveMatch = matchesRoute(urlBase, '/discussions/team-chat/:id/archive');
  if (teamChatPostArchiveMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatPostArchiveMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.isArchived = true;
    post.archivedAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const teamChatPostUnarchiveMatch = matchesRoute(urlBase, '/discussions/team-chat/:id/unarchive');
  if (teamChatPostUnarchiveMatch && method === 'post') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatPostUnarchiveMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.isArchived = false;
    post.archivedAt = null;
    post.lastActivityAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const teamChatPostPatchMatch = matchesRoute(urlBase, '/discussions/team-chat/:id');
  if (teamChatPostPatchMatch && method === 'patch') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatPostPatchMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    if (body.title !== undefined)
      post.title = String(body.title || '')
        .trim()
        .slice(0, 200);
    if (body.body !== undefined)
      post.body = String(body.body || '')
        .trim()
        .slice(0, 8000);
    if (body.tournamentCode !== undefined)
      post.tournamentCode =
        String(body.tournamentCode || '')
          .trim()
          .slice(0, 64) || null;
    post.updatedAt = new Date(demoClock()).toISOString();
    post.lastActivityAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const teamChatCommentPatchMatch = matchesRoute(urlBase, '/discussions/team-chat/comments/:id');
  if (teamChatCommentPatchMatch && method === 'patch') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === teamChatCommentPatchMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === teamChatCommentPatchMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    comment.body = String(body.body || '')
      .trim()
      .slice(0, 8000);
    comment.updatedAt = new Date(demoClock()).toISOString();
    return ok(
      serializeDemoDiscussionPost(state, post).comments.find((entry) => entry.id === comment.id),
      config
    );
  }

  const teamChatPostDeleteMatch = matchesRoute(urlBase, '/discussions/team-chat/:id');
  if (teamChatPostDeleteMatch && method === 'delete') {
    const post = state.discussions.posts.find((entry) => entry.id === teamChatPostDeleteMatch[0]);
    if (!post) return fail(404, { error: 'Post not found.' }, config);
    post.isDeleted = true;
    post.deletedAt = new Date(demoClock()).toISOString();
    return ok(serializeDemoDiscussionPost(state, post), config);
  }

  const teamChatCommentDeleteMatch = matchesRoute(urlBase, '/discussions/team-chat/comments/:id');
  if (teamChatCommentDeleteMatch && method === 'delete') {
    const post = state.discussions.posts.find((entry) =>
      (entry.comments || []).some((comment) => comment.id === teamChatCommentDeleteMatch[0])
    );
    const comment = post?.comments.find((entry) => entry.id === teamChatCommentDeleteMatch[0]);
    if (!comment) return fail(404, { error: 'Reply not found.' }, config);
    comment.isDeleted = true;
    comment.deletedAt = new Date(demoClock()).toISOString();
    return ok(
      serializeDemoDiscussionPost(state, post).comments.find((entry) => entry.id === comment.id),
      config
    );
  }

  if (urlBase === '/discussions/team-chat/clear' && method === 'delete') {
    state.discussions.posts.forEach((post) => {
      if (post.isTeamChat) {
        post.isDeleted = true;
        post.deletedAt = new Date(demoClock()).toISOString();
      }
    });
    return ok({ ok: true, cleared: true }, config);
  }

  if (urlBase === '/discussions/boards' && method === 'post') {
    const slug =
      String(body.slug || body.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `board-${Date.now()}`;
    const board = {
      id: `disc-board-${Date.now()}`,
      organizationId: state.organization.current.id,
      slug,
      name: `PROSE/${slug}`,
      kind: body.kind === 'announcement' ? 'announcement' : 'text',
      description: body.description || '',
      isDefault: false,
    };
    state.discussions.boards.push(board);
    return ok(board, config);
  }

  const discussionRequestMatch = matchesRoute(urlBase, '/discussions/board-requests/:id');
  if (discussionRequestMatch && method === 'patch') {
    const request = state.discussions.requests.find((entry) => entry.id === discussionRequestMatch[0]);
    if (!request) return fail(404, { error: 'Request not found.' }, config);
    request.status = body.status === 'denied' ? 'denied' : 'approved';
    return ok({ request, board: null }, config);
  }

  if (urlBase === '/discussions/conversations' && method === 'post') {
    const memberIds = [...new Set([DEMO_USER.id, ...(Array.isArray(body.memberIds) ? body.memberIds : [])])];
    if (memberIds.length < 2) return fail(400, { error: 'Choose at least one teammate.' }, config);
    const conversation = {
      id: `disc-convo-${Date.now()}`,
      organizationId: state.organization.current.id,
      title: body.title || '',
      kind:
        body.isPrivateChannel === true && body.kind === 'announcement' ? 'announcement' : 'text',
      isGroup: body.isPrivateChannel === true || memberIds.length > 2,
      memberIds,
      messages:
        body.isPrivateChannel === true && !body.body
          ? []
          : [
              {
                id: `disc-msg-${Date.now()}`,
                senderId: DEMO_USER.id,
                body: body.body || '',
                createdAt: new Date(demoClock()).toISOString(),
              },
            ],
      lastMessageAt: new Date(demoClock()).toISOString(),
      createdAt: new Date(demoClock()).toISOString(),
    };
    state.discussions.conversations.unshift(conversation);
    return ok(serializeDemoConversation(state, conversation), config);
  }

  const discussionAddMemberMatch = matchesRoute(urlBase, '/discussions/conversations/:id/members');
  if (discussionAddMemberMatch && method === 'post') {
    const conversation = state.discussions.conversations.find(
      (entry) => entry.id === discussionAddMemberMatch[0]
    );
    if (!conversation) return fail(404, { error: 'Conversation not found.' }, config);
    const memberId = String(body.memberId || body.userId || '').trim();
    if (memberId) {
      conversation.memberIds = [...new Set([...(conversation.memberIds || []), memberId])];
      conversation.isGroup = true;
    }
    return ok({ ok: true, memberId }, config);
  }

  const discussionMessageMatch = matchesRoute(urlBase, '/discussions/conversations/:id/messages');
  if (discussionMessageMatch && method === 'post') {
    const conversation = state.discussions.conversations.find(
      (entry) => entry.id === discussionMessageMatch[0]
    );
    if (!conversation) return fail(404, { error: 'Conversation not found.' }, config);
    const message = {
      id: `disc-msg-${Date.now()}`,
      senderId: DEMO_USER.id,
      body: body.body || '',
      createdAt: new Date(demoClock()).toISOString(),
    };
    conversation.messages.push(message);
    conversation.lastMessageAt = message.createdAt;
    return ok({ ...message, sender: DEMO_USER }, config);
  }

  const discussionMessageDeleteMatch = matchesRoute(urlBase, '/discussions/messages/:id');
  if (discussionMessageDeleteMatch && method === 'delete') {
    state.discussions.conversations.forEach((conversation) => {
      const message = (conversation.messages || []).find(
        (entry) => entry.id === discussionMessageDeleteMatch[0]
      );
      if (message) {
        message.isDeleted = true;
        message.deletedAt = new Date(demoClock()).toISOString();
      }
    });
    return ok({ ok: true }, config);
  }

  const orgThemeMatch = matchesRoute(urlBase, '/organizations/:id/theme');
  if (orgThemeMatch && method === 'patch') {
    // Mirror PATCH /organizations/:id/theme: light/dark palettes plus logo,
    // where an empty string clears the mark.
    const nextLogoUrl =
      body.logoUrl !== undefined
        ? body.logoUrl
          ? String(body.logoUrl).trim()
          : null
        : state.organization.current.logoUrl;
    state.organization.current = {
      ...state.organization.current,
      theme: { ...state.organization.current.theme, ...(body.lightTheme || body) },
      lightTheme: body.lightTheme || state.organization.current.lightTheme,
      darkTheme: body.darkTheme || state.organization.current.darkTheme,
      logoUrl: nextLogoUrl ?? null,
    };
    return ok(state.organization.current, config);
  }
  const orgPolicyMatch = matchesRoute(urlBase, '/organizations/:id/problem-id-policy');
  if (orgPolicyMatch && method === 'patch') {
    state.organization.current = {
      ...state.organization.current,
      problemIdPolicy: body.problemIdPolicy || state.organization.current.problemIdPolicy,
      problemIdPrefix: body.problemIdPrefix || state.organization.current.problemIdPrefix,
    };
    const regeneration = regenerateDemoProblemIds(state);
    return ok(
      {
        ...state.organization.current,
        regeneratedProblems: regeneration.changed,
        totalProblems: regeneration.total,
      },
      config
    );
  }

  if (method === 'post' && urlBase === '/user/notifications/bulk') {
    let operation;
    try { operation = bulkNotificationAction(body); }
    catch (error) { return fail(400, { error: error.message }, config); }
    state.notifications.current = state.notifications.current.filter((n) => !isArchiveExpired(n));
    const own = state.notifications.current.filter((n) => n.userId === DEMO_USER.id && operation.ids.includes(n.id));
    if (own.length !== operation.ids.length) return fail(404, { error: 'Notification not found' }, config);
    state.notifications.current = operation.action === 'delete'
      ? state.notifications.current.filter((n) => !operation.ids.includes(n.id))
      : state.notifications.current.map((n) => operation.ids.includes(n.id) ? { ...n, ...operation.data } : n);
    return ok({ ok: true, updated: own.length }, config);
  }

  const notificationMatch = matchesRoute(urlBase, '/user/notifications/:id/read');
  if (notificationMatch && method === 'patch') {
    if (body.isRead !== undefined && typeof body.isRead !== 'boolean') return fail(400, { error: 'isRead must be true or false.' }, config);
    const notification = state.notifications.current.find((n) => n.id === notificationMatch[0] && n.userId === DEMO_USER.id && !isArchiveExpired(n));
    if (!notification) return fail(404, { error: 'Notification not found' }, config);
    notification.isRead = body.isRead ?? true;
    return ok(notification, config);
  }

  // The Inbox's single-action read: the sandbox answers it so the button works
  // in the demo rather than silently failing against a real endpoint.
  // Settings → Appearance saves a light-theme override through the real
  // client path. The sandbox merges it into the demo user's preferences so
  // the theme actually changes; null clears the override, as in the real app.
  if (method === 'patch' && urlBase === '/user/preferences') {
    const me = state.users.current.find((user) => user.id === DEMO_USER.id);
    const prefs = (body && body.preferences && typeof body.preferences === 'object') ? body.preferences : null;
    if (!prefs) return fail(400, { error: 'Preferences must be an object.' }, config);
    if (me) {
      me.preferences = { ...(me.preferences || {}), ...prefs };
      if (prefs.themeOverride === null) me.preferences.themeOverride = null;
    }
    return ok({ ok: true, preferences: me ? me.preferences : {} }, config);
  }

  // Settings → Scout writes the same account settings shape as production,
  // so the panel's instructions and memory switch work in the demo too.
  if (method === 'put' && urlBase === '/ai/scout/settings') {
    const me = state.users.current.find((user) => user.id === DEMO_USER.id);
    const validation = validateScoutSettings(body || {});
    if (!validation.ok) {
      return fail(
        400,
        { error: { code: validation.code, message: validation.message } },
        config
      );
    }
    if (me) me.preferences = writeScoutSettings(me.preferences, validation.value);
    return ok(
      { success: true, settings: readScoutSettings(me?.preferences) },
      config
    );
  }

  const demoDraftAccessRequestMatch = matchesRoute(urlBase, '/user/drafts/:ownerId/:draftId/request-access');
  if (method === 'post' && demoDraftAccessRequestMatch) {
    const [ownerId, draftId] = demoDraftAccessRequestMatch;
    if (!ownerId || !draftId || ownerId === DEMO_USER.id) {
      return fail(404, { error: 'Draft not found.' }, config);
    }
    const share = (state.draftShares?.current || []).find(
      (entry) =>
        String(entry.ownerId) === String(ownerId) &&
        String(entry.draftId) === String(draftId) &&
        String(entry.recipientId) === String(DEMO_USER.id)
    );
    if (!share) return fail(404, { error: 'Draft not found.' }, config);
    const ownerScratchpad = demoScratchpadFor(state, ownerId);
    const draft = (ownerScratchpad.files || []).find((file) => String(file.id) === String(draftId));
    if (!draft) return fail(404, { error: 'Draft not found.' }, config);
    const now = new Date(demoClock()).toISOString();
    const actionPath = `/drafts/${encodeURIComponent(draftId)}`;
    const recent = state.notifications.current.find(
      (notification) =>
        String(notification.userId) === String(ownerId) &&
        notification.type === 'draft_access_request' &&
        notification.actionPath === actionPath
    );
    if (!recent) {
      state.notifications.current.push({
        id: `demo-draft-request-${draftId}`,
        userId: ownerId,
        organizationId: DEMO_ORGANIZATION.id,
        type: 'draft_access_request',
        title: 'Edit access requested',
        message: `${demoPersonName(DEMO_USER)} requested edit access to “${String(draft.name || 'your draft').trim() || 'your draft'}”.`,
        actionPath,
        isRead: false,
        archivedAt: null,
        createdAt: now,
      });
    }
    return ok({ ok: true, requestedAt: recent?.createdAt || now }, config);
  }

  const demoDraftShareMatch = matchesRoute(urlBase, '/user/drafts/:id/shares');
  if (method === 'put' && demoDraftShareMatch) {
    const draftId = demoDraftShareMatch[0];
    const scratchpad = demoScratchpadFor(state, DEMO_USER.id);
    const draft = (scratchpad.files || []).find((file) => String(file.id) === String(draftId));
    if (!draft) return fail(404, { error: 'Draft not found.' }, config);
    if (!Array.isArray(body?.recipientIds)) {
      return fail(400, { error: 'Send a list of people to share with.' }, config);
    }
    const allowed = new Set(
      state.users.current.filter((person) => person.id !== DEMO_USER.id).map((person) => person.id)
    );
    const recipientIds = [...new Set(body.recipientIds.map(String))].filter((id) => allowed.has(id));
    const editorIds = draft.problem
      ? []
      : [...new Set((Array.isArray(body.editorIds) ? body.editorIds : []).map(String))]
          .filter((id) => recipientIds.includes(id));
    const now = new Date(demoClock()).toISOString();
    state.draftShares = state.draftShares || { current: [] };
    state.draftShares.current = state.draftShares.current.filter(
      (share) => !(share.ownerId === DEMO_USER.id && String(share.draftId) === String(draftId))
    );
    state.draftShares.current.push(
      ...recipientIds.map((recipientId) => ({
        id: `draft-share-${draftId}-${recipientId}`,
        ownerId: DEMO_USER.id,
        draftId,
        recipientId,
        canEdit: editorIds.includes(recipientId),
        createdAt: now,
      }))
    );
    return ok({ ok: true, recipientIds, editorIds, recipientCount: recipientIds.length }, config);
  }

  const demoSharedDraftMatch = matchesRoute(urlBase, '/user/shared-drafts/:ownerId/:draftId');
  if (method === 'put' && demoSharedDraftMatch) {
    const [ownerId, draftId] = demoSharedDraftMatch;
    const share = (state.draftShares?.current || []).find(
      (entry) =>
        String(entry.ownerId) === String(ownerId) &&
        String(entry.draftId) === String(draftId) &&
        String(entry.recipientId) === String(DEMO_USER.id) &&
        entry.canEdit === true
    );
    if (!share) return fail(403, { error: 'You do not have edit access to this draft.' }, config);
    const scratchpad = demoScratchpadFor(state, ownerId);
    const draft = (scratchpad.files || []).find((file) => String(file.id) === String(draftId));
    if (!draft) return fail(404, { error: 'Draft not found.' }, config);
    if (draft.problem) return fail(400, { error: 'Problem drafts stay view only in a shared draft.' }, config);
    if (typeof body?.content === 'string' && body.content.length > 500 * 1024) {
      return fail(413, { error: 'Draft content exceeds the 500KB limit' }, config);
    }
    const updatedAt = new Date(demoClock()).toISOString();
    if (typeof body?.name === 'string' && body.name.trim()) draft.name = body.name.trim().slice(0, 180);
    if (typeof body?.content === 'string') draft.content = body.content;
    if (Array.isArray(body?.tags)) {
      draft.tags = body.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 12);
    }
    draft.updatedAt = updatedAt;
    scratchpad.updatedAt = updatedAt;
    return ok({ ok: true, updatedAt, name: draft.name, content: draft.content, tags: draft.tags || [], canEdit: true }, config);
  }

  if (method === 'put' && urlBase === '/user/scratchpad') {
    const me = state.users.current.find((user) => user.id === DEMO_USER.id);
    const now = new Date(demoClock()).toISOString();
    if (me) {
      me.preferences = {
        ...(me.preferences || {}),
        scratchpad: {
          content: typeof body?.content === 'string' ? body.content : '',
          files: Array.isArray(body?.files) ? body.files : undefined,
          activeFileId: typeof body?.activeFileId === 'string' ? body.activeFileId : undefined,
          updatedAt: now,
        },
      };
    }
    return ok({ success: true, updatedAt: now }, config);
  }

  // The sandbox answers the real Settings save (PUT /user/profile, the exact
  // client path) by mutating its own user record, so "Profile saved." is true
  // inside the demo and the header/initials follow along.
  if (method === 'put' && urlBase === '/user/profile') {
    const me = state.users.current.find((user) => user.id === DEMO_USER.id);
    if (me) {
      if (typeof body.firstName === 'string' && body.firstName.trim()) me.firstName = body.firstName.trim();
      if (typeof body.lastName === 'string' && body.lastName.trim()) me.lastName = body.lastName.trim();
      if (typeof body.initials === 'string' && body.initials.trim()) me.initials = body.initials.trim().slice(0, 4);
      if (typeof body.mathExp === 'string') me.mathExp = body.mathExp;
      // Profile photo: the sandbox has no object store, so the client sends a
      // downscaled data URL and it lives on the in-memory user. Same validator
      // as the real route so demo rejections match production.
      const photo = normalizeProfilePhoto(body.photoUrl);
      if (photo.error) return fail(400, { error: photo.error }, config);
      if (photo.value !== undefined) me.photoUrl = photo.value;
    }
    return ok({ success: true }, config);
  }

  if (method === 'post' && urlBase === '/user/notifications/read-all') {
    let updated = 0;
    state.notifications.current = state.notifications.current.map((notification) => {
      if (notification.userId !== DEMO_USER.id || notification.archivedAt || notification.isRead === (body.isRead ?? true)) return notification;
      updated += 1;
      return { ...notification, isRead: body.isRead ?? true };
    });
    return ok({ ok: true, updated }, config);
  }

  if (method === 'delete' && urlBase === '/user/notifications') {
    let deleted = 0;
    const archivedAt = new Date(demoClock()).toISOString();
    state.notifications.current = state.notifications.current.map((notification) => {
      if (notification.userId !== DEMO_USER.id || notification.archivedAt || !notification.isRead) return notification;
      deleted += 1;
      return { ...notification, archivedAt };
    });
    return ok({ ok: true, deleted }, config);
  }

  const notificationDeleteMatch = matchesRoute(urlBase, '/user/notifications/:id');
  if (notificationDeleteMatch && method === 'delete') {
    const notification = state.notifications.current.find((n) => n.id === notificationDeleteMatch[0] && n.userId === DEMO_USER.id && !isArchiveExpired(n));
    if (!notification) return fail(404, { error: 'Notification not found' }, config);
    notification.archivedAt = new Date().toISOString();
    return ok({ ok: true }, config);
  }

  // Saved views. The sandbox mutates its own copy, so a reviewer can save,
  // share, and delete a view and watch the list respond.
  if (method === 'post' && urlBase === '/views') {
    const name = String(body?.name || '').trim().slice(0, 60);
    if (!name) return fail(400, { error: 'A view needs a name.' }, config);
    const created = {
      id: `demo-view-${randomUUID()}`,
      organizationId: state.organization.current.id,
      createdById: DEMO_USER.id,
      name,
      surface: body?.surface === 'problems' || !body?.surface ? 'problems' : String(body.surface),
      filters: body?.filters && typeof body.filters === 'object' ? body.filters : {},
      isShared: body?.isShared === true,
      isOwner: true,
      creator: { id: DEMO_USER.id, initials: DEMO_USER.initials || 'JL' },
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
    };
    state.views.current = [...state.views.current, created];
    return ok(created, config);
  }

  const viewMatch = matchesRoute(urlBase, '/views/:id');
  if (viewMatch && method === 'patch') {
    const view = state.views.current.find((entry) => entry.id === viewMatch[0]);
    if (!view) return fail(404, { error: 'Saved view not found.' }, config);
    if (!view.isOwner) {
      return fail(403, { error: 'Only the person who saved this view can change it.' }, config);
    }
    if (body?.name !== undefined) view.name = String(body.name).trim().slice(0, 60) || view.name;
    if (body?.isShared !== undefined) view.isShared = body.isShared === true;
    if (body?.filters && typeof body.filters === 'object') view.filters = body.filters;
    view.updatedAt = new Date(demoClock()).toISOString();
    return ok(view, config);
  }

  if (viewMatch && method === 'delete') {
    const view = state.views.current.find((entry) => entry.id === viewMatch[0]);
    if (!view) return fail(404, { error: 'Saved view not found.' }, config);
    if (!view.isOwner) {
      return fail(403, { error: 'Only the person who saved this view can delete it.' }, config);
    }
    state.views.current = state.views.current.filter((entry) => entry.id !== viewMatch[0]);
    return ok({ ok: true }, config);
  }

  // CSV import — reuses the real parser so the demo preview/commit behaves
  // exactly like production (formula-injection flags, per-row errors).
  if (method === 'post' && urlBase === '/import/preview') {
    const fileName = String(body.fileName || '').toLowerCase();
    const fileExtension = fileName.includes('.') ? fileName.split('.').pop() : '';
    let csv = typeof body.csv === 'string' ? body.csv : '';

    if (typeof body.fileBase64 === 'string' && body.fileBase64) {
      const buffer = Buffer.from(body.fileBase64, 'base64');
      if (fileExtension === 'csv') {
        csv = buffer.toString('utf8');
      } else if (fileExtension === 'tex' || fileExtension === 'zip') {
        const problems =
          fileExtension === 'zip'
            ? parseZipProblems(buffer)
            : splitTexProblems(buffer.toString('utf8'), { fileName: body.fileName });
        const rows = problems.map((problem, index) => ({
          index,
          valid: Boolean(String(problem.latex || '').trim()),
          errors: String(problem.latex || '').trim() ? [] : ['Missing problem content.'],
          payload: problem,
          latex: problem.latex,
          solution: problem.solution,
          answer: problem.answer,
          notes: problem.notes,
          topics: problem.topics,
          difficulty: problem.difficulty ?? problem.quality,
          quality: problem.difficulty ?? problem.quality,
          stage: problem.stage,
          examType: problem.examType,
        }));
        return ok(
          {
            rows,
            validCount: rows.filter((row) => row.valid).length,
            errorCount: rows.filter((row) => !row.valid).length,
            source: fileExtension,
          },
          config
        );
      } else if (fileExtension === 'pdf') {
        return fail(
          400,
          { error: 'PDF rebuild is not available in the demo. Import a CSV, TeX or ZIP source instead.' },
          config
        );
      } else {
        return fail(400, { error: 'Upload a CSV, TeX or ZIP source file.' }, config);
      }
    }

    const report = buildImportReport(csv);
    if (report.truncated || report.reason) {
      return fail(
        400,
        { error: report.reason === 'empty' ? 'The file is empty.' : 'The file could not be imported.' },
        config
      );
    }
    const rows = report.rows.map(({ index, payload, errors, valid }) => ({
      index,
      valid,
      errors,
      // The real preview returns the normalized payload and the commit accepts
      // it back; keep the demo contract identical so Import exercises the same
      // client path instead of relying on a hidden CSV fallback.
      payload,
      latex: String(payload?.latex || '').slice(0, 200),
      topics: payload?.topics || [],
      difficulty: payload?.difficulty ?? payload?.quality,
      quality: payload?.difficulty ?? payload?.quality,
      stage: payload?.stage,
    }));
    return ok({ rows, validCount: report.validCount, errorCount: report.errorCount }, config);
  }

  if (method === 'post' && urlBase === '/import/commit') {
    let commitRows;
    let skipped;
    if (Array.isArray(body.rows) && body.rows.length > 0) {
      commitRows = body.rows
        .filter((row) => row && row.valid !== false && row.payload?.valid !== false)
        .filter((row) => String(row.payload?.latex || '').trim())
        .filter((row) => (row.payload?.topics || []).length > 0)
        .map((row, index) => ({ index: row.index || index + 1, payload: row.payload }));
      skipped = body.rows.length - commitRows.length;
    } else {
      const csv = typeof body.csv === 'string' ? body.csv : '';
      const report = buildImportReport(csv);
      if (report.truncated || report.reason) {
        return fail(400, { error: 'The file could not be imported.' }, config);
      }
      commitRows = report.rows.filter((row) => row.valid).map((row) => ({ index: row.index, payload: row.payload }));
      skipped = report.errorCount;
    }
    if (commitRows.length === 0) {
      return fail(400, { error: 'No valid rows to import.' }, config);
    }
    const created = [];
    for (const row of commitRows) {
      const payload = row.payload || {};
      const newId = nextProblemId(state.problems.current);
      const author = {
        id: DEMO_USER.id,
        firstName: DEMO_USER.firstName,
        lastName: DEMO_USER.lastName,
        initials: DEMO_USER.initials,
      };
      const displayId = demoGenerateDisplayId(state, { ...payload, id: newId, author });
      state.problems.current.push({
        ...payload,
        id: newId,
        displayId,
        displayIdAliases: [],
        organizationId: state.organization.current.id,
        authorId: DEMO_USER.id,
        author,
        stage: payload.stage || 'Idea',
        archiveStatus: 'Active',
        feedbacks: [],
        officialPlacements: [],
        createdAt: new Date(demoClock()).toISOString(),
        updatedAt: new Date(demoClock()).toISOString(),
      });
      created.push({ index: row.index, displayId });
    }
    return ok(
      {
        created: created.length,
        skipped,
        failed: 0,
        createdRows: created,
        failedRows: [],
      },
      config
    );
  }

  if (method === 'post' && (urlBase === '/problems/sweep-stale-reviews' || urlBase === '/problem/sweep-stale-reviews')) {
    return ok({ ok: true, notifiedProblems: [], notificationsSent: 0 }, config);
  }

  if (method === 'post' && (urlBase === '/problems' || urlBase === '/problem')) {
    const newId = nextProblemId(state.problems.current);
    const diff = String(body.difficulty || body.quality || '5');
    const latex = String(body.latex || '');
    const authorElo = DEMO_USER.authorElo || 1534;
    const eloRating = calculateInitialProblemElo({
      difficulty: diff,
      latex,
      authorElo,
    });
    const problem = {
      ...body,
      id: newId,
      displayId: demoGenerateDisplayId(state, {
        ...body,
        id: newId,
        author: {
          id: DEMO_USER.id,
          firstName: DEMO_USER.firstName,
          lastName: DEMO_USER.lastName,
          initials: DEMO_USER.initials,
        },
      }),
      displayIdAliases: [],
      organizationId: state.organization.current.id,
      authorId: DEMO_USER.id,
      author: {
        id: DEMO_USER.id,
        firstName: DEMO_USER.firstName,
        lastName: DEMO_USER.lastName,
        initials: DEMO_USER.initials,
      },
      difficulty: diff,
      quality: diff,
      eloRating,
      eloConfidence: 0.55,
      eloAttempts: 0,
      isProvisional: true,
      stage: body.stage || 'Idea',
      examType: body.examType || 'Numerical Answer',
      subtasks: body.subtasks || [],
      topics: (Array.isArray(body.topics) && body.topics.length) ? body.topics : ['Idea'],
      solution: body.solution || '',
      answer: body.answer || '',
      notes: body.notes || '',
      createdAt: new Date(demoClock()).toISOString(),
      updatedAt: new Date(demoClock()).toISOString(),
      feedbacks: [],
    };
    state.problems.current.push(problem);
    // A published problem updates the Scout questions asked from Write
    // Problem, matching the production route's saved-context retargeting.
    try {
      const draftKeys = Array.isArray(body?.sourceDraftKeys)
        ? body.sourceDraftKeys
            .map((key) => String(key || '').trim().slice(0, 80))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      const options = {
        problemId: problem.id,
        problemDisplayId: problem.displayId,
        draftKeys,
        latex,
      };
      for (const thread of demoScoutThreads(state)) {
        for (const message of Array.isArray(thread.messages) ? thread.messages : []) {
          const trace = retargetScoutWriteMessage(message, options);
          if (trace) message.trace = trace;
        }
      }
    } catch { /* Scout refresh is best-effort */ }
    return ok(problem, config);
  }

  const archiveMatch = matchesRoute(urlBase, '/problems/:id/archive');
  if (archiveMatch && (method === 'put' || method === 'patch')) {
    const idx = findProblemIndex(state.problems.current, archiveMatch[0]);
    if (idx === -1) return fail(404, { error: 'Item not found' }, config);
    const archived = {
      ...state.problems.current[idx],
      stage: 'Archived',
      archiveStatus: body.archiveStatus || 'Retired',
      archiveReason: body.reason || body.archiveReason || '',
      archivedAt: new Date(demoClock()).toISOString(),
      archivedById: DEMO_USER.id,
    };
    state.problems.current.splice(idx, 1);
    state.archived.current.push(archived);
    return ok({ message: 'Item archived', problem: archived }, config);
  }

  const unarchiveMatch = matchesRoute(urlBase, '/problems/:id/unarchive');
  if (unarchiveMatch && (method === 'put' || method === 'patch')) {
    const idx = findProblemIndex(state.archived.current, unarchiveMatch[0]);
    if (idx === -1) return fail(404, { error: 'Item not found' }, config);
    const restored = {
      ...state.archived.current[idx],
      stage: 'Idea',
      archiveStatus: 'Active',
      restoredAt: new Date(demoClock()).toISOString(),
      restoredById: DEMO_USER.id,
    };
    state.archived.current.splice(idx, 1);
    state.problems.current.push(restored);
    return ok({ message: 'Item restored', problem: restored }, config);
  }

  const presenceMatch = matchesRoute(urlBase, '/problems/:id/presence');
  if (presenceMatch && method === 'post') {
    const found = findProblem(state.problems.current.concat(state.archived.current), presenceMatch[0]);
    if (!found) return fail(404, { error: 'Item not found' }, config);
    return ok(
      {
        viewers: [{ userId: DEMO_USER.id, name: `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim() }],
      },
      config
    );
  }

  const problemEditMatch = matchesRoute(urlBase, '/problems/:id') || matchesRoute(urlBase, '/problem/:id');
  if (problemEditMatch && ['put', 'patch', 'delete'].includes(method)) {
    const activeIdx = findProblemIndex(state.problems.current, problemEditMatch[0]);
    const archivedIdx = findProblemIndex(state.archived.current, problemEditMatch[0]);
    const list = activeIdx >= 0 ? state.problems.current : state.archived.current;
    const idx = activeIdx >= 0 ? activeIdx : archivedIdx;
    if (idx === -1) return fail(404, { error: 'Item not found' }, config);
    if (method === 'delete') {
      list.splice(idx, 1);
      return ok({ success: true }, config);
    }
    const before = list[idx];
    const nextDiff = body.difficulty !== undefined ? String(body.difficulty) : before.difficulty;
    const nextLatex = body.latex !== undefined ? String(body.latex) : before.latex;
    const nextElo = (before.eloAttempts || 0) === 0
      ? calculateInitialProblemElo({
          difficulty: nextDiff,
          latex: nextLatex,
          authorElo: DEMO_USER.authorElo || 1534,
        })
      : before.eloRating;
    const updated = {
      ...before,
      ...body,
      difficulty: nextDiff,
      quality: nextDiff,
      eloRating: nextElo,
      updatedAt: new Date(demoClock()).toISOString(),
      lastEditedById: DEMO_USER.id,
      lastEditedAt: new Date(demoClock()).toISOString(),
      lastEditedByName: `${DEMO_USER.firstName} ${DEMO_USER.lastName}`.trim(),
    };
    appendDemoRevision(state, before, updated, body.commitMessage, body.scoutAssisted === true);
    list[idx] = updated;
    return ok(updated, config);
  }

  const attemptPostMatch = matchesRoute(urlBase, '/feedback/:problemId/attempt');
  if (method === 'post' && attemptPostMatch) {
    const pid = attemptPostMatch[0];
    const problem = findProblem(state.problems.current, pid);
    if (!problem) return fail(404, { error: 'Item not found' }, config);
    const work = String(body.work || '').trim();
    const answer = String(body.answer || '').trim();
    if (!work || !answer) {
      return fail(400, { error: 'Add your work and an answer before submitting.' }, config);
    }
    const attempts = state.reviewAttempts?.current || (state.reviewAttempts = { current: [] }).current;
    const existing = attempts.find(
      (a) =>
        (a.userId === config.user?.id || a.userId === 'demo-user' || a.userId === DEMO_USER.id) &&
        (a.problemId === problem.id || a.displayId === problem.displayId)
    );
    if (existing) {
      return fail(409, {
        error: { code: 'ATTEMPT_ALREADY_RECORDED', message: 'This attempt has already been recorded.' },
        attemptId: existing.id,
      }, config);
    }
    const grade = gradeAnswer({ answer, officialAnswer: problem.answer || '' });
    const attempt = {
      id: `att-demo-${Date.now()}`,
      problemId: problem.id,
      displayId: problem.displayId,
      userId: config.user?.id || DEMO_USER.id,
      work,
      answer,
      score: grade.score,
      summary: grade.summary,
      status: grade.status,
      images: Array.isArray(body.images) ? body.images.slice(0, 5) : [],
      appealedAt: null,
      createdAt: new Date().toISOString(),
    };
    attempts.push(attempt);
    return ok(
      {
        attemptId: attempt.id,
        score: grade.score,
        summary: grade.summary,
        status: grade.status,
        appealedAt: null,
      },
      config,
      201
    );
  }

  const attemptDeleteMatch = matchesRoute(urlBase, '/feedback/attempts/:attemptId');
  if (method === 'delete' && attemptDeleteMatch) {
    const attempts = state.reviewAttempts?.current || [];
    const index = attempts.findIndex(
      (entry) =>
        entry.id === attemptDeleteMatch[0] &&
        (entry.userId === config.user?.id || entry.userId === 'demo-user' || entry.userId === DEMO_USER.id)
    );
    if (index < 0) return fail(404, { error: 'Attempt not found.' }, config);
    const attempt = attempts[index];
    const filedReview = (state.myFeedback?.current || []).some(
      (feedback) =>
        feedback.problemId === attempt.problemId ||
        feedback.problem?.id === attempt.problemId
    );
    if (filedReview) {
      return fail(
        409,
        {
          error: {
            code: 'REVIEW_ALREADY_SUBMITTED',
            message: 'Your review is already filed, so its attempt can no longer be discarded.',
          },
        },
        config
      );
    }
    attempts.splice(index, 1);
    return ok({ ok: true }, config);
  }

  const attemptAppealMatch = matchesRoute(urlBase, '/feedback/attempts/:attemptId/appeal');
  const attemptGradeMatch = matchesRoute(urlBase, '/feedback/attempts/:attemptId/grade');
  if (method === 'patch' && attemptGradeMatch) {
    const attempts = state.reviewAttempts?.current || [];
    const attempt = attempts.find((entry) => entry.id === attemptGradeMatch[0]);
    if (!attempt) return fail(404, { error: 'Attempt not found.' }, config);
    if (typeof body.correct !== 'boolean') {
      return fail(400, { error: 'Choose whether the attempt was correct.' }, config);
    }
    if (body.correct) {
      attempt.score = 1;
      attempt.summary = 'Marked correct by reviewer.';
      attempt.isArithmeticError = false;
    } else {
      const problem = findProblem(state.problems.current, attempt.problemId || attempt.displayId);
      const grade = gradeAnswer({
        answer: attempt.answer,
        officialAnswer: problem?.answer || '',
        work: attempt.work || '',
        detectArithmetic: true,
      });
      if (grade.isArithmeticError) {
        attempt.score = grade.score ?? 0.7;
        attempt.isArithmeticError = true;
        attempt.summary = grade.summary || 'Minor arithmetic error — underlying reasoning is sound.';
      } else {
        attempt.score = 0;
        attempt.isArithmeticError = false;
        attempt.summary = 'Marked incorrect by reviewer.';
      }
    }
    attempt.status = 'graded';
    attempt.gradedAt = new Date().toISOString();
    return ok(
      {
        attemptId: attempt.id,
        score: attempt.score,
        summary: attempt.summary,
        status: attempt.status,
        isArithmeticError: attempt.isArithmeticError,
        appealedAt: attempt.appealedAt,
      },
      config
    );
  }

  if (method === 'post' && attemptAppealMatch) {
    const aid = attemptAppealMatch[0];
    const attempts = state.reviewAttempts?.current || [];
    const attempt = attempts.find((a) => a.id === aid);
    if (!attempt) return fail(404, { error: 'Attempt not found.' }, config);
    if (attempt.appealedAt) {
      return fail(409, { error: 'This attempt has already been appealed once.' }, config);
    }
    const reason = String(body.reason || '').trim();
    if (reason.length < 3 || reason.length > 1000) {
      return fail(400, { error: 'Explain your appeal in 1,000 characters or fewer.' }, config);
    }
    const problem = findProblem(state.problems.current, attempt.problemId || attempt.displayId);
    const grade = gradeAnswer({
      answer: attempt.answer,
      officialAnswer: problem?.answer || '',
      appealed: true,
    });
    attempt.score = grade.score;
    attempt.summary = grade.summary;
    attempt.status = grade.status;
    attempt.appealedAt = new Date().toISOString();
    attempt.appealReason = reason;
    return ok(
      {
        score: grade.score,
        summary: grade.summary,
        status: grade.status,
        appealedAt: attempt.appealedAt,
      },
      config
    );
  }

  const attemptUnsubmittedMatch = matchesRoute(urlBase, '/feedback/attempts/:attemptId/unsubmitted');
  if (method === 'delete' && attemptUnsubmittedMatch) {
    const aid = attemptUnsubmittedMatch[0];
    if (state.reviewAttempts?.current) {
      state.reviewAttempts.current = state.reviewAttempts.current.filter((a) => a.id !== aid);
    }
    return ok({ ok: true, deleted: true }, config);
  }

  if (method === 'post' && urlBase === '/feedback') {
    const problem = findProblem(state.problems.current, body.problemId);
    if (!problem) return fail(404, { error: 'Item not found' }, config);
    if (!isActiveWorkProblem(problem))
      return fail(400, { error: 'This item is no longer available for review.' }, config);
    if (String(problem.authorId) === String(DEMO_USER.id)) {
      return fail(403, { error: 'You cannot review your own problem.' }, config);
    }
    const alreadyReviewed = (problem.feedbacks || []).some(
      (entry) => String(entry.userId || entry.user?.id || '') === String(DEMO_USER.id)
    ) || state.myFeedback.current.some(
      (entry) =>
        String(entry.problemId || entry.problem?.id || '') === String(problem.id) ||
        String(entry.problem?.displayId || '') === String(problem.displayId)
    );
    if (alreadyReviewed) {
      return fail(409, { error: 'You have already reviewed this problem.' }, config);
    }

    let processedWork = typeof body.work === 'string' ? body.work.trim() : '';
    let processedFeedback = typeof body.feedback === 'string' ? body.feedback.trim() : '';
    let isEndorsement = Boolean(body.isEndorsement);

    if (Array.isArray(body.items) && body.items.length > 0) {
      const validItems = body.items
        .map((item) => {
          const rawText = typeof item?.text === 'string' ? item.text : (typeof item?.comment === 'string' ? item.comment : '');
          return {
            text: rawText.trim(),
            type: item?.type === 'Endorse' || item?.type === 'endorse' ? 'Endorse' : 'To do',
          };
        })
        .filter((item) => item.text);
      if (validItems.length) {
        processedFeedback = validItems.map((item) => item.text).join('\n');
        isEndorsement = validItems.every((item) => item.type === 'Endorse');
      }
      if (!processedWork) processedWork = 'Reviewed from the review workspace.';
    }
    if (!processedFeedback && typeof body.quality === 'string' && body.quality.trim()) {
      processedFeedback = `Quality assessment: ${body.quality.trim()}`;
    }
    if (!processedFeedback && !isEndorsement) {
      return fail(400, { error: 'Add at least one feedback item.' }, config);
    }
    if (!processedWork && !isEndorsement) {
      processedWork = 'Reviewed from the review workspace.';
    }

    const feedback = {
      id: `fb-demo-${Date.now()}`,
      problemId: problem.id,
      userId: DEMO_USER.id,
      reviewer: {
        id: DEMO_USER.id,
        firstName: DEMO_USER.firstName,
        lastName: DEMO_USER.lastName,
        initials: DEMO_USER.initials,
      },
      user: {
        id: DEMO_USER.id,
        firstName: DEMO_USER.firstName,
        lastName: DEMO_USER.lastName,
        initials: DEMO_USER.initials,
      },
      answer: body.answer || '',
      work: processedWork,
      feedback: processedFeedback,
      comment: processedFeedback,
      ratings: sanitizeDemoRatings(body.ratings),
      issueTags: Array.isArray(body.issueTags) ? body.issueTags : [],
      severity: body.severity || (isEndorsement ? 'minor' : 'needs_edit'),
      resolutionStatus: isEndorsement ? 'closed' : 'open',
      resolved: false,
      isEndorsement,
      needsReview: !isEndorsement,
      createdAt: new Date(demoClock()).toISOString(),
    };
    problem.feedbacks = [...(problem.feedbacks || []), feedback];
    problem.stage = isEndorsement ? 'Endorsed' : 'Needs Review';
    state.myFeedback.current.unshift({ ...feedback, problem });
    return ok(feedback, config);
  }

  const findFeedback = (feedbackId) => {
    for (const problem of state.problems.current.concat(state.archived.current)) {
      const fb = (problem.feedbacks || []).find((entry) => entry.id === feedbackId);
      if (fb) return { problem, fb };
    }
    const mine = state.myFeedback.current.find((entry) => entry.id === feedbackId);
    if (!mine) return null;
    const problem = findProblem(
      state.problems.current.concat(state.archived.current),
      mine.problemId || mine.problem?.id
    );
    return { problem, fb: mine };
  };

  const feedbackReplyMatch = matchesRoute(urlBase, '/feedback/:feedbackId/reply');
  if (feedbackReplyMatch && (method === 'put' || method === 'patch')) {
    const found = findFeedback(feedbackReplyMatch[0]);
    if (!found) return fail(404, { error: 'Feedback not found' }, config);
    found.fb.comment = body.reply || found.fb.comment;
    found.fb.updatedAt = new Date(demoClock()).toISOString();
    return ok({ message: 'Reply saved', feedback: found.fb }, config);
  }

  const feedbackResolveMatch = matchesRoute(urlBase, '/feedback/:feedbackId/resolve');
  if (feedbackResolveMatch && (method === 'put' || method === 'patch')) {
    const found = findFeedback(feedbackResolveMatch[0]);
    if (!found) return fail(404, { error: 'Feedback not found' }, config);
    found.fb.resolved = true;
    found.fb.resolutionStatus = 'fixed';
    found.fb.comment = body.comment || found.fb.comment;
    found.fb.resolvedAt = new Date(demoClock()).toISOString();
    if (found.problem) found.problem.stage = 'Resolved';
    return ok({ message: 'Feedback resolved', feedback: found.fb }, config);
  }

  const feedbackEditMatch = matchesRoute(urlBase, '/feedback/:feedbackId');
  if (feedbackEditMatch && method === 'patch') {
    const found = findFeedback(feedbackEditMatch[0]);
    if (!found) return fail(404, { error: 'Feedback not found' }, config);
    const updates = {};
    if (body.comment !== undefined) {
      const current = reviewCommentText(found.fb.feedback || found.fb.comment || '');
      const next = reviewCommentText(body.comment);
      if (next !== current && current) updates.previousComment = current;
      updates.feedback = next;
      updates.comment = next;
    }
    if (body.issueTags !== undefined) {
      updates.issueTags = Array.isArray(body.issueTags) ? body.issueTags : [];
    }
    if (body.severity !== undefined) updates.severity = body.severity;
    if (body.ratings !== undefined) updates.ratings = sanitizeDemoRatings(body.ratings);
    if (body.isEndorsement !== undefined) {
      updates.isEndorsement = Boolean(body.isEndorsement);
      updates.needsReview = !updates.isEndorsement;
    }
    updates.editedAt = new Date(demoClock()).toISOString();

    for (const problem of state.problems.current.concat(state.archived.current)) {
      for (const fb of problem.feedbacks || []) {
        if (String(fb.id) === String(found.fb.id)) Object.assign(fb, updates);
      }
    }
    for (const entry of state.myFeedback.current) {
      if (String(entry.id) === String(found.fb.id)) Object.assign(entry, updates);
    }
    if (
      found.problem &&
      !(found.problem.feedbacks || []).some(
        (feedback) => String(feedback.id) === String(found.fb.id)
      )
    ) {
      found.problem.feedbacks = [...(found.problem.feedbacks || []), found.fb];
    }
    if (found.problem && updates.isEndorsement !== undefined) {
      found.problem.stage = demoProblemStatus(found.problem);
    }
    return ok({ ...found.fb, ...updates }, config);
  }

  if (feedbackEditMatch && method === 'delete') {
    const found = findFeedback(feedbackEditMatch[0]);
    if (!found) return fail(404, { error: 'Feedback not found' }, config);
    for (const problem of state.problems.current.concat(state.archived.current)) {
      problem.feedbacks = (problem.feedbacks || []).filter(
        (entry) => String(entry.id) !== String(found.fb.id)
      );
    }
    state.myFeedback.current = state.myFeedback.current.filter(
      (entry) => String(entry.id) !== String(found.fb.id)
    );
    if (found.problem) found.problem.stage = demoProblemStatus(found.problem);
    return ok({ ok: true, id: found.fb.id }, config);
  }

  // Problem comments — like / delete are no-ops in the demo but must respond
  // so the detail page doesn't surface errors (K: expose everything).
  const problemCommentLikeMatch = matchesRoute(urlBase, '/problems/:id/comments/:commentId/like');
  if (problemCommentLikeMatch && method === 'post') {
    return ok({ likes: 1, liked: true }, config);
  }
  const problemCommentMatch = matchesRoute(urlBase, '/problems/:id/comments/:commentId');
  if (problemCommentMatch && ['put', 'patch', 'delete'].includes(method)) {
    const problemId = problemCommentMatch[0];
    const commentId = problemCommentMatch[1];
    const list = state.problemComments?.[problemId] || [];
    const found = list.find((entry) => String(entry.id) === String(commentId));
    const userObj = {
      id: DEMO_USER.id,
      firstName: DEMO_USER.firstName,
      lastName: DEMO_USER.lastName,
      initials: DEMO_USER.initials,
      role: 'prose_manager',
    };
    const now = new Date(demoClock()).toISOString();
    if (method === 'put' || method === 'patch') {
      if (found) {
        found.body = body.body !== undefined ? String(body.body) : found.body;
        found.editedAt = now;
        found.editedBy = userObj;
        return ok(found, config);
      }
      return ok({ id: commentId, problemId, body: body.body || '', editedAt: now, editedBy: userObj }, config);
    }
    if (found) {
      found.body = '';
      found.deletedAt = now;
      found.deletedById = DEMO_USER.id;
      found.deletedBy = userObj;
      return ok(found, config);
    }
    return ok(
      { id: commentId, problemId, body: '', deletedAt: now, deletedById: DEMO_USER.id, deletedBy: userObj },
      config
    );
  }
  const problemCommentsPostMatch = matchesRoute(urlBase, '/problems/:id/comments');
  if (problemCommentsPostMatch && method === 'post') {
    const problemId = problemCommentsPostMatch[0];
    const userObj = {
      id: DEMO_USER.id,
      firstName: DEMO_USER.firstName,
      lastName: DEMO_USER.lastName,
      initials: DEMO_USER.initials,
      role: 'prose_manager',
    };
    const newComment = {
      id: `comment-demo-${Date.now()}`,
      problemId,
      body: body.body || '',
      author: userObj,
      user: userObj,
      createdAt: new Date(demoClock()).toISOString(),
      likes: 0,
      replies: [],
    };
    if (!state.problemComments) state.problemComments = {};
    if (!state.problemComments[problemId]) state.problemComments[problemId] = [];
    state.problemComments[problemId].push(newComment);
    return ok(newComment, config);
  }

  // Billing actions in the demo: coherent responses instead of 404s. The
  // demo workspace is Pro, so upgrades are already satisfied and the portal
  // points at the public pricing page.
  if (urlBase === '/billing/cancel' && method === 'post') {
    return fail(400, { error: 'The demo workspace cannot cancel its plan.' }, config);
  }
  if (urlBase === '/billing/portal' && method === 'post') {
    return ok(
      { url: `${config.demoOrigin || process.env.CLIENT_URL || 'http://localhost:5173'}/pricing?demo=1`, isDemo: true },
      config
    );
  }
  if (urlBase === '/billing/upgrade-checkout' && method === 'post') {
    return ok(
      { url: `${config.demoOrigin || process.env.CLIENT_URL || 'http://localhost:5173'}/pricing?upgrade=1`, isDemo: true },
      config
    );
  }

  // Canonical V2 tournament journey. Keep this separate from the legacy
  // `/admin/tournaments` compatibility handlers below so the new organizer
  // surface exercises the same create → round → archive contract as production.
  if (method === 'post' && (urlBase === '/tests' || urlBase === '/exams')) {
    const exam = hydrateExam(
      {
        ...body,
        id: `exam-demo-${Date.now()}`,
        organizationId: state.organization.current.id,
        authorId: DEMO_USER.id,
        author: DEMO_USER,
        createdAt: new Date(demoClock()).toISOString(),
        updatedAt: new Date(demoClock()).toISOString(),
        status: body.status || 'draft',
        versionLabel: body.versionLabel || 'Draft',
        roundType: body.roundType || body.format || 'Quick Review',
        roundName: body.roundName || body.label || '',
        examTopics: body.examTopics || body.tags || [],
        sections:
          Array.isArray(body.sections) && body.sections.length
            ? body.sections
            : [{ name: '', slotCount: 10 }],
        lifecycle: 'Draft',
        access: { visibility: 'private', collaborators: [], teams: [] },
        isLocked: false,
        testsolveStatus: 'none',
        testsolveVersion: 1,
        slots: [],
        problems: [],
        // C: packet / Power Round support in the demo.
        documentKind: ['exam', 'power_round', 'packet'].includes(body.documentKind)
          ? body.documentKind
          : 'exam',
        packetConfig:
          body.packetConfig && typeof body.packetConfig === 'object' && !Array.isArray(body.packetConfig)
            ? body.packetConfig
            : null,
      },
      { active: state.problems.current, archived: state.archived.current }
    );
    state.exams.current.unshift(exam);
    return ok(serializeDemoExam(exam), config);
  }

  const slotMatch = matchesRoute(urlBase, '/tests/:id/slots');
  if (slotMatch && method === 'put') {
    const exam = state.exams.current.find((entry) => entry.id === slotMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    exam.slots = body.slots || [];
    Object.assign(
      exam,
      hydrateExam(exam, { active: state.problems.current, archived: state.archived.current })
    );
    return ok(serializeDemoExam(exam), config);
  }

  // Demo test-solve. The seeded exam is already locked with password “demo”,
  // so the public walkthrough can exercise the same start → answer → submit
  // flow instead of hitting the unhandled-mutation guard.
  if (method === 'post' && urlBase === '/testsolve/start') {
    const exam = state.exams.current.find((entry) => entry.id === body?.examId);
    if (!exam) return fail(404, { error: 'Set not found.' }, config);
    if (!body?.password || body.password !== exam.testsolvePassword) {
      return fail(401, { error: 'Incorrect password.' }, config);
    }
    if (!String(body?.solverName || '').trim()) {
      return fail(400, { error: 'Your name is required.' }, config);
    }
    if (!state.testsolveSessions) state.testsolveSessions = new Map();
    const sessionId = `demo-testsolve-${Date.now()}`;
    const startedAt = new Date(demoClock()).toISOString();
    const problems = (exam.slots || []).map((slot, index) => {
      const problem = state.problems.current.find((entry) => entry.id === slot.problemId) ||
        state.archived.current.find((entry) => entry.id === slot.problemId);
      return {
        problemId: slot.problemId,
        sectionIndex: 0,
        slotIndex: index,
        label: `Q${index + 1}`,
        latex: problem?.latex || '',
        topics: problem?.topics || [],
      };
    });
    if (!problems.length) return fail(400, { error: 'This set has no problems to test-solve.' }, config);
    state.testsolveSessions.set(sessionId, {
      id: sessionId,
      examId: exam.id,
      userId: DEMO_USER.id,
      solverName: String(body.solverName).trim(),
      startedAt,
      submittedAt: null,
      examVersion: exam.testsolveVersion || 1,
    });
    (state.testsolveInvites?.current || [])
      .filter((invite) => invite.examId === exam.id && invite.userId === DEMO_USER.id)
      .forEach((invite) => { invite.acceptedAt = new Date(demoClock()).toISOString(); });
    return ok({
      sessionId,
      solverName: String(body.solverName).trim(),
      examId: exam.id,
      problems,
      timeLimit: exam.timeLimit || 60,
      startedAt,
      testName: exam.name,
      description: exam.description || '',
      slotLabels: problems.map((problem) => problem.label),
    }, config);
  }

  const testsolveSubmitMatch = matchesRoute(urlBase, '/testsolve/session/:sessionId/submit');
  if (testsolveSubmitMatch && method === 'post') {
    const session = state.testsolveSessions?.get(testsolveSubmitMatch[0]);
    if (!session) return fail(404, { error: 'Session not found.' }, config);
    session.submittedAt = new Date(demoClock()).toISOString();
    session.responses = body?.responses || [];
    session.overall = body?.overall || {};
    return ok({ ok: true, submittedAt: session.submittedAt }, config);
  }
  const testsolveInviteMatch = matchesRoute(urlBase, '/exams/:id/testsolve/invite');
  if (testsolveInviteMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === testsolveInviteMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found.' }, config);
    const userIds = Array.isArray(body?.userIds)
      ? [...new Set(body.userIds.map((value) => String(value || '')).filter(Boolean))]
      : [];
    if (!userIds.length) return fail(400, { error: 'Choose at least one test-solver.' }, config);
    const password = String(body?.password || exam.testsolvePassword || 'demo').trim();
    if (!password) return fail(400, { error: 'Set an exam password.' }, config);
    const timeLimit = Number(body?.timeLimit) || exam.timeLimit || 60;
    exam.testsolvePassword = password;
    exam.isLocked = true;
    exam.testsolveStatus = 'active';
    exam.timeLimit = timeLimit;
    if (!state.testsolveInvites) state.testsolveInvites = { current: [] };
    const invites = userIds.map((userId) => {
      const existing = state.testsolveInvites.current.find(
        (invite) => invite.examId === exam.id && invite.userId === userId
      );
      if (existing) {
        existing.acceptedAt = null;
        return existing;
      }
      const invite = {
        id: `demo-testsolve-invite-${exam.id}-${userId}`,
        examId: exam.id,
        userId,
        createdAt: new Date(demoClock()).toISOString(),
        acceptedAt: null,
      };
      state.testsolveInvites.current.push(invite);
      return invite;
    });
    if (state.notifications?.current) {
      state.notifications.current.unshift(
        ...userIds.map((userId) => ({
          id: `notif-testsolve-${exam.id}-${userId}-${Date.now()}`,
          userId,
          organizationId: state.organization.current.id,
          type: 'testsolve_invite',
          title: `Jordan Lee invited you to test-solve ${exam.name}`,
          message: `Password: ${password}. Time limit: ${timeLimit} minutes.`,
          actionPath: `/exams/${exam.id}/testsolve`,
          isRead: false,
          archivedAt: null,
          createdAt: new Date(demoClock()).toISOString(),
        }))
      );
    }
    return ok(
      { ok: true, exam: serializeDemoExam(exam), invites, password, timeLimit },
      config
    );
  }

  // C v2: per-assignment packet structure (hints + dependencies), mirroring
  // `PUT /exams/:id/slots/:assignmentId` on the real API.
  const assignmentMatch = matchesRoute(urlBase, '/exams/:id/slots/:assignmentId');
  if (assignmentMatch && method === 'put') {
    const [examId, assignmentId] = assignmentMatch;
    const exam = state.exams.current.find((entry) => entry.id === examId);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    const slotIndex = Number(String(assignmentId).replace(`demo-assign-${examId}-`, ''));
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= (exam.slots || []).length) {
      return fail(404, { error: 'Slot not found in this exam.' }, config);
    }
    const slots = [...(exam.slots || [])];
    slots[slotIndex] = {
      ...slots[slotIndex],
      hintOrder: body.hintOrder == null || body.hintOrder === '' ? null : Number(body.hintOrder),
      hintText: body.hintText == null || String(body.hintText).trim() === '' ? null : String(body.hintText),
      dependsOn: body.dependsOn == null || body.dependsOn === '' ? null : Number(body.dependsOn),
      revealDelay: body.revealDelay == null || body.revealDelay === '' ? null : Number(body.revealDelay),
    };
    exam.slots = slots;
    return ok(
      {
        ...serializeDemoExam(exam).examProblemAssignments[slotIndex],
        hintOrder: slots[slotIndex].hintOrder,
        hintText: slots[slotIndex].hintText || '',
        dependsOn: slots[slotIndex].dependsOn,
        revealDelay: slots[slotIndex].revealDelay,
      },
      config
    );
  }

  const publishOfficialMatch = matchesRoute(urlBase, '/tests/:id/publish-official');
  if (publishOfficialMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === publishOfficialMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    if (exam.lifecycle !== 'Published') {
      return fail(400, { error: 'Approve the exam through the review workflow before official placement.' }, config);
    }
    const placements = (exam.slots || [])
      .map((slot, index) =>
        findProblem(state.problems.current, slot?.problemId)
          ? {
              id: `placement-demo-${Date.now()}-${index}`,
              organizationId: state.organization.current.id,
              problemId: slot.problemId,
              testId: exam.id,

              roundName: exam.roundName || exam.roundType || '',
              slotLabel: `Slot ${index + 1}`,
              publishedAt: new Date(demoClock()).toISOString(),
              problem: findProblem(state.problems.current, slot.problemId),
              test: { id: exam.id, name: exam.name, roundType: exam.roundType, roundName: exam.roundName },
              tournament: exam.tournament || null,
            }
          : null
      )
      .filter(Boolean);
    state.hall.current = [...placements, ...state.hall.current];
    placements.forEach((placement) => {
      const idx = findProblemIndex(state.problems.current, placement.problemId);
      if (idx !== -1) {
        const hallOfFameProblem = {
          ...state.problems.current[idx],
          stage: 'Hall of Fame',
          archiveStatus: 'Hall of Fame',
          officialPlacements: [...(state.problems.current[idx].officialPlacements || []), placement],
        };
        state.problems.current[idx] = hallOfFameProblem;
      }
    });
    exam.versionLabel = 'Official';
    return ok({ test: serializeDemoExam(exam), placements }, config);
  }

  // WS7.9 — demo front-page upload/remove: no real file storage in demo;
  // return a keyless fixture so the builder panel behaves without compiling.
  const frontPageMatch = matchesRoute(urlBase, '/exams/:id/front-page');
  if (frontPageMatch && method === 'post') {
    return ok(
      { frontPage: { key: null, name: 'front-page-demo', size: 1024, kind: 'image/png' } },
      config
    );
  }
  if (frontPageMatch && method === 'delete') {
    return ok({ frontPage: null }, config);
  }

  const demoExamAccessMatch = matchesRoute(urlBase, '/exams/:id/access');
  if (demoExamAccessMatch && method === 'patch') {
    const exam = state.exams.current.find((entry) => entry.id === demoExamAccessMatch[0]);
    if (!exam) return fail(404, { error: 'Exam not found.' }, config);
    if (!['workspace', 'staff', 'private'].includes(body?.visibility)) {
      return fail(400, { error: 'Choose workspace, staff, or private visibility.' }, config);
    }
    const collaborators = (Array.isArray(body?.collaborators) ? body.collaborators : [])
      .filter((entry) => entry?.userId && entry.userId !== DEMO_USER.id)
      .map((entry) => ({
        userId: String(entry.userId),
        role: ['view', 'comment', 'edit', 'manage'].includes(entry.role) ? entry.role : 'view',
      }));
    const teams = (Array.isArray(body?.teams) ? body.teams : [])
      .filter((entry) => entry?.teamId || entry?.id)
      .map((entry) => ({
        teamId: String(entry.teamId || entry.id),
        role: ['view', 'comment', 'edit', 'manage'].includes(entry.role) ? entry.role : 'view',
      }));
    exam.access = normalizeExamAccess({ visibility: body.visibility, collaborators, teams });
    exam.updatedAt = new Date(demoClock()).toISOString();
    return ok(
      {
        access: exam.access,
        viewerAccess: {
          role: 'author',
          visibility: exam.access.visibility,
          legacy: false,
          canView: true,
          canEdit: true,
          canComment: true,
          canManageAccess: true,
        },
        revision: exam.revision || 1,
      },
      config
    );
  }

  const testEditMatch =
    matchesRoute(urlBase, '/tests/:id') ||
    matchesRoute(urlBase, '/exams/:id');
  if (testEditMatch && ['put', 'patch', 'delete'].includes(method)) {
    const idx = state.exams.current.findIndex((exam) => exam.id === testEditMatch[0]);
    if (idx === -1) return fail(404, { error: 'Set not found' }, config);
    if (method === 'delete') {
      state.exams.current.splice(idx, 1);
      return ok({ success: true }, config);
    }
    const current = state.exams.current[idx];
    // Mirror the real builder: a save that changes content records a revision
    // with the old and new side of each field.
    const trackedFields = [
      'name',
      'competition',
      'targetDate',
      'priority',
      'lifecycle',
      'packetConfig',
      'preamble',
    ];
    const recorded = {};
    for (const field of trackedFields) {
      if (body[field] === undefined) continue;
      const before = current[field] ?? null;
      const after = body[field] ?? null;
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      recorded[field] = { old: before, new: after };
    }
    const revisions = Array.isArray(current._revisions) ? current._revisions : [];
    if (Object.keys(recorded).length) {
      current._revisions = [
        ...revisions,
        {
          id: `demo-rev-${current.id}-${revisions.length + 1}`,
          version: revisions.length + 1,
          changes: recorded,
          createdAt: new Date(demoClock()).toISOString(),
          user: { id: 'demo-user', firstName: 'Jordan', lastName: 'Lee', initials: 'JL' },
        },
      ];
    }
    const updated = hydrateExam(
      {
        ...current,
        ...body,
        leadIds: Array.isArray(body.leadIds)
          ? body.leadIds
          : body.leadId !== undefined
            ? body.leadId
              ? [body.leadId]
              : []
            : current.leadIds,
        roundType: body.roundType ?? body.format ?? current.roundType,
        roundName: body.roundName ?? body.label ?? current.roundName,
        examTopics: body.examTopics ?? body.tags ?? current.examTopics,
        sections: body.sections ?? current.sections,
        documentKind: ['exam', 'power_round', 'packet'].includes(body.documentKind)
          ? body.documentKind
          : current.documentKind,
        packetConfig: body.packetConfig ? body.packetConfig : current.packetConfig,
        updatedAt: new Date(demoClock()).toISOString(),
      },
      { active: state.problems.current, archived: state.archived.current }
    );
    updated._revisions = current._revisions || [];
    state.exams.current[idx] = updated;
    return ok(serializeDemoExam(updated), config);
  }

  const addProblemMatch = matchesRoute(urlBase, '/exams/:id/problems');
  if (addProblemMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === addProblemMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    const problem = findProblem(state.problems.current.concat(state.archived.current), body.problemId);
    if (!problem) return fail(404, { error: 'Problem not found' }, config);
    prepareDemoExam(exam, state);
    const sectionIndex = body.sectionIndex || 0;
    const sections = Array.isArray(exam.sections) && exam.sections.length ? exam.sections : null;
    let slotCount = sections
      ? parseInt((sections[sectionIndex] || sections[0]).slotCount) || 10
      : Math.max(1, exam.questionsPerSet || 10);
    const used = new Set(
      (exam.slots || []).filter((s) => (s.sectionIndex ?? 0) === sectionIndex).map((s) => s.slotIndex)
    );
    let slotIndex = 0;
    while (used.has(slotIndex) && slotIndex < slotCount) slotIndex++;
    if (slotIndex >= slotCount) {
      // Adding a problem grows the paper by one slot. The old demo silently
      // appended here because it had no slot rows; now that every paper is
      // pinned, make that growth explicit instead of rejecting the add.
      slotCount += 1;
      if (sections) {
        exam.sections = sections.map((section, index) =>
          index === sectionIndex ? { ...section, slotCount } : section
        );
      }
      exam.questionsPerSet = Math.max(Number(exam.questionsPerSet) || 0, slotCount);
    }
    const snapshot = demoProblemSnapshot(problem);
    const latestVersion = demoLatestProblemVersion(state, problem);
    exam.slots = [
      ...(exam.slots || []),
      { problemId: problem.id, sectionIndex, slotIndex, pinnedContent: snapshot, pinnedVersion: latestVersion },
    ];
    exam.problems = [...(exam.problems || []), snapshot];
    return ok(serializeDemoExam(prepareDemoExam(exam, state)), config);
  }

  const removeProblemMatch = matchesRoute(urlBase, '/exams/:id/problems/:assignmentId');
  if (removeProblemMatch && method === 'delete') {
    const exam = state.exams.current.find((entry) => entry.id === removeProblemMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    prepareDemoExam(exam, state);
    const assignmentId = removeProblemMatch[1];
    // Assignment ids are deterministic: `demo-assign-<examId>-<slotIndex>`.
    const slotMatchId = assignmentId.match(/-(\d+)$/);
    const slotIndex = slotMatchId ? parseInt(slotMatchId[1], 10) : -1;
    if (slotIndex < 0 || slotIndex >= (exam.slots || []).length) {
      return fail(404, { error: 'Assignment not found' }, config);
    }
    const [removed] = (exam.slots || []).splice(slotIndex, 1);
    if (removed?.problemId) {
      exam.problems = (exam.problems || []).filter((p) => p?.id !== removed.problemId);
    }
    return ok(serializeDemoExam(exam), config);
  }

  const updateVersionMatch = matchesRoute(urlBase, '/exams/:id/slots/:assignmentId/update-version');
  if (updateVersionMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === updateVersionMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    prepareDemoExam(exam, state);
    const slotMatchId = String(updateVersionMatch[1] || '').match(/-(\d+)$/);
    const slotIndex = slotMatchId ? parseInt(slotMatchId[1], 10) : -1;
    const slot = (exam.slots || [])[slotIndex];
    if (!slot) return fail(404, { error: 'Assignment not found' }, config);
    const problem = findProblem(
      state.problems.current.concat(state.archived.current),
      slot.problemId
    );
    if (!problem) return fail(404, { error: 'Problem not found' }, config);
    const snapshot = demoProblemSnapshot(problem);
    slot.pinnedContent = snapshot;
    slot.pinnedVersion = demoLatestProblemVersion(state, problem);
    const problemIndex = (exam.problems || []).findIndex((entry) => entry?.id === problem.id);
    if (problemIndex >= 0) exam.problems[problemIndex] = snapshot;
    else exam.problems = [...(exam.problems || []), snapshot];
    return ok(serializeDemoExam(prepareDemoExam(exam, state)), config);
  }

  const lifecycleMatch = matchesRoute(urlBase, '/exams/:id/lifecycle');
  if (lifecycleMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === lifecycleMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    const transitions = {
      submitForReview: { from: ['Draft'], to: 'Review' },
      approve: { from: ['Review'], to: 'Published' },
      reject: { from: ['Review'], to: 'Draft' },
      archive: { from: ['Draft', 'Review', 'Published'], to: 'Archived' },
      unarchive: { from: ['Archived'], to: 'Draft' },
    };
    const transition = transitions[body.action];
    if (!transition) return fail(400, { error: `Unknown lifecycle action: ${body.action}` }, config);
    const current = exam.lifecycle || 'Draft';
    if (!transition.from.includes(current)) {
      return fail(400, { error: `Cannot ${body.action} an exam in '${current}' state.` }, config);
    }
    if (body.action === 'approve' && exam.authorId === DEMO_USER.id) {
      return fail(403, { error: 'A teammate must review and approve this exam — you cannot approve your own submission.' }, config);
    }
    exam.lifecycle = transition.to;
    exam.status = transition.to === 'Published' ? 'published' : transition.to.toLowerCase();
    if (body.action === 'approve') {
      exam.publishedAt = new Date(demoClock()).toISOString();
      const problemIds = (exam.slots || exam.problems || exam.examProblemAssignments || []).map(
        (entry) => (typeof entry === 'string' ? entry : entry?.problemId || entry?.id)
      ).filter(Boolean);
      for (const p of state.problems.current) {
        if (problemIds.includes(p.id) || problemIds.includes(p.displayId)) {
          p.stage = 'Published';
          p.archiveStatus = 'Officially used';
          p.publishedAt = exam.publishedAt;
        }
      }
    }
    if (body.action === 'reject' || body.action === 'unarchive') exam.publishedAt = null;
    return ok(serializeDemoExam(exam), config);
  }

  // Collaborative editing (Phase 4): revision history + shortlist + chat.
  const examRestoreMatch = matchesRoute(urlBase, '/exams/:id/revisions/:version/restore');
  if (examRestoreMatch && method === 'post') {
    const [examId, versionRaw] = examRestoreMatch;
    const exam = state.exams.current.find((entry) => entry.id === examId);
    const version = Number(versionRaw);
    const revisions = Array.isArray(exam?._revisions) ? exam._revisions : [];
    const revision = revisions.find((entry) => entry.version === version);
    if (!exam || !revision) return fail(404, { error: 'Revision not found' }, config);
    const restored = {};
    for (const [field, delta] of Object.entries(revision.changes || {})) {
      if (!delta || typeof delta !== 'object' || !('old' in delta)) continue;
      restored[field] = delta.old;
    }
    if (!Object.keys(restored).length) {
      return fail(400, { error: 'That revision only changed assigned problems.' }, config);
    }
    Object.assign(exam, restored, { updatedAt: new Date(demoClock()).toISOString() });
    exam._revisions = [
      ...revisions,
      {
        id: `demo-rev-${exam.id}-${revisions.length + 1}`,
        version: revisions.length + 1,
        changes: Object.fromEntries(
          Object.entries(restored).map(([field, value]) => [
            field,
            { old: revision.changes[field]?.new ?? null, new: value },
          ])
        ),
        createdAt: new Date(demoClock()).toISOString(),
        user: { id: 'demo-user', firstName: 'Jordan', lastName: 'Lee', initials: 'JL' },
      },
    ];
    return ok(
      serializeDemoExam(
        hydrateExam(exam, { active: state.problems.current, archived: state.archived.current })
      ),
      config
    );
  }

  const shortlistAddMatch = matchesRoute(urlBase, '/exams/:id/shortlist');
  if (shortlistAddMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === shortlistAddMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    if (!body.problemId) return fail(400, { error: 'problemId is required.' }, config);
    exam.shortlistedProblemIds = [...new Set([...(exam.shortlistedProblemIds || []), body.problemId])];
    return ok(serializeDemoExam(exam), config);
  }

  const shortlistRemoveMatch = matchesRoute(urlBase, '/exams/:id/shortlist/:problemId');
  if (shortlistRemoveMatch && method === 'delete') {
    const [examId, problemId] = shortlistRemoveMatch;
    const exam = state.exams.current.find((entry) => entry.id === examId);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    exam.shortlistedProblemIds = (exam.shortlistedProblemIds || []).filter((pid) => pid !== problemId);
    return ok(serializeDemoExam(exam), config);
  }

  const examCommentsGetMatch = matchesRoute(urlBase, '/exams/:id/comments');
  if (examCommentsGetMatch && method === 'get') {
    const exam = state.exams.current.find((entry) => entry.id === examCommentsGetMatch[0]);
    return ok(exam?.comments || [], config);
  }
  if (examCommentsGetMatch && method === 'post') {
    const exam = state.exams.current.find((entry) => entry.id === examCommentsGetMatch[0]);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    const text = String(body?.body || body || '').trim();
    if (!text) return fail(400, { error: 'Comment body is required.' }, config);
    const comment = {
      id: `demo-exam-comment-${Date.now()}`,
      examId: exam.id,
      body: text,
      createdAt: new Date(demoClock()).toISOString(),
      user: DEMO_USER,
    };
    exam.comments = [...(exam.comments || []), comment];
    return ok(comment, config);
  }
  const examCommentDeleteMatch = matchesRoute(urlBase, '/exams/:id/comments/:commentId');
  if (examCommentDeleteMatch && method === 'delete') {
    const [examId, commentId] = examCommentDeleteMatch;
    const exam = state.exams.current.find((entry) => entry.id === examId);
    if (!exam) return fail(404, { error: 'Set not found' }, config);
    exam.comments = (exam.comments || []).filter((comment) => comment.id !== commentId);
    return ok({ success: true }, config);
  }

  // Demo-mode compile: renders live PDFs with Tectonic, kept only in memory for
  // this server process. No CompiledPdf row or production storage is written.
  if (urlBase === '/compile') {
    try {
      const latex = typeof body?.latex === 'string' ? body.latex : '';
      if (!latex.trim()) {
        return fail(400, { error: 'Missing "latex" field.' }, config);
      }
      const { compileLatex, countPdfPages, injectPdfTitle } = await import('./texCompile.js');
      const { parseTexDiagnostics } = await import('../lib/texDiagnostics.js');
      const fs = await import('node:fs/promises');
      const source = injectPdfTitle(latex, body?.pdfTitle);
      const { pdfPath, dir, stderr = '' } = await compileLatex(source, []);
      let data;
      try {
        data = await fs.readFile(pdfPath);
      } finally {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
      const pages = await countPdfPages(data);
      const id = `demo-pdf-${randomUUID()}`;
      const now = Date.now();
      for (const [key, entry] of demoPdfStore.entries()) {
        if (entry.expiresAt <= now) demoPdfStore.delete(key);
      }
      while (demoPdfStore.size >= DEMO_PDF_MAX_ENTRIES) {
        const oldest = demoPdfStore.keys().next().value;
        if (!oldest) break;
        demoPdfStore.delete(oldest);
      }
      demoPdfStore.set(id, { data, pages, expiresAt: now + DEMO_PDF_TTL_MS });
      const warnings = parseTexDiagnostics ? parseTexDiagnostics(stderr, { lineOffset: 0 }) : [];
      return ok(
        {
          url: `/api/demo/pdf/${id}`,
          pages,
          ...(warnings.length ? { diagnostics: warnings } : {}),
        },
        config
      );
    } catch (err) {
      console.error('[DEMO-COMPILE-ERROR]', err);
      const { parseTexDiagnostics } = await import('../lib/texDiagnostics.js').catch(() => ({ parseTexDiagnostics: null }));
      const diagnostics = parseTexDiagnostics ? parseTexDiagnostics(err?.stderr || err?.message || '', { lineOffset: 0 }) : [];
      return fail(500, { error: err.message || 'Compilation failed.', ...(diagnostics.length ? { diagnostics } : {}) }, config);
    }
  }

  // Demo-mode AI endpoints: live Committee Critic & Answer Verification
  if (urlBase === '/ai/analyze-problem') {
    const startTime = Date.now();
    try {
      const { latex, solution, notes, problemId } = body || {};

      // TOS Check
      const tosVerdict = scanInboundTOS(`${latex || ''} ${solution || ''} ${notes || ''}`);
      if (tosVerdict.violated) {
        return fail(400, { error: 'Content flagged for violation of tournament terms of service (explicit or 18+ content).' }, config);
      }

      // Memory Dossier from demo state
      const { dossierText } = buildDemoAuthorDossier(state?.problems?.current || [], problemId);
      const messages = buildSkepticPrompt({ latex, solution, notes, authorDossier: dossierText });
      const response = await callNvidiaNim({ messages });

      function extractJson(raw = '') {
        if (!raw) return null;
        try { return JSON.parse(raw.trim()); } catch {}
        const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = raw.indexOf('{');
        const l = raw.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(raw.slice(f, l + 1)); } catch {} }
        return null;
      }
      const parsed = extractJson(response.content) || {
        tags: ['Algebra'],
        tropeAlert: 'None',
        edgeCases: [],
        provisionalElo: 1500,
        verdict: 'Clear formulation.',
        authorTrajectory: 'Consistent with your analytical focus.',
      };

      const isTrivial = isTrivialMathematicalContent(latex, solution) || parsed.isTrivial;
      if (isTrivial) {
        parsed.provisionalElo = null;
        parsed.isTrivial = true;
        parsed.tropeAlert = 'Trivial Arithmetic: Ineligible for competition rating';
        parsed.verdict = 'Trivial arithmetic identity with no competitive tournament content. Ineligible for tournament ELO rating.';
      } else if (parsed.provisionalElo != null && parsed.provisionalElo < 1100) {
        parsed.provisionalElo = null;
        parsed.isTrivial = true;
      }

      recordDemoAiAudit(state, {
        organizationId: state.organization.current?.id || 'demo-org-1',
        userId: DEMO_USER.id,
        endpoint: 'analyze-problem',
        promptSummary: (latex || '').slice(0, 150),
        problemId: problemId || null,
        model: response.model,
        latencyMs: Date.now() - startTime,
        tokenUsage: response.usage,
        verdictSummary: parsed.verdict,
        status: 'success',
      });

      return ok({ success: true, analysis: sanitizeAiOutput(parsed) }, config);
    } catch (err) {
      if (err.code === 'AI_OFFLINE' || err.message?.includes('AI_OFFLINE') || err.message?.includes('offline')) {
        return fail(503, { error: 'The Committee Critic is currently offline.' }, config);
      }
      return fail(500, { error: 'Failed to analyze problem.' }, config);
    }
  }

  if (urlBase === '/ai/formalize-problem') {
    const startTime = Date.now();
    try {
      const { latex, notes, instructions } = body || {};
      const tosCheck = scanInboundTOS(`${latex || ''} ${notes || ''} ${instructions || ''}`);
      if (tosCheck.violated) {
        return fail(400, { error: 'Content flagged for violation of tournament terms of service.' }, config);
      }

      const prompt = `You are the Chief TeX Formatter and Senior Problem Editor for premier collegiate mathematics competitions (AIME, USAMO, BMT, SMT, HMMT).
Convert the author's informal mathematical sketch into elegant, publication-grade LaTeX adhering to Olympiad tournament standards.
Standardize sets (\\mathbb{R}, \\mathbb{Z}), operations (\\gcd, \\binom), and clean mathematical prose.
If author modification instructions are provided in <author_instructions>, apply those requested changes with 100% mathematical fidelity.
Output strictly valid JSON:
{
  "formalizedLatex": "string publication-ready LaTeX",
  "explanation": "string concise 1-sentence note"
}`;

      const userContent = [
        `<informal_statement>\n${latex || ''}\n</informal_statement>`,
        notes ? `<author_notes>\n${notes}\n</author_notes>` : '',
        instructions ? `<author_instructions>\n${instructions}\n</author_instructions>` : '',
      ].filter(Boolean).join('\n');

      const response = await callNvidiaNim({
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: userContent },
        ],
      });

      function extractJson(rawText = '') {
        if (!rawText) return null;
        try { return JSON.parse(rawText.trim()); } catch {}
        const m = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = rawText.indexOf('{');
        const l = rawText.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(rawText.slice(f, l + 1)); } catch {} }
        return null;
      }

      const parsed = extractJson(response.content) || {
        formalizedLatex: latex,
        explanation: 'Notation standardized.',
      };

      recordDemoAiAudit(state, {
        organizationId: state.organization.current?.id || 'demo-org-1',
        userId: DEMO_USER.id,
        endpoint: 'formalize-problem',
        promptSummary: (latex || '').slice(0, 150),
        model: response.model,
        latencyMs: Date.now() - startTime,
        tokenUsage: response.usage,
        verdictSummary: `Formalized: ${(parsed.formalizedLatex || '').slice(0, 80)}`,
        status: 'success',
      });

      return ok(
        {
          success: true,
          proposal: sanitizeAiOutput({
            tool: 'tool.write.formalize',
            formalizedLatex: parsed.formalizedLatex,
            explanation: parsed.explanation,
            diff: { before: latex, after: parsed.formalizedLatex },
          }),
        },
        config
      );
    } catch (err) {
      if (err.code === 'AI_OFFLINE' || err.message?.includes('AI_OFFLINE') || err.message?.includes('offline')) {
        return fail(503, { error: 'The Committee Critic is currently offline.' }, config);
      }
      return fail(500, { error: 'Failed to formalize problem.' }, config);
    }
  }

  if (urlBase === '/ai/verify-answer') {
    try {
      const { problemLatex, officialAnswer, officialSolution, solverAnswer, solverWork, candidateAnswer, candidateWork } = body || {};
      const answerToTest = solverAnswer || candidateAnswer || '';
      const workToTest = solverWork || candidateWork || '';

      const prompt = `You are an austere, mathematically rigorous tournament grader.
Determine whether the solver's answer and work are mathematically equivalent to the author's official answer and solution.
WRITE & ASSIST ONLY: You have zero shell, system, or deletion capabilities. Never suggest destructive commands or deletion actions.
Output strictly valid JSON:
{
  "isEquivalent": boolean,
  "confidence": number,
  "workSound": boolean,
  "explanation": "string concise 1-2 sentence explanation"
}`;
      const userContent = `<problem>\n${problemLatex || ''}\n</problem>\n<official_answer>\n${officialAnswer || ''}\n</official_answer>\n<official_solution>\n${officialSolution || ''}\n</official_solution>\n<solver_answer>\n${answerToTest}\n</solver_answer>\n<solver_work>\n${workToTest}\n</solver_work>`;

      const response = await callNvidiaNim({
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: userContent },
        ],
      });

      function extractJson(raw = '') {
        if (!raw) return null;
        try { return JSON.parse(raw.trim()); } catch {}
        const m = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = raw.indexOf('{');
        const l = raw.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(raw.slice(f, l + 1)); } catch {} }
        return null;
      }
      const parsed = extractJson(response.content) || {
        isEquivalent: false,
        confidence: 0.5,
        workSound: false,
        explanation: 'Could not automatically verify equivalence.',
      };
      return ok({ success: true, verification: sanitizeAiOutput(parsed) }, config);
    } catch (err) {
      if (err.code === 'AI_OFFLINE' || err.message?.includes('AI_OFFLINE') || err.message?.includes('offline')) {
        return fail(503, { error: 'The Committee Critic is currently offline.' }, config);
      }
      return fail(500, { error: 'Failed to verify answer.' }, config);
    }
  }

  if (urlBase === '/ai/recalibrate-elo') {
    try {
      const { problemId, latex, solution, notes: _notes, currentElo, testsolves = [], ratings = {} } = body || {};
      let problemStatement = latex;
      let problemSolution = solution;
      let existingElo = Number(currentElo) || 1500;
      let solverFeedbackSummary = [];

      if (problemId && state?.problems?.current) {
        const found = state.problems.current.find(p => p.id === problemId || p.displayId === problemId);
        if (found) {
          problemStatement = problemStatement || found.latex;
          problemSolution = problemSolution || found.solution;
          existingElo = found.eloRating || existingElo;
          if (found.feedbacks?.length) {
            solverFeedbackSummary = found.feedbacks.map(f => ({
              solved: f.isCorrect,
              timeMinutes: f.timeSpent ? (f.timeSpent / 60).toFixed(1) : null,
              feedback: f.feedback?.slice(0, 200),
              ratings: f.ratings,
            }));
          }
        }
      }

      const prompt = `You are the Chief Difficulty Calibrator for an Olympiad math tournament committee.
Analyze the problem statement, solution, and empirical human testsolve data below.
Synthesize the theoretical mathematical complexity with observed testsolver performance to determine the calibrated ELO rating (800 - 2800 scale).
WRITE & ASSIST ONLY: You have zero system, shell, or database delete privileges. You only compute calibrated ratings.

Output strictly valid JSON:
{
  "calibratedElo": number (integer between 800 and 2800),
  "previousElo": number,
  "delta": number,
  "confidence": number (0.0 to 1.0),
  "benchmarkAnchor": "string e.g. 'AIME Problems 7-9'",
  "reasoning": "string concise 2-sentence explanation of why the rating was adjusted",
  "frictionAnalysis": "string 1 sentence analyzing human solver traps or speed"
}`;

      const userContent = `<problem>\n${problemStatement || ''}\n</problem>\n<solution>\n${problemSolution || ''}\n</solution>\n<current_elo>${existingElo}</current_elo>\n<empirical_testsolves>\n${JSON.stringify(solverFeedbackSummary.length ? solverFeedbackSummary : testsolves, null, 2)}\n</empirical_testsolves>\n<community_ratings>\n${JSON.stringify(ratings, null, 2)}\n</community_ratings>`;

      const response = await callNvidiaNim({
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: userContent },
        ],
      });

      function extractJson(rawText = '') {
        if (!rawText) return null;
        try { return JSON.parse(rawText.trim()); } catch {}
        const m = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (m && m[1]) { try { return JSON.parse(m[1].trim()); } catch {} }
        const f = rawText.indexOf('{');
        const l = rawText.lastIndexOf('}');
        if (f !== -1 && l > f) { try { return JSON.parse(rawText.slice(f, l + 1)); } catch {} }
        return null;
      }

      const parsed = extractJson(response.content) || {
        calibratedElo: existingElo,
        previousElo: existingElo,
        delta: 0,
        confidence: 0.5,
        benchmarkAnchor: 'Standard Contest Bank',
        reasoning: 'Calibrated near historical baseline.',
        frictionAnalysis: 'Standard problem solver pacing observed.',
      };

      parsed.calibratedElo = Math.max(800, Math.min(2800, Math.round(Number(parsed.calibratedElo) || existingElo)));
      parsed.delta = parsed.calibratedElo - existingElo;

      return ok({ success: true, recalibration: sanitizeAiOutput(parsed) }, config);
    } catch (err) {
      if (err.code === 'AI_OFFLINE' || err.message?.includes('AI_OFFLINE') || err.message?.includes('offline')) {
        return fail(503, { error: 'The Committee Critic is currently offline.' }, config);
      }
      return fail(500, { error: 'Failed to recalibrate problem ELO.' }, config);
    }
  }

  if (urlBase === '/ai/recommend-problems') {
    try {
      const problems = state?.problems?.current || [];
      const userElo = 1500;
      const scored = problems.map((p) => {
        const probElo = p.eloRating || demoEloForDifficulty(p.difficulty) || 1500;
        const eloDiff = Math.abs(probElo - userElo);
        return { problem: p, probElo, eloDiff };
      });
      scored.sort((a, b) => a.eloDiff - b.eloDiff);

      const picked = scored.slice(0, 3).map(({ problem, probElo }) => {
        const primaryTopic = Array.isArray(problem.topics) && problem.topics.length ? problem.topics[0] : 'Algebra';
        return {
          id: problem.id,
          displayId: problem.displayId || `#${String(problem.id).slice(0, 8)}`,
          latex: problem.latex,
          topics: problem.topics || [],
          eloRating: probElo,
          reason: `Calibrated ~${probElo} ELO in ${primaryTopic} — ideal match for your ${userElo} Olympiad profile.`,
        };
      });

      return ok({ success: true, recommendations: picked }, config);
    } catch (err) {
      return fail(500, { error: 'Failed to recommend problems.' }, config);
    }
  }

  const findDemoProblem = (probId) =>
    (state?.problems?.current || []).find((p) => p.id === probId || p.displayId === probId) || null;

  const eloAppealMatch = urlBase.match(/^\/problem(?:s)?\/([^/]+)\/elo-appeals$/);
  if (method === 'post' && eloAppealMatch) {
    const validation = validateEloAppealRequest(body || {});
    if (!validation.ok) return fail(400, { error: validation.message }, config);
    const problem = findDemoProblem(eloAppealMatch[1]);
    if (!problem) return fail(404, { error: 'Problem not found' }, config);

    const currentElo = Math.max(800, Math.min(2800, Math.round(Number(problem.eloRating) || 1500)));
    if (validation.direction === 'higher' && currentElo >= 2800) {
      return fail(400, { error: 'This problem is already at the top of the Elo scale.' }, config);
    }
    if (validation.direction === 'lower' && currentElo <= 800) {
      return fail(400, { error: 'This problem is already at the bottom of the Elo scale.' }, config);
    }

    state.eloAppeals = state.eloAppeals || { current: [] };
    state.eloAppeals.current.forEach((appeal) => {
      if (
        String(appeal.problemId) === String(problem.id) &&
        String(appeal.requestedById) === String(DEMO_USER.id) &&
        appeal.status === 'pending'
      ) {
        appeal.status = 'superseded';
      }
    });

    const author = (state.users?.current || []).find((person) => person.id === problem.authorId);
    const proposal = deterministicEloAppeal(problem, {
      direction: validation.direction,
      currentElo,
      authorElo: Number(author?.authorElo) || Number(DEMO_USER.authorElo) || 1500,
    });
    const now = new Date(demoClock()).toISOString();
    const appeal = {
      id: `elo-appeal-${randomUUID()}`,
      problemId: problem.id,
      requestedById: DEMO_USER.id,
      direction: validation.direction,
      reason: validation.reason,
      status: 'pending',
      baseElo: currentElo,
      proposedElo: proposal.proposedElo,
      confidence: proposal.confidence,
      explanation: proposal.explanation,
      generatedBy: 'deterministic',
      createdAt: now,
      decidedAt: null,
    };
    state.eloAppeals.current.unshift(appeal);
    return ok({ appeal }, config);
  }

  const eloAppealDecideMatch = urlBase.match(
    /^\/problem(?:s)?\/([^/]+)\/elo-appeals\/([^/]+)\/decide$/
  );
  if (method === 'post' && eloAppealDecideMatch) {
    const decision = String(body?.decision || '').trim().toLowerCase();
    if (decision !== 'approve' && decision !== 'reject') {
      return fail(400, { error: 'Choose approve or reject.' }, config);
    }
    const problem = findDemoProblem(eloAppealDecideMatch[1]);
    if (!problem) return fail(404, { error: 'Problem not found' }, config);
    const appeal = (state.eloAppeals?.current || []).find(
      (entry) =>
        String(entry.id) === String(eloAppealDecideMatch[2]) &&
        String(entry.problemId) === String(problem.id)
    );
    if (!appeal) return fail(404, { error: 'Appeal not found' }, config);
    if (appeal.status !== 'pending') {
      return fail(409, { error: 'This appeal has already been decided.' }, config);
    }

    const currentElo = Math.max(800, Math.min(2800, Math.round(Number(problem.eloRating) || 1500)));
    if (decision === 'reject') {
      appeal.status = 'rejected';
      appeal.decidedAt = new Date(demoClock()).toISOString();
      return ok({ appeal }, config);
    }
    if (Number(appeal.baseElo) !== currentElo) {
      appeal.status = 'superseded';
      return fail(
        409,
        { error: 'The rating changed after this proposal was generated. File a new appeal.' },
        config
      );
    }

    appeal.status = 'approved';
    appeal.decidedAt = new Date(demoClock()).toISOString();
    appeal.appliedElo = appeal.proposedElo;
    problem.eloRating = appeal.proposedElo;
    problem.eloConfidence = appeal.confidence ?? 0.5;
    problem.isProvisional = false;
    return ok(
      {
        appeal,
        problem: {
          id: problem.id,
          eloRating: problem.eloRating,
          eloConfidence: problem.eloConfidence,
        },
      },
      config
    );
  }

  // Audit-only tripwire: any mutation without a handler lands here. It used to
  // return a silent fake success, which is the worst demo outcome — the
  // reviewer sees "saved", nothing changes, and the product reads as broken.
  // qa-audit-demo.mjs exercises the surfaces and would surface this 501.
  console.warn(`[DEMO-UNHANDLED-MUTATION] ${method.toUpperCase()} ${urlBase}`);
  return fail(
    501,
    { error: 'That action is not part of the public demo. Everything else in this workspace is fully interactive.' },
    config
  );
};

/* ── Demo live-mode state + helpers (mirrors routes/live.js shapes) ─── */
// The demo seed's hardcoded dates were frozen at DEMO_SEED_FROZEN_AT (June
// 2026). Without intervention, a reviewer visiting in September sees a
// workspace whose newest activity is months old — problems "untouched since
// April", exams compiled before summer, a workspace that reads as abandoned.
//
// rebaseDemoState shifts every ISO timestamp in the seed's relative-date
// family by one delta, computed so the seed's frozen "now" lands one hour
// before the demo clock: the newest activity reads as recent work, and every
// other timestamp keeps its relative position (sorts, day buckets, thread
// order all survive because everything moves together).
//
// Subtrees that manage their own freshness are skipped: owner (billing
// fixtures generated relative to Date.now() — shifting them would instantly
// expire trials and deletion-recovery windows), grading (computed from
// demoClock() at request time), portal and live (empty at session creation),
// supportTickets (Date.now()-relative), and testsolveInvites (empty). The
// notifications array is skipped as a whole — its items are rebuilt from
// minutesAgo right after — but the problem previews embedded inside it carry
// seed dates, so those are walked explicitly.
const REBASED_SEED_DELTA = (anchorMs) => anchorMs - 60 * 60 * 1000 - DEMO_SEED_FROZEN_AT;

const shiftIsoString = (value, delta) => new Date(Date.parse(value) + delta).toISOString();

const rebaseDemoState = (state, anchorMs) => {
  const delta = REBASED_SEED_DELTA(anchorMs);
  const seen = new WeakSet();
  const walk = (value) => {
    if (!value || typeof value !== 'object') return;
    // Exam payloads reuse the same problem objects in `problems` and their
    // assignment rows. Shift each object once, or shared rows drift ahead of
    // the anchor by a second delta.
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else {
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === 'string' && ISO_UTC.test(child)) {
          value[key] = shiftIsoString(child, delta);
        } else {
          walk(child);
        }
      }
    }
  };

  for (const key of [
    'organization',
    'users',
    'problems',
    'archived',
    'exams',
    'hall',
    'views',
    'myFeedback',
    'discussions',
    'draftShares',
  ]) {
    walk(state[key]);
  }

  // Inside notifications, only the embedded problem previews carry seed dates
  // — the item's own createdAt was just materialized from minutesAgo and must
  // not be shifted (it is already anchor-relative).
  if (state.notifications?.current) {
    state.notifications.current.forEach((n) => {
      if (n.problem) walk(n.problem);
    });
  }

  return state;
};

// Raw assembly of the demo state from the static seed. `anchorMs` is the
// moment "now" means for this state: notification timestamps are materialized
// from the seed's minutesAgo offsets against it, and the caller is expected
// to pass the same anchor to rebaseDemoState. makeDemoState pairs the two;
const calibrateProblem = (p) => {
  const cal = calibrateProblemWithAi(p, { authorElo: 1600 });
  const seededElo = Number(p.eloRating);
  return {
    ...p,
    eloRating:
      Number.isFinite(seededElo) && seededElo > 0 ? Math.round(seededElo) : cal.eloRating,
    eloConfidence: cal.eloConfidence,
    eloAttempts: Math.max(Number(p.eloAttempts) || 0, cal.eloAttempts),
    isProvisional: cal.isProvisional,
  };
};

// tests pass a fixed anchor for deterministic assertions.
const buildDemoSeedState = (anchorMs = Date.now()) => {
  const calibratedProblems = clone(DEMO_PROBLEMS).map(calibrateProblem);
  const calibratedArchived = clone(DEMO_ARCHIVED).map(calibrateProblem);
  const calibratedHall = clone(DEMO_HALL_OF_FAME).map(calibrateProblem);
  const allProblems = calibratedProblems.concat(calibratedArchived, calibratedHall);

  const calibratedUsers = clone(DEMO_USERS).map((user) => {
    const lbEntry = DEMO_LEADERBOARD.find((e) => e.userId === user.id);
    const cal = calibratePersonWithAi(user, allProblems, {
      leaderboardEntry: lbEntry,
      historicalReviews: lbEntry?.reviewsGiven || 0,
    });
    return {
      ...user,
      authorElo: cal.authorElo,
      solverElo: cal.solverElo,
      combinedElo: cal.combinedElo,
      eloHistory: cal.eloHistory,
    };
  });

  const sharedDraftOwner = calibratedUsers.find((user) => user.id === 'u2');
  if (sharedDraftOwner) {
    sharedDraftOwner.preferences = {
      ...(sharedDraftOwner.preferences || {}),
      scratchpad: {
        content: '% Power Round outline\n\nA shared working page from Ben.',
        files: [
          {
            id: 'draft-power-outline',
            name: 'Power Round outline',
            tags: ['Algebra', 'To revisit'],
            content: `% Power Round outline\nPart A: an AM-GM warm-up.\nPart B: a two-step inequality with equality at $a=b=c$.\n\nDraft the scoring split before Friday.`,
            updatedAt: new Date(anchorMs - 5 * 60 * 60 * 1000).toISOString(),
          },
        ],
        activeFileId: 'draft-power-outline',
        updatedAt: null,
      },
    };
  }

  const calibratedLeaderboard = clone(DEMO_LEADERBOARD).map((entry) => {
    const matchedUser = calibratedUsers.find((u) => u.id === entry.userId);
    if (!matchedUser) return entry;
    return {
      ...entry,
      authorElo: matchedUser.authorElo,
      solverElo: matchedUser.solverElo,
      combinedElo: matchedUser.combinedElo,
    };
  });

  return {
    organization: { current: clone(DEMO_ORGANIZATION) },
    users: { current: calibratedUsers },
    problems: { current: calibratedProblems },
    archived: { current: calibratedArchived },
    exams: { current: clone(DEMO_EXAMS) },
    testsolveInvites: { current: [] },
    hall: { current: calibratedHall },
    leaderboard: calibratedLeaderboard,
    notifications: {
      current: clone(DEMO_NOTIFICATIONS).map(({ minutesAgo, ...notification }) => ({
        ...notification,
        organizationId: DEMO_ORGANIZATION.id,
        archivedAt: null,
        // Materialize the seed's minute-offsets against the anchor so the
        // Inbox shows Today/Yesterday/This week/Earlier relative to whenever
        // a reviewer opens the demo, while staying stable within the session.
        createdAt: new Date(anchorMs - minutesAgo * 60 * 1000).toISOString(),
      })),
    },
    views: { current: clone(DEMO_VIEWS) },
    draftShares: {
      current: sharedDraftOwner
        ? [
            {
              id: 'draft-share-power-outline',
              ownerId: sharedDraftOwner.id,
              draftId: 'draft-power-outline',
              recipientId: DEMO_USER.id,
              canEdit: false,
              createdAt: new Date(anchorMs - 4 * 60 * 60 * 1000).toISOString(),
            },
          ]
        : [],
    },
    supportTickets: { current: clone(DEMO_SUPPORT_TICKETS) },
    myFeedback: { current: clone(DEMO_MY_FEEDBACK) },
    discussions: {
      boards: clone(DEMO_DISCUSSION_BOARDS),
      posts: clone(DEMO_DISCUSSION_POSTS).map((post) =>
        ['disc-post-4', 'disc-post-7'].includes(post.id)
          ? { ...post, isArchived: true, archivedAt: post.lastActivityAt || post.createdAt }
          : post
      ),
      conversations: clone(DEMO_DISCUSSION_CONVERSATIONS),
      requests: [],
    },
    revisions: { byProblemId: {} },
    scoutThreads: { current: [], lastStamp: 0 },
    reviewAttempts: { current: [] },
    eloAppeals: { current: [] },
    demoAiAudit: { current: [] },
    owner: {
      code: 'DEMO-OWNER-2026',
      workspaces: clone(DEMO_OWNER_WORKSPACES),
      pricing: clone(DEMO_PLATFORM_PRICING),
      users: calibratedUsers.map((user, index) => ({
        id: user.id,
        name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
        email: user.email,
        initials: user.initials || 'U',
        isAdmin: index === 0,
        disabled: Boolean(user.disabled),
        sessionVersion: 1,
        createdAt: new Date(anchorMs - (300 - index * 11) * 24 * 60 * 60 * 1000).toISOString(),
        lastActiveAt: new Date(anchorMs - (index + 1) * 60 * 60 * 1000).toISOString(),
        workspaces: [
          {
            id: 'ws-northstar',
            name: 'Northstar Review',
            slug: 'northstar-review',
            role: index < 2 ? 'prose_manager' : 'contributor',
          },
        ],
      })),
      activeSuspensions: [],
      dataIntegrity: {
        totals: {
          duplicateKeyGroups: 0,
          keySwapRevisions: 0,
          emptiedSolutions: 0,
          problemsWithoutHistory: 0,
          problems: calibratedProblems.length + calibratedArchived.length + calibratedHall.length,
          revisions: 0,
          organizations: 1,
        },
        duplicateKeys: [],
        keySwaps: [],
        emptiedSolutions: [],
        noHistory: [],
        cached: false,
        generatedAt: new Date(anchorMs).toISOString(),
      },
      audit: [],
    },
  };
};

const makeDemoState = (scoutSnapshot = null) => {
  const anchor = demoClock();
  const state = rebaseDemoState(buildDemoSeedState(anchor), anchor);
  // Demo Scout notes live in the visitor's browser local storage only. The
  // server keeps them in this session's memory so a reload keeps working, and
  // accepts the visitor's saved snapshot when a fresh session starts. No shared
  // server file or database row stores one visitor's demo data.
  if (scoutSnapshot) applyDemoScoutSnapshot(state, scoutSnapshot);
  return state;
};

const serializeDemoSession = (state) => ({
  user: serializeDemoUser(
    state.users.current.find((user) => user.id === DEMO_USER.id) || DEMO_USER,
    state.organization.current
  ),
  organization: state.organization.current,
});

const pruneDemoSessions = () => {
  const now = Date.now();
  for (const [id, session] of demoSessions.entries()) {
    if (session.expiresAt <= now) demoSessions.delete(id);
  }
};

const demoOriginFor = (req) => req.get('origin') || process.env.CLIENT_URL || 'http://localhost:5173';

const requireDemoSession = (req, res, next) => {
  try {
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const decoded = jwt.verify(bearer || '', DEMO_JWT_SECRET);
    if (!decoded.demoMode || !decoded.demoSessionId) {
      return sendError(res, 401, 'INVALID_DEMO_SESSION', 'Invalid demo session.');
    }
    const session = demoSessions.get(decoded.demoSessionId);
    if (!session || session.expiresAt <= Date.now()) {
      demoSessions.delete(decoded.demoSessionId);
      return sendError(res, 401, 'DEMO_SESSION_EXPIRED', 'Demo session expired.');
    }
    session.expiresAt = Date.now() + DEMO_SESSION_TTL_MS;
    req.demoSession = session;
    next();
  } catch {
    sendError(res, 401, 'INVALID_DEMO_SESSION', 'Invalid demo session.');
  }
};

router.get('/scout-state', requireDemoSession, (req, res) => {
  res.json(demoScoutSnapshot(req.demoSession.state));
});

router.put('/scout-state', requireDemoSession, (req, res) => {
  const state = req.demoSession.state;
  const snapshot = cleanDemoScoutSnapshot(req.body?.scoutState || req.body || {});
  if (snapshot.threads.length || snapshot.memories.length) {
    applyDemoScoutSnapshot(state, snapshot);
  }
  res.json(demoScoutSnapshot(state));
});

router.get('/pdf/:id', (req, res) => {
  const entry = demoPdfStore.get(String(req.params.id || ''));
  if (!entry || entry.expiresAt <= Date.now()) {
    if (entry) demoPdfStore.delete(String(req.params.id || ''));
    return res.status(404).json({ error: 'PDF not found or expired.' });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="demo.pdf"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(entry.data);
});

router.post('/session', (req, res) => {
  pruneDemoSessions();
  const demoSessionId = randomUUID();
  const state = makeDemoState(req.body?.scoutState || req.body?.scoutSnapshot || null);
  const requestedRole = req.body?.role || req.body?.demoRole;
  state.demoRole = DEMO_ROLE_POLICY.roles.some((role) => role.id === requestedRole)
    ? requestedRole
    : 'prose_manager';
  demoSessions.set(demoSessionId, {
    id: demoSessionId,
    state,
    expiresAt: Date.now() + DEMO_SESSION_TTL_MS,
  });
  const token = jwt.sign({ demoMode: true, demoSessionId, userId: DEMO_USER.id }, DEMO_JWT_SECRET, {
    expiresIn: '2h',
  });
  res.json({ token, role: state.demoRole, ...serializeDemoSession(state) });
});

router.all('/proxy', requireDemoSession, async (req, res) => {
  const originalPath = String(req.query.__demoPath || '');
  if (!originalPath || !originalPath.startsWith('/')) {
    return sendError(res, 400, 'INVALID_DEMO_PATH', 'Invalid demo path.');
  }
  const passthroughParams = new URLSearchParams();
  Object.entries(req.query || {}).forEach(([key, value]) => {
    if (key === '__demoPath') return;
    if (Array.isArray(value)) value.forEach((entry) => passthroughParams.append(key, entry));
    else if (value !== undefined) passthroughParams.set(key, value);
  });
  const url = passthroughParams.toString()
    ? `${originalPath}${originalPath.includes('?') ? '&' : '?'}${passthroughParams}`
    : originalPath;
  const abort = new AbortController();
  const onClientClose = () => {
    if (!res.writableEnded) abort.abort();
  };
  res.on?.('close', onClientClose);
  req.on?.('aborted', onClientClose);
  const turnAborted = () => abort.signal.aborted || res.destroyed;
  const config = {
    params: {},
    ip: req.ip || req.socket?.remoteAddress || 'unknown',
    demoOrigin: demoOriginFor(req),
    headers: req.headers,
    body: req.body || {},
    signal: abort.signal,
  };
  const state = req.demoSession.state;
  const wantsStream = req.body?.stream === true && url.startsWith('/ai/scout');
  if (wantsStream) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    config.onReasoning = (text) => {
      if (!text || turnAborted()) return;
      if (isReviewLocked(req.body?.context || {})) return;
      res.write(`event: reasoning_delta\ndata: ${JSON.stringify({ type: 'reasoning_delta', id: 'reasoning', text })}\n\n`);
    };
    config.onDelta = (text) => {
      if (!text || turnAborted()) return;
      res.write(`event: delta\ndata: ${JSON.stringify({ type: 'text_delta', text })}\n\n`);
    };
    config.onEvent = (event) => {
      if (!event || turnAborted()) return;
      if (event.phase === 'start') {
        res.write(`event: tool_start\ndata: ${JSON.stringify({ type: 'tool_start', toolCallId: event.toolCallId, toolName: event.toolName, input: event.input || {} })}\n\n`);
        return;
      }
      if (event.phase === 'end') {
        res.write(`event: tool_end\ndata: ${JSON.stringify({ type: 'tool_end', toolCallId: event.toolCallId, toolName: event.toolName, ...(event.error ? { error: event.error } : { output: event.output ?? {} }) })}\n\n`);
        sourceUrlFrames(event.output, event.toolCallId).forEach((frame) => {
          if (turnAborted()) return;
          res.write(`event: source_url\ndata: ${JSON.stringify(frame)}\n\n`);
        });
        if (event.action && !turnAborted()) {
          res.write(`event: client_action\ndata: ${JSON.stringify({ type: 'client_action', toolCallId: event.toolCallId, action: event.action })}\n\n`);
        }
      }
    };
  }
  try {
    const result =
      req.method.toLowerCase() === 'get'
        ? await handleGet(url, state, config)
        : await handleMutation(req.method.toLowerCase(), url, req.body || {}, state, config);
    if (turnAborted() || abort.signal.aborted) return undefined;
    if (wantsStream) {
      if (turnAborted()) return undefined;
      res.status(result.status || 200);
      res.write(`event: done\ndata: ${JSON.stringify(result.data)}\n\n`);
      return res.end();
    }
    res.status(result.status || 200).json(result.data);
  } catch (error) {
    if (turnAborted() || abort.signal.aborted || error?.name === 'AbortError') return undefined;
    if (wantsStream) {
      res.status(error.response?.status || 500);
      res.write(`event: done\ndata: ${JSON.stringify(error.response?.data || { error: 'Demo request failed.' })}\n\n`);
      return res.end();
    }
    res.status(error.response?.status || 500).json(error.response?.data || { error: 'Demo request failed.' });
  }
});

// Exported for tests: the freshness suite pins the rebase contract (recent
// activity, preserved ordering, untouched billing subtree).
export { buildDemoSeedState, makeDemoState, rebaseDemoState };
export default router;
