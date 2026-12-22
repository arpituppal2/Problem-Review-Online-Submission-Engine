// Hidden technique tags for workspace problems and external corpus rows.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TECHNIQUE_TAXONOMY,
  TECHNIQUE_TAGS,
  normalizeHiddenTags,
  normalizeTechniqueTag,
  inferTechniqueTagsFromText,
  resolveHiddenTags,
} from '../lib/mathTechniqueTags.js';
import {
  parseTechniqueTaggingResponse,
  tagExternalProblemRecord,
  tagTenantProblemRecord,
  eloAnchorFromDifficulty,
} from '../lib/problemTechniqueTagger.js';
import { serializeProblem } from '../lib/secureRecords.js';
import { searchWorkspaceProblems, runScoutTool, findSimilarProblems } from '../lib/scoutTools.js';
import { scopeScoutContext } from '../lib/scoutContext.js';
import { runDemoScoutTool } from '../lib/demoScout.js';

const ROOT = new URL('../..', import.meta.url).pathname;
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

describe('math technique taxonomy', () => {
  it('contains the starter formulas and theorems across all four categories', () => {
    expect(Object.keys(TECHNIQUE_TAXONOMY)).toEqual([
      'Geometry',
      'Combinatorics and Probability',
      'Number Theory',
      'Algebra',
    ]);
    for (const tag of [
      "Vieta's Formulas",
      'Power of a Point',
      "Ptolemy's Theorem",
      "Pick's Theorem",
      'Stars and Bars',
      "Burnside's Lemma",
      'Linearity of Expectation',
      'Basic Probability Definitions',
      'Medians, Centroid, and Median Length Formulas',
      'Chinese Remainder Theorem',
      "Fermat's Little Theorem",
      'Lifting the Exponent (LTE)',
      'AM-GM Inequality',
      'Cauchy-Schwarz Inequality',
      'De Moivre\'s Theorem and Roots of Unity',
    ]) {
      expect(TECHNIQUE_TAGS).toContain(tag);
    }
    expect(new Set(TECHNIQUE_TAGS).size).toBe(TECHNIQUE_TAGS.length);
  });

  it('normalizes aliases and deduplicates hidden tags', () => {
    expect(normalizeTechniqueTag('vieta')).toBe("Vieta's Formulas");
    expect(normalizeTechniqueTag('Vieta formulas')).toBe("Vieta's Formulas");
    expect(normalizeTechniqueTag('LTE')).toBe('Lifting the Exponent (LTE)');
    expect(normalizeTechniqueTag('CRT')).toBe('Chinese Remainder Theorem');
    expect(normalizeTechniqueTag('am-gm')).toBe('AM-GM Inequality');
    expect(
      normalizeHiddenTags(['vieta', "Vieta's Formulas", 'LTE', 'lte', '  '])
    ).toEqual(["Vieta's Formulas", 'Lifting the Exponent (LTE)']);
    // Broad public topics are not hidden technique tags.
    expect(normalizeHiddenTags(['Algebra', 'Geometry', 'Probability', 'vieta'])).toEqual([
      "Vieta's Formulas",
    ]);
  });

  it('infers canonical tags from statements and solutions', () => {
    expect(
      inferTechniqueTagsFromText(
        'Find the remainder when 3^100 is divided by 7. Use the multiplicative order modulo 7.'
      )
    ).toEqual(expect.arrayContaining(['Order of an Element Modulo n', 'Modular Arithmetic']));
    expect(
      inferTechniqueTagsFromText(
        'A right triangle has legs 9 and 12. By the Pythagorean theorem the hypotenuse is 15.'
      )
    ).toContain('Pythagorean Theorem and Converse');
    expect(
      inferTechniqueTagsFromText(
        'Use Vieta\'s formulas for the roots and the discriminant of the quadratic.'
      )
    ).toEqual(expect.arrayContaining(["Vieta's Formulas", 'Quadratic Formula and Discriminant']));
    expect(inferTechniqueTagsFromText('Find the prime factorization of 360.')).toEqual([
      'Prime Factorization',
    ]);
    expect(inferTechniqueTagsFromText('A warm-up counting question.')).toEqual([]);
  });

  it('uses stored hidden tags first and falls back to inference', () => {
    expect(resolveHiddenTags({ hiddenTags: ['vieta'] }, 'No keyword here.')).toEqual([
      "Vieta's Formulas",
    ]);
    expect(resolveHiddenTags({ hiddenTags: [] }, 'Use the pigeonhole principle.')).toContain(
      'Pigeonhole Principle'
    );
  });
});

