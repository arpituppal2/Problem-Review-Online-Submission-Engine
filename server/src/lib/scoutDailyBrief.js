/**
 * Scout Daily Brief.
 *
 * An opt-in, private summary of the member's workspace work and Scout's
 * answer/solution checks. It is built from data the member can already see on
 * Home; it needs no model call, so it works at zero AI usage. The brief is
 * regenerated at most once every 24 hours and never creates a notification.
 *
 * It lives in the member's own `preferences` JSON so no schema migration is
 * needed. The server owns the generated key: PATCH /user/preferences ignores
 * any client-supplied brief and clears it when the setting is turned off.
 */
import prisma, { privilegedDb } from './db.js';
import { canAdministerContent } from './organization.js';
import { readEncrypted } from './security.js';
import {
  hashScoutContent,
  readScoutProblemContent,
  SCOUT_AUDIT_ACTIVE_PROBLEM_WHERE,
  SCOUT_CONFIRM_AFTER_MS,
} from './scoutProblemAudit.js';

export const SCOUT_DAILY_BRIEF_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SCOUT_DAILY_BRIEF_SWEEP_MS = 60 * 1000;
export const SCOUT_DAILY_BRIEF_DELAY_MS = 60 * 1000;
export const SCOUT_DAILY_BRIEF_PREF = 'scoutDailyBriefEnabled';
export const SCOUT_DAILY_BRIEF_KEY = 'scoutDailyBrief';

const MAX_TOP_ITEMS = 6;
const MAX_DRAFT_ITEMS = 2;
const MAX_PROBLEMS_CHECKED = 100;
const MAX_FEEDBACK_SCAN = 20;
const SWEEP_BATCH_SIZE = 500;

const asObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const readText = (row, field, cipherField, fallback = '') => {
  if (!row) return fallback;
  try {
    const value = readEncrypted(row, field, cipherField, row?.[field] ?? fallback);
    return typeof value === 'string' ? value : String(value ?? fallback ?? '');
  } catch {
    return String(row?.[field] ?? fallback ?? '');
  }
};

/** True only when the member turned the brief on (default off) and Scout is on. */
export const scoutDailyBriefAllowed = (preferences) => {
  const prefs = asObject(preferences);
  return prefs[SCOUT_DAILY_BRIEF_PREF] === true && prefs.scoutEnabled !== false;
};

export const isScoutDailyBriefFresh = (brief, now = new Date()) => {
  const generated = new Date(brief?.generatedAt).getTime();
  const current = new Date(now).getTime();
  if (!Number.isFinite(generated) || !Number.isFinite(current)) return false;
  // A timestamp from the future is clock skew, not a valid cached brief.
  if (generated > current + 5 * 60 * 1000) return false;
  return current - generated < SCOUT_DAILY_BRIEF_INTERVAL_MS;
};

// A brief belongs to the workspace it was built for. A brief without a
// workspace id (from an older release) or with another workspace id is never
// exposed or reused for the active workspace.
const organizationMatches = (brief, organizationId) =>
  Boolean(organizationId) && brief?.organizationId === organizationId;

const resolveActiveOrganizationId = (row) => {
  const memberships = Array.isArray(row?.organizationMemberships)
    ? row.organizationMemberships
    : [];
  if (memberships.length) {
    const active =
      memberships.find((entry) => entry?.organizationId === row.activeOrganizationId) ||
      memberships[0];
    return active?.organizationId || null;
  }
  return row?.activeOrganizationId || null;
};

/** The brief a client may see: enabled, less than 24 hours old, same workspace. */
export const publicScoutDailyBrief = (
  preferences,
  { now = new Date(), organizationId = null } = {}
) => {
  const prefs = asObject(preferences);
  if (!scoutDailyBriefAllowed(prefs)) return null;
  const brief = prefs[SCOUT_DAILY_BRIEF_KEY];
  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) return null;
  if (!isScoutDailyBriefFresh(brief, now)) return null;
  return organizationMatches(brief, organizationId) ? brief : null;
};

