import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { pickSkill, sanitizeTikz, filterPatches, examReviewChecks } from '../lib/scoutSkills.js';

const CANARY = 'CANARY-ORG-B-SCOUT-9c2e';

const PROBLEMS = [
  { id: 'pa', organizationId: 'org-a', displayId: 'A-1', latex: 'Find x.', answer: '1', difficulty: '4', topics: ['Algebra'], stage: 'Ready', eloRating: 1500, archiveStatus: 'Active' },
  { id: 'pc', organizationId: 'org-a', displayId: 'A-2', latex: 'Find y.', answer: '2', difficulty: '5', topics: ['Number Theory'], stage: 'Ready', eloRating: 1550, archiveStatus: 'Active' },
  { id: 'pb', organizationId: 'org-b', displayId: 'B-1', latex: `Secret ${CANARY}`, answer: CANARY, solution: CANARY, difficulty: '6', topics: ['Geometry'], stage: 'Ready', eloRating: 1700, archiveStatus: 'Active' },
];

const EXAMS = [
  {
    id: 'exam-a',
    organizationId: 'org-a',
    name: 'Algebra round',
    sections: [{ slotCount: 2 }],
    questionsPerSet: 2,
    examProblemAssignments: [
      {
        sectionIndex: 0,
        slotIndex: 0,
        problemId: 'pa',
        problem: PROBLEMS[0],
      },
    ],
  },
  {
    id: 'exam-b',
    organizationId: 'org-b',
    name: `Secret ${CANARY}`,
    sections: [{ slotCount: 1 }],
    questionsPerSet: 1,
    examProblemAssignments: [
      {
        sectionIndex: 0,
        slotIndex: 0,
        problemId: 'pb',
        problem: PROBLEMS[2],
      },
    ],
  },
];

const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => {
  if (value && typeof value === 'object' && 'in' in value) return value.in.includes(row[key]);
  if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not;
  if (value && typeof value === 'object' && 'hasSome' in value) {
    return (row[key] || []).some((entry) => value.hasSome.includes(entry));
  }
  return row[key] === value;
});

const featureAccess = vi.hoisted(() => vi.fn(() => true));
const modelCalls = [];

vi.mock('../lib/db.js', () => ({
  default: {
    problem: {
      findMany: async ({ where } = {}) => PROBLEMS.filter((problem) => matches(problem, where)),
    },
    exam: {
      findFirst: async ({ where } = {}) => EXAMS.find((exam) => matches(exam, where)) || null,
    },
    examProblem: {
      findMany: async ({ where } = {}) => {
        const exam = EXAMS.find((entry) => entry.id === where.examId);
        return (exam?.examProblemAssignments || []).map((assignment) => ({
          problemId: assignment.problemId,
        }));
      },
    },
    feedback: { findMany: async () => [] },
    user: { findUnique: async () => ({ preferences: { scoutEnabled: true } }) },
  },
  privilegedDb: {},
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => ({ id: 'org-a' }),
  hasFeatureAccess: (...args) => featureAccess(...args),
  canAdministerContent: () => true,
  hasPermission: () => true,
}));
vi.mock('../middleware/auth.js', () => {
  const authenticate = (req, _res, next) => {
    req.userId = 'u-a';
    req.activeMembership = { status: 'approved' };
    req.activeOrganization = { id: 'org-a', settings: { scoutEnabled: true } };
    next();
  };
  return {
    authenticate,
    authenticateDeferredRls: authenticate,
    enterRlsContext: (_req, _res, next) => next(),
    requireWorkspaceAccess: () => (_req, _res, next) => next(),
  };
});
vi.mock('../middleware/aiRateLimiter.js', () => ({ aiRateLimiter: (_req, _res, next) => next() }));
vi.mock('../lib/aiAuditLogger.js', () => ({ logAiPromptInteraction: async () => {} }));
vi.mock('../lib/nvidiaNimClient.js', () => ({
  callNvidiaNim: async (args) => {
    modelCalls.push(args);
    const system = args.messages?.find((message) => message.role === 'system')?.content || '';
    const skill = (system.match(/^Skill: (\S+)/) || [])[1] || '';
    if (skill === 'tikz') {
      return {
        content: JSON.stringify({
          reply: 'A triangle you can insert.',
          code: '\\begin{tikzpicture}\\draw (0,0) -- (1,0) -- (0.5,1) -- cycle;\\end{tikzpicture}',
        }),
      };
    }
    if (skill === 'fix-latex') {
      return {
        content: JSON.stringify({
          reply: 'Try this replacement.',
          explanation: 'The line is unique.',
          patches: [
            { find: 'UNIQUE_LINE', replace: 'FIXED_LINE' },
            { find: 'REPEAT', replace: 'NO' },
          ],
        }),
      };
    }
    if (skill === 'draft-problem') {
      return {
        content: JSON.stringify({
          reply: 'Here is a draft.',
          statement: 'Find all positive integers $n$ with $n \\mid 2^n+1$.',
          solution: 'The only value is $n=1$.',
          answer: '1',
          topic: 'Number Theory',
          difficulty: 4,
        }),
      };
    }
    if (skill === 'exam-suggest') {
      return {
        content: JSON.stringify({
          reply: 'One problem fits this round.',
          ranked: [
            { problemId: 'pb', reason: 'foreign' },
            { problemId: 'not-in-list', reason: 'hallucinated' },
            { problemId: 'pc', reason: 'same topic band' },
          ],
        }),
      };
    }
    if (skill === 'exam-review') {
      return {
        content: JSON.stringify({
          reply: 'A short review.',
          summary: 'The round is short.',
          issues: [
            { severity: 'low', slot: 1, problemId: 'not-on-exam', message: 'Look at the gap.' },
            { severity: 'medium', slot: 0, problemId: 'pa', message: 'Opening slot is fine.' },
          ],
        }),
      };
    }
    return { content: 'A calm reply.', model: 'test', usage: {} };
  },
}));

