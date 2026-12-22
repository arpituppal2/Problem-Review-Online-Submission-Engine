/**
 * Scout/SCOUT context scoping.
 *
 * The browser sends the assistant a context object: the current page, the
 * problem being viewed, the rows on an inventory page. Every one of those can
 * carry an id, and an id is a claim, not a permission. This module resolves
 * each claimed id against the caller's own organization and removes anything
 * that does not resolve, so a foreign problem id cannot smuggle a statement, a
 * display id, or a page path into the model prompt.
 *
 * It returns a new context; it never mutates the caller's object, never writes
 * to the database, and never reads solution or answer columns.
 */

import { readEncrypted } from './security.js';
import { problemLocatorVariants } from './problemIds.js';
import { isRevealed } from './revealState.js';
import { resolveHiddenTags } from './mathTechniqueTags.js';

const ARRAY_KEYS = ['problems', 'candidates', 'rows'];

/** Only these fields may reach the model for a verified problem. */
const SCOPED_PROBLEM_SELECT = {
  id: true,
  displayId: true,
  displayIdAliases: true,
  latex: true,
  latexCiphertext: true,
  topics: true,
  hiddenTags: true,
  stage: true,
  difficulty: true,
  eloRating: true,
  // Ownership decides whether an edit proposal is allowed on this problem; the
  // id is already visible on the page and is never sent to the model.
  authorId: true,
  // Contest membership is needed to decide scope, but is not sent onward.
  examProblemAssignments: { select: { examId: true } },
  // Solution and answer are selected only for the editability check; they are
  // projected onto the scoped problem only for an author or manager, never for
  // a reviewer or a read-only viewer.
  solution: true,
  solutionCiphertext: true,
  answer: true,
  answerCiphertext: true,
};

/** Exam ids are cuids; `new` and `review` are page segments, not contests. */
const EXAM_PAGE_RE = /\/exams?\/([A-Za-z0-9][A-Za-z0-9_-]{15,})(?:[/?#]|$)/;

/**
 * The contest the caller is looking at: an explicit id, or the exam page.
 * A bare `/exams` list has no contest in view.
 */
export function contestIdFromContext(context = {}) {
  const explicit = context?.contestId || context?.exam?.examId || context?.examId;
  if (explicit) return String(explicit);
  const match = String(context?.page || '').match(EXAM_PAGE_RE);
  return match ? match[1] : '';
}

const EDITOR_PAGE_RE = /^\/(?:write|drafts|problem\/[^/]+\/fix)(?:\/|$)/;

/** Strip a query string or hash from a context page pathname. */
export const pagePathOnly = (value) => String(value || '').trim().split(/[?#]/)[0];

/** True when a page pathname names an editor that can take a draft edit. */
export const isEditorPagePath = (value) => EDITOR_PAGE_RE.test(pagePathOnly(value));

/**
 * The open editor's pathname. A route page is authoritative; only when the
 * caller omits the page (for example a draft-only context) may the live editor
 * draft supply its own editor path. A non-editor page never becomes editable
 * just because the draft names an editor.
 */
export const editorPageOf = (context = {}) => {
  const direct = pagePathOnly(context?.page);
  if (EDITOR_PAGE_RE.test(direct)) return direct;
  if (direct) return '';
  const draftPage = pagePathOnly(context?.draft?.page);
  if (EDITOR_PAGE_RE.test(draftPage)) return draftPage;
  return '';
};

/**
 * A problem may be shown while a contest is in view when it is in that contest
 * (it may be shared with others) or in no contest at all. A problem assigned
 * only to a different contest is treated exactly like an unknown id.
 */
const inContest = (row, contestId) => {
  if (!contestId) return true;
  const assignments = Array.isArray(row?.examProblemAssignments)
    ? row.examProblemAssignments
    : [];
  return (
    assignments.length === 0 ||
    assignments.some((assignment) => String(assignment?.examId || '') === contestId)
  );
};

const idOf = (row) => {
  const id = row?.id ?? row?.problemId;
  return id === null || id === undefined ? '' : String(id);
};

/** Remove every statement-bearing field a claimed problem id brought with it. */
function dropProblemPayload(context) {
  delete context.problem;
  delete context.problemId;
  delete context.problemDisplayId;
  delete context.latex;
  delete context.title;
  delete context.problemTitle;
  delete context.displayId;
  delete context.answer;
  delete context.solution;
  delete context.hiddenTags;
  delete context.tikzSource;
  context.solutionRevealed = false;
  if (context.draft && typeof context.draft === 'object') {
    delete context.draft.latex;
    delete context.draft.answer;
    delete context.draft.solution;
    delete context.draft.tikz;
    delete context.draft.page;
    delete context.draft.problemId;
  }
}

const DRAFT_TIKZ_CODE_MAX = 6000;
const DRAFT_TIKZ_MAX = 12;
const SNAPSHOT_EDIT_REVISION_TEXT_MAX = 3000;
const EDIT_REVISION_FIELD_KEYS = ['statement', 'answer', 'solution', 'tags', 'difficulty'];

const snapshotRevisionFields = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const key of EDIT_REVISION_FIELD_KEYS) {
    const raw = value[key];
    if (raw === undefined || raw === null) continue;
    if (key === 'tags') {
      const tags = Array.isArray(raw)
        ? raw.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 12)
        : [];
      if (tags.length) out.tags = tags;
    } else if (key === 'difficulty') {
      const number = Number(raw);
      if (Number.isFinite(number)) out.difficulty = Math.min(10, Math.max(1, Math.round(number)));
    } else {
      const text = String(raw);
      if (text.trim()) out[key] = text.slice(0, SNAPSHOT_EDIT_REVISION_TEXT_MAX);
    }
  }
  return out;
};

/** Compact hidden Ask-for-Changes context stored on the turn snapshot so a
 *  retry or an edit on /scout still knows the previously proposed fields. */
const snapshotEditRevision = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const previousFields = snapshotRevisionFields(raw.previousFields);
  if (!Object.keys(previousFields).length) return null;
  const previousBefore = snapshotRevisionFields(raw.previousBefore);
  const out = {
    requestedChanges: String(raw.requestedChanges || '').trim().slice(0, 500),
    previousFields,
  };
  if (Object.keys(previousBefore).length) out.previousBefore = previousBefore;
  if (raw.rationale) out.rationale = String(raw.rationale).slice(0, 500);
  return out;
};

