export const hasNewRevisionSinceReview = (feedback, revision) => {
  if (!feedback || !revision) return false;
  if (feedback.revisionId) return String(feedback.revisionId) !== String(revision.id);

  const reviewedAt = new Date(feedback.createdAt).getTime();
  const revisionAt = new Date(revision.createdAt).getTime();
  return Number.isFinite(reviewedAt) && Number.isFinite(revisionAt) && revisionAt > reviewedAt;
};
