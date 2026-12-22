// Audit items 32/33: encrypted-row reads must use ciphertext companions and
// vector search must handle a missing excludeId without matching zero rows.

import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.PROSE_FIELD_ENCRYPTION_KEY =
  process.env.PROSE_FIELD_ENCRYPTION_KEY || 'search-encryption-audit-key';

const mockPrisma = vi.hoisted(() => ({
  problem: { findMany: vi.fn(), count: vi.fn() },
  exam: { findMany: vi.fn() },
  organizationMembership: { findMany: vi.fn() },
  feedback: { findMany: vi.fn() },
  discussionConversation: { findMany: vi.fn() },
  $queryRaw: vi.fn(),
}));

vi.mock('../lib/db.js', () => ({ default: mockPrisma, privilegedDb: mockPrisma }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'viewer';
    req.activeMembership = { role: 'manager' };
    req.activeOrganization = { id: 'org-1' };
    next();
  },
}));
vi.mock('../lib/organization.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getCurrentOrganization: async () => ({ id: 'org-1', tagGroups: {}, topics: [] }),
    canAdministerContent: () => true,
    hasFeatureAccess: () => true,
  };
});
vi.mock('../lib/embeddings.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getEmbeddingConfig: () => ({ configured: false }),
    embedText: vi.fn(),
  };
});
vi.mock('../lib/searchIndex.js', () => ({
  searchIndexCount: vi.fn(async () => 0),
  searchIndexedProblemIds: vi.fn(async () => []),
}));
vi.mock('../lib/examAccess.js', () => ({ canViewExam: () => true }));
vi.mock('../lib/reviewVisibility.js', () => ({
  redactProblemRow: (row) => row,
  submittedProblemIds: vi.fn(async () => []),
}));

const { encryptValue } = await import('../lib/security.js');
const { organizationAttachmentBytes, attachmentSizes } = await import('../lib/attachments.js');
const { serializeSubteam, SUBTEAM_INCLUDE } = await import('../lib/subteams.js');
const { buildAuthorDossier } = await import('../lib/authorMemory.js');
const { searchSimilarByVector } = await import('../lib/embeddings.js');
const {
  queryInventory,
  leaderboardBrief,
  buildWorkspaceSnapshot,
  examBrief,
} = await import('../lib/scoutTools.js');

