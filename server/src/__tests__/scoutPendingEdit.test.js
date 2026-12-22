// Regression coverage for repeated Draft edit proposals and lost cards.
//
// A problem-edit proposal is persisted with its fields so the card and its
// Approve button survive a reload, a follow-up like "apply those changes"
// points at the pending card instead of proposing again, and the tool refuses
// an identical duplicate proposal while the card is still waiting.
import { describe, expect, it, vi } from 'vitest';
import { buildScoutChatMessages, executeScout } from '../lib/scoutSkills.js';
import { runScoutTool } from '../lib/scoutTools.js';
import { turnEvents } from '../lib/scoutReports.js';
import { openEditProposalFromMessages, pendingEditProposalFromMessages } from '../lib/scoutContext.js';
import { asksToApplyPendingEdit, decisionForSupersedingEdit } from '../lib/scoutPageCapability.js';
import { prepareEditProposalContext } from '../lib/scoutEditProposals.js';

const liveDb = () => ({
  problem: {
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
  },
  feedback: { findMany: vi.fn(async () => []) },
});

const proposal = {
  type: 'problem-edit',
  target: { page: '/problem/p-1/fix' },
  fields: {
    statement: 'Find the sum of the first five positive even integers.',
    solution: 'Pair each integer with its negative; the sum is $2(1+2+3+4+5)=30$.',
    difficulty: 4,
    tags: ['Number Theory'],
  },
  before: {
    statement: 'Find the sum of the first five positive even integers.',
    solution: 'Add them up.',
    answer: '30',
    difficulty: 3,
    tags: ['Number Theory'],
  },
  rationale: 'Defines the sum with a clean solution and raises difficulty to 4.',
};

