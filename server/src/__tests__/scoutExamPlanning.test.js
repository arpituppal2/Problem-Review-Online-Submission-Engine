import { describe, expect, it, vi } from 'vitest';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { buildScoutChatMessages } from '../lib/scoutSkills.js';
import { buildWorkspaceSnapshot, examBrief, runScoutTool, scoutDifficultyOf } from '../lib/scoutTools.js';
import { runDemoScoutTool } from '../lib/demoScout.js';
import { runScoutAgentLoop } from '../lib/scoutAgent.js';

const planningRows = [
  { id: 'p-1', organizationId: 'org-a', displayId: 'CP-0001', latex: 'Problem one.', topics: ['Combinatorics'], stage: 'Ready', difficulty: '4', eloRating: 1150, archiveStatus: 'Active', examProblemAssignments: [] },
  { id: 'p-2', organizationId: 'org-a', displayId: 'CP-0002', latex: 'Problem two.', topics: ['Combinatorics'], stage: 'Draft', difficulty: 5, eloRating: 1500, archiveStatus: 'Active', examProblemAssignments: [] },
  { id: 'p-3', organizationId: 'org-a', displayId: 'CP-0003', latex: 'Problem three.', topics: ['Combinatorics'], stage: 'Needs a fix', difficulty: 5, eloRating: 1850, archiveStatus: 'Active', examProblemAssignments: [] },
  { id: 'p-4', organizationId: 'org-a', displayId: 'CP-0004', latex: 'Problem four.', topics: ['Combinatorics'], stage: 'Endorsed', difficulty: 6, eloRating: 2050, archiveStatus: 'Active', examProblemAssignments: [] },
  { id: 'p-5', organizationId: 'org-a', displayId: 'CP-0005', latex: 'Problem five.', topics: ['Combinatorics'], stage: 'Ready', difficulty: 7, eloRating: 2450, archiveStatus: 'Active', examProblemAssignments: [] },
];

const planningDb = {
  problem: {
    findMany: vi.fn(async (args = {}) => {
      const rows = [...planningRows].sort((a, b) => String(a.displayId).localeCompare(String(b.displayId)));
      const skip = Number(args.skip) || 0;
      const take = Number(args.take);
      return Number.isFinite(take) ? rows.slice(skip, skip + take) : rows.slice(skip);
    }),
    count: vi.fn(async () => planningRows.length),
  },
  feedback: { findMany: vi.fn(async () => []) },
};

const demoState = {
  problems: { current: planningRows.map((row) => ({ ...row, id: row.id.replace('p-', 'demo-') })) },
  archived: { current: [] },
  exams: { current: [] },
  users: { current: [] },
  leaderboard: [],
  notifications: { current: [] },
  organization: { current: { name: 'Demo Review Workspace' } },
};