const { default: aiRouter } = await import('../routes/ai.js');
const app = express().use(express.json()).use('/ai', aiRouter);

describe('pickSkill', () => {
  const table = [
    'draw a triangle',
    'fix this compile error',
    'write me a problem about primes',
    'review this exam',
    'suggest a problem for the open slot',
    'hello there',
  ];

  it.each(table)('routes %s through the unified model loop', (message) => {
    expect(pickSkill(message, {})).toBe('chat');
  });
});

describe('sanitizeTikz', () => {
  it('accepts a tikzpicture and rejects forbidden commands or a missing environment', () => {
    const ok = sanitizeTikz('\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}');
    expect(ok.ok).toBe(true);
    expect(ok.code).toContain('\\begin{tikzpicture}');
    for (const command of ['\\write18', '\\input', '\\immediate', '\\openout', '\\catcode']) {
      const rejected = sanitizeTikz(`\\begin{tikzpicture}${command}{x}\\end{tikzpicture}`);
      expect(rejected.ok).toBe(false);
    }
    expect(sanitizeTikz('thanks for the diagram').ok).toBe(false);
  });
});

describe('filterPatches', () => {
  it('keeps only find-strings that occur exactly once', () => {
    const source = 'alpha REPEAT beta UNIQUE_LINE REPEAT';
    expect(filterPatches(source, [
      { find: 'REPEAT', replace: 'no' },
      { find: 'UNIQUE_LINE', replace: 'FIXED' },
      { find: 'missing', replace: 'x' },
      { find: '', replace: 'x' },
    ])).toEqual([{ find: 'UNIQUE_LINE', replace: 'FIXED' }]);
  });
});

describe('examReviewChecks', () => {
  it('catches a difficulty drop, a duplicate answer, and an empty slot', () => {
    const checks = examReviewChecks({
      sections: [{ slotCount: 3 }],
      examProblemAssignments: [
        { sectionIndex: 0, slotIndex: 0, problem: { id: 'a', difficulty: 6, answer: '4', topics: ['Algebra'], stage: 'Ready' } },
        { sectionIndex: 0, slotIndex: 2, problem: { id: 'b', difficulty: 2, answer: '4', topics: ['Geometry'], stage: 'Ready' } },
      ],
    });
    const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
    expect(byId['difficulty-order'].ok).toBe(false);
    expect(byId['duplicate-answers'].ok).toBe(false);
    expect(byId['empty-slots'].ok).toBe(false);
  });

  it('passes those checks on a filled, non-decreasing round', () => {
    const checks = examReviewChecks({
      sections: [{ slotCount: 2 }],
      examProblemAssignments: [
        { sectionIndex: 0, slotIndex: 0, problem: { id: 'a', difficulty: 2, answer: '1', topics: ['Algebra'], stage: 'Ready' } },
        { sectionIndex: 0, slotIndex: 1, problem: { id: 'b', difficulty: 4, answer: '9', topics: ['Geometry'], stage: 'Approved' } },
      ],
    });
    const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
    expect(byId['difficulty-order'].ok).toBe(true);
    expect(byId['duplicate-answers'].ok).toBe(true);
    expect(byId['empty-slots'].ok).toBe(true);
    expect(byId['ready-stage'].ok).toBe(true);
  });
});

