import crypto from 'node:crypto';

let sendDiscordNotification = async () => {};
let DISCORD_COLORS = { WARNING: 0xFEE75C, BLURPLE: 0x5865F2 };
try {
  const discordMod = await import('./discord.js');
  sendDiscordNotification = discordMod.sendDiscordNotification || sendDiscordNotification;
  DISCORD_COLORS = discordMod.DISCORD_COLORS || DISCORD_COLORS;
} catch {
  // Discord integration is optional if discord module is not installed yet
}

export const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const STALE_REVIEW_NOTIFICATION_TYPE = 'stale_review_prompt';

/**
 * Checks whether a problem is active and not officially used/placed/published/archived.
 */
export function isProblemActive(problem) {
  if (!problem) return false;
  if (
    problem.stage === 'Archived' ||
    problem.stage === 'Hall of Fame' ||
    problem.stage === 'Published' ||
    problem.archiveStatus === 'Archived' ||
    problem.archiveStatus === 'Retired' ||
    problem.archiveStatus === 'Hall of Fame' ||
    problem.archiveStatus === 'Officially used' ||
    problem.archiveStatus === 'Published' ||
    (Array.isArray(problem.officialPlacements) && problem.officialPlacements.length > 0)
  ) {
    return false;
  }
  return true;
}

/**
 * Checks whether a problem is endorsed (via stage, count, or endorsement feedback).
 */
export function isProblemEndorsed(problem) {
  if (!problem) return false;
  if (problem.stage === 'Endorsed') return true;
  if (Number(problem.endorsements) > 0) return true;
  const fbs = problem.feedbacks || [];
  return fbs.some((f) => f.isEndorsement === true);
}

/**
 * Computes the last activity timestamp for review calculations:
 * - Problems without feedback: problem.createdAt
 */
export function getProblemLastReviewActivityTime(problem) {
  if (!problem) return 0;
  let lastTime = new Date(problem.createdAt || 0).getTime();
  const reviews = (problem.feedbacks || []).filter((f) => !f.isEndorsement);
  for (const review of reviews) {
    const t = new Date(review.updatedAt || review.createdAt).getTime();
    if (t > lastTime) lastTime = t;
  }
  return lastTime;
}

/**
 * Evaluates whether a problem qualifies as sitting without review for more than 1 week:
 * - Active problem
 * - NOT endorsed
 * - No feedback has ever been filed
 * - The problem was created >= 1 week ago
 */
export function isProblemStaleReview(problem, now = Date.now()) {
  if (!isProblemActive(problem)) return false;
  if (isProblemEndorsed(problem)) return false;

  // A reminder says the problem is waiting for its first review. Once any
  // feedback exists, including a resolved needs-work report, that is no longer
  // true and another review should not be solicited by this reminder.
  if ((problem.feedbacks || []).length > 0) return false;

  const ageMs = now - new Date(problem.createdAt || 0).getTime();
  return ageMs >= ONE_WEEK_MS;
}

/**
 * Builds the notification metadata for a problem with no feedback.
 */
export function buildStaleReviewNotification(problem) {
  const label = problem.displayId || problem.id;
  const difficulty = problem.difficulty || 'Unrated';
  const tags = Array.isArray(problem.topics) && problem.topics.length > 0
    ? problem.topics.join(', ')
    : 'General';

  return {
    type: STALE_REVIEW_NOTIFICATION_TYPE,
    title: `[${label}] needs a reviewer`,
    message: `You have solved problems here before. [${label}] is still waiting for a review — difficulty [${difficulty}], tags [${tags}].`,
    actionPath: `/feedback/${problem.displayId || problem.id}`,
  };
}

/**
 * Hides the reminders written by the old broadcast sweep. Those rows are the
 * only ones whose title ends in "needs a review!"; the targeted reminders use
 * "needs a reviewer". They are archived instead of deleted, so the cleanup is
 * reversible and no notification history is lost.
 */
export const archiveLegacyReviewReminders = async (db, now = new Date()) => {
  const result = await db.notification.updateMany({
    where: {
      type: STALE_REVIEW_NOTIFICATION_TYPE,
      archivedAt: null,
      title: { endsWith: 'needs a review!' },
    },
    data: { archivedAt: now, isRead: true },
  });
  return result.count || 0;
};

/**
 * Finds the people who should receive a review reminder: approved, active
 * members who have already submitted work or feedback in this workspace,
 * excluding the author and anyone who has already reviewed this problem.
 * Notifying every member turned the inbox into workspace-wide noise and sent
 * authors reminders for their own work.
 */