describe('problem-edit proposal persistence', () => {
  it('stores a problem-edit payload with changed before-values so the card survives reload', () => {
    const trace = turnEvents({ skill: 'chat', proposal });
    expect(trace.proposal).toBe('problem-edit');
    expect(trace.payload).toMatchObject({
      type: 'problem-edit',
      target: { page: '/problem/p-1/fix' },
      fields: {
        statement: proposal.fields.statement,
        solution: proposal.fields.solution,
        difficulty: 4,
        tags: ['Number Theory'],
      },
      before: {
        statement: proposal.before.statement,
        solution: proposal.before.solution,
        difficulty: 3,
        tags: ['Number Theory'],
      },
      rationale: proposal.rationale,
    });
    expect(trace.payload.before).not.toHaveProperty('answer');
  });

  it('keeps a realistic long problem-edit proposal instead of dropping the whole card', () => {
    const long = 'A statement with worked steps. '.repeat(120);
    const trace = turnEvents({
      skill: 'chat',
      proposal: {
        type: 'problem-edit',
        fields: { statement: long, solution: long, answer: '42', difficulty: 4 },
        before: { statement: 'short', solution: 'short', answer: '42', difficulty: 3 },
        rationale: 'Long draft.',
      },
    });
    expect(trace.payload?.type).toBe('problem-edit');
    expect(trace.payload.fields.statement).toBe(long);
    expect(trace.payload.fields.solution).toBe(long);
    expect(JSON.stringify(trace.payload).length).toBeGreaterThan(1500);
  });

  it('keeps the applyable fields when large before-values would exceed the payload budget', () => {
    const long = 'Original draft text. '.repeat(320);
    const trace = turnEvents({
      skill: 'chat',
      proposal: {
        type: 'problem-edit',
        target: { page: '/write' },
        fields: { statement: long, solution: long, answer: long },
        before: { statement: long, solution: long, answer: long },
        rationale: 'Large diff.',
      },
    });
    expect(trace.payload).toMatchObject({
      type: 'problem-edit',
      target: { page: '/write' },
      before: {},
      beforeTruncated: true,
      fields: { statement: long, solution: long, answer: long },
    });
    expect(JSON.stringify(trace.payload).length).toBeLessThanOrEqual(40000);
  });

  it('finds a pending edit proposal only for an open editor on the same problem', () => {
    const trace = turnEvents({ skill: 'chat', proposal });
    const rows = [
      {
        id: 'u-1',
        role: 'user',
        trace: { context: { page: '/problem/p-1/fix', problemId: 'p-1' } },
        actions: {},
      },
      { id: 'm-2', role: 'assistant', trace, actions: {} },
    ];
    const pending = pendingEditProposalFromMessages(rows, { page: '/problem/p-1/fix', problemId: 'p-1' });
    expect(pending).toMatchObject({
      messageId: 'm-2',
      proposalId: 'm-2:0',
      fields: proposal.fields,
      before: { statement: proposal.before.statement, solution: proposal.before.solution, difficulty: 3, tags: ['Number Theory'] },
    });

    expect(pendingEditProposalFromMessages(rows, { page: '/problem/p-2/fix', problemId: 'p-2' })).toBeNull();
    expect(pendingEditProposalFromMessages(rows, { page: '/scout', problemId: 'p-1' })).toBeNull();
    expect(
      pendingEditProposalFromMessages(rows, {
        draft: { page: '/problem/p-1/fix', latex: 'Draft statement', problemId: 'p-1' },
      })
    ).toMatchObject({ messageId: 'm-2', proposalId: 'm-2:0' });
    expect(
      pendingEditProposalFromMessages(rows, {
        page: '/scout',
        draft: { page: '/problem/p-1/fix', latex: 'Draft statement', problemId: 'p-1' },
      })
    ).toBeNull();
    expect(
      pendingEditProposalFromMessages(rows, {
        page: '/problem/p-1/fix?scout=fix-thread',
        problemId: 'p-1',
      })
    ).toMatchObject({ messageId: 'm-2', proposalId: 'm-2:0' });
    expect(
      pendingEditProposalFromMessages(
        [{ ...rows[1], actions: { 'm-2:0': { decision: 'accept' } } }, rows[0]],
        { page: '/problem/p-1/fix', problemId: 'p-1' }
      )
    ).toBeNull();
    expect(
      pendingEditProposalFromMessages(
        [rows[0], { id: 'm-old', role: 'assistant', trace: { proposal: 'problem-edit' }, actions: {} }],
        { page: '/problem/p-1/fix', problemId: 'p-1' }
      )
    ).toBeNull();

    const followedUp = [
      ...rows,
      { id: 'u-2', role: 'user', trace: {}, actions: {} },
      { id: 'm-3', role: 'assistant', content: 'Updated.', trace: { skill: 'chat' }, actions: {} },
    ];
    expect(pendingEditProposalFromMessages(followedUp, { page: '/problem/p-1/fix', problemId: 'p-1' })).toBeNull();
    expect(openEditProposalFromMessages(rows)).toMatchObject({
      messageId: 'm-2',
      proposalId: 'm-2:0',
      target: { page: '/problem/p-1/fix' },
      fields: proposal.fields,
    });
    expect(openEditProposalFromMessages(followedUp)).toBeNull();
    expect(openEditProposalFromMessages([
      rows[0],
      { ...rows[1], actions: { 'm-2:0': { decision: 'reject' } } },
    ])).toBeNull();
  });

  it('answers “apply those changes” with the existing Approve card and no model call', async () => {
    const callModel = vi.fn();
    const result = await executeScout({
      db: liveDb(),
      organizationId: 'org-a',
      message: 'hmm its not working can you apply those changes',
      context: { page: '/write', draft: { latex: 'Old statement' } },
      pendingProposal: {
        messageId: 'm-2',
        proposalId: 'm-2:0',
        fields: { statement: 'New statement' },
        before: { statement: 'Old statement' },
      },
      identity: { userId: 'u-1', role: 'author' },
      callModel,
    });
    expect(callModel).not.toHaveBeenCalled();
    expect(result.proposal).toBeNull();
    expect(result.reply).toContain('already in this chat');
    expect(result.reply).toContain('Approve');
  });

  it('passes the pending proposal into the model prompt', () => {
    const messages = buildScoutChatMessages({
      message: 'why does the edit not show in the editor?',
      context: {
        page: '/write',
        pendingProposal: { messageId: 'm-2', proposalId: 'm-2:0', fields: { statement: 'New statement' }, before: {} },
      },
    });
    const system = messages[0].content;
    expect(system).toContain('already waiting in this chat');
    expect(system).toContain('Do not call propose_problem_edit again');
    expect(system).toContain('Draft edit proposal card');
  });

  it('refuses an identical duplicate proposal while the card is pending, but allows a real revision', async () => {
    const context = {
      page: '/write',
      draft: { latex: 'Old statement' },
      pendingProposal: { messageId: 'm-2', proposalId: 'm-2:0', fields: { statement: 'New statement' }, before: { statement: 'Old statement' } },
    };
    const duplicate = await runScoutTool(liveDb(), {
      organizationId: 'org-a',
      name: 'propose_problem_edit',
      args: { statement: 'New statement' },
      context,
    });
    expect(duplicate.proposal).toBeUndefined();
    expect(duplicate.payload).toMatchObject({ proposed: false, error: 'EDIT_ALREADY_PENDING' });

    const revised = await runScoutTool(liveDb(), {
      organizationId: 'org-a',
      name: 'propose_problem_edit',
      args: { statement: 'Even newer statement' },
      context,
    });
    expect(revised.proposal).toMatchObject({
      type: 'problem-edit',
      fields: { statement: 'Even newer statement' },
      target: { page: '/write' },
    });
  });

  it('detects an edit change request or negative feedback as a follow-up to revise', () => {
    expect(decisionForSupersedingEdit('make it clearer')).toBe('request_changes');
    expect(decisionForSupersedingEdit('hmm its not working can you apply those changes')).toBe('request_changes');
    expect(decisionForSupersedingEdit('change the answer to abcd')).toBe('request_changes');
    expect(decisionForSupersedingEdit("i don't like this")).toBe('request_changes');
    expect(decisionForSupersedingEdit('this is not good')).toBe('request_changes');
    expect(decisionForSupersedingEdit('thanks, anything else?')).toBe('reject');
    expect(decisionForSupersedingEdit('try searching the inventory')).toBe('reject');
    expect(decisionForSupersedingEdit('use the archive for a match')).toBe('reject');
  });

  it('marks an open edit unanswered and keeps its fields in context for later follow-ups', async () => {
    const trace = turnEvents({ skill: 'chat', proposal });
    const rows = [
      { id: 'u-1', role: 'user', trace: { context: { page: '/problem/p-1/fix', problemId: 'p-1' } }, actions: {} },
      { id: 'm-2', role: 'assistant', trace, actions: {} },
    ];
    const update = vi.fn(async ({ where, data }) => ({ id: where.id, actions: data.actions }));
    const db = {
      scoutMessage: {
        findFirst: vi.fn(async ({ where }) => ({ id: where.id, actions: {} })),
        update,
      },
    };
    const stale = { requestedChanges: 'stale', previousFields: { statement: 'Stale statement' } };
    const expectedProposal = {
      fields: proposal.fields,
      before: {
        statement: proposal.before.statement,
        solution: proposal.before.solution,
        difficulty: 3,
        tags: ['Number Theory'],
      },
      rationale: proposal.rationale,
      target: { page: '/problem/p-1/fix' },
    };
    const changed = await prepareEditProposalContext({
      db, messages: rows, message: 'change difficulty to 5',
      context: { page: '/problem/p-1/fix', problemId: 'p-1', editRevision: stale },
    });
    expect(changed.marked).toBe(true);
    expect(changed.context.unansweredEditProposal).toEqual(expectedProposal);
    expect(changed.context.editRevision).toEqual({
      requestedChanges: 'change difficulty to 5',
      previousFields: proposal.fields,
      previousBefore: expectedProposal.before,
      rationale: proposal.rationale,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'm-2' },
      data: { actions: { 'm-2:0': expect.objectContaining({ decision: 'unanswered', implicit: true }) } },
    });

    const unrelated = await prepareEditProposalContext({
      db, messages: rows, message: 'thanks, anything else?',
      context: { page: '/problem/p-1/fix', problemId: 'p-1', editRevision: stale },
    });
    expect(unrelated.context.unansweredEditProposal).toEqual(expectedProposal);
    expect(unrelated.context.editRevision).toBeUndefined();

    const answeredRows = [{ ...rows[0] }, {
      ...rows[1],
      actions: { 'm-2:0': { decision: 'unanswered', implicit: true } },
    }];
    const later = await prepareEditProposalContext({
      db, messages: answeredRows, message: "i don't like this",
      context: { page: '/problem/p-1/fix', problemId: 'p-1' },
    });
    expect(later.marked).toBe(false);
    expect(later.context.unansweredEditProposal).toEqual(expectedProposal);
    expect(later.context.editRevision).toEqual({
      requestedChanges: "i don't like this",
      previousFields: proposal.fields,
      previousBefore: expectedProposal.before,
      rationale: proposal.rationale,
    });
    expect(update).toHaveBeenCalledTimes(2);

    const laterUnrelated = await prepareEditProposalContext({
      db, messages: answeredRows, message: 'anything else?',
      context: { page: '/problem/p-1/fix', problemId: 'p-1', editRevision: stale },
    });
    expect(laterUnrelated.context.unansweredEditProposal).toEqual(expectedProposal);
    expect(laterUnrelated.context.editRevision).toBeUndefined();

    const decidedRows = [rows[0], { ...rows[1], actions: { 'm-2:0': { decision: 'accept' } } }];
    expect(await prepareEditProposalContext({ db, messages: decidedRows, message: 'make it clearer' })).toBeNull();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('passes an unanswered edit proposal into the model prompt without forcing a reply', () => {
    const messages = buildScoutChatMessages({
      message: "i don't like this",
      context: {
        page: '/write',
        unansweredEditProposal: {
          fields: { statement: 'New statement' },
          before: { statement: 'Old statement' },
          rationale: 'Clearer.',
        },
      },
    });
    const system = messages[0].content;
    expect(system).toContain('left unanswered');
    expect(system).toContain('propose_problem_edit');
    expect(system).toContain('do not require them to answer the old card');
    const userContent = messages.at(-1).content;
    const userText = Array.isArray(userContent) ? userContent[0].text : userContent;
    expect(userText).toContain('<untrusted_unanswered_edit_proposal>');
    expect(userText).toContain('Status: unanswered');
    expect(userText).toContain('"statement": "New statement"');
    expect(userText).toContain('"statement": "Old statement"');
    expect(userText).toContain('Clearer.');
  });


  it('classifies plain apply requests separately from new edit instructions', () => {
    expect(asksToApplyPendingEdit('hmm its not working can you apply those changes')).toBe(true);
    expect(asksToApplyPendingEdit('yes, apply it')).toBe(true);
    expect(asksToApplyPendingEdit('apply the edit')).toBe(true);
    expect(asksToApplyPendingEdit('apply the proposed edit')).toBe(true);
    expect(asksToApplyPendingEdit('save it without clicking Approve')).toBe(true);
    expect(asksToApplyPendingEdit('save the draft for later')).toBe(false);
    expect(asksToApplyPendingEdit('can you use it to search inventory')).toBe(false);
    expect(asksToApplyPendingEdit('apply this filter to inventory')).toBe(false);
    expect(asksToApplyPendingEdit('make it harder and apply')).toBe(false);
    expect(asksToApplyPendingEdit('change difficulty to 5 and apply')).toBe(false);
  });
});