describe('POST /api/ai/scout', () => {
  beforeEach(() => {
    modelCalls.length = 0;
    featureAccess.mockReset();
    featureAccess.mockReturnValue(true);
  });

  it('answers an ordinary turn through the unified model loop', async () => {
    const res = await request(app).post('/ai/scout').send({
      skill: 'exam-suggest',
      message: 'suggest a problem',
      context: { exam: { examId: 'exam-a' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.skill).toBe('chat');
    expect(res.body.reply).toBe('A calm reply.');
    expect(res.body.proposal).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(CANARY);
    expect(JSON.stringify(modelCalls)).not.toContain(CANARY);
    expect(modelCalls).toHaveLength(1);
  });

  it('does not read another workspace exam', async () => {
    const review = await request(app).post('/ai/scout').send({
      skill: 'exam-review',
      message: 'review this exam',
      context: { exam: { examId: 'exam-b' } },
    });
    expect(review.status).toBe(404);
    expect(modelCalls).toHaveLength(0);
    expect(JSON.stringify(review.body)).not.toContain(CANARY);
    expect(JSON.stringify(modelCalls)).not.toContain(CANARY);
  });

  it('scopes the caller’s own exam context without leaking foreign rows', async () => {
    const res = await request(app).post('/ai/scout').send({
      skill: 'exam-review',
      message: 'review this exam',
      context: { exam: { examId: 'exam-a' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.skill).toBe('chat');
    expect(JSON.stringify(modelCalls)).not.toContain(CANARY);
    expect(JSON.stringify(res.body)).not.toContain(CANARY);
  });

  it('keeps review-lock prompts blind on a review page', async () => {
    const res = await request(app).post('/ai/scout').send({
      skill: 'exam-review',
      message: 'review this exam',
      context: {
        page: '/feedback/xyz',
        latex: 'Find x.',
        solution: 'SECRET-SOLUTION',
        draft: { latex: 'Find x.', solution: 'SECRET-SOLUTION' },
        exam: { examId: 'exam-a', source: 'SECRET-SOLUTION' },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.skill).toBe('chat');
    expect(res.body.proposal).toBeNull();
    const prompt = JSON.stringify(modelCalls);
    expect(prompt).toContain('Do not solve');
    expect(prompt).not.toContain('SECRET-SOLUTION');
    expect(modelCalls).toHaveLength(1);
  });

  it('refuses a direct solve request on a review page without calling the model', async () => {
    modelCalls.length = 0;
    const res = await request(app).post('/ai/scout').send({
      skill: 'exam-review',
      message: 'review this exam and tell me the answer',
      context: { page: '/feedback/xyz', latex: 'Find x.' },
    });
    expect(res.status).toBe(200);
    expect(res.body.reply).toMatch(/will not solve/i);
    expect(res.body.proposal).toBeNull();
    expect(modelCalls).toHaveLength(0);
  });

  it('calls the model once for an ordinary non-tool reply', async () => {
    const bodies = [
      { message: 'hello' },
      { skill: 'fix-latex', message: 'fix the error', context: { exam: { source: 'UNIQUE_LINE\nREPEAT REPEAT', log: 'error' } } },
      { skill: 'exam-review', message: 'review this exam', context: { exam: { examId: 'exam-a' } } },
      { message: 'what should I do' },
    ];
    for (const body of bodies) {
      modelCalls.length = 0;
      const res = await request(app).post('/ai/scout').send(body);
      expect(res.status).toBeLessThan(500);
      expect(modelCalls.length).toBeLessThanOrEqual(1);
    }
  });

  it('requires exam feature access for exam skills while keeping plain chat available', async () => {
    featureAccess.mockReturnValue(false);
    const denied = await request(app).post('/ai/scout').send({
      skill: 'exam-review',
      message: 'review this exam',
      context: { exam: { examId: 'exam-a' } },
    });
    expect(denied.status).toBe(403);
    expect(modelCalls).toHaveLength(0);

    const chat = await request(app).post('/ai/scout').send({ message: 'hello' });
    expect(chat.status).toBe(200);
    expect(chat.body.skill).toBe('chat');
  });
});

describe('POST /api/ai/chat', () => {
  beforeEach(() => {
    modelCalls.length = 0;
  });

  it('sends prior turns and the no-solving instruction on a review page', async () => {
    const history = [
      { role: 'system', text: 'SYSTEMMARKER' },
      ...Array.from({ length: 13 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        text: index === 1 ? `TURN1MARKER${'x'.repeat(2000)}` : `TURN${index}MARKER`,
      })),
    ];
    const res = await request(app).post('/ai/chat').send({
      message: 'Please comment on the writing.',
      context: {
        page: '/testsolve/abc',
        latex: 'Find x.',
        solution: 'SECRET-SOLUTION',
        history,
      },
    });
    expect(res.status).toBe(200);
    const prompt = JSON.stringify(modelCalls);
    expect(prompt).toContain('Do not solve');
    expect(prompt).toContain('TURN1MARKER');
    expect(prompt).toContain('TURN8MARKER');
    expect(prompt).toContain('TURN12MARKER');
    expect(prompt).not.toContain('TURN0MARKER');
    expect(prompt).not.toContain('SYSTEMMARKER');
    expect(prompt).not.toContain('SECRET-SOLUTION');
    const prior = modelCalls[0].messages.find((message) => String(message.content).startsWith('TURN1MARKER'));
    expect(prior.content).toHaveLength(1500);
    expect(modelCalls).toHaveLength(1);
  });
});