const dataUrl = (bytes) =>
  `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('encrypted attachment quota', () => {
  it('measures base64 payloads inside ciphertext columns', async () => {
    const payload = Buffer.alloc(123, 7);
    mockPrisma.problem.findMany.mockResolvedValue([
      {
        id: 'p1',
        latex: '__encrypted__',
        latexCiphertext: encryptValue(`img ${dataUrl(payload)}`),
        solution: '__encrypted__',
        solutionCiphertext: encryptValue('no attachment here'),
      },
      {
        id: 'p2',
        latex: '__encrypted__',
        latexCiphertext: encryptValue('plain statement'),
        solution: '__encrypted__',
        solutionCiphertext: encryptValue('plain solution'),
      },
    ]);

    await expect(organizationAttachmentBytes('org-1')).resolves.toBe(123);
    expect(attachmentSizes(dataUrl(payload))).toEqual([123]);
    const query = mockPrisma.problem.findMany.mock.calls[0][0];
    expect(query.select).toMatchObject({
      latexCiphertext: true,
      solutionCiphertext: true,
    });
    expect(JSON.stringify(query.where)).toContain('latexCiphertext');
  });
});

describe('encrypted subteam members', () => {
  it('selects ciphertext companions and serializes decrypted names and email', () => {
    const select = SUBTEAM_INCLUDE.members.include.user.select;
    expect(select).toMatchObject({
      firstNameCiphertext: true,
      lastNameCiphertext: true,
      emailCiphertext: true,
    });

    const payload = serializeSubteam(
      {
        id: 'st1',
        organizationId: 'org-1',
        name: 'Writers',
        members: [
          {
            id: 'm1',
            subteamId: 'st1',
            userId: 'u1',
            role: 'contributor',
            createdAt: new Date(),
            user: {
              id: 'u1',
              firstName: '__encrypted__',
              firstNameCiphertext: encryptValue('Ada'),
              lastName: '__encrypted__',
              lastNameCiphertext: encryptValue('Lovelace'),
              initials: 'AL',
              email: '__encrypted__',
              emailCiphertext: encryptValue('ada@example.org'),
            },
          },
        ],
      },
      { settings: {} },
      'admin-viewer',
      true
    );

    expect(payload.members[0].user).toMatchObject({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.org',
    });
  });
});

describe('encrypted author memory', () => {
  it('decrypts prior statements and reviewer feedback', async () => {
    mockPrisma.problem.findMany.mockResolvedValue([
      {
        id: 'p1',
        displayId: 'P-0001',
        latex: '__encrypted__',
        latexCiphertext: encryptValue('Find all primes p such that p+2 is prime.'),
        solution: '__encrypted__',
        solutionCiphertext: encryptValue('secret solution'),
        topics: ['Number Theory'],
        stage: 'Ready',
        feedbacks: [
          {
            feedback: '__encrypted__',
            feedbackCiphertext: encryptValue('Tighten the wording around primes.'),
            isCorrect: true,
          },
        ],
      },
    ]);

    const dossier = await buildAuthorDossier({
      prisma: mockPrisma,
      organizationId: 'org-1',
      authorId: 'u1',
    });
    expect(dossier.dossierText).toContain('Find all primes p');
    expect(dossier.dossierText).toContain('Tighten the wording');
    expect(dossier.dossierText).not.toContain('__encrypted__');
    const select = mockPrisma.problem.findMany.mock.calls[0][0].select;
    expect(select).toMatchObject({ latexCiphertext: true, solutionCiphertext: true });
    expect(select.feedbacks.select).toMatchObject({ feedbackCiphertext: true });
  });
});

describe('encrypted search route', () => {
  it('matches an encrypted exam title after decrypting candidate rows', async () => {
    const express = (await import('express')).default;
    const request = (await import('supertest')).default;
    mockPrisma.organizationMembership.findMany.mockResolvedValue([]);
    mockPrisma.problem.findMany
      .mockResolvedValueOnce([]) // topic scan
      .mockResolvedValueOnce([]) // problem results
      .mockResolvedValueOnce([]) // legacy scan disabled
    mockPrisma.exam.findMany.mockResolvedValue([
      {
        id: 'exam-1',
        authorId: 'u1',
        access: null,
        name: '__encrypted__',
        nameCiphertext: encryptValue('Winter Olympiad Mock'),
        roundType: 'Individual',
        roundName: 'Round 1',
        documentKind: 'exam',
      },
      {
        id: 'exam-2',
        authorId: 'u1',
        access: null,
        name: '__encrypted__',
        nameCiphertext: encryptValue('Unrelated Packet'),
        roundType: 'Team',
        roundName: 'Team',
        documentKind: 'exam',
      },
    ]);
    mockPrisma.discussionConversation.findMany.mockResolvedValue([]);

    const { default: router } = await import('../routes/search.js');
    const app = express().use(express.json()).use('/search', router);
    const res = await request(app).get('/search').query({ q: 'Winter' });

    expect(res.status).toBe(200);
    expect(res.body.exams).toHaveLength(1);
    expect(res.body.exams[0]).toMatchObject({ id: 'exam-1', name: 'Winter Olympiad Mock' });
    const examQuery = mockPrisma.exam.findMany.mock.calls[0][0];
    expect(examQuery.where).toEqual({ organizationId: 'org-1' });
    expect(examQuery.select.nameCiphertext).toBe(true);
  });
});

describe('vector search excludeId', () => {
  it('passes NULL to SQL when no excludeId is supplied', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ id: 'p1', similarity: 0.9 }]);
    const vec = new Array(1536).fill(0.1);
    const rows = await searchSimilarByVector(mockPrisma, vec, 'org-1', { k: 4 });

    expect(rows).toEqual([{ problemId: 'p1', similarity: 0.9 }]);
    const call = mockPrisma.$queryRaw.mock.calls[0];
    const values = call.slice(1);
    expect(values).toContain(null);
    expect(call[0].join('?')).toContain('IS NULL');
  });

  it('binds the supplied excludeId as text', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const vec = new Array(1536).fill(0.1);
    await searchSimilarByVector(mockPrisma, vec, 'org-1', { excludeId: 'p-self', k: 4 });
    const values = mockPrisma.$queryRaw.mock.calls[0].slice(1);
    expect(values).toContain('p-self');
  });
});

describe('encrypted Scout tool reads', () => {
  it('decrypts author names for inventory filters and leaderboard rows', async () => {
    const author = {
      firstName: '__encrypted__',
      firstNameCiphertext: encryptValue('Ada'),
      lastName: '__encrypted__',
      lastNameCiphertext: encryptValue('Lovelace'),
    };
    const problemRow = {
      id: 'p1',
      displayId: 'A-0001',
      latex: 'Statement',
      topics: ['Algebra'],
      stage: 'Ready',
      archiveStatus: 'Active',
      author,
    };
    mockPrisma.problem.findMany.mockResolvedValue([
      problemRow,
      { ...problemRow, id: 'p2', displayId: 'A-0002', author: { firstName: 'Grace', lastName: 'Hopper' } },
    ]);
    mockPrisma.problem.count.mockResolvedValue(2);

    const inventory = await queryInventory(mockPrisma, {
      organizationId: 'org-1',
      filters: { author: 'Ada' },
    });
    expect(inventory.count).toBe(1);
    expect(inventory.rows[0].author).toBe('Ada Lovelace');
    const select = mockPrisma.problem.findMany.mock.calls[0][0].select;
    expect(select.author.select).toMatchObject({
      firstNameCiphertext: true,
      lastNameCiphertext: true,
    });

    mockPrisma.user = {
      findMany: vi.fn(async () => [
        {
          id: 'u1',
          firstName: '__encrypted__',
          firstNameCiphertext: encryptValue('Ada'),
          lastName: '__encrypted__',
          lastNameCiphertext: encryptValue('Lovelace'),
          initials: 'AL',
          problems: [],
          feedbacks: [],
        },
      ]),
    };
    mockPrisma.organization = { findUnique: vi.fn(async () => ({ settings: {} })) };
    const board = await leaderboardBrief(mockPrisma, { organizationId: 'org-1', userId: 'u1' });
    expect(board.entries[0].author).toBe('Ada Lovelace');
  });

  it('decrypts exam names in workspace overview and exam brief', async () => {
    mockPrisma.problem.findMany.mockResolvedValue([]);
    mockPrisma.exam.findMany.mockResolvedValue([
      {
        id: 'exam-1',
        name: '__encrypted__',
        nameCiphertext: encryptValue('Winter Olympiad Mock'),
        competition: '__encrypted__',
        competitionCiphertext: encryptValue('LAMT'),
        roundType: 'Individual',
        roundName: 'Round 1',
        lifecycle: 'Draft',
        sections: [],
        questionsPerSet: 2,
        numSets: 1,
        testsolveStatus: 'none',
        isLocked: false,
        timeLimit: null,
        examProblemAssignments: [],
      },
    ]);

    const snapshot = await buildWorkspaceSnapshot(mockPrisma, { organizationId: 'org-1' });
    expect(snapshot.exams[0]).toMatchObject({
      name: 'Winter Olympiad Mock',
      competition: 'LAMT',
    });
    const brief = await examBrief(mockPrisma, {
      organizationId: 'org-1',
      reference: 'Winter Olympiad',
    });
    expect(brief).toMatchObject({ found: true, name: 'Winter Olympiad Mock', competition: 'LAMT' });
  });
});
