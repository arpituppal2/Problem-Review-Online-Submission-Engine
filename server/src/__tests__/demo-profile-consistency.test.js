// The demo profile used to contradict itself: the header counted the seeded
// problems while the points breakdown counted a hand-authored leaderboard row
// (3 items above a fifteen-item breakdown), and a member's Reviews card read
// the viewer's own review list, which is empty for anyone else. These pin one
// derived set of numbers across the profile, the board and the cockpit.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) =>
  request(app)[method]('/api/demo/proxy').query({ __demoPath: path }).set('Authorization', `Bearer ${token}`);

let token;

beforeAll(async () => {
  resetBurstBudget();
  token = (await request(app).post('/api/demo/session').send({})).body.token;
});

beforeEach(() => {
  resetBurstBudget();
});

describe('demo profile consistency', () => {
  it('counts a member from the same state the leaderboard counts', async () => {
    const memberId = 'u2';

    const profile = (await proxy('get', `/user/${memberId}`, token)).body;
    const stats = (await proxy('get', `/stats/user/${memberId}`, token)).body;
    const board = (await proxy('get', '/stats/leaderboard', token)).body;

    const archived = profile.problems.filter(
      (problem) => (problem._displayStatus || problem.stage) === 'Archived'
    ).length;
    const scored = Object.values(stats.badges).reduce((total, value) => total + value, 0);

    // The breakdown and the work list have to describe the same problems.
    expect(scored + archived).toBe(profile.problems.length);

    const row = board.leaderboard.find((entry) => entry.userId === memberId);
    expect(row).toBeTruthy();
    expect(row.score).toBe(stats.score);
    expect(row.badges).toEqual(stats.badges);
    expect(row.reviewsGiven).toBe(stats.reviewsGiven);
    expect(board.leaderboard.findIndex((entry) => entry.userId === memberId) + 1).toBe(stats.rank);
    expect(board.leaderboard).toHaveLength(stats.total);
  });

  it('matches the viewer’s review count to the reviews the desk lists', async () => {
    const mine = (await proxy('get', '/feedback/my-feedback', token)).body;
    const stats = (await proxy('get', '/stats/user/demo-user', token)).body;

    expect(stats.reviewsGiven).toBe(mine.length);
  });

  it('keeps every score addable from its own breakdown', async () => {
    const board = (await proxy('get', '/stats/leaderboard', token)).body;
    const weights = board.managementPolicy.leaderboardPoints;

    board.leaderboard.forEach((row) => {
      const { hallOfFame, endorsed, idea, needsReview, resolved } = row.badges;
      const expected =
        Math.round(
          (hallOfFame * weights.hallOfFame +
            endorsed * weights.endorsed +
            idea * weights.idea +
            needsReview * weights.needsReview +
            resolved * weights.resolved +
            row.reviewsGiven * weights.reviewGiven) *
            100
        ) / 100;
      expect(row.score, `${row.author} score`).toBe(expected);
    });
  });
});
