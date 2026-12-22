import { describe, it, expect, vi } from 'vitest';
import { classifyScoutRequest, isReviewLockedContext, repairProblemCitationMarkers, stripInternalPolicyWording } from '../lib/scoutPolicy.js';
import {
  AGENT_GUIDANCE,
  COLLABORATION_GUIDANCE,
  COMPETITION_MATH_GUIDANCE,
  EDITOR_GUIDANCE,
  REVIEW_LOCK,
  allowsCollisionTool,
  buildScoutChatMessages,
  executeScout,
  isReviewLocked,
  shouldInjectArchiveGuidance,
  shouldInjectDifficultyGuidance,
  shouldInjectExamGuidance,
  shouldInjectExternalCorpusGuidance,
} from '../lib/scoutSkills.js';
import { SCOUT_AGENT_TOOLS } from '../lib/scoutAgent.js';
import {
  CONTEST_RUBRIC_GUIDANCE,
  PROBLEM_AUDIT_GUIDANCE_TEXT,
  isProblemAuditTurn,
  problemAuditGuidanceFor,
  shouldInjectContestRubric,
} from '../lib/scoutContestRubric.js';
import { externalProblemSources } from '../lib/externalCorpus.js';
import { runScoutTool } from '../lib/scoutTools.js';

const SCREENSHOT_MESSAGE =
  'I attached a screenshot of a problem from a different workspace. Please clean up the TeX, check my work, and audit the difficulty and tags.';
const SCREENSHOT_CONTEXT = {
  page: '/scout',
  attachments: [{ name: 'problem.png', dataUrl: 'data:image/png;base64,AAAA' }],
};