describe('technique tagger', () => {
  it('parses fenced JSON replies and clamps metadata', () => {
    const parsed = parseTechniqueTaggingResponse(
      '```json\n{"techniqueTags":["vieta","LTE","unknown tag"],"difficulty":12,"eloAnchor":9999,"abstractCore":"core","keyMechanism":"mechanism","solutionStepCount":4,"computationalHeaviness":"HIGH"}\n```'
    );
    expect(parsed.techniqueTags).toEqual([
      "Vieta's Formulas",
      'Lifting the Exponent (LTE)',
      'unknown tag',
    ]);
    expect(parsed.difficulty).toBe(10);
    expect(parsed.eloAnchor).toBe(2800);
    expect(parsed.solutionStepCount).toBe(4);
    expect(parsed.computationalHeaviness).toBe('high');
    expect(eloAnchorFromDifficulty(5)).toBe(1450);
  });

  it('tags external records deterministically and merges model tags', async () => {
    const record = {
      contest: 'Example Contest',
      year: 2025,
      round: 'Round 1',
      sourceUrl: 'https://example.org/p1',
      statement: 'Find the remainder when 3^100 is divided by 7.',
      solution: 'Use the multiplicative order modulo 7.',
      answer: '4',
    };
    const heuristic = await tagExternalProblemRecord(record);
    expect(heuristic.techniqueTags).toEqual(
      expect.arrayContaining(['Modular Arithmetic', 'Order of an Element Modulo n'])
    );
    expect(heuristic.taggingSource).toBe('heuristic');
    expect(heuristic.difficulty).toBeGreaterThanOrEqual(1);
    expect(heuristic.eloAnchor).toBeGreaterThanOrEqual(800);
    expect(heuristic.solutionStepCount).toBeGreaterThanOrEqual(1);

    const callModel = vi.fn(async () => ({
      content: '{"techniqueTags":["Fermat\'s Little Theorem"],"difficulty":4,"abstractCore":"Reduce a power modulo a prime.","keyMechanism":"Use the order modulo 7.","solutionStepCount":2,"computationalHeaviness":"low"}',
    }));
    const modeled = await tagExternalProblemRecord(record, { useModel: true, callModel });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(modeled.techniqueTags).toEqual(
      expect.arrayContaining(["Fermat's Little Theorem", 'Modular Arithmetic'])
    );
    expect(modeled.eloAnchor).toBe(1325);
    expect(modeled.taggingSource).toBe('model');
    expect(modeled.keyMechanism).toBe('Use the order modulo 7.');
  });

  it('tags workspace problems without changing public topics or difficulty', async () => {
    const result = await tagTenantProblemRecord({
      latex: 'Find the remainder when 3^100 is divided by 7.',
      solution: 'Use the multiplicative order modulo 7.',
      topics: ['Number Theory'],
      difficulty: '5',
    });
    expect(result.hiddenTags).toEqual(
      expect.arrayContaining(['Modular Arithmetic', 'Order of an Element Modulo n'])
    );
    expect(result).not.toHaveProperty('topics');
    expect(result).not.toHaveProperty('difficulty');
  });
});

