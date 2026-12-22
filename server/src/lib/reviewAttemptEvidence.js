import { readEncrypted } from './security.js';

/**
 * Attach a reviewer's graded attempt to their filed review.
 *
 * The Feedback row is the verdict; the ReviewAttempt row is the work and the
 * score behind it. The author needs both to judge why a review says "needs
 * work", and neither may travel to other reviewers, so this projection is
 * applied only on the author's problem read.
 */
export const attachReviewAttempts = (feedbacks, attempts) => {
  if (!Array.isArray(feedbacks) || !feedbacks.length) return feedbacks;
  if (!Array.isArray(attempts) || !attempts.length) return feedbacks;

  const byReviewer = new Map();
  for (const attempt of attempts) {
    if (!attempt?.userId) continue;
    byReviewer.set(String(attempt.userId), attempt);
  }
  if (!byReviewer.size) return feedbacks;

  return feedbacks.map((feedback) => {
    if (!feedback?.userId) return feedback;
    const attempt = byReviewer.get(String(feedback.userId));
    if (!attempt) return feedback;
    const answer = readEncrypted(attempt, 'answer', 'answerCiphertext', attempt.answer || '');
    const work = readEncrypted(attempt, 'work', 'workCiphertext', attempt.work || '');
    const score = Number(attempt.score);
    return {
      ...feedback,
      attempt: {
        answer: typeof answer === 'string' ? answer : '',
        work: typeof work === 'string' ? work : '',
        score: Number.isFinite(score) ? score : null,
        status: attempt.status || null,
      },
    };
  });
};
