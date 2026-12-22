import { describe, it, expect } from 'vitest';
import {
  memberProgressionStats,
  tierBarsMet,
  maybePromoteToContributor,
} from '../lib/tierProgression.js';

const orgWithTiers = (tierRules) => ({
  id: 'org-1',
  settings: { managementPolicy: { tierRules } },
});

// In-memory stand-in for the prisma calls tierProgression makes.
const stubDb = ({ membership, problems = [], feedbackCount = 0 }) => ({
  organizationMembership: {
    findFirst: async () => membership,
    update: async ({ data }) => {
      membership.role = data.role;
      return membership;
    },
  },
  problem: {
    findMany: async () => problems,
  },
  feedback: {
    count: async () => feedbackCount,
  },
});

const ideaProblem = (id) => ({ id, stage: 'Idea', endorsements: 0, feedbacks: [], officialPlacements: [] });
const endorsedProblem = (id) => ({
  id,
  stage: 'Endorsed',
  endorsements: 2,
  feedbacks: [{ id: `${id}-f`, isEndorsement: true, resolved: true }],
  officialPlacements: [],
});

describe('tierBarsMet', () => {
  it('requires every configured bar', () => {
    const rules = { minPoints: 10, minEndorsedProblems: 1, minProblemsWritten: 2 };
    expect(tierBarsMet({ score: 10, endorsedProblems: 1, problemsWritten: 2 }, rules)).toBe(true);
    expect(tierBarsMet({ score: 9.99, endorsedProblems: 1, problemsWritten: 2 }, rules)).toBe(false);
    expect(tierBarsMet({ score: 10, endorsedProblems: 0, problemsWritten: 2 }, rules)).toBe(false);
  });
});

describe('maybePromoteToContributor', () => {
  it('is a no-op when tier rules are disabled', () => {
    const db = stubDb({ membership: { id: 'm', role: 'newbie', status: 'approved' } });
    return expect(
      maybePromoteToContributor(db, orgWithTiers({ enabled: false }), 'u')
    ).resolves.toMatchObject({ promoted: false, reason: 'disabled' });
  });

  it('promotes a newbie who clears every bar', async () => {
    const membership = { id: 'm', role: 'newbie', status: 'approved', manualOverride: false };
    const db = stubDb({
      membership,
      problems: [ideaProblem('a'), endorsedProblem('b')],
      feedbackCount: 0,
    });
    const org = orgWithTiers({ enabled: true, minPoints: 0, minEndorsedProblems: 1, minProblemsWritten: 2 });
    const result = await maybePromoteToContributor(db, org, 'u');
    expect(result.promoted).toBe(true);
    expect(membership.role).toBe('contributor');
  });

  it('holds a newbie below the bars', async () => {
    const membership = { id: 'm', role: 'newbie', status: 'approved', manualOverride: false };
    const db = stubDb({ membership, problems: [ideaProblem('a')], feedbackCount: 0 });
    const org = orgWithTiers({ enabled: true, minPoints: 0, minEndorsedProblems: 1, minProblemsWritten: 0 });
    const result = await maybePromoteToContributor(db, org, 'u');
    expect(result).toMatchObject({ promoted: false, reason: 'bars-unmet' });
    expect(membership.role).toBe('newbie');
  });

  it('never touches non-newbies or manual overrides', async () => {
    const org = orgWithTiers({ enabled: true, minPoints: 0, minEndorsedProblems: 0, minProblemsWritten: 0 });
    const contributor = { id: 'm1', role: 'contributor', status: 'approved' };
    await expect(
      maybePromoteToContributor(stubDb({ membership: contributor }), org, 'u')
    ).resolves.toMatchObject({ promoted: false, reason: 'not-newbie' });
    const overridden = { id: 'm2', role: 'newbie', status: 'approved', manualOverride: true };
    await expect(
      maybePromoteToContributor(stubDb({ membership: overridden }), org, 'u')
    ).resolves.toMatchObject({ promoted: false, reason: 'manual-override' });
  });

  it('computes stats from the same scoring as the leaderboard', async () => {
    const db = stubDb({
      membership: { id: 'm', role: 'newbie', status: 'approved' },
      problems: [ideaProblem('a'), endorsedProblem('b')],
      feedbackCount: 4,
    });
    const stats = await memberProgressionStats(db, orgWithTiers({ enabled: true }), 'u');
    // Idea(2) + Endorsed(5) + 4 reviews × 0.5
    expect(stats).toMatchObject({ score: 9, problemsWritten: 2, endorsedProblems: 1, reviewsGiven: 4 });
  });
});