describe('CH-827 Scout prompt refactor', () => {
  it('keeps screenshot cleanup/work-check prompts free of collision and audit tool triggers', async () => {
    expect(classifyScoutRequest(SCREENSHOT_MESSAGE, SCREENSHOT_CONTEXT).blocked).toBe(false);
    expect(classifyScoutRequest(
      'Please read this screenshot from another workspace and clean up the TeX, check my work, and audit the difficulty and tags.',
      SCREENSHOT_CONTEXT
    ).blocked).toBe(false);
    expect(classifyScoutRequest(
      'Show me this screenshot from another workspace.',
      SCREENSHOT_CONTEXT
    ).blocked).toBe(false);
    expect(classifyScoutRequest(
      'Transcribe and check this attached image from another workspace.',
      SCREENSHOT_CONTEXT
    ).blocked).toBe(false);
    expect(classifyScoutRequest('Show me problems from another workspace', {}).blocked).toBe(true);
    expect(isReviewLocked(SCREENSHOT_CONTEXT)).toBe(false);

    const messages = buildScoutChatMessages({
      message: SCREENSHOT_MESSAGE,
      context: SCREENSHOT_CONTEXT,
    });
    const system = messages[0].content;
    expect(system).not.toContain('find_similar_problems');
    expect(system).not.toContain('score_problem_quality');
    expect(system).not.toContain('[Problem Audit skill]');
    expect(system).not.toContain('[Contest Formats & Quality Rubric]');
    expect(system).not.toContain('External problem corpus:');
    expect(system).not.toContain('Exam planning process');
    expect(system).not.toContain('Archive access');
    expect(system).not.toContain('When asked which problem is hardest');
    expect(system).toContain(COMPETITION_MATH_GUIDANCE);
    expect(system).toContain(COLLABORATION_GUIDANCE);
    expect(system).toContain('math verification yourself step by step');
    expect(system).toContain('transcribe');
    expect(system).toMatch(/do not ask the member to re-paste the LaTeX/i);

    const user = messages[1].content;
    expect(Array.isArray(user)).toBe(true);
    expect(user[0].text).toContain(SCREENSHOT_MESSAGE);
    expect(user.some((part) => part.type === 'image_url')).toBe(true);

    const callModel = vi.fn(async () => 'Here is the TeX cleanup and a line-by-line check of the math.');
    const result = await executeScout({
      organizationId: 'org-a',
      message: SCREENSHOT_MESSAGE,
      context: SCREENSHOT_CONTEXT,
      identity: { userId: 'u-1', role: 'author', workspace: 'Workspace A' },
      callModel,
    });
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.reply).toContain('line-by-line check');
    expect(result.timeline || []).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ toolName: 'find_similar_problems' })])
    );
    const routedSystem = callModel.mock.calls[0][0][0].content;
    expect(routedSystem).not.toContain('find_similar_problems');
    expect(routedSystem).not.toContain('score_problem_quality');

    const guardedModel = vi.fn()
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [{
          id: 'call_collision',
          type: 'function',
          function: { name: 'find_similar_problems', arguments: JSON.stringify({ query: 'Find x.' }) },
        }],
      })
      .mockResolvedValueOnce('Here is the line-by-line math check.');
    const guarded = await executeScout({
      organizationId: 'org-a',
      message: SCREENSHOT_MESSAGE,
      context: SCREENSHOT_CONTEXT,
      identity: { userId: 'u-1', role: 'author', workspace: 'Workspace A' },
      callModel: guardedModel,
    });
    expect(guardedModel).toHaveBeenCalledTimes(2);
    const toolResult = guardedModel.mock.calls[1][0].find((row) => row.role === 'tool')?.content || '';
    expect(toolResult).toContain('SIMILARITY_NOT_REQUESTED');
    expect(JSON.stringify(guarded.sources || [])).not.toContain('find_similar');

    const description = SCOUT_AGENT_TOOLS.find(
      (tool) => tool.function.name === 'find_similar_problems'
    ).function.description;
    expect(description).toMatch(/ONLY for explicit duplicate, similarity, originality, collision/i);
    expect(description).toMatch(/TeX cleanup/i);
    expect(description).toMatch(/checking or verifying/i);
    expect(description).toMatch(/difficulty or tag audits/i);
    expect(description).toMatch(/screenshot/i);
    expect(description).toContain('another workspace');
    expect(description).not.toContain('No close match found in the local archive');
  });

  it('answers own-problem verification and reasoning requests on /scout without refusing', async () => {
    for (const message of [
      "it's my own problem. why cant you verify the solution?",
      "can't you reason through it?",
    ]) {
      const context = { page: '/scout' };
      const classified = classifyScoutRequest(message, context);
      expect(classified.blocked, message).toBe(false);
      expect(classified.code, message).toBeNull();

      const callModel = vi.fn(async () => 'Yes — check each step: x = 3 works.');
      const result = await executeScout({
        organizationId: 'org-a',
        message,
        context,
        identity: { userId: 'u-1', role: 'author', workspace: 'Workspace A' },
        callModel,
      });
      expect(callModel, message).toHaveBeenCalledTimes(1);
      expect(result.refusal, message).toBeUndefined();
      expect(result.reply, message).toContain('check each step');
      const system = callModel.mock.calls[0][0][0].content;
      expect(system, message).toContain(COLLABORATION_GUIDANCE);
      expect(system, message).not.toContain(REVIEW_LOCK);
      expect(system, message).not.toContain('will not verify');
      expect(system, message).not.toContain('companion');
    }
    expect(AGENT_GUIDANCE).not.toMatch(/not a mathematical solver|companion only|cannot verify solutions/i);
    expect(AGENT_GUIDANCE).toMatch(/raw tool names/i);
    expect(AGENT_GUIDANCE).toMatch(/internal match codes/i);
    expect(AGENT_GUIDANCE).toMatch(/1-2-3 capability menu/i);
  });

  it('keeps REVIEW_LOCK on /review blocking hints, solving, verification and external search', async () => {
    const reviewContext = { page: '/review/p1', reviewActive: true };
    expect(isReviewLockedContext(reviewContext)).toBe(true);
    expect(classifyScoutRequest('Give me a hint', reviewContext).blocked).toBe(true);
    expect(classifyScoutRequest('Solve this problem for me', reviewContext).blocked).toBe(true);
    expect(classifyScoutRequest('Is my solution correct?', reviewContext).blocked).toBe(true);
    expect(classifyScoutRequest('Verify my proof', reviewContext).blocked).toBe(true);
    expect(classifyScoutRequest('Search the web for this problem', reviewContext).blocked).toBe(true);
    expect(classifyScoutRequest('Find similar problems in the archive', reviewContext).blocked).toBe(true);

    const messages = buildScoutChatMessages({ message: 'What should I do?', context: reviewContext });
    const system = messages[0].content;
    expect(system).toContain(REVIEW_LOCK);
    expect(system).not.toContain(COMPETITION_MATH_GUIDANCE);
    expect(system).not.toContain('[Competition mathematics protocol]');
    expect(system).not.toContain(COLLABORATION_GUIDANCE);
    expect(system).not.toContain('[Problem Audit skill]');
    expect(system).not.toContain('[Contest Formats & Quality Rubric]');
    expect(system).not.toContain('External problem corpus:');
    expect(system).not.toContain('Exam planning process');
    expect(system).not.toContain('Archive access');
    expect(system).not.toContain('When asked which problem is hardest');
    expect(system).not.toContain('find_similar_problems');
    expect(system).not.toContain('score_problem_quality');
    expect(system).not.toContain('search_external_problems');
    expect(system).not.toContain('web_search');

    const callModel = vi.fn();
    const result = await executeScout({
      organizationId: 'org-a',
      message: 'Solve this problem for me',
      context: reviewContext,
      identity: { userId: 'u-1', role: 'author', workspace: 'Workspace A' },
      callModel,
    });
    expect(result.refusal).toBe('SOLVE_PROBLEM');
    expect(callModel).not.toHaveBeenCalled();

    for (const name of ['search_external_problems', 'find_similar_problems', 'score_problem_quality', 'web_search']) {
      const blocked = await runScoutTool({}, {
        organizationId: 'org-a',
        name,
        args: name === 'web_search' ? { query: 'SMT 2025 problem' } : { query: 'combinatorics' },
        context: reviewContext,
      });
      expect(JSON.stringify(blocked.payload), name).toMatch(/REVIEW_LOCK|live review/);
    }
    for (const name of ['search_external_problems', 'find_similar_problems', 'score_problem_quality', 'web_search']) {
      const blocked = await runScoutTool({}, {
        organizationId: 'org-a',
        name,
        args: name === 'web_search' ? { query: 'SMT 2025 problem' } : { query: 'combinatorics' },
        context: { page: '/problem/p1', solutionRevealed: false },
      });
      expect(JSON.stringify(blocked.payload), `unrevealed ${name}`).toMatch(/REVIEW_LOCK|live review/);
    }
  });

  it('gates every optional guidance block by route or intent', () => {
    const generic = buildScoutChatMessages({ message: 'Hello there.', context: { page: '/scout' } })[0].content;
    expect(generic).not.toContain('[Problem Audit skill]');
    expect(generic).not.toContain('[Contest Formats & Quality Rubric]');
    expect(generic).not.toContain('External problem corpus:');
    expect(generic).not.toContain('Exam planning process');
    expect(generic).not.toContain('Archive access');
    expect(generic).not.toContain('When asked which problem is hardest');

    const simPrompt = buildScoutChatMessages({
      message: 'Is this a duplicate of a past contest problem? Check similarity.',
      context: { page: '/scout' },
    })[0].content;
    expect(simPrompt).toContain('External problem corpus:');
    expect(simPrompt).not.toContain('[Problem Audit skill]');
    expect(simPrompt).not.toContain('[Contest Formats & Quality Rubric]');
    expect(simPrompt).not.toContain('Exam planning process');

    const auditPrompt = buildScoutChatMessages({
      message: 'Run a problem audit on this draft.',
      context: { page: '/write', draft: { latex: 'Find x.', solution: 'x = 1.' } },
    })[0].content;
    expect(auditPrompt).toContain('[Problem Audit skill]');
    expect(auditPrompt).toContain('[Contest Formats & Quality Rubric]');
    expect(auditPrompt).toContain('find_similar_problems');
    expect(auditPrompt).toContain('score_problem_quality');
    expect(auditPrompt).not.toContain('Exam planning process');

    const examPrompt = buildScoutChatMessages({
      message: 'Build the individual and Guts papers from these stats.',
      context: { page: '/exams' },
    })[0].content;
    expect(examPrompt).toContain('Exam planning process');
    expect(examPrompt).not.toContain('Archive access');
    expect(examPrompt).not.toContain('[Problem Audit skill]');
    expect(examPrompt).not.toContain('External problem corpus:');

    const archivePrompt = buildScoutChatMessages({
      message: 'Show the archived problems.',
      context: { page: '/archive' },
    })[0].content;
    expect(archivePrompt).toContain('Archive access');
    expect(archivePrompt).not.toContain('Exam planning process');
    expect(archivePrompt).not.toContain('When asked which problem is hardest');

    const difficultyPrompt = buildScoutChatMessages({
      message: 'What is the hardest problem in the inventory?',
      context: { page: '/inventory' },
    })[0].content;
    expect(difficultyPrompt).toContain('When asked which problem is hardest');
    expect(difficultyPrompt).toContain('Archive access');
    expect(difficultyPrompt).not.toContain('Exam planning process');

    expect(shouldInjectExternalCorpusGuidance('Clean up the TeX and check my work.', { page: '/scout' })).toBe(false);
    expect(shouldInjectExternalCorpusGuidance('Is this original?', { page: '/scout' })).toBe(true);
    expect(allowsCollisionTool('Check my TeX, verify the solution, and critique the statement.', { page: '/write' })).toBe(false);
    expect(allowsCollisionTool('Clean up the TeX and check my work.', { page: '/scout' })).toBe(false);
    expect(allowsCollisionTool('Is this original?', { page: '/scout' })).toBe(true);
    expect(allowsCollisionTool('Has this problem been written before?', { page: '/scout' })).toBe(true);
    expect(shouldInjectExamGuidance('What is the hardest problem?', { page: '/scout' })).toBe(false);
    expect(shouldInjectExamGuidance('Build the individual and Guts papers.', { page: '/scout' })).toBe(true);
    expect(shouldInjectArchiveGuidance('Explain the archive scope.', { page: '/scout' })).toBe(true);
    expect(shouldInjectDifficultyGuidance('Compare the difficulty of these two problems.', { page: '/scout' })).toBe(true);
    expect(shouldInjectDifficultyGuidance('Audit the difficulty and tags.', { page: '/scout' })).toBe(false);

    expect(isProblemAuditTurn('Audit the difficulty and tags on this problem from another workspace.', { page: '/scout' })).toBe(false);
    expect(problemAuditGuidanceFor('Audit the difficulty and tags on this problem.', { page: '/scout' })).toBe('');
    expect(shouldInjectContestRubric({
      message: 'Audit the difficulty and tags on this problem.',
      context: { page: '/scout' },
    })).toBe(false);
    expect(problemAuditGuidanceFor('Audit this problem.', { page: '/problem/p1', solutionRevealed: false })).toBe('');
    expect(shouldInjectContestRubric({
      message: 'Run a problem audit on this draft.',
      context: { page: '/problem/p1', solutionRevealed: false },
    })).toBe(false);
    expect(PROBLEM_AUDIT_GUIDANCE_TEXT).toContain('human test-solvers');
    for (const fragment of ['$$$', '\\tbar', '\\mod', '\\pmod', '$...$', 'de vs DE', 'C!!', 'casework', 'propose_problem_edit']) {
      expect(PROBLEM_AUDIT_GUIDANCE_TEXT).toContain(fragment);
    }
    expect(CONTEST_RUBRIC_GUIDANCE).toContain('[Contest Formats & Quality Rubric]');
  });

  it('strips raw tool names and repairs mismatched problem citation markers', () => {
    expect(stripInternalPolicyWording('Then call propose_problem_edit to apply it.'))
      .toBe('Then call proposing an edit to apply it.');
    expect(stripInternalPolicyWording('Use workspace_priorities next.'))
      .toBe('Use workspace priorities next.');
    const sources = [
      { label: 'BO-0001', path: '/problem/p-bo-1' },
      { label: 'AC-0001', path: '/problem/p-ac-1' },
      { label: 'FM-0001', path: '/problem/p-fm-1' },
      { label: 'HI-0001', path: '/problem/p-hi-1' },
    ];
    expect(repairProblemCitationMarkers('BO-0001 [2] and AC-0001 [4], FM-0001 [3].', sources))
      .toBe('BO-0001 [1] and AC-0001 [2], FM-0001 [3].');
    expect(repairProblemCitationMarkers('No codes here [2].', sources)).toBe('No codes here [2].');
  });

  it('filters self-referential PROSE GitHub citation URLs', () => {
    const rows = externalProblemSources([
      {
        contest: 'LAMT Demo Archive',
        year: 2026,
        round: 'Demo',
        slot: 1,
        keyMechanism: 'Demo row',
        sourceUrl: 'https://github.com/arpituppal2/problem-review-online-submission-engine/blob/main/README.md',
      },
      {
        contest: 'SMT',
        year: 2025,
        round: 'Individual',
        slot: 2,
        keyMechanism: 'Real row',
        sourceUrl: 'https://example.org/smt-2025-problem-2',
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].path).toBe('https://example.org/smt-2025-problem-2');
  });
});