describe('Scout exam planning', () => {
  it('teaches a concrete, data-first exam-building process without stage gating', () => {
    const system = buildScoutChatMessages({ message: 'Build the individual and Guts papers from these stats.' })[0].content;
    expect(system).toContain('Exam planning process');
    expect(system).toContain('answer directly from their numbers without running searches first');
    expect(system).toContain('Run at most 2–3 targeted searches plus one page turn');
    expect(system).toContain('do not reply with only a generic process or questions they already answered');
    expect(system).toContain('never prioritize Ready or Endorsed for a locked paper');
    expect(system).toContain('locked status does not change eligibility');
    expect(system).toContain('including adding different topic counts');
    expect(system).toContain('Draft or Needs a fix must be avoided');
    expect(system).toContain('separate views of the same problems, not disjoint pools');
    expect(system).toContain('workspace_overview counts active work only and leaves out archived or Published rows');
    expect(system).toContain('Reserve sparse bands');
    expect(system).toContain('propose a difficulty ramp per paper');
    expect(system).toContain('do not page through every match');
    expect(system).toContain('4–6 checked problems beat 10 metadata-only rows');
    expect(system).toContain('if overview says truncated treat its counts as lower bounds');
    expect(system).toContain('Competition context');
    expect(system).toContain('Harvard–MIT Mathematics Tournament');
    expect(system).toContain('Los Angeles Math Tournament');
    expect(system).toContain('Never invent a competition');
  });

  it('tells Scout to judge difficulty from statements and read the whole inventory in bulk', () => {
    const system = buildScoutChatMessages({ message: 'What is the hardest problem in the inventory?' })[0].content;
    expect(system).toContain('get_problems');
    expect(system).toContain('Do not use Elo or the difficulty field to decide which problem is hardest');
    expect(system).toContain('read every active problem with get_problems');
    expect(system).toContain('Do not refuse');
    expect(system).toContain('This rule overrides the exam-planning and recommendation search limits');
    expect(system).toContain('Archive access');
    expect(system).toContain('scope "archived"');
    expect(system).toContain('stage "Archived"');
    expect(system).toContain('entire inventory, whole inventory, all problems or everything');
    expect(system).toContain('scope "all"');
  });

  it('exposes get_problems and reads active problems in pages with full statements', async () => {
    const tool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'get_problems');
    expect(tool.function.description).toContain('Read many problems');
    expect(tool.function.parameters.properties).toHaveProperty('references');
    expect(tool.function.parameters.properties).toHaveProperty('offset');
    expect(tool.function.parameters.properties).toHaveProperty('limit');
    expect(tool.function.parameters.properties).toHaveProperty('scope');
    expect(tool.function.parameters.properties.scope.enum).toEqual(['active', 'archived', 'all']);
    expect(tool.function.description).toContain('scope "archived"');
    expect(tool.function.parameters.properties.references.maxItems).toBe(20);

    const first = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'get_problems',
      args: { offset: 0, limit: 2 },
    });
    expect(first.payload.count).toBe(5);
    expect(first.payload.hasMore).toBe(true);
    expect(first.payload.nextOffset).toBe(2);
    expect(first.payload.problems.map((row) => row.code)).toEqual(['CP-0001', 'CP-0002']);
    expect(first.payload.problems[0].statement).toBe('Problem one.');
    expect(first.payload.problems[0]).not.toHaveProperty('elo');
    expect(first.payload.problems[0]).not.toHaveProperty('difficulty');

    const last = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'get_problems',
      args: { offset: 4, limit: 2 },
    });
    expect(last.payload.problems.map((row) => row.code)).toEqual(['CP-0005']);
    expect(last.payload.hasMore).toBe(false);
    expect(last.payload.nextOffset).toBeNull();
  });

  it('pages through a 50-problem inventory in batches of 20', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({
      id: `p-${index + 1}`,
      organizationId: 'org-a',
      displayId: `CP-${String(index + 1).padStart(4, '0')}`,
      latex: `Problem ${index + 1}.`,
      topics: ['Combinatorics'],
      stage: 'Ready',
      difficulty: '5',
      eloRating: 1500,
      archiveStatus: 'Active',
      examProblemAssignments: [],
    }));
    const db = {
      problem: {
        findMany: vi.fn(async (args = {}) => {
          const skip = Number(args.skip) || 0;
          const take = Number(args.take);
          return Number.isFinite(take) ? rows.slice(skip, skip + take) : rows.slice(skip);
        }),
        count: vi.fn(async () => rows.length),
      },
    };
    const first = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { offset: 0, limit: 20 } });
    expect(first.payload.count).toBe(50);
    expect(first.payload.problems).toHaveLength(20);
    expect(first.payload.hasMore).toBe(true);
    expect(first.payload.nextOffset).toBe(20);

    const second = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { offset: 20, limit: 20 } });
    expect(second.payload.problems).toHaveLength(20);
    expect(second.payload.problems[0].code).toBe('CP-0021');
    expect(second.payload.nextOffset).toBe(40);

    const third = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { offset: 40, limit: 20 } });
    expect(third.payload.problems).toHaveLength(10);
    expect(third.payload.problems.at(-1).code).toBe('CP-0050');
    expect(third.payload.hasMore).toBe(false);
    expect(third.payload.nextOffset).toBeNull();
  });

  it('pages archived problems in bulk with archive reasons', async () => {
    const rows = [
      { ...planningRows[0], id: 'p-active-1', displayId: 'CP-0001' },
      { ...planningRows[1], id: 'p-arch-1', displayId: 'CP-0101', stage: 'Archived', archiveStatus: 'Retired', archiveReason: 'Replaced by a clearer item.', examProblemAssignments: [] },
      { ...planningRows[2], id: 'p-arch-2', displayId: 'CP-0102', stage: 'Ready', archiveStatus: 'Published', archiveReason: 'Used on a past contest.', examProblemAssignments: [] },
    ];
    const archivedRow = (row) => row.archiveStatus !== 'Active' || ['Archived', 'Published', 'Hall of Fame'].includes(row.stage);
    const scopedRows = (where = {}) => {
      const clauses = Array.isArray(where.AND) ? where.AND : [where];
      const archiveClause = clauses.find((clause) =>
        Array.isArray(clause.OR) && clause.OR.some((entry) => entry.archiveStatus?.not === 'Active')
      );
      const activeClause = clauses.find((clause) =>
        clause.archiveStatus === 'Active' && Array.isArray(clause.stage?.notIn)
      );
      if (archiveClause) return rows.filter(archivedRow);
      if (activeClause) return rows.filter((row) => !archivedRow(row));
      return rows;
    };
    const db = {
      problem: {
        findMany: vi.fn(async (args = {}) => {
          const list = scopedRows(args.where);
          const skip = Number(args.skip) || 0;
          const take = Number(args.take) || list.length;
          return list.slice(skip, skip + take);
        }),
        count: vi.fn(async (args = {}) => scopedRows(args.where).length),
      },
    };

    const archived = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { scope: 'archived', limit: 1 } });
    expect(archived.payload.scope).toBe('archived');
    expect(archived.payload.count).toBe(2);
    expect(archived.payload.problems).toHaveLength(1);
    expect(archived.payload.problems[0]).toMatchObject({
      code: 'CP-0101',
      archived: true,
      archiveReason: 'Replaced by a clearer item.',
    });
    expect(archived.payload.hasMore).toBe(true);
    expect(archived.payload.nextOffset).toBe(1);

    const second = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { scope: 'archived', offset: 1, limit: 1 } });
    expect(second.payload.problems.map((row) => row.code)).toEqual(['CP-0102']);
    expect(second.payload.problems[0].archiveReason).toBe('Used on a past contest.');
    expect(second.payload.hasMore).toBe(false);

    const all = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { scope: 'all', limit: 20 } });
    expect(all.payload.count).toBe(3);
    expect(all.payload.problems.map((row) => row.code)).toEqual(['CP-0001', 'CP-0101', 'CP-0102']);

    const active = await runScoutTool(db, { organizationId: 'org-a', name: 'get_problems', args: { limit: 20 } });
    expect(active.payload.count).toBe(1);
    expect(active.payload.problems.map((row) => row.code)).toEqual(['CP-0001']);
    expect(active.payload.problems[0]).not.toHaveProperty('archived');
  });

  it('reads specific problem codes in bulk in demo mode', async () => {
    const result = await runDemoScoutTool({
      state: demoState,
      name: 'get_problems',
      args: { references: ['CP-0002', 'CP-0005', 'ZZ-9999'] },
    });
    expect(result.payload.count).toBe(2);
    expect(result.payload.problems.map((row) => row.code || row.reference)).toEqual(['CP-0002', 'CP-0005', 'ZZ-9999']);
    expect(result.payload.problems.map((row) => row.found)).toEqual([true, true, false]);
    expect(result.payload.problems[0].statement).toBe('Problem two.');
  });

  it('exposes difficulty filters, difficulty metadata and paging in search_problems', async () => {
    const search = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'search_problems');
    expect(search.function.parameters.properties).toHaveProperty('difficulty_min');
    expect(search.function.parameters.properties).toHaveProperty('difficulty_max');
    expect(search.function.parameters.properties).toHaveProperty('offset');
    expect(search.function.description).toContain('difficulty (1-10)');
    const overview = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'workspace_overview');
    expect(overview.function.description).toContain('difficulty (1-10) and Elo band');

    const first = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 5, difficulty_max: 6, limit: 2 },
    });
    expect(first.payload.count).toBe(3);
    expect(first.payload.offset).toBe(0);
    expect(first.payload.rows.map((row) => row.code)).toEqual(['CP-0002', 'CP-0003']);
    expect(first.payload.rows.map((row) => row.difficulty)).toEqual([5, 5]);
    expect(first.payload.rows.map((row) => row.stage)).toEqual(['Draft', 'Needs a fix']);

    const second = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 5, difficulty_max: 6, offset: 2, limit: 2 },
    });
    expect(second.payload.rows.map((row) => row.code)).toEqual(['CP-0004']);
    expect(second.payload.rows[0].difficulty).toBe(6);
    expect(second.payload.rows[0].stage).toBe('Endorsed');
  });

  it('reports live and demo difficulty and Elo histograms in workspace_overview', async () => {
    const live = await buildWorkspaceSnapshot(planningDb, { organizationId: 'org-a' });
    expect(live.byDifficulty['4/10']).toBe(1);
    expect(live.byDifficulty['5/10']).toBe(2);
    expect(live.byDifficulty['6/10']).toBe(1);
    expect(live.byDifficulty['7/10']).toBe(1);
    expect(live.byDifficulty['8/10']).toBe(0);
    expect(live.byElo['Under 1200']).toBe(1);
    expect(live.byElo['1400–1599']).toBe(1);
    expect(live.byElo['1800–1999']).toBe(1);
    expect(live.byElo['2000–2199']).toBe(1);
    expect(live.byElo['2400 and up']).toBe(1);
    expect(live.problems.find((row) => row.code === 'CP-0002').difficulty).toBe(5);

    const demo = await runDemoScoutTool({ state: demoState, name: 'workspace_overview' });
    expect(demo.payload.byDifficulty['5/10']).toBe(2);
    expect(demo.payload.byElo['2400 and up']).toBe(1);
    expect(demo.payload.problems.find((row) => row.code === 'CP-0002').difficulty).toBe(5);
  });

  it('handles inverted ranges, odd offsets, unrated rows and legacy quality difficulty', async () => {
    const inverted = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 7, difficulty_max: 4, limit: 8 },
    });
    expect(inverted.payload.count).toBe(0);
    expect(inverted.payload.rows).toEqual([]);

    const negative = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', offset: -3, limit: 1 },
    });
    expect(negative.payload.offset).toBe(0);
    expect(negative.payload.rows.map((row) => row.code)).toEqual(['CP-0001']);

    const fractional = await runScoutTool(planningDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', offset: 1.9, limit: 1 },
    });
    expect(fractional.payload.offset).toBe(1);
    expect(fractional.payload.rows.map((row) => row.code)).toEqual(['CP-0002']);

    const unratedDb = {
      problem: {
        findMany: vi.fn(async () => [
          { ...planningRows[0], id: 'p-unrated', displayId: 'CP-0006', difficulty: null, quality: null },
          { ...planningRows[1], id: 'p-quality', displayId: 'CP-0007', difficulty: undefined, quality: '5' },
        ]),
      },
      feedback: { findMany: vi.fn(async () => []) },
    };
    const filtered = await runScoutTool(unratedDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 1, difficulty_max: 10, limit: 8 },
    });
    expect(filtered.payload.rows.map((row) => row.code)).toEqual(['CP-0007']);
    expect(filtered.payload.rows[0].difficulty).toBe(5);
    expect(scoutDifficultyOf({ difficulty: null, quality: '5' })).toBe(5);
    expect(scoutDifficultyOf({ difficulty: '9', quality: '5' })).toBe(9);
  });

  it('asks for a complete answer when the tool-step cap is reached mid-search', async () => {
    const toolCall = {
      id: 'c1',
      type: 'function',
      function: { name: 'search_problems', arguments: JSON.stringify({ topic: 'Algebra' }) },
    };
    const call = vi.fn()
      .mockResolvedValueOnce({ content: 'Checking Algebra.', toolCalls: [toolCall] })
      .mockResolvedValueOnce('Here is the partial plan and what I could not check.');
    const run = await runScoutAgentLoop({
      messages: [{ role: 'user', content: 'Plan the exam.' }],
      maxSteps: 1,
      call,
      execute: vi.fn(async () => ({ payload: { count: 0, rows: [] } })),
    });
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1][0].at(-1)).toMatchObject({
      role: 'user',
      content: expect.stringContaining('Tool-step limit reached'),
    });
    expect(run.reply).toBe('Here is the partial plan and what I could not check.');
  });

  it('supports difficulty filters and paging in demo search', async () => {
    const first = await runDemoScoutTool({
      state: demoState,
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 5, difficulty_max: 6, offset: 0, limit: 2 },
    });
    expect(first.payload.count).toBe(3);
    expect(first.payload.offset).toBe(0);
    expect(first.payload.rows.map((row) => row.code)).toEqual(['CP-0002', 'CP-0003']);
    expect(first.payload.rows.map((row) => row.difficulty)).toEqual([5, 5]);
    expect(first.payload.rows.map((row) => row.stage)).toEqual(['Draft', 'Needs a fix']);

    const second = await runDemoScoutTool({
      state: demoState,
      name: 'search_problems',
      args: { topic: 'Combinatorics', difficulty_min: 5, difficulty_max: 6, offset: 2, limit: 2 },
    });
    expect(second.payload.rows.map((row) => row.code)).toEqual(['CP-0004']);
    expect(second.payload.rows[0].difficulty).toBe(6);
  });

  it('reads live exams through a schema-faithful select and counts section slots', async () => {
    const examFields = new Set([
      'id', 'name', 'nameCiphertext', 'competition', 'competitionCiphertext', 'roundType', 'roundName', 'lifecycle', 'sections',
      'questionsPerSet', 'numSets', 'testsolveStatus', 'isLocked', 'timeLimit', 'examProblemAssignments',
    ]);
    const examRow = {
      id: 'exam-org1',
      name: 'ORG1 Mock Review Exam',
      competition: 'ORG1',
      roundType: null,
      roundName: null,
      lifecycle: 'Draft',
      sections: [{ name: 'Round 1', slotCount: 2 }],
      questionsPerSet: 10,
      numSets: 1,
      testsolveStatus: 'none',
      isLocked: false,
      timeLimit: null,
      examProblemAssignments: [],
    };
    const examDb = {
      exam: {
        findMany: vi.fn(async ({ select }) => {
          for (const key of Object.keys(select)) {
            if (!examFields.has(key)) throw new Error(`Unknown field ${key}`);
          }
          return [examRow];
        }),
      },
      problem: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
      feedback: { findMany: vi.fn(async () => []) },
      user: { findMany: vi.fn(async () => []) },
      notification: { findMany: vi.fn(async () => []) },
    };

    const brief = await examBrief(examDb, { organizationId: 'org-a', reference: 'ORG1 Mock Review Exam' });
    expect(brief).toMatchObject({
      found: true, name: 'ORG1 Mock Review Exam', status: 'Draft', expected: 2, slotted: 0, emptySlots: 2,
    });

    const overview = await runScoutTool(examDb, {
      organizationId: 'org-a', name: 'workspace_overview', args: {}, allowExams: true,
    });
    expect(overview.payload.exams).toEqual([
      expect.objectContaining({ name: 'ORG1 Mock Review Exam', status: 'Draft', expected: 2, slotted: 0, emptySlots: 2 }),
    ]);

    const exam = await runScoutTool(examDb, {
      organizationId: 'org-a', name: 'get_exam', args: { reference: 'ORG1 Mock Review Exam' }, allowExams: true,
    });
    expect(exam.payload).toMatchObject({ found: true, expected: 2, slotted: 0, emptySlots: 2 });
  });
});
