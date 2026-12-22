const REVIEWER_DISPLAY_FIELDS = ['id', 'name', 'firstName', 'lastName', 'initials'];

const publicReviewer = (reviewer) => {
  if (!reviewer || typeof reviewer !== 'object') return reviewer;
  return Object.fromEntries(
    REVIEWER_DISPLAY_FIELDS.filter((field) => reviewer[field] !== undefined).map((field) => [
      field,
      reviewer[field],
    ])
  );
};

/**
 * Preserve the reviewer's name and account link while keeping contact details
 * and per-reviewer effort data out of member-facing review payloads.
 */
export const projectReviewerIdentity = (record, { viewerId, keepCreatedAt = false } = {}) => {
  if (!record) return record;
  if (viewerId && record.userId && String(record.userId) === String(viewerId)) return record;

  const next = { ...record };
  if (next.user) next.user = publicReviewer(next.user);
  if (next.reviewer) next.reviewer = publicReviewer(next.reviewer);
  delete next.email;
  delete next.avatar;
  delete next.reviewerAnonymous;
  delete next.reviewerLabel;
  // Per-reviewer effort metrics can identify a person beyond their name.
  delete next.timeSpent;
  delete next.attemptsCount;
  delete next.hintsUsed;
  // Feedback rows keep their creation date so problem Activity can place
  // reviews on the timeline; edit timestamps and attempt dates stay private.
  if (!keepCreatedAt) delete next.createdAt;
  delete next.updatedAt;
  if ('gradedAt' in next) {
    next.graded = Boolean(next.gradedAt);
    delete next.gradedAt;
  }
  if ('appealedAt' in next) {
    next.appealed = Boolean(next.appealedAt);
    delete next.appealedAt;
  }
  return next;
};