export const findStaleReviewRecipients = (db, { organizationId, problemId, authorId }) =>
  db.user.findMany({
    where: {
      id: { not: authorId },
      disabled: false,
      organizationMemberships: {
        some: { organizationId, status: 'approved' },
      },
      OR: [
        { reviewAttempts: { some: { organizationId } } },
        { feedbacks: { some: { problem: { organizationId } } } },
      ],
      // A person who already reviewed this problem cannot submit another
      // review, so a reminder would only send them to a dead end.
      feedbacks: { none: { problemId } },
    },
    select: { id: true },
  });

/**
 * Sweeps for stale problems and dispatches targeted reminders to known solvers.
 */
export async function runStaleReviewSweep(db, { organizationId = null, now = Date.now(), dryRun = false } = {}) {
  const where = {
    archiveStatus: 'Active',
    stage: { notIn: ['Archived', 'Hall of Fame', 'Published', 'Endorsed'] },
    endorsements: 0,
    ...(organizationId ? { organizationId } : {}),
  };

  const problems = await db.problem.findMany({
    where,
    include: {
      feedbacks: {
        select: {
          id: true,
          isEndorsement: true,
          resolved: true,
          createdAt: true,
        },
      },
      officialPlacements: { select: { id: true } },
    },
  });

  const notifiedProblems = [];
  let notificationsSent = 0;

  for (const problem of problems) {
    if (!isProblemStaleReview(problem, now)) continue;

    const orgId = problem.organizationId;
    if (!orgId) continue;

    const lastActivity = getProblemLastReviewActivityTime(problem);

    // Cooldown check: don't re-notify if a notification for this problem was already sent
    // within the last 7 days (or since last activity).
    const recentNotif = await db.notification.findFirst({
      where: {
        problemId: problem.id,
        type: STALE_REVIEW_NOTIFICATION_TYPE,
        createdAt: {
          gte: new Date(Math.max(lastActivity, now - ONE_WEEK_MS)),
        },
      },
    });

    if (recentNotif) continue;

    // Target known solvers, never the author or someone who already reviewed
    // this problem. A workspace with no history gets no reminder rather than
    // a broadcast to people who have never solved anything.
    const recipients = await findStaleReviewRecipients(db, {
      organizationId: orgId,
      problemId: problem.id,
      authorId: problem.authorId,
    });

    if (!recipients.length) continue;

    const notifTemplate = buildStaleReviewNotification(problem);
    const rows = recipients.map((recipient) => ({
      id: crypto.randomUUID(),
      userId: recipient.id,
      organizationId: orgId,
      problemId: problem.id,
      type: notifTemplate.type,
      title: notifTemplate.title,
      message: notifTemplate.message,
      actionPath: notifTemplate.actionPath,
      isRead: false,
      createdAt: new Date(now),
    }));

    if (!dryRun) {
      await db.notification.createMany({ data: rows });
      sendDiscordNotification(db, orgId, {
        event: 'staleAlerts',
        title: `Review Reminder: [${problem.displayId || problem.id}] awaits committee review`,
        description: notifTemplate.message,
        path: notifTemplate.actionPath,
        fields: [
          { name: 'Difficulty', value: String(problem.difficulty || '5'), inline: true },
          { name: 'Tags', value: (problem.topics || []).join(', ') || 'General', inline: true },
          { name: 'Action', value: 'Please solve and review now!', inline: true },
        ],
        color: DISCORD_COLORS.AMBER,
      }).catch(() => {});
    }

    notifiedProblems.push({
      id: problem.id,
      displayId: problem.displayId,
      recipientsCount: rows.length,
    });
    notificationsSent += rows.length;
  }

  return { notifiedProblems, notificationsSent };
}

/**
 * Background worker scheduler. The first sweep waits six hours so a deploy or
 * a freshly added problem cannot trigger an immediate notification batch;
 * later sweeps continue daily. Timers are .unref()'d so tests/processes never
 * hang.
 */
export function startStaleReviewNotifier(
  db,
  { intervalMs = 24 * 60 * 60 * 1000, delayMs = 6 * 60 * 60 * 1000 } = {}
) {
  const run = () => {
    runStaleReviewSweep(db).catch((err) => {
      console.error('Stale review sweep failed:', err?.message || err);
    });
  };

  // Boot only cleans up old broadcast reminders; it never sends.
  archiveLegacyReviewReminders(db).catch((err) => {
    console.error('Legacy review-reminder cleanup failed:', err?.message || err);
  });

  const initial = setTimeout(run, delayMs);
  if (typeof initial.unref === 'function') initial.unref();

  const timer = setInterval(run, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return { initial, timer };
}
