// E6/T4 — registry tests.
//
// Pure: problemEmbeddingText decrypts the secure record; embedText no-ops
// without EMBEDDING_ENDPOINT; config reports unconfigured in test env.
// DB-backed: metadata similarity is org-isolated — a similarity query for an
// org never returns another org's problems (the named release gate).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  problemEmbeddingText,
  embedText,
  getEmbeddingConfig,
  searchSimilarByMetadata,
  searchSimilarByVector,
} from '../lib/embeddings.js';

describe('E6 registry — embedding helpers', () => {
  it('builds corpus text from a plaintext problem record', () => {
    const text = problemEmbeddingText({
      latex: 'Solve x^2 = 4',
      answer: '2',
      solution: 'x = ±2',
      topics: ['Algebra', 'Geometry'],
    });
    expect(text).toContain('Solve x^2 = 4');
    expect(text).toContain('Algebra, Geometry');
  });

  it('falls back to plaintext fields when no ciphertext is present', () => {
    const text = problemEmbeddingText({ latex: 'plain', latexCiphertext: null, topics: [] });
    expect(text).toBe('plain');
  });

  it('reports unconfigured when EMBEDDING_ENDPOINT is absent', () => {
    const config = getEmbeddingConfig();
    expect(config.configured).toBe(false);
  });

  it('embedText throws when the provider is not configured', async () => {
    await expect(embedText('hello')).rejects.toThrow(/not configured/i);
  });

  // The AI path is only exercised when EMBEDDING_ENDPOINT is set, so these
  // pin the provider-response parsing (flattenEmbedding) against the two
  // shapes real hosts return — ZeroGPU/HF feature-extraction (`[[...]]`) and
  // OpenAI-style (`{ embeddings: [[...]] }`).
  const DIMS = 1536;
  const flatVec = () => new Array(DIMS).fill(0.25);
  const withProvider = async (jsonBody, fn) => {
    const prevEndpoint = process.env.EMBEDDING_ENDPOINT;
    const prevFetch = global.fetch;
    process.env.EMBEDDING_ENDPOINT = 'http://embed.test';
    global.fetch = async () => ({ ok: true, json: async () => jsonBody });
    try {
      return await fn();
    } finally {
      if (prevEndpoint === undefined) delete process.env.EMBEDDING_ENDPOINT;
      else process.env.EMBEDDING_ENDPOINT = prevEndpoint;
      global.fetch = prevFetch;
    }
  };

  it('parses the ZeroGPU nested-array response into a flat vector', async () => {
    const out = await withProvider([flatVec()], () => embedText('hello'));
    expect(out).toHaveLength(DIMS);
    expect(out[0]).toBe(0.25);
  });

  it('parses the OpenAI-style { embeddings: [[...]] } response', async () => {
    const out = await withProvider({ embeddings: [flatVec()] }, () => embedText('hello'));
    expect(out).toHaveLength(DIMS);
    expect(out[0]).toBe(0.25);
  });

  it('sends the model in the request body', async () => {
    const seen = await withProvider([flatVec()], async () => {
      let body;
      const prevFetch = global.fetch;
      global.fetch = async (url, opts) => {
        body = JSON.parse(opts.body);
        return { ok: true, json: async () => [flatVec()] };
      };
      try {
        await embedText('hello');
      } finally {
        global.fetch = prevFetch;
      }
      return body;
    });
    expect(seen).toMatchObject({ inputs: 'hello', model: expect.any(String) });
  });
});

