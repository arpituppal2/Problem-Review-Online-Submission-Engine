// The demo bank is the shop window: a reader who opens Inventory should see
// round-level problems, not warm-ups, and a spread of stages rather than a
// wall of drafts. This pins the owner's bar on the seed itself.
import { describe, expect, it } from 'vitest';
import { DEMO_PROBLEMS, DEMO_ARCHIVED, DEMO_EXAMS, demoEloForDifficulty } from '../lib/demoData.js';

const STAGE_LABELS = ['Idea', 'In review', 'Needs Review', 'Resolved', 'Endorsed', 'Published'];
const TOPICS = ['Algebra', 'Combinatorics', 'Geometry', 'Number Theory', 'Logic'];
const DIFFICULTY_OPTIONS = ['Multi-part Proof', 'Proof', 'Exact Expression', 'Numerical Response', 'Puzzle / rule-sheet', 'Rubric-scored'];

const plain = (text) => String(text || '').replace(/\s+/g, ' ').trim();

// Compare the prose skeleton of two prompts, ignoring their numbers and
// connectors. The bank once carried the same inclusion–exclusion question
// twice with only the upper bound changed.
const promptWords = (text) =>
  new Set(
    plain(text)
      .toLowerCase()
      .replace(/\$[^$]*\$/g, ' math ')
      .replace(/\\[a-z]+/g, ' ')
      .replace(/[^a-z]+/g, ' ')
      .split(/\s+/)
      .filter(
        (word) =>
          word &&
          !['how', 'many', 'positive', 'integers', 'the', 'of', 'are', 'is', 'and', 'or', 'find', 'what'].includes(word)
      )
  );

describe('demo bank quality', () => {
  it('serves every active problem inside the round-level band', () => {
    expect(DEMO_PROBLEMS).toHaveLength(38);
    for (const problem of DEMO_PROBLEMS) {
      // Round-level is difficulty 5–8. Seeded ratings stay calibrated to that
      // band, but they are measured-looking values rather than clones of the
      // difficulty baseline (every 6/10 used to read exactly 1,911).
      const difficulty = Number(problem.difficulty);
      const baseline = demoEloForDifficulty(difficulty);
      expect(difficulty, `${problem.id} difficulty`).toBeGreaterThanOrEqual(5);
      expect(difficulty, `${problem.id} difficulty`).toBeLessThanOrEqual(8);
      expect(Number.isFinite(problem.eloRating), `${problem.id} rating`).toBe(true);
      expect(
        Math.abs(problem.eloRating - baseline),
        `${problem.id} rating ${problem.eloRating} vs difficulty baseline ${baseline}`
      ).toBeLessThanOrEqual(150);
    }
  });

  it('gives every active problem a distinct Elo rating', () => {
    const ratings = DEMO_PROBLEMS.map((problem) => problem.eloRating);
    expect(new Set(ratings).size, `duplicate ratings: ${ratings.join(', ')}`).toBe(ratings.length);
    expect(Math.max(...ratings) - Math.min(...ratings)).toBeGreaterThan(600);
  });

  it('varies stage instead of serving a shelf of drafts', () => {
    const stages = new Set(DEMO_PROBLEMS.map((problem) => problem.stage));
    for (const stage of STAGE_LABELS) expect(stages, `missing stage ${stage}`).toContain(stage);
    const drafts = DEMO_PROBLEMS.filter((problem) => problem.stage === 'Idea').length;
    expect(drafts).toBeLessThanOrEqual(5);
  });

  it('covers the topic surface with distinct statements and real keys', () => {
    const topics = new Set(DEMO_PROBLEMS.flatMap((problem) => problem.topics || []));
    for (const topic of TOPICS) expect(topics, `missing topic ${topic}`).toContain(topic);
    const statements = new Set(DEMO_PROBLEMS.map((problem) => plain(problem.latex)));
    expect(statements.size).toBe(DEMO_PROBLEMS.length);
    for (const problem of DEMO_PROBLEMS) {
      expect(plain(problem.answer), `${problem.id} answer`).not.toBe('');
      expect(plain(problem.solution).length, `${problem.id} solution`).toBeGreaterThan(40);
      expect(DIFFICULTY_OPTIONS, `${problem.id} exam type`).toContain(problem.examType);
    }
  });

  it('does not repeat a prompt with only its numbers or connectors changed', () => {
    const rows = DEMO_PROBLEMS.map((problem) => ({ id: problem.displayId, words: promptWords(problem.latex) }));
    for (let left = 0; left < rows.length; left += 1) {
      for (let right = left + 1; right < rows.length; right += 1) {
        const a = rows[left];
        const b = rows[right];
        const shared = [...a.words].filter((word) => b.words.has(word)).length;
        const union = new Set([...a.words, ...b.words]).size;
        const similarity = union ? shared / union : 0;
        expect(similarity, `${a.id} and ${b.id} repeat the same prompt`).toBeLessThan(0.8);
      }
    }
  });

  it('gives every active, archived and exam-pinned problem a complete key', () => {
    const rows = [
      ...DEMO_PROBLEMS.map((problem) => ({ problem, source: 'active' })),
      ...DEMO_ARCHIVED.map((problem) => ({ problem, source: 'archived' })),
      ...DEMO_EXAMS.flatMap((exam) =>
        (exam.problems || []).map((problem) => ({ problem, source: exam.id || 'exam' }))
      ),
    ];
    for (const { problem, source } of rows) {
      expect(plain(problem.answer), `${source} ${problem.id} answer`).not.toBe('');
      expect(plain(problem.solution), `${source} ${problem.id} solution`).not.toBe('');
    }
  });

  it('never reuses a retired id for a new problem', () => {
    const activeIds = new Set(DEMO_PROBLEMS.map((problem) => problem.id));
    expect(activeIds.has('I-0024')).toBe(true);
    expect(activeIds.has('I-0025')).toBe(true);
    expect(DEMO_ARCHIVED).toHaveLength(12);
    for (const problem of DEMO_ARCHIVED) {
      expect(activeIds.has(problem.id), `${problem.id} reused by the active bank`).toBe(false);
    }
    const archivedIds = DEMO_ARCHIVED.map((problem) => problem.id);
    expect(archivedIds).toEqual(expect.arrayContaining(['I-0022', 'I-0023']));
  });

  it('keeps a spread of topics rather than one theme', () => {
    const counts = {};
    for (const problem of DEMO_PROBLEMS) {
      for (const topic of problem.topics || []) counts[topic] = (counts[topic] || 0) + 1;
    }
    const populated = Object.values(counts).filter((count) => count >= 3);
    expect(populated.length).toBeGreaterThanOrEqual(4);
  });
});