/** Normalize the + attached TikZ diagrams the Write editor publishes in its
 *  live draft. Accepts the structured array or a plain string; caps each
 *  source and the list so a large diagram cannot dominate the prompt. */
export function normalizeDraftTikz(value) {
  let rows = value;
  if (typeof rows === 'string') {
    const text = rows.trim();
    if (!text) return [];
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) rows = parsed;
      } catch {
        // Not JSON: treat it as one raw diagram snippet.
      }
    }
    if (typeof rows === 'string') rows = [{ title: '', destination: 'problem', code: rows }];
  }
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row && typeof row.code === 'string' && row.code.trim())
    .slice(0, DRAFT_TIKZ_MAX)
    .map((row) => ({
      title: String(row.title || '').trim().slice(0, 80),
      destination: row.destination === 'solution' ? 'solution' : 'problem',
      code: row.code.trim().slice(0, DRAFT_TIKZ_CODE_MAX),
    }));
}

const SOLUTION_ROLES = new Set(['owner', 'admin', 'prose_manager', 'content_manager', 'manager']);

/**
 * Server-owned review lock evidence. The browser's page/reviewActive flags can
 * always add a lock, but they cannot unlock when the stored problem says the
 * caller is in a live review or has not revealed the solution.
 */
async function serverReviewLockEvidence(db, { row, membership, includeSolution }) {
  const userId = String(membership?.userId || '');
  if (!userId || !row) return false;
  const authored = Boolean(row.authorId && String(row.authorId) === userId);
  if (authored) return false;
  const stage = String(row.stage || '').trim().toLowerCase();
  if (stage === 'needs review') return true;
  if (!includeSolution) return true;
  if (typeof db?.testsolveSession?.findFirst === 'function') {
    try {
      const active = await db.testsolveSession.findFirst({
        where: {
          userId,
          submittedAt: null,
          exam: {
            examProblemAssignments: { some: { problemId: row.id } },
          },
        },
        select: { id: true },
      });
      if (active) return true;
    } catch {
      /* a partial Prisma double without the testsolve tables cannot answer */
    }
  }
  return false;
}

