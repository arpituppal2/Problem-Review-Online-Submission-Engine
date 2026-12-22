/*
  Newcomer tiers: approved members start as Newbie (dashboard + write only)
  when the workspace enables tier rules, and auto-convert to Contributor once
  they clear every configured bar (points, endorsed problems, problems
  written). Managers can always assign a role by hand — a manual assignment
  sets manualOverride, which exempts that member from auto-conversion.

  Disabled by default: with tier rules off, maybePromoteToContributor is a
  no-op and existing workspaces see zero behavior change.
*/

import { getOrganizationManagementPolicy, pointsForStatus } from './managementPolicy.js';
import { computeDisplayStatus } from './problemDisplayStatus.js';

export const memberProgressionStats = async (db, organization, userId) => {
  const policy = getOrganizationManagementPolicy(organization);
  const problems = await db.problem.findMany({
    where: { authorId: userId, organizationId: organization.id },
    include: { feedbacks: true, officialPlacements: { select: { id: true } } },
  });
  let score = 0;
  let written = 0;
  let endorsed = 0;
  for (const problem of problems) {
    const status = computeDisplayStatus(problem, policy.statusRules);
    if (status === 'Archived') continue;
    written += 1;
    score += pointsForStatus(status, policy);
    if (status === 'Endorsed' || status === 'Hall of Fame') endorsed += 1;
  }
  const reviewsGiven = await db.feedback.count({
    where: { userId, problem: { organizationId: organization.id } },
  });
  score += reviewsGiven * policy.leaderboardPoints.reviewGiven;
  score = Math.round(score * 100) / 100;
  return { score, problemsWritten: written, endorsedProblems: endorsed, reviewsGiven };
};

export const tierBarsMet = (stats, tierRules) =>
  stats.score >= (tierRules.minPoints || 0) &&
  stats.endorsedProblems >= (tierRules.minEndorsedProblems || 0) &&
  stats.problemsWritten >= (tierRules.minProblemsWritten || 0);

export const maybePromoteToContributor = async (db, organization, userId) => {
  try {
    const tierRules = getOrganizationManagementPolicy(organization)?.tierRules;
    if (!tierRules?.enabled) return { promoted: false, reason: 'disabled' };
    const membership = await db.organizationMembership.findFirst({
      where: { userId, organizationId: organization.id },
    });
    if (!membership || membership.status !== 'approved') return { promoted: false, reason: 'not-approved' };
    if (membership.role !== 'newbie') return { promoted: false, reason: 'not-newbie' };
    if (membership.manualOverride) return { promoted: false, reason: 'manual-override' };
    const stats = await memberProgressionStats(db, organization, userId);
    if (!tierBarsMet(stats, tierRules)) return { promoted: false, reason: 'bars-unmet', stats };
    await db.organizationMembership.update({
      where: { id: membership.id },
      data: { role: 'contributor' },
    });
    return { promoted: true, stats };
  } catch {
    // Promotion is best-effort: it must never break the request that earned it.
    return { promoted: false, reason: 'error' };
  }
};

export default maybePromoteToContributor;
