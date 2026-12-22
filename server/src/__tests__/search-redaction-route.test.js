// GET /api/search is a real route with a narrow projection, but it still has
// to ask the blind-review rule whether the caller has reviewed each row. This
// test drives the actual handler and asserts the visibility flag per role.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ userId: 'reviewer', isManager: false }));
const db = vi.hoisted(() => ({
  organizationMembership: { findMany: vi.fn() },
  problem: { findMany: vi.fn() },
  exam: { findMany: vi.fn() },
  feedback: { findMany: vi.fn() },
  discussionConversation: { findMany: vi.fn() },
}));

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = state.userId;
    req.activeMembership = { role: state.isManager ? 'manager' : 'reviewer' };
    req.activeOrganization = { id: 'org-1' };
    next();
  },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-1', tagGroups: {}, topics: [] }),
  canAdministerContent: () => state.isManager,
  hasFeatureAccess: () => true,
}));
vi.mock('../lib/security.js', () => ({
  readEncrypted: (row, field, _cipher, fallback) => row?.[field] ?? fallback ?? '',
}));
vi.mock('../lib/embeddings.js', () => ({
  getEmbeddingConfig: () => ({ configured: false }),
  embedText: vi.fn(),
  searchSimilarByVector: vi.fn(),
}));

const { default: router } = await import('../routes/search.js');
const app = express().use(express.json()).use('/search', router);

const SECRET = 'SECRET-';
const problemRow = {
  id: 'p1',
  authorId: 'p-author',
  displayId: 'P-1',
  topics: ['Algebra'],
  examType: '',
  stage: 'Ready',
  latex: 'Find x',
  solution: `${SECRET}SOLUTION`,
  answer: `${SECRET}ANSWER`,
  notes: `${SECRET}NOTES`,
  feedbacks: [{ work: `${SECRET}WORK` }],
  author: { firstName: 'Pat', lastName: 'Author', initials: 'PA' },
};

const setRole = (role) => {
  state.isManager = role === 'manager';
  state.userId =
    role === 'author' ? 'p-author' : role === 'examAuthor' ? 'exam-author' : role;
  db.feedback.findMany.mockResolvedValue(role === 'submitted' ? [{ problemId: 'p1' }] : []);
};

beforeEach(() => {
  vi.clearAllMocks();
  setRole('reviewer');
  db.organizationMembership.findMany.mockResolvedValue([]);
  db.problem.findMany.mockResolvedValue([problemRow]);
  db.exam.findMany.mockResolvedValue([]);
  db.discussionConversation.findMany.mockResolvedValue([]);
});

describe('GET /search conversation privacy', () => {
  it('queries only conversations the signed-in user belongs to', async () => {
    const res = await request(app).get('/search').query({ q: 'Design edits' });
    expect(res.status).toBe(200);

    const query = db.discussionConversation.findMany.mock.calls[0][0];
    expect(query.where).toEqual({
      organizationId: 'org-1',
      members: { some: { userId: 'reviewer' } },
    });
  });

  it('returns a matching private channel but never another user’s DM', async () => {
    db.discussionConversation.findMany.mockResolvedValue([
      {
        id: 'pc1',
        title: 'Design edits',
        isGroup: true,
        lastMessageAt: new Date('2026-11-22T10:00:00Z'),
        members: [
          { user: { id: 'reviewer', firstName: 'Pat', lastName: 'Author' } },
          { user: { id: 'u2', firstName: 'Maya', lastName: 'Lin' } },
        ],
      },
    ]);

    const res = await request(app).get('/search').query({ q: 'Design' });
    expect(res.status).toBe(200);
    expect(res.body.conversations).toHaveLength(1);
    expect(res.body.conversations[0]).toMatchObject({
      id: 'pc1',
      title: 'Design edits',
      isGroup: true,
      memberCount: 2,
    });
    expect(res.body.conversations[0].members).toEqual(['Maya Lin']);
  });
});

describe('GET /search blind-review visibility', () => {
  it.each([
    ['reviewer', false],
    ['manager', false],
    ['author', true],
    ['submitted', true],
  ])('applies the rule to a %s', async (role, mayRead) => {
    setRole(role);
    const res = await request(app).get('/search').query({ q: 'P-1' });
    expect(res.status).toBe(200);
    const row = res.body.problems[0];
    expect(row.displayId).toBe('P-1');
    expect(row.snippet).toBe('Find x');
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    if (mayRead) {
      expect(row.solutionHidden).toBeUndefined();
    } else {
      expect(row.solutionHidden).toBe(true);
    }
  });
});