const mayReadField = (row, membership, context, field, organizationId) => {
  if (!membership?.userId) return false;
  if (context?.reviewActive === true) return false;
  if (/\/(?:feedback|review|testsolve|give-feedback)(?:\/|$)/i.test(String(context?.page || ''))) return false;
  const role = String(membership.role || '').toLowerCase();
  const allowedRole = SOLUTION_ROLES.has(role) || Boolean(row.authorId && String(row.authorId) === String(membership.userId));
  if (!allowedRole) return false;
  // The editor audits its own unsaved buffer; it is exempt from the reveal fold.
  if (editorPageOf(context)) return true;
  // Everywhere else the server's reveal endpoint is the only authority; a
  // client-supplied reveal flag is ignored.
  return isRevealed(membership.userId, organizationId || row.organizationId, row.id, field);
};

const scopedProblem = (row, { includeAnswer = false, includeSolution = false } = {}) => {
  const latex = readEncrypted(row, 'latex', 'latexCiphertext', '');
  return {
    id: String(row.id),
    displayId: row.displayId || '',
    latex,
    topics: Array.isArray(row.topics) ? row.topics : [],
    hiddenTags: resolveHiddenTags(row, latex),
    stage: row.stage || '',
    difficulty: row.difficulty ?? null,
    eloRating: Number.isFinite(Number(row.eloRating)) ? Number(row.eloRating) : null,
    authorId: row.authorId ? String(row.authorId) : null,
    ...(includeAnswer ? {
      answer: readEncrypted(row, 'answer', 'answerCiphertext', ''),
    } : {}),
    ...(includeSolution ? {
      solution: readEncrypted(row, 'solution', 'solutionCiphertext', ''),
    } : {}),
  };
};

/**
 * @returns {Promise<object>} a context whose problem references are all
 *   verified against `organizationId`. Unverifiable references are gone.
 */