// ── DB-backed org-isolation gate ─────────────────────────────────────────

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('E6 registry — metadata similarity org isolation', () => {
  let prisma;
  let orgA;
  let orgB;
  let problemA;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    orgA = await prisma.organization.create({
      data: { slug: `reg-a-${Date.now()}`, name: 'Reg A', shortName: 'RA', updatedAt: new Date() },
    });
    orgB = await prisma.organization.create({
      data: { slug: `reg-b-${Date.now()}`, name: 'Reg B', shortName: 'RB', updatedAt: new Date() },
    });
    const author = await prisma.user.create({
      data: {
        email: `reg-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Reg',
        lastName: 'Author',
        initials: 'RA',
        mathExp: '',
      },
    });
    problemA = await prisma.problem.create({
      data: {
        organizationId: orgA.id,
        authorId: author.id,
        latex: 'Find the roots of x^2 - 5x + 6',
        topics: ['Algebra'],
        difficulty: '3',
        stage: 'Endorsed',
      },
    });
    // Two same-topic problems in org A (should be candidates) and one in org B
    // (must never be returned).
    for (const org of [orgA, orgA, orgB]) {
      await prisma.problem.create({
        data: {
          organizationId: org.id,
          authorId: author.id,
          latex: 'Solve a quadratic',
          topics: ['Algebra'],
          difficulty: '3',
          stage: 'Endorsed',
        },
      });
    }
  }, 30000);

  afterAll(async () => {
    if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => {});
    if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('returns only same-org problems (never org B)', async () => {
    const rows = await searchSimilarByMetadata(prisma, problemA, orgA.id, { k: 20 });
    const ids = rows.map((r) => r.problemId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).not.toContain(problemA.id); // excludes self

    const fetched = await prisma.problem.findMany({ where: { id: { in: ids } } });
    const orgs = new Set(fetched.map((p) => p.organizationId));
    expect(orgs.size).toBe(1);
    expect(orgs.has(orgA.id)).toBe(true);
  });
});

// ── DB-backed vector-path isolation gate ───────────────────────────────────
// Proves the real AI path (pgvector `<=>` nearest-neighbour) is org-scoped:
// a problem in org B with a near-identical vector must never be returned for
// an org-A query, even though it is the global nearest neighbour.

describeDb('E6 registry — vector similarity org isolation', () => {
  let prisma;
  let orgA;
  let orgB;
  let problemA1;

  const DIMS = 1536;
  const makeVec = (dominant) => {
    const v = new Array(DIMS).fill(0.01);
    v[0] = dominant;
    return v;
  };
  const vecStr = (v) => `[${v.map((n) => n.toFixed(6)).join(',')}]`;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    orgA = await prisma.organization.create({
      data: { slug: `vec-a-${Date.now()}`, name: 'Vec A', shortName: 'VA', updatedAt: new Date() },
    });
    orgB = await prisma.organization.create({
      data: { slug: `vec-b-${Date.now()}`, name: 'Vec B', shortName: 'VB', updatedAt: new Date() },
    });
    const author = await prisma.user.create({
      data: {
        email: `vec-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'V',
        lastName: 'A',
        initials: 'VA',
        mathExp: '',
      },
    });
    const seed = async (orgId, dominant) => {
      const problem = await prisma.problem.create({
        data: {
          organizationId: orgId,
          authorId: author.id,
          latex: `vector probe ${dominant}`,
          topics: ['Algebra'],
          difficulty: '3',
          stage: 'Endorsed',
        },
      });
      const pe = await prisma.problemEmbedding.create({
        data: { organizationId: orgId, problemId: problem.id, status: 'indexed' },
      });
      await prisma.$queryRaw`UPDATE "ProblemEmbedding" SET "embedding" = ${vecStr(makeVec(dominant))}::vector WHERE "id" = ${pe.id}`;
      return problem;
    };
    problemA1 = await seed(orgA.id, 1.0);
    await seed(orgA.id, 0.0);
    // Near-identical to A1's vector, but in org B — the global nearest neighbour.
    await seed(orgB.id, 0.98);
  }, 30000);

  afterAll(async () => {
    if (orgA) await prisma.organization.delete({ where: { id: orgA.id } }).catch(() => {});
    if (orgB) await prisma.organization.delete({ where: { id: orgB.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('returns only same-org vector neighbours, never org B', async () => {
    const rows = await searchSimilarByVector(prisma, makeVec(1.0), orgA.id, {
      excludeId: problemA1.id,
      k: 10,
    });
    const ids = rows.map((r) => r.problemId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).not.toContain(problemA1.id); // excludes self

    const fetched = await prisma.problem.findMany({ where: { id: { in: ids } } });
    expect(fetched.length).toBe(ids.length);
    expect(fetched.every((p) => p.organizationId === orgA.id)).toBe(true);
    for (const r of rows) {
      expect(r.similarity).toBeGreaterThanOrEqual(0);
      expect(r.similarity).toBeLessThanOrEqual(1);
    }
  });
});