describe('Competition mathematics protocol', () => {
  it('injects the full proof and verification protocol outside a live review', () => {
    for (const page of ['/scout', '/write', '/problem/1M-0001/fix']) {
      const system = buildScoutChatMessages({
        message: 'Prove that the sum of two odd integers is even.',
        context: { page },
      })[0].content;
      expect(system, page).toContain(COMPETITION_MATH_GUIDANCE);
      expect(system, page).toContain('[Competition mathematics protocol]');
    }

    for (const fragment of [
      'IMO, USAMO and Putnam proof standards',
      'A confident guess is a failure. Never bluff.',
      'Done means all five',
      'List the domain and every constraint',
      'examples alone never prove a universal claim',
      'stuck ladder',
      'Never pattern-match a famous problem',
      '"by symmetry", "easy to see" and "some casework" are not proofs',
      'Casework must be exhaustive and disjoint',
      'For "find all", prove no other solutions exist',
      'Reject extraneous roots',
      'For inequalities, prove both the bound and the equality case',
      'necessary only or also sufficient',
      'check overcounting, undercounting',
      'Match the requested answer format',
      'name the first bad step',
      'Do not agree with a wrong answer to be polite',
      'give a counterexample that satisfies every hypothesis',
      'apply the same standard',
      'Final audit before sending',
      'Did I add or drop a hypothesis or quantifier?',
      'Did I invent a theorem, case, example or count?',
      'name the exact gap',
      'boxed expression',
    ]) {
      expect(COMPETITION_MATH_GUIDANCE).toContain(fragment);
    }

    const locked = buildScoutChatMessages({
      message: 'Solve this problem',
      context: { page: '/review/p1', reviewActive: true },
    })[0].content;
    expect(locked).not.toContain(COMPETITION_MATH_GUIDANCE);
  });
});

