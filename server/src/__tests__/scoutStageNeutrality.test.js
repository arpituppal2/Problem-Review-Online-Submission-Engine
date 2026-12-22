import { describe, expect, it, vi } from 'vitest';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import { buildExamSuggestPrompt, buildScoutChatMessages, searchExamCandidateProblems } from '../lib/scoutSkills.js';
import { runScoutTool } from '../lib/scoutTools.js';

const stageRows = [
  {
    id: 'p-idea',
    organizationId: 'org-a',
    displayId: 'CP-0001',
    latex: 'Choose 6 people from 8 married couples with no spouses together.',
    topics: ['Combinatorics'],
    stage: 'Idea',
    difficulty: '5',
    eloRating: 1837,
    archiveStatus: 'Active',
    examProblemAssignments: [],
  },
  {
    id: 'p-draft',
    organizationId: 'org-a',
    displayId: 'CP-0002',
    latex: 'Distribute 10 identical candies among 4 children, at most 3 each.',
    topics: ['Combinatorics'],
    stage: 'Draft',
    difficulty: '6',
    eloRating: 1954,
    archiveStatus: 'Active',
    examProblemAssignments: [],
  },
  {
    id: 'p-review',
    organizationId: 'org-a',
    displayId: 'CP-0003',
    latex: 'Choose 3 elements from {1, ..., 12} with sum divisible by 3.',
    topics: ['Combinatorics'],
    stage: 'Needs Review',
    difficulty: '5',
    eloRating: 1845,
    archiveStatus: 'Active',
    examProblemAssignments: [],
  },
  {
    id: 'p-endorsed',
    organizationId: 'org-a',
    displayId: 'CP-0004',
    latex: 'Count permutations of five letters with no adjacent equal letters.',
    topics: ['Combinatorics'],
    stage: 'Endorsed',
    difficulty: '7',
    eloRating: 2050,
    archiveStatus: 'Active',
    examProblemAssignments: [],
  },
];

const stageDb = {
  problem: {
    findMany: vi.fn(async () => stageRows),
  },
  feedback: { findMany: vi.fn(async () => []) },
};

describe('Scout stage neutrality', () => {
  it('returns Idea, Draft, Needs Review and Endorsed problems in a default search', async () => {
    const result = await runScoutTool(stageDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', limit: 8 },
    });
    expect(result.payload.rows.map((row) => row.code)).toEqual([
      'CP-0001',
      'CP-0002',
      'CP-0003',
      'CP-0004',
    ]);
    expect(result.payload.rows.map((row) => row.stage)).toEqual([
      'Idea',
      'Draft',
      'Needs Review',
      'Endorsed',
    ]);
  });

  it('still applies a stage filter when the caller explicitly asks for one', async () => {
    const result = await runScoutTool(stageDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { topic: 'Combinatorics', stage: 'Needs Review', limit: 8 },
    });
    expect(result.payload.rows.map((row) => row.code)).toEqual(['CP-0003']);
  });

  it('treats free-text query words as keywords, not hidden stage filters', async () => {
    const result = await runScoutTool(stageDb, {
      organizationId: 'org-a',
      name: 'search_problems',
      args: { query: 'Combinatorics review', limit: 8 },
    });
    // All four stages stay eligible; relevance puts the Permutations and Combinations hidden tag first.
    expect(result.payload.rows.map((row) => row.code)).toEqual([
      'CP-0004',
      'CP-0001',
      'CP-0002',
      'CP-0003',
    ]);
  });

  it('returns mixed-stage exam candidates unless a stage is explicitly requested', async () => {
    const candidateDb = {
      problem: {
        findMany: vi.fn(async ({ where } = {}) =>
          where?.stage ? stageRows.filter((row) => row.stage === where.stage) : stageRows
        ),
      },
      examProblem: { findMany: vi.fn(async () => []) },
    };
    const all = await searchExamCandidateProblems(candidateDb, {
      organizationId: 'org-a',
      examId: 'exam-a',
      serialize: (problem) => problem,
    });
    expect(all.map((problem) => problem.id).sort()).toEqual([
      'p-draft',
      'p-endorsed',
      'p-idea',
      'p-review',
    ]);
    const idea = await searchExamCandidateProblems(candidateDb, {
      organizationId: 'org-a',
      examId: 'exam-a',
      stage: 'Idea',
      serialize: (problem) => problem,
    });
    expect(idea.map((problem) => problem.id)).toEqual(['p-idea']);
  });

  it('tells Scout that stage is workflow state, not quality', () => {
    const messages = buildScoutChatMessages({ message: 'Recommend 5 Combinatorics problems.' });
    const system = messages[0].content;
    expect(system).toContain('Stage is workflow state, not a quality score');
    expect(system).toContain('Idea, Draft and Needs Review problems are not obsolete');
    expect(system).toContain('never skip, exclude or down-rank a problem because of its stage');
    expect(system).toContain('call get_problem to read the full statement before you put a problem in a recommendation');
  });

  it('describes search_problems and get_problem as stage-neutral', () => {
    const search = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'search_problems');
    const stageParam = search.function.parameters.properties.stage;
    expect(search.function.description).toContain('stage is workflow state, not quality');
    expect(stageParam.description).toContain('Pass only when the member explicitly asks for that stage');
    expect(stageParam.description).toContain('omit it for recommendations and exam shortlists');

    const getProblem = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'get_problem');
    expect(getProblem.function.description).toContain('Read the statement before judging exam fit');
  });

  it('includes stage in exam suggestion candidates without treating it as quality', () => {
    const messages = buildExamSuggestPrompt({
      message: 'Suggest a problem for slot 2',
      context: { exam: { examId: 'exam-a', slot: 2 } },
      placed: [],
      candidates: [
        {
          problemId: 'p-idea',
          code: 'CP-0001',
          topic: 'Combinatorics',
          stage: 'Idea',
          difficulty: 5,
          eloRating: 1837,
          firstLine: 'Choose 6 people from 8 married couples.',
        },
      ],
    });
    expect(messages[0].content).toContain('never dropped or down-ranked for stage alone');
    expect(messages.at(-1).content).toContain('CP-0001 | Combinatorics | Idea | 5 | 1837');
  });
});