const canViewProblemsFor = (membership, organization) =>
  canAdministerContent(membership, organization) ||
  membership?.role === 'prose_manager' ||
  membership?.role === 'admin' ||
  Boolean(
    membership?.pageAccess?.inventory ||
      membership?.pageAccess?.feedback ||
      membership?.pageAccess?.write
  );

const draftItemsFrom = (preferences) => {
  const scratchpad = asObject(asObject(preferences).scratchpad);
  const files = Array.isArray(scratchpad.files) ? scratchpad.files : [];
  return files
    .filter((file) => file && file.id)
    .map((file) => {
      const edited = new Date(file.updatedAt);
      return {
        id: String(file.id),
        name: clip(file.name || 'Untitled draft', 80),
        updatedAt: Number.isFinite(edited.getTime()) ? edited.getTime() : 0,
        editedLabel: Number.isFinite(edited.getTime())
          ? edited.toISOString().slice(0, 10)
          : '',
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_DRAFT_ITEMS)
    .map((draft) => ({
      id: `draft-${draft.id}`,
      title: `Finish “${draft.name}”`,
      detail: draft.editedLabel
        ? `Saved in Drafts. Last edited ${draft.editedLabel}.`
        : 'Saved in Drafts.',
      to: `/drafts/${encodeURIComponent(draft.id)}`,
    }));
};

/**
 * Build the brief for one already-loaded member. Exported so route and worker
 * tests can pin the checks and wording without touching the database.
 */
export const buildScoutDailyBrief = async ({ db = privilegedDb, user, now = new Date() } = {}) => {
  if (!user) return null;
  const preferences = asObject(user.preferences);
  const memberships = Array.isArray(user.organizationMemberships) ? user.organizationMemberships : [];
  const membership =
    memberships.find((entry) => entry.organizationId === user.activeOrganizationId) ||
    memberships[0] ||
    null;
  const organization = membership?.organization || null;
  if (!membership || !organization?.id) return null;

  const canViewProblems = canViewProblemsFor(membership, organization);
  const feedbackWhere = {
    resolved: false,
    isEndorsement: false,
    problem: {
      organizationId: organization.id,
      authorId: user.id,
      archiveStatus: 'Active',
    },
  };
  // Do not swallow query errors here: a failed read must abort generation so a
  // temporary database error is never cached as a 24-hour "all clear".
  const queries = await Promise.all([
        canViewProblems && db.problem?.findMany
          ? db.problem.findMany({
              where: {
                organizationId: organization.id,
                authorId: user.id,
                archiveStatus: 'Active',
              },
              select: {
                id: true,
                displayId: true,
                answer: true,
                answerCiphertext: true,
                solution: true,
                solutionCiphertext: true,
                updatedAt: true,
              },
              orderBy: { updatedAt: 'desc' },
              take: MAX_PROBLEMS_CHECKED,
            })
          : [],
        canViewProblems && db.feedback?.findMany
          ? db.feedback.findMany({
              where: feedbackWhere,
              select: {
                id: true,
                feedback: true,
                feedbackCiphertext: true,
                createdAt: true,
                problem: { select: { id: true, displayId: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: MAX_FEEDBACK_SCAN,
            })
          : [],
        canViewProblems && db.feedback?.count
          ? db.feedback.count({ where: feedbackWhere })
          : null,
        canViewProblems && db.testsolveInvite?.findMany
          ? db.testsolveInvite.findMany({
              where: {
                organizationId: organization.id,
                userId: user.id,
                exam: {
                  organizationId: organization.id,
                  isLocked: true,
                  testsolveStatus: 'active',
                  testsolveSessions: {
                    none: { userId: user.id, submittedAt: { not: null } },
                  },
                },
              },
              select: {
                id: true,
                createdAt: true,
                exam: {
                  select: {
                    id: true,
                    name: true,
                    nameCiphertext: true,
                    timeLimit: true,
                  },
                },
              },
              orderBy: { createdAt: 'desc' },
              take: 3,
            })
          : [],
        db.scoutProblemFinding?.findMany
          ? db.scoutProblemFinding.findMany({
              where: {
                authorId: user.id,
                organizationId: organization.id,
                status: 'open',
                // New findings wait for their first brief. A finding already
                // shown in today's brief stays visible when that brief is
                // regenerated during the same 24-hour window.
                OR: [
                  { promptPending: true },
                  {
                    promptedAt: {
                      gte: new Date(
                        new Date(now).getTime() - SCOUT_DAILY_BRIEF_INTERVAL_MS
                      ),
                    },
                  },
                ],
                problem: {
                  ...SCOUT_AUDIT_ACTIVE_PROBLEM_WHERE,
                  authorId: user.id,
                  organizationId: organization.id,
                },
              },
              select: {
                id: true,
                problemId: true,
                contentHash: true,
                category: true,
                summary: true,
                detail: true,
                lastConfirmedAt: true,
                problem: {
                  select: {
                    id: true,
                    displayId: true,
                    archiveStatus: true,
                    stage: true,
                    officialPlacements: { select: { id: true }, take: 1 },
                    latex: true,
                    latexCiphertext: true,
                    answer: true,
                    answerCiphertext: true,
                    solution: true,
                    solutionCiphertext: true,
                    subtasks: true,
                    examType: true,
                  },
                },
              },
              orderBy: [{ lastConfirmedAt: 'desc' }, { id: 'asc' }],
              take: 8,
            })
          : [],
      ]);

  const [authoredProblems, openFeedback, openFeedbackTotal, testsolveInvites, scoutFindings] =
    queries;

  let answerGapCount = 0;
  let solutionGapCount = 0;
  const answerItems = [];
  const solutionItems = [];
  for (const problem of authoredProblems || []) {
    const code = clip(problem?.displayId || `#${String(problem?.id || '').slice(0, 6)}`, 40);
    const answer = readText(problem, 'answer', 'answerCiphertext').trim();
    const solution = readText(problem, 'solution', 'solutionCiphertext').trim();
    if (!answer) {
      answerGapCount += 1;
      if (answerItems.length < 2) {
        answerItems.push({
          id: `missing-answer-${problem.id}`,
          title: `${code} needs an answer`,
          detail: 'Scout found no answer on your problem. Add one before review.',
          to: `/problem/${encodeURIComponent(problem.id)}`,
        });
      }
    }
    if (!solution) {
      solutionGapCount += 1;
      if (solutionItems.length < 2) {
        solutionItems.push({
          id: `missing-solution-${problem.id}`,
          title: `${code} needs a solution`,
          detail: 'Scout found no solution on your problem. Add a proof or solution before review.',
          to: `/problem/${encodeURIComponent(problem.id)}`,
        });
      }
    }
  }

  const feedbackCount = Math.max(
    Number(openFeedbackTotal) || 0,
    (openFeedback || []).length
  );
  const feedbackItems = (openFeedback || []).slice(0, 2).map((feedback) => {
    const problem = feedback?.problem || {};
    const code = clip(problem.displayId || `#${String(problem.id || '').slice(0, 6)}`, 40);
    const comment = clip(readText(feedback, 'feedback', 'feedbackCiphertext'), 180);
    return {
      id: `feedback-${feedback.id}`,
      title: `Open feedback on ${code}`,
      detail: comment
        ? `Reviewer comment: “${comment}”`
        : 'A reviewer left open feedback on your problem.',
      to: `/problem/${encodeURIComponent(problem.id)}`,
    };
  });

  const testsolveItems = (testsolveInvites || [])
    .filter((invite) => invite?.exam?.id)
    .slice(0, 2)
    .map((invite) => {
      const exam = invite.exam;
      const name = clip(readText(exam, 'name', 'nameCiphertext') || 'Test-solve', 80);
      const minutes = Number(exam.timeLimit) || 60;
      return {
        id: `testsolve-${invite.id}`,
        title: `Test-solve ${name}`,
        detail: `A test-solve is waiting for you. Time limit: ${minutes} minutes.`,
        to: `/exams/${encodeURIComponent(exam.id)}/testsolve`,
      };
    });

  // Confirmed background audit findings wait here for the next brief. The
  // current content hash must still match, so an edit race cannot surface a
  // stale finding even if an edit route missed the reset.
  const errorItems = [];
  for (const finding of Array.isArray(scoutFindings) ? scoutFindings : []) {
    const problem = finding?.problem;
    if (!finding?.id || !problem?.id || problem.id !== finding.problemId) continue;
    let currentHash = '';
    try {
      currentHash = hashScoutContent(readScoutProblemContent(problem));
    } catch {
      continue;
    }
    if (currentHash !== finding.contentHash) continue;
    const code = clip(problem.displayId || `#${String(problem.id).slice(0, 6)}`, 40);
    errorItems.push({
      id: `scout-finding-${finding.id}`,
      findingId: finding.id,
      title: `[${code}]:`,
      detail: clip(finding.summary || finding.detail, 240),
      more: clip(finding.detail || finding.summary, 1600),
      category: finding.category || 'other',
      to: `/problem/${encodeURIComponent(problem.id)}`,
    });
  }

  // Round-robin across categories so one busy category cannot crowd out a
  // test-solve or a missing solution. The first item from every category is
  // always present when that category has work.
  const buckets = [feedbackItems, answerItems, solutionItems, testsolveItems];
  const topItems = [];
  for (let round = 0; round < 2; round += 1) {
    for (const bucket of buckets) {
      const item = bucket[round];
      if (item && topItems.length < MAX_TOP_ITEMS) topItems.push(item);
    }
  }
  const draftItems = draftItemsFrom(preferences);
  const checkedCount = (authoredProblems || []).length;
  const gapCount = answerGapCount + solutionGapCount;
  const checkedLabel = `${checkedCount} active ${checkedCount === 1 ? 'problem' : 'problems'}`;
  const fyiItems = [
    {
      id: 'problem-checks',
      title: checkedCount
        ? `Scout checked ${checkedLabel}`
        : 'Scout checked your workspace',
      detail: !checkedCount
        ? 'No active problems of yours need a check today.'
        : gapCount
          ? `${gapCount} ${gapCount === 1 ? 'needs' : 'need'} an answer or solution.`
          : 'No missing answers or solutions found.',
      to: '/inventory',
    },
  ];

  if (feedbackCount > 0) {
    fyiItems.push({
      id: 'feedback-count',
      title: `${feedbackCount} open feedback ${feedbackCount === 1 ? 'item' : 'items'}`,
      detail: 'Open feedback waits on your problems.',
      to: '/profile',
    });
  }

  const sections = [];
  if (errorItems.length) {
    sections.push({
      id: 'scout-errors',
      label: 'I believe I found an error on the following problems:',
      items: errorItems,
    });
  }
  if (topItems.length) {
    sections.push({ id: 'top-of-mind', label: 'Top of mind', items: topItems });
  }
  sections.push({ id: 'fyi', label: 'FYI', items: fyiItems });
  if (draftItems.length) {
    sections.push({ id: 'looking-ahead', label: 'Looking ahead', items: draftItems });
  }

  const firstName = clip(
    readText(user, 'firstName', 'firstNameCiphertext') || 'there',
    40
  );
  return {
    generatedAt: new Date(now).toISOString(),
    organizationId: organization.id,
    greeting: `Hey ${firstName}, here's what today has in store`,
    sections,
  };
};

const safeInternalPath = (value) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : null;

/**
 * Server-built brief view for a Daily Brief chat turn. The browser can ask for
 * brief chat but never supplies brief content itself. Internal ids stay out of
 * the prompt and only same-origin links remain, so one brief item cannot point
 * the model at another problem.
 */
export const scoutDailyBriefChatContext = (brief) => {
  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) return null;
  const sections = (Array.isArray(brief.sections) ? brief.sections : [])
    .slice(0, 8)
    .map((section) => {
      const items = (Array.isArray(section?.items) ? section.items : [])
        .slice(0, 12)
        .map((item) => {
          const to = safeInternalPath(item?.to);
          return {
            title: clip(item?.title, 200),
            detail: clip(item?.detail, 300),
            ...(item?.more ? { more: clip(item.more, 1200) } : {}),
            ...(item?.category ? { category: clip(item.category, 40) } : {}),
            ...(to ? { to } : {}),
          };
        })
        .filter((item) => item.title);
      return { label: clip(section?.label, 160), items };
    })
    .filter((section) => section.items.length);
  return {
    generatedAt: brief.generatedAt || null,
    greeting: clip(brief.greeting, 240),
    sections,
  };
};

/**
 * Regenerate one member's brief if it is enabled, fresh code/storage is stale,
 * and the member has an approved workspace. Returns the outcome for tests and
 * logs; never throws for the normal skip reasons.
 */
export const refreshScoutDailyBriefForUser = async ({
  db = privilegedDb,
  userId,
  now = new Date(),
  force = false,
} = {}) => {
  if (!userId || !db?.user?.findUnique || !db?.user?.update) {
    return { generated: false, reason: 'unavailable' };
  }
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      firstName: true,
      firstNameCiphertext: true,
      disabled: true,
      preferences: true,
      activeOrganizationId: true,
      organizationMemberships: {
        where: { status: 'approved' },
        select: {
          organizationId: true,
          role: true,
          pageAccess: true,
          organization: { select: { id: true, name: true } },
        },
      },
    },
  });
  if (!user) return { generated: false, reason: 'user_not_found' };
  if (user.disabled) return { generated: false, reason: 'user_disabled' };

  const preferences = asObject(user.preferences);
  if (!scoutDailyBriefAllowed(preferences)) {
    return {
      generated: false,
      reason:
        preferences.scoutEnabled === false ? 'scout_disabled' : 'disabled',
    };
  }
  const activeOrganizationId = resolveActiveOrganizationId(user);
  const existing = preferences[SCOUT_DAILY_BRIEF_KEY];
  if (
    !force &&
    isScoutDailyBriefFresh(existing, now) &&
    organizationMatches(existing, activeOrganizationId)
  ) {
    return { generated: false, reason: 'fresh', brief: existing };
  }

  const brief = await buildScoutDailyBrief({ db, user, now });
  if (!brief) return { generated: false, reason: 'no_workspace' };

  // Re-read just before writing: the member may have changed a setting or
  // another replica may have generated a fresh brief while this one was built.
  const latest = await db.user.findUnique({
    where: { id: userId },
    select: { preferences: true },
  });
  const latestPrefs = asObject(latest?.preferences ?? preferences);
  if (!scoutDailyBriefAllowed(latestPrefs)) {
    return { generated: false, reason: 'disabled' };
  }
  const raced = latestPrefs[SCOUT_DAILY_BRIEF_KEY];
  if (
    !force &&
    isScoutDailyBriefFresh(raced, now) &&
    organizationMatches(raced, activeOrganizationId)
  ) {
    return { generated: false, reason: 'fresh', brief: raced };
  }
  await db.user.update({
    where: { id: userId },
    data: { preferences: { ...latestPrefs, [SCOUT_DAILY_BRIEF_KEY]: brief } },
  });
  try {
    await markScoutFindingsPrompted({ db, userId, brief, now });
  } catch (error) {
    // The brief is already saved. A later refresh will retry the marker; it is
    // idempotent and does not block the waiting brief.
    console.warn('Daily Brief finding marker skipped:', error?.message || error);
  }
  return { generated: true, brief };
};

/** Mark error items that were saved in a brief and start their 7-day clock. */
export const markScoutFindingsPrompted = async ({
  db = privilegedDb,
  userId,
  brief,
  now = new Date(),
} = {}) => {
  if (!userId || typeof db?.scoutProblemFinding?.updateMany !== 'function') return 0;
  const ids = [
    ...new Set(
      (Array.isArray(brief?.sections) ? brief.sections : [])
        .flatMap((section) => (Array.isArray(section?.items) ? section.items : []))
        .map((item) => item?.findingId)
        .filter(Boolean)
    ),
  ];
  if (!ids.length) return 0;
  const promptedAt = new Date(now);
  const result = await db.scoutProblemFinding.updateMany({
    where: {
      id: { in: ids },
      authorId: userId,
      status: 'open',
      promptPending: true,
    },
    data: {
      promptPending: false,
      promptedAt,
      nextConfirmAt: new Date(promptedAt.getTime() + SCOUT_CONFIRM_AFTER_MS),
    },
  });
  return result?.count || 0;
};

/** Remove a dismissed finding from the cached brief so a reload hides it. */
export const removeScoutFindingFromCachedBrief = async ({
  db = privilegedDb,
  userId,
  findingId,
} = {}) => {
  if (!userId || !findingId || !db?.user?.findUnique || !db?.user?.update) return false;
  const row = await db.user.findUnique({
    where: { id: userId },
    select: { preferences: true },
  });
  const prefs = asObject(row?.preferences);
  const brief = asObject(prefs[SCOUT_DAILY_BRIEF_KEY]);
  const sections = Array.isArray(brief.sections) ? brief.sections : [];
  if (!sections.length) return false;
  let removed = false;
  const nextSections = sections
    .map((section) => {
      const items = Array.isArray(section?.items) ? section.items : [];
      const nextItems = items.filter((item) => {
        const match =
          item?.findingId === findingId || item?.id === `scout-finding-${findingId}`;
        if (match) removed = true;
        return !match;
      });
      return { ...section, items: nextItems };
    })
    .filter((section) => section.items.length > 0);
  if (!removed) return false;
  await db.user.update({
    where: { id: userId },
    data: {
      preferences: {
        ...prefs,
        [SCOUT_DAILY_BRIEF_KEY]: { ...brief, sections: nextSections },
      },
    },
  });
  return true;
};

/**
 * One background pass over members who opted in and whose brief is missing or
 * at least 24 hours old. Existing fresh briefs are never rebuilt.
 */
export const runScoutDailyBriefSweep = async (
  db = privilegedDb,
  { now = new Date(), batchSize = SWEEP_BATCH_SIZE } = {}
) => {
  if (!db?.user?.findMany) return { scanned: 0, generated: 0, skipped: 0 };
  const size = Math.max(1, Number(batchSize) || SWEEP_BATCH_SIZE);
  let cursorId = null;
  let scanned = 0;
  let generated = 0;
  let skipped = 0;
  for (;;) {
    const users = await db.user.findMany({
      where: {
        disabled: false,
        preferences: { path: [SCOUT_DAILY_BRIEF_PREF], equals: true },
      },
      select: {
        id: true,
        preferences: true,
        activeOrganizationId: true,
        organizationMemberships: {
          where: { status: 'approved' },
          select: { organizationId: true },
        },
      },
      orderBy: { id: 'asc' },
      take: size,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    if (!Array.isArray(users) || users.length === 0) break;
    for (const row of users) {
      scanned += 1;
      const preferences = asObject(row.preferences);
      const existing = preferences[SCOUT_DAILY_BRIEF_KEY];
      if (
        !scoutDailyBriefAllowed(preferences) ||
        (isScoutDailyBriefFresh(existing, now) &&
          organizationMatches(existing, resolveActiveOrganizationId(row)))
      ) {
        skipped += 1;
        continue;
      }
      try {
        const result = await refreshScoutDailyBriefForUser({ db, userId: row.id, now });
        if (result?.generated) generated += 1;
        else skipped += 1;
      } catch (error) {
        skipped += 1;
        console.warn(
          `Daily Brief refresh skipped for ${row.id}:`,
          error?.message || error
        );
      }
    }
    if (users.length < size) break;
    cursorId = users[users.length - 1].id;
    if (!cursorId) break;
  }
  return { scanned, generated, skipped };
};

/**
 * In-process daily scheduler (matches the other background loops in index.js).
 * First pass runs shortly after boot, then every minute; the per-user
 * freshness check keeps regeneration to at most once per 24 hours.
 */
export function startScoutDailyBriefScheduler(
  db = privilegedDb,
  {
    intervalMs = SCOUT_DAILY_BRIEF_SWEEP_MS,
    delayMs = SCOUT_DAILY_BRIEF_DELAY_MS,
  } = {}
) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await runScoutDailyBriefSweep(db);
    } catch (error) {
      console.error('Daily Brief sweep failed:', error?.message || error);
    } finally {
      running = false;
    }
  };
  const initial = setTimeout(run, delayMs);
  if (typeof initial.unref === 'function') initial.unref();
  const timer = setInterval(run, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { initial, timer, run };
}

