/**
 * One leaderboard scoring rule for the live board and Scout's leaderboard tool.
 * Stage points come from the workspace management policy; reviews add the
 * configured review-given weight. Keeping this in one module stops the tool
 * and /leaderboard from reporting different ranks for the same member.
 */
import { computeDisplayStatus } from './problemDisplayStatus.js';
import { pointsForStatus } from './managementPolicy.js';

export function classifyLeaderboardProblem(problem, policy) {
  const status = computeDisplayStatus(problem, policy?.statusRules);
  if (status === 'Archived') return { category: 'archived', points: 0 };
  const points = pointsForStatus(status, policy);
  const category =
    status === 'Hall of Fame'
      ? 'hallOfFame'
      : status === 'Idea'
        ? 'idea'
        : status === 'Needs Review'
          ? 'needsReview'
          : status === 'Endorsed'
            ? 'endorsed'
            : status === 'Resolved'
              ? 'resolved'
              : 'idea';
  return { category, points };
}

export function scoreLeaderboardRow({ problems = [], reviewsGiven = 0, policy } = {}) {
  const badges = { hallOfFame: 0, endorsed: 0, idea: 0, needsReview: 0, resolved: 0 };
  let score = 0;
  let totalProblems = 0;
  for (const problem of Array.isArray(problems) ? problems : []) {
    const { category, points } = classifyLeaderboardProblem(problem, policy);
    if (category === 'archived') continue;
    score += points;
    totalProblems += 1;
    if (badges[category] !== undefined) badges[category] += 1;
  }
  score += (Number(reviewsGiven) || 0) * (Number(policy?.leaderboardPoints?.reviewGiven) || 0.5);
  return {
    badges,
    totalProblems,
    reviewsGiven: Number(reviewsGiven) || 0,
    score: Math.round(score * 100) / 100,
  };
}
