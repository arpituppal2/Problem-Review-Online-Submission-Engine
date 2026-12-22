import { DEMO_LEADERBOARD, DEMO_USER } from './demoData.js';
import { normalizeManagementPolicy } from './managementPolicy.js';
import { scoreLeaderboardRow } from './leaderboardScoring.js';

export const demoManagementPolicy = (state) =>
  normalizeManagementPolicy(
    state.organization.current.managementPolicy || state.organization.current.settings?.managementPolicy
  );

const demoReviewsGiven = (state, userId) => {
  const ids = new Set();
  const all = state.problems.current.concat(state.archived.current);
  all.forEach((problem) => {
    (problem.feedbacks || []).forEach((feedback) => {
      if (feedback.isEndorsement) return;
      if ((feedback.userId || feedback.user?.id) !== userId) return;
      ids.add(feedback.id || `${problem.id}:${userId}:${ids.size}`);
    });
  });
  if (userId === DEMO_USER.id) {
    (state.myFeedback.current || []).forEach((feedback) =>
      ids.add(feedback.id || `mf:${ids.size}`)
    );
  }
  return ids.size;
};

export const buildDemoLeaderboard = (state) => {
  const policy = demoManagementPolicy(state);
  const roster = state.leaderboard?.current?.length ? state.leaderboard.current : DEMO_LEADERBOARD;
  const all = state.problems.current.concat(state.archived.current);
  const rows = state.users.current.map((user) => {
    const authored = all.filter((problem) => problem.authorId === user.id);
    const scored = scoreLeaderboardRow({
      problems: authored,
      reviewsGiven: demoReviewsGiven(state, user.id),
      policy,
    });
    const entry = roster.find((row) => row.userId === user.id) || {};
    const solverElo = user.solverElo ?? entry.solverElo ?? 1500;
    const authorElo = user.authorElo ?? entry.authorElo ?? 1500;
    return {
      userId: user.id,
      author: `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      initials: user.initials || '',
      badge: entry.badge || null,
      badgeColor: entry.badgeColor || null,
      solverElo,
      authorElo,
      combinedElo: user.combinedElo ?? entry.combinedElo ?? Math.round((solverElo + authorElo) / 2),
      badges: scored.badges,
      reviewsGiven: scored.reviewsGiven,
      score: scored.score,
      totalProblems: scored.totalProblems,
    };
  });
  rows.sort((a, b) => b.score - a.score);
  return rows;
};