export async function scopeScoutContext(db, { organizationId, contestId, context, membership = null } = {}) {
  const source =
    context && typeof context === 'object' && !Array.isArray(context) ? { ...context } : {};
  let contest = String(contestId || contestIdFromContext(source) || '');

  // Answers and solutions are never part of the context contract, whichever
  // problem or contest the client claims.
  delete source.answer;
  delete source.solution;
  delete source.hiddenTags;
  delete source.problemActivity;

  const canRead = Boolean(organizationId && db?.problem);
  const rawCache = new Map();

  const resolveRaw = async (id) => {
    if (!id) return null;
    if (rawCache.has(id)) return rawCache.get(id);
    let row = null;
    if (canRead && typeof db.problem.findFirst === 'function') {
      const variants = problemLocatorVariants(id);
      row = await db.problem.findFirst({
        where: { id, organizationId },
        select: SCOPED_PROBLEM_SELECT,
      });
      if (!row) {
        row = await db.problem.findFirst({
          where: { displayId: id, organizationId },
          select: SCOPED_PROBLEM_SELECT,
        });
      }
      if (!row && variants.length > 1) {
        row = await db.problem.findFirst({
          where: { displayId: { in: variants }, organizationId },
          select: SCOPED_PROBLEM_SELECT,
        });
      }
      if (!row) {
        row = await db.problem.findFirst({
          where: { displayIdAliases: { hasSome: variants }, organizationId },
          select: SCOPED_PROBLEM_SELECT,
        });
      }
    }
    rawCache.set(id, row || null);
    if (row) {
      rawCache.set(String(row.id), row);
      if (row.displayId) rawCache.set(String(row.displayId), row);
      for (const alias of Array.isArray(row.displayIdAliases) ? row.displayIdAliases : []) {
        rawCache.set(String(alias), row);
      }
    }
    return row || null;
  };

  const resolveOne = async (id) => {
    const row = await resolveRaw(id);
    return row && inContest(row, contest) ? row : null;
  };

  let pageProblemId = String(source.page || '').match(/\/problem\/([^/?#]+)/)?.[1] || '';
  if (pageProblemId) {
    try {
      pageProblemId = decodeURIComponent(pageProblemId);
    } catch {
      /* keep the raw path segment */
    }
  }

  // A /problem/:id page is the ordinary way a person views one problem, and it
  // names a contest implicitly: the page problem's own exam assignment. With no
  // explicit contest, exactly one distinct assignment becomes the contest in
  // view; zero or several leave the context contest-less and org-scoped, so a
  // bank problem or an org-wide search still works.
  const pageRow = !contest && pageProblemId ? await resolveRaw(pageProblemId) : null;
  if (!contest && pageProblemId) {
    const assignments = Array.isArray(pageRow?.examProblemAssignments)
      ? pageRow.examProblemAssignments
      : [];
    const examIds = new Set(
      assignments.map((assignment) => String(assignment?.examId || '')).filter(Boolean)
    );
    if (examIds.size === 1) contest = [...examIds][0];
  }

  // A verified page also supplies the statement it is already showing. The
  // editor's live draft carries the internal id, which stays valid when the
  // URL uses a human-readable display id.
  const draftProblemId = String(source.draft?.problemId || '').trim();
  const claimedId = String(draftProblemId || source.problemId || source.problem?.id || pageProblemId);
  if (!claimedId) {
    // A client-supplied problem object with no id is unverified context. Drop
    // it so it cannot smuggle hiddenTags or a statement into the prompt.
    delete source.problem;
    delete source.problemId;
    delete source.problemDisplayId;
  }
  let verifiedProblem = null;
  if (claimedId) {
    const row = await resolveOne(claimedId);
    if (!row) {
      dropProblemPayload(source);
    } else {
      verifiedProblem = row;
      const rawIncludeAnswer = mayReadField(row, membership, source, 'answer', organizationId);
      const rawIncludeSolution = mayReadField(row, membership, source, 'solution', organizationId);
      const serverLocked = await serverReviewLockEvidence(db, {
        row,
        membership,
        includeSolution: rawIncludeSolution,
      });
      if (serverLocked || source.reviewActive === true) source.reviewActive = true;
      const includeAnswer = serverLocked ? false : rawIncludeAnswer;
      const includeSolution = serverLocked ? false : rawIncludeSolution;
      const problem = scopedProblem(row, { includeAnswer, includeSolution });
      source.problemId = problem.id;
      source.problem = problem;
      source.problemDisplayId = problem.displayId;
      source.answerRevealed = includeAnswer;
      source.solutionRevealed = includeSolution;
      // A verified id may supply the statement; a client-supplied draft is kept
      // because the write page edits text that has not been saved yet.
      if (!source.latex) source.latex = problem.latex;
      if (includeSolution && problem.solution) source.solution = problem.solution;
      if (includeAnswer && problem.answer) source.answer = problem.answer;
      const tikz = String(problem.latex || '').match(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/);
      if (tikz?.[0]) source.tikzSource = tikz[0];
    }
  }

  if (Array.isArray(source.problems) || Array.isArray(source.candidates) || Array.isArray(source.rows)) {
    const ids = [
      ...new Set(
        ARRAY_KEYS.flatMap((key) => (Array.isArray(source[key]) ? source[key] : []))
          .map(idOf)
          .filter(Boolean)
      ),
    ];
    const allowed = new Set();
    if (canRead && typeof db.problem.findMany === 'function' && ids.length) {
      const rows = await db.problem.findMany({
        where: { id: { in: ids }, organizationId },
        select: { id: true, examProblemAssignments: { select: { examId: true } } },
      });
      for (const row of Array.isArray(rows) ? rows : []) {
        if (inContest(row, contest)) allowed.add(String(row.id));
      }
    }
    // Filter only: an allowed row keeps the shape the route already redacted,
    // so scoping can never reintroduce a hidden solution.
    for (const key of ARRAY_KEYS) {
      if (!Array.isArray(source[key])) continue;
      source[key] = source[key].filter((row) => {
        const id = idOf(row);
        return Boolean(id) && allowed.has(id);
      });
    }
  }

  const draftEditorPage = isEditorPagePath(source.draft?.page) ? pagePathOnly(source.draft?.page) : '';
  const draftMatches = Boolean(
    verifiedProblem?.id && draftProblemId && String(verifiedProblem.id) === draftProblemId
  );
  const originalPage = String(source.page || '').trim();
  if (pageProblemId) {
    const row = await resolveOne(pageProblemId);
    const sameProblem = Boolean(row) && (
      !verifiedProblem || String(row.id) === String(verifiedProblem.id)
    );
    if (!sameProblem) {
      delete source.page;
      if (source.draft && typeof source.draft === 'object') delete source.draft.page;
    }
  } else if (!originalPage) {
    if (draftMatches && draftEditorPage) source.page = draftEditorPage;
  }

  return source;
}

const SNAPSHOT_PAGE_MAX = 300;
const SNAPSHOT_ID_MAX = 80;
const SNAPSHOT_DRAFT_MAX = 8000;
const SNAPSHOT_DRAFT_TIKZ_MAX = 8000;
/** Pages whose context stays attached to the thread when the main /scout page opens it. */
const THREAD_CONTEXT_PAGE_RE = /^\/(?:problem|review|feedback|testsolve|give-feedback|exams?)(?:\/|$)/i;

/**
 * Build the small, sanitized context snapshot stored on a user message trace.
 * It never carries hidden tags, answers, solutions or a full problem object;
 * restore verifies every id against the caller's organization again.
 */
export function scoutContextSnapshot(context = {}) {
  const source = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  const snapshot = {};
  const page = typeof source.page === 'string' ? source.page.trim().slice(0, SNAPSHOT_PAGE_MAX) : '';
  if (page) snapshot.page = page;
  const problemId = source.problemId || source.problem?.id;
  if (problemId) snapshot.problemId = String(problemId).slice(0, SNAPSHOT_ID_MAX);
  const problemDisplayId = source.problemDisplayId || source.problem?.displayId;
  if (problemDisplayId) snapshot.problemDisplayId = String(problemDisplayId).slice(0, SNAPSHOT_ID_MAX);
  const contestId = contestIdFromContext(source);
  if (contestId) {
    snapshot.contestId = String(contestId).slice(0, SNAPSHOT_ID_MAX);
    snapshot.exam = { examId: String(contestId).slice(0, SNAPSHOT_ID_MAX) };
  }
  if (source.reviewActive === true) snapshot.reviewActive = true;
  const latex = typeof source.draft?.latex === 'string' ? source.draft.latex.trim().slice(0, SNAPSHOT_DRAFT_MAX) : '';
  const draftId = typeof source.draft?.draftId === 'string' ? source.draft.draftId.trim().slice(0, SNAPSHOT_ID_MAX) : '';
  const draftSaved = source.draft?.draftSaved === true;
  const draftTikz = normalizeDraftTikz(source.draft?.tikz);
  const tikz = [];
  let tikzBudget = SNAPSHOT_DRAFT_TIKZ_MAX;
  for (const row of draftTikz) {
    if (tikzBudget <= 0) break;
    const code = row.code.slice(0, tikzBudget);
    if (!code) break;
    tikz.push({ ...row, code });
    tikzBudget -= code.length;
  }
  if (latex || tikz.length || draftId) {
    snapshot.draft = {
      ...(draftId ? { draftId } : {}),
      ...(draftId && draftSaved ? { draftSaved: true } : {}),
      ...(latex ? { latex } : {}),
      ...(tikz.length ? { tikz } : {}),
    };
  }
  const editRevision = snapshotEditRevision(source.editRevision);
  if (editRevision) snapshot.editRevision = editRevision;
  // A bare main-page path is not context: storing it would let a later retry
  // shadow an explicit problem/page context with an empty { page: '/scout' }.
  if (Object.keys(snapshot).length === 1 && String(snapshot.page || '').split(/[?#]/)[0] === '/scout') return {};
  return snapshot;
}

const WRITE_CONTEXT_PAGE_RE = /^\/(?:write|drafts)(?:\/|$)/i;
const normalizeContextText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

/**
 * After Write Problem publishes a problem, replace the saved Write context on
 * its Scout questions with the new problem page. Only a message from the same
 * draft (by draft key) or the same unsent statement text is retargeted; an
 * unrelated Write chat keeps its original context.
 */
export function retargetScoutWriteContext(
  context,
  { problemId, problemDisplayId = '', draftKeys = [], latex = '' } = {}
) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return null;
  const id = String(problemId || '').trim();
  if (!id) return null;
  const rawPage = String(context.page || '').trim();
  const page = rawPage.split(/[?#]/)[0];
  if (!WRITE_CONTEXT_PAGE_RE.test(page)) return null;

  const keys = new Set(
    (Array.isArray(draftKeys) ? draftKeys : [])
      .map((key) => String(key || '').trim())
      .filter(Boolean)
  );
  const draftId = String(context.draft?.draftId || context.draftId || '').trim();
  const pageDraftId = page.match(/^\/(?:write|drafts)\/([^/]+)/i)?.[1] || '';
  let decodedPageDraftId = pageDraftId;
  try { decodedPageDraftId = decodeURIComponent(pageDraftId); } catch { /* keep raw segment */ }
  const keyMatch = Boolean(
    (draftId && keys.has(draftId)) ||
      (decodedPageDraftId && keys.has(decodedPageDraftId))
  );
  const snapshotText = normalizeContextText(
    context.draft?.latex || context.latex || context.problem?.latex || ''
  );
  const publishedText = normalizeContextText(latex);
  const textMatch = Boolean(snapshotText && publishedText && snapshotText === publishedText);
  if (!keyMatch && !textMatch) return null;

  const displayId = String(problemDisplayId || '').trim();
  return {
    page: `/problem/${encodeURIComponent(id)}`,
    problemId: id,
    ...(displayId ? { problemDisplayId: displayId, displayId } : {}),
  };
}

/**
 * Next trace for one message when its Write context matches a published
 * problem; null when the message does not change.
 */
export function retargetScoutWriteMessage(message, options = {}) {
  if (!message || (message.role && message.role !== 'user')) return null;
  const trace =
    message.trace && typeof message.trace === 'object' && !Array.isArray(message.trace)
      ? message.trace
      : null;
  if (!trace) return null;
  const context = retargetScoutWriteContext(trace.context, options);
  if (!context) return null;
  return { ...trace, context };
}

/** Persist the Write-to-problem context update across the member's threads. */
export async function retargetScoutWriteContexts(
  db,
  { userId, organizationId, problemId, problemDisplayId = '', draftKeys = [], latex = '' } = {}
) {
  if (!userId || !organizationId || !problemId) return 0;
  if (
    typeof db?.scoutThread?.findMany !== 'function' ||
    typeof db?.scoutMessage?.update !== 'function'
  ) {
    return 0;
  }
  const threads = await db.scoutThread.findMany({
    where: { userId: String(userId), organizationId: String(organizationId) },
    select: {
      id: true,
      messages: {
        where: { role: 'user' },
        select: { id: true, trace: true },
      },
    },
  });
  const options = { problemId, problemDisplayId, draftKeys, latex };
  let changed = 0;
  for (const thread of Array.isArray(threads) ? threads : []) {
    for (const message of Array.isArray(thread?.messages) ? thread.messages : []) {
      const trace = retargetScoutWriteMessage(message, options);
      if (!trace) continue;
      await db.scoutMessage.update({
        where: { id: message.id },
        data: { trace },
      });
      changed += 1;
    }
  }
  return changed;
}

/** True when a snapshot names a problem, contest or review surface worth carrying to /scout. */
export function hasThreadContext(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (snapshot.problemId || snapshot.contestId || snapshot.exam?.examId) return true;
  return THREAD_CONTEXT_PAGE_RE.test(String(snapshot.page || ''));
}

const isBareScoutContext = (context = {}) => {
  const page = String(context?.page || '').split(/[?#]/)[0];
  return (
    (!page || page === '/scout') &&
    !context?.dailyBrief &&
    !context?.problemId &&
    !context?.problem &&
    !context?.contestId &&
    !context?.examId &&
    !context?.exam &&
    !context?.reviewActive &&
    !context?.draft?.latex &&
    !context?.draft?.draftId &&
    !(Array.isArray(context?.draft?.tikz) ? context.draft.tikz.length : context?.draft?.tikz) &&
    !context?.editRevision
  );
};

const traceSnapshot = (message) => {
  if (message?.role !== 'user') return {};
  const raw = message?.trace?.context;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? scoutContextSnapshot(raw) : {};
};

/**
 * Threads saved before context snapshots still recorded problemId and pageKind
 * on each ScoutTurn. Recover that problem context from the reply traces so a
 * retry or a /scout follow-up can still say which problem the member meant.
 */
async function legacyTurnContext(db, { userId, organizationId, messages }) {
  if (!db?.scoutTurn?.findFirst || !userId || !organizationId) return null;
  const rows = Array.isArray(messages) ? messages : [];
  const tried = new Set();
  for (let index = rows.length - 1; index >= 0 && tried.size < 8; index -= 1) {
    const row = rows[index];
    if (row?.role !== 'assistant') continue;
    const turnId = typeof row?.trace?.turnId === 'string' ? row.trace.turnId.trim() : '';
    if (!turnId || tried.has(turnId)) continue;
    tried.add(turnId);
    try {
      const turn = await db.scoutTurn.findFirst({
        where: { id: turnId, userId: String(userId), organizationId: String(organizationId) },
        select: { problemId: true, pageKind: true },
      });
      if (turn?.problemId) {
        const pageKind = String(turn.pageKind || 'problem');
        const prefix = pageKind === 'review' ? '/review' : pageKind === 'feedback' ? '/feedback' : pageKind === 'testsolve' ? '/testsolve' : '/problem';
        return { page: `${prefix}/${turn.problemId}`, problemId: String(turn.problemId) };
      }
    } catch {
      // Legacy recovery is best-effort; the turn still runs without it.
      return null;
    }
  }
  return null;
}

const PENDING_EDITOR_PATH_RE = EDITOR_PAGE_RE;
const PENDING_EDIT_KEYS = ['statement', 'answer', 'solution', 'tags', 'difficulty'];

const cleanPendingEditFields = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const key of PENDING_EDIT_KEYS) {
    const raw = value[key];
    if (raw === undefined || raw === null) continue;
    if (key === 'tags') {
      const tags = Array.isArray(raw) ? raw.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 12) : [];
      if (tags.length) out.tags = tags;
    } else if (key === 'difficulty') {
      const n = Number(raw);
      if (Number.isFinite(n)) out.difficulty = Math.min(10, Math.max(1, Math.round(n)));
    } else {
      const text = String(raw);
      if (text.trim()) out[key] = text.slice(0, 6000);
    }
  }
  return out;
};

/**
 * Find the latest stored Draft edit proposal that is still open. A new user
 * message closes an earlier proposal by definition, so only a proposal after
 * the last user row can be open. Only a proposal with its saved payload counts:
 * older rows lost their payload on reload, so they cannot be applied from a
 * stale card.
 */
const openEditProposalCandidate = (messages = []) => {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row) continue;
    if (row.role === 'user') return null;
    if (row.role !== 'assistant') continue;
    const trace = row.trace && typeof row.trace === 'object' && !Array.isArray(row.trace) ? row.trace : {};
    const payload = trace.payload && typeof trace.payload === 'object' && trace.payload.type === 'problem-edit'
      ? trace.payload
      : null;
    if (trace.proposal !== 'problem-edit' && !payload) continue;
    const messageId = String(row.id || '').trim();
    const proposalId = messageId ? `${messageId}:0` : '';
    const decision = proposalId && row.actions && typeof row.actions === 'object'
      ? row.actions[proposalId]?.decision
      : null;
    if (decision) return null;
    if (!messageId || !payload) continue;
    const fields = cleanPendingEditFields(payload.fields);
    if (!Object.keys(fields).length) continue;
    let snapshot = null;
    for (let prior = index - 1; prior >= 0; prior -= 1) {
      const prev = rows[prior];
      if (prev?.role === 'user' && prev.trace?.context && typeof prev.trace.context === 'object') {
        snapshot = prev.trace.context;
        break;
      }
    }
    const before = {};
    if (payload.before && typeof payload.before === 'object') {
      for (const field of Object.keys(fields)) {
        if (payload.before[field] !== undefined) before[field] = payload.before[field];
      }
    }
    const targetPage = String(payload.target?.page || '').split(/[?#]/)[0];
    return {
      messageId,
      proposalId,
      fields,
      before,
      snapshot,
      targetPage: PENDING_EDITOR_PATH_RE.test(targetPage) ? targetPage : '',
      ...(typeof payload.rationale === 'string' && payload.rationale ? { rationale: payload.rationale.slice(0, 500) } : {}),
    };
  }
  return null;
};

/** The open Draft edit proposal in a thread, regardless of the current page. */
export function openEditProposalFromMessages(messages = []) {
  const found = openEditProposalCandidate(messages);
  if (!found) return null;
  return {
    messageId: found.messageId,
    proposalId: found.proposalId,
    fields: found.fields,
    before: found.before,
    ...(found.targetPage ? { target: { page: found.targetPage } } : {}),
    ...(found.rationale ? { rationale: found.rationale } : {}),
  };
}

/**
 * Find the latest Draft edit proposal that was left unanswered by a later
 * message. It stays available even after more turns so Scout can read its
 * fields and suggest a revised edit when the member asks for changes. A newer
 * pending or decided edit proposal takes precedence.
 */
export function latestUnansweredEditProposalFromMessages(messages = []) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row || row.role !== 'assistant') continue;
    const trace = row.trace && typeof row.trace === 'object' && !Array.isArray(row.trace) ? row.trace : {};
    const payload = trace.payload && typeof trace.payload === 'object' && trace.payload.type === 'problem-edit'
      ? trace.payload
      : null;
    if (trace.proposal !== 'problem-edit' && !payload) continue;
    const messageId = String(row.id || '').trim();
    const proposalId = messageId ? `${messageId}:0` : '';
    const record = proposalId && row.actions && typeof row.actions === 'object' && !Array.isArray(row.actions)
      ? row.actions[proposalId]
      : null;
    const decision = record?.decision || null;
    const legacyImplicit = Boolean(record?.implicit && (decision === 'reject' || decision === 'request_changes'));
    if (decision !== 'unanswered' && !legacyImplicit) return null;
    if (!payload) continue;
    const fields = cleanPendingEditFields(payload.fields);
    if (!Object.keys(fields).length) continue;
    const before = {};
    if (payload.before && typeof payload.before === 'object') {
      for (const field of Object.keys(fields)) {
        if (payload.before[field] !== undefined) before[field] = payload.before[field];
      }
    }
    const targetPage = String(payload.target?.page || '').split(/[?#]/)[0];
    return {
      messageId,
      proposalId,
      fields,
      before,
      ...(PENDING_EDITOR_PATH_RE.test(targetPage) ? { target: { page: targetPage } } : {}),
      ...(typeof payload.rationale === 'string' && payload.rationale ? { rationale: payload.rationale.slice(0, 500) } : {}),
    };
  }
  return null;
}

/**
 * Find an open Draft edit proposal for the editor already in view. Only a
 * proposal after the last user message counts: sending a new message closes
 * the prior proposal as a rejection or change request.
 */
export function pendingEditProposalFromMessages(messages = [], context = {}) {
  const page = editorPageOf(context);
  if (!page) return null;
  const found = openEditProposalCandidate(messages);
  if (!found) return null;
  const currentProblemId = String(context?.problem?.id || context?.problemId || '').trim();
  const snapshot = found.snapshot;
  if (currentProblemId && snapshot?.problemId && String(snapshot.problemId) !== currentProblemId) return null;
  if (snapshot?.page) {
    const snapshotPage = pagePathOnly(snapshot.page);
    if (PENDING_EDITOR_PATH_RE.test(snapshotPage) && snapshotPage !== page) return null;
  }
  return {
    messageId: found.messageId,
    proposalId: found.proposalId,
    fields: found.fields,
    before: found.before,
    ...(found.rationale ? { rationale: found.rationale } : {}),
  };
}

/**
 * Pick the context for one Scout turn. A retry or edit uses the snapshot saved
 * with its question (or, for threads saved before snapshots, the problemId on
 * the recorded ScoutTurn). A follow-up on /scout inherits the latest problem or
 * contest context from the same thread. The caller still runs scopeScoutContext.
 */
export async function restoreScoutTurnContext({
  db = null,
  userId = '',
  organizationId = '',
  suppliedContext = {},
  replacement = null,
  prior = [],
} = {}) {
  const supplied = suppliedContext && typeof suppliedContext === 'object' && !Array.isArray(suppliedContext) ? suppliedContext : {};
  const suppliedRevision = snapshotEditRevision(supplied.editRevision);
  // A restored page/problem snapshot must not drop the hidden Ask-for-Changes
  // payload supplied with this turn (for example on /scout with prior problem
  // context, or a fresh revision request).
  const withSuppliedRevision = (ctx) => (
    ctx && typeof ctx === 'object' && suppliedRevision
      ? { ...ctx, editRevision: suppliedRevision }
      : ctx
  );
  const savedOnQuestion = traceSnapshot(replacement?.question);
  if (Object.keys(savedOnQuestion).length && !(Object.keys(savedOnQuestion).length === 1 && String(savedOnQuestion.page || '').split(/[?#]/)[0] === '/scout')) {
    return withSuppliedRevision(savedOnQuestion);
  }

  const history = Array.isArray(prior) ? prior : [];
  if (replacement) {
    const removed = Array.isArray(replacement.remove) ? replacement.remove : [];
    const recovered = await legacyTurnContext(db, { userId, organizationId, messages: removed });
    if (recovered) return withSuppliedRevision(recovered);
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const snapshot = traceSnapshot(history[index]);
      if (hasThreadContext(snapshot)) return withSuppliedRevision(snapshot);
    }
  }

  if (!replacement && isBareScoutContext(supplied) && history.length) {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const snapshot = traceSnapshot(history[index]);
      if (hasThreadContext(snapshot)) return withSuppliedRevision(snapshot);
    }
    const recovered = await legacyTurnContext(db, { userId, organizationId, messages: history });
    if (recovered) return withSuppliedRevision(recovered);
  }

  return supplied;
}

export default { scopeScoutContext, scoutContextSnapshot, restoreScoutTurnContext, openEditProposalFromMessages, latestUnansweredEditProposalFromMessages, pendingEditProposalFromMessages, retargetScoutWriteContext, retargetScoutWriteMessage, retargetScoutWriteContexts };