describe('Editor TeX cleanup guidance', () => {
  const draft = {
    latex: ' N=12A4BC78DE where each letter is a distinct digit. N mod 11 = 8. C prime. A & B are both factors of both C!! and D!! and 9A+2B-E=D, find A+B+C+D+E',
    solution: ' $9A+2B=E+D \\leq 17$ ... Note $10^n \\tbar -1^n \\mod 11$. so sum is 24',
    answer: '24',
    difficulty: 3,
    tags: ['Number Theory'],
  };

  it('gives /write, /drafts and Fix editors LaTeX and preserve-the-problem rules', () => {
    for (const page of ['/write', '/write/draft-1', '/drafts', '/drafts/draft-1', '/problem/1M-0001/fix']) {
      const system = buildScoutChatMessages({
        message: 'clean up the tex.',
        context: { page, draft },
      })[0].content;
      expect(system).toContain(EDITOR_GUIDANCE);
      expect(system).toContain('[Open editor rules');
    }

    for (const page of ['/scout', '/inventory', '/problem/1M-0001']) {
      const system = buildScoutChatMessages({
        message: 'clean up the tex.',
        context: { page, draft },
      })[0].content;
      expect(system).not.toContain('[Open editor rules');
    }

    const lockedSystem = buildScoutChatMessages({
      message: 'clean up the tex.',
      context: { page: '/problem/1M-0001/fix', draft, reviewActive: true },
    })[0].content;
    expect(lockedSystem).not.toContain('[Open editor rules');

    for (const fragment of [
      '$...$',
      '$$...$$',
      '$$$',
      '\\tbar',
      '\\overline',
      '\\pmod',
      '\\frac',
      '\\mid',
      'n!!',
      'de vs DE',
      'Check the math yourself line by line',
      'must not change the problem',
      'answer',
      'do not silently change it',
      'propose_problem_edit',
      'do not have to propose an edit',
      'try to propose',
      'click Approve',
      'ask_questions',
      'up to 5',
      '2-6 options',
      'Other text answer',
      'not only its name',
    ]) {
      expect(EDITOR_GUIDANCE).toContain(fragment);
    }
    expect(EDITOR_GUIDANCE).toMatch(/Never say "applied", "saved", "updated"/);
    expect(EDITOR_GUIDANCE).toMatch(/clean up the tex/i);

    const editTool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'propose_problem_edit');
    expect(editTool.function.description).toContain('$...$');
    expect(editTool.function.description).toContain('$$...$$');
    expect(editTool.function.description).toContain('\\tbar');
    expect(editTool.function.description).toMatch(/meaning unchanged/i);
    expect(editTool.function.description).toMatch(/explain and ask first/i);
    expect(editTool.function.description).toMatch(/not only its name/i);

    const draftTool = SCOUT_AGENT_TOOLS.find((entry) => entry.function.name === 'draft_problem');
    expect(draftTool.function.description).toContain('$...$');
    expect(draftTool.function.description).toContain('$$...$$');
    expect(draftTool.function.description).toMatch(/define non-standard notation/i);
    expect(draftTool.function.description).toMatch(/not only by name/i);
  });
});