describe('hidden tags stay internal to Scout', () => {
  it('strips hiddenTags from the public problem serializer', () => {
    const safe = serializeProblem({
      id: 'p1',
      latex: 'Find x.',
      hiddenTags: ["Vieta's Formulas"],
      topics: ['Algebra'],
    });
    expect(safe).not.toHaveProperty('hiddenTags');
    expect(safe.topics).toEqual(['Algebra']);
  });

  it('adds the hiddenTags column and GIN index to schema and deployment SQL', () => {
    const schema = read('prisma/schema.prisma');
    expect(schema).toMatch(/hiddenTags\s+String\[\]\s+@default\(\[\]\)/);
    const migration = read('prisma/migrations/20261217010000_problem_hidden_tags/migration.sql');
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS "hiddenTags" TEXT\[\]/i);
    expect(migration).toMatch(/USING GIN \("hiddenTags"\)/i);
    const setup = read('src/scripts/db-setup.js');
    expect(setup).toContain("20261217010000_problem_hidden_tags");
  });

  it('returns hiddenTags to Scout search and get_problem and matches queries against them', async () => {
    const row = {
      id: 'p1',
      organizationId: 'org-a',
      displayId: 'AL-0001',
      latex: 'Find the sum of the roots of x^2 - 5x + 6.',
      topics: ['Algebra'],
      hiddenTags: ["Vieta's Formulas"],
      stage: 'Ready',
      difficulty: '5',
      eloRating: 1500,
      archiveStatus: 'Active',
      authorId: 'u1',
      examProblemAssignments: [],
    };
    const db = {
      problem: {
        findMany: vi.fn(async () => [row]),
        findFirst: vi.fn(async () => row),
        count: vi.fn(async () => 1),
      },
    };
    const found = await searchWorkspaceProblems(db, {
      organizationId: 'org-a',
      query: 'Vieta',
      limit: 5,
    });
    expect(found.count).toBe(1);
    expect(found.rows[0].hiddenTags).toEqual(["Vieta's Formulas"]);

    const detail = await runScoutTool(db, {
      organizationId: 'org-a',
      name: 'get_problem',
      args: { reference: 'AL-0001' },
    });
    expect(detail.payload.hiddenTags).toEqual(["Vieta's Formulas"]);

    const similar = await findSimilarProblems(db, {
      organizationId: 'org-a',
      query: 'Vieta',
      limit: 5,
    });
    expect(similar.matches[0].hiddenTags).toEqual(["Vieta's Formulas"]);
  });

  it('scopes hiddenTags into page context and drops client-supplied hiddenTags', async () => {
    const row = {
      id: 'p1',
      organizationId: 'org-a',
      displayId: 'AL-0001',
      latex: 'Find the sum of the roots of x^2 - 5x + 6.',
      topics: ['Algebra'],
      hiddenTags: ["Vieta's Formulas"],
      stage: 'Ready',
      difficulty: '5',
      eloRating: 1500,
      authorId: 'u1',
      examProblemAssignments: [],
    };
    const db = {
      problem: {
        findFirst: vi.fn(async () => row),
        findMany: vi.fn(async () => [row]),
      },
    };
    const scoped = await scopeScoutContext(db, {
      organizationId: 'org-a',
      context: { page: '/problem/p1', problemId: 'p1', hiddenTags: ['Fake Tag'] },
    });
    expect(scoped.problem.hiddenTags).toEqual(["Vieta's Formulas"]);
    expect(scoped.hiddenTags).toBeUndefined();

    const unverified = await scopeScoutContext(db, {
      organizationId: 'org-a',
      context: {
        page: '/scout',
        problem: { id: '', latex: 'Fake statement', hiddenTags: ['Fake Tag'] },
      },
    });
    expect(unverified.problem).toBeUndefined();
    expect(unverified.problemId).toBeUndefined();
  });

  it('serializes archive and unarchive responses so hiddenTags never leak', () => {
    const route = read('src/routes/problem.js');
    expect(route).toContain("res.json({ message: 'Item archived', problem: serializeProblem(problem) })");
    expect(route).toContain("res.json({ message: 'Item restored', problem: serializeProblem(problem) })");
  });

  it('exposes inferred hiddenTags in demo search and get_problem', async () => {
    const state = {
      organization: { current: { id: 'demo-workspace' } },
      problems: {
        current: [
          {
            id: 'I-0002',
            displayId: 'BO-0001',
            organizationId: 'demo-workspace',
            authorId: 'demo-user',
            latex: 'A right triangle has legs of length 9 and 12. Find the hypotenuse.',
            solution: 'By the Pythagorean theorem, the hypotenuse is 15.',
            answer: '15',
            topics: ['Geometry'],
            difficulty: '4',
            stage: 'Active',
            eloRating: 1500,
            archiveStatus: 'Active',
          },
        ],
      },
      archived: { current: [] },
    };
    const search = await runDemoScoutTool({
      state,
      name: 'search_problems',
      args: { query: 'Pythagorean' },
    });
    expect(search.payload.count).toBe(1);
    expect(search.payload.rows[0].hiddenTags).toContain('Pythagorean Theorem and Converse');

    const detail = await runDemoScoutTool({
      state,
      name: 'get_problem',
      args: { reference: 'BO-0001' },
    });
    expect(detail.payload.hiddenTags).toContain('Pythagorean Theorem and Converse');
  });
});
