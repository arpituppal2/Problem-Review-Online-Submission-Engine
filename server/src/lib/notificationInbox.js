export const ARCHIVE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const NOTIFICATION_CATEGORIES = {
  Reviews: ['feedback', 'review'],
  Endorsements: ['endors'],
  Comments: ['comment', 'discussion'],
  Exams: ['placement', 'assign', 'testsolve'],
  Workspace: ['invite', 'owner', 'trial', 'billing', 'welcome', 'approval'],
};

export const notificationCategory = (type) => {
  const value = String(type || '').toLowerCase();
  return Object.entries(NOTIFICATION_CATEGORIES).find(([, needles]) =>
    needles.some((needle) => value.includes(needle)))?.[0] || 'Updates';
};

export const presentNotification = (notification) => ({
  ...notification,
  category: notificationCategory(notification.type),
  title: notification.title || String(notification.type || 'Update')
    .replace(/_/g, ' ').replace(/^./, (char) => char.toUpperCase()),
});

// Ownership is always mandatory, even for managers. Unknown legacy unlinked
// workspace messages are intentionally hidden rather than attributed by guess.
export const notificationScope = (userId, organizationId) => ({
  userId,
  AND: [
    { OR: [
      { organizationId },
      { organizationId: null, problem: { organizationId } },
    ] },
    { OR: [{ problemId: null }, { problem: { organizationId } }] },
  ],
});

// New accounts get one welcome row in the workspace they just joined. The
// lookup keeps retries and repeated provisioning calls from stacking copies.
export const createWelcomeNotification = async (db, { userId, organizationId }) => {
  if (!db?.notification || !userId || !organizationId) return null;
  const existing = await db.notification.findFirst({
    where: { userId, organizationId, type: 'welcome' },
    select: { id: true },
  });
  if (existing) return existing;
  return db.notification.create({
    data: {
      userId,
      organizationId,
      type: 'welcome',
      title: 'Welcome to PROSE',
      message:
        'Your account is ready. Reviews, mentions, endorsements, and workspace updates land here. Press ⌘K or Ctrl+K to search problems, exams, people, and pages from anywhere.',
      actionPath: '/home',
    },
  });
};

export const archiveCutoff = (now = Date.now()) => new Date(now - ARCHIVE_RETENTION_MS);
export const isArchiveExpired = (notification, now = Date.now()) =>
  Boolean(notification.archivedAt && new Date(notification.archivedAt).getTime() <= now - ARCHIVE_RETENTION_MS);

export const bulkNotificationAction = (body, now = new Date()) => {
  const { action, ids } = body || {};
  const data = {
    read: { isRead: true },
    unread: { isRead: false },
    archive: { archivedAt: now },
    restore: { archivedAt: null },
    delete: null,
  };
  if (!Object.hasOwn(data, action)) throw new Error('Choose read, unread, archive, restore, or delete.');
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some((id) => typeof id !== 'string' || !id || id.length > 200)) {
    throw new Error('Select between 1 and 100 notifications.');
  }
  return { action, ids: [...new Set(ids)], data: data[action] };
};

export const pruneNotificationArchive = (db, scope = {}, now = Date.now()) =>
  db.notification.deleteMany({ where: { ...scope, archivedAt: { lte: archiveCutoff(now) } } });

export const startNotificationArchiveCleanup = (db) => {
  const sweep = () => pruneNotificationArchive(db).catch((error) =>
    console.error('Notification archive cleanup failed:', error.message));
  sweep();
  const timer = setInterval(sweep, 60 * 60 * 1000);
  timer.unref();
  return timer;
};

// Personal review lifecycle events go only to the reviewer whose feedback
// changed, never to other reviewers, workspace members, or the actor.
export const notifyFeedbackReviewer = async (db, feedback, actorId, event) => {
  if (feedback.userId === actorId || !feedback.problem?.organizationId) return;
  const label = feedback.problem.displayId || feedback.problemId;
  const resolved = event === 'resolved';
  await db.notification.create({ data: {
    userId: feedback.userId,
    organizationId: feedback.problem.organizationId,
    problemId: feedback.problemId,
    type: resolved ? 'feedback_resolved' : 'feedback_reply',
    title: resolved ? `Your review on ${label} was resolved` : `Reply to your review on ${label}`,
    message: resolved
      ? `The issue you raised on ${label} was marked fixed. Open your review to read the resolution.`
      : `The author replied to your review on ${label} and requested another look.`,
    actionPath: `/problem/${encodeURIComponent(feedback.problemId)}`,
  } });
};
