import { describe, expect, it, vi } from 'vitest';
import { buildScoutChatMessages } from '../lib/scoutSkills.js';
import {
  normalizeDraftTikz,
  restoreScoutTurnContext,
  retargetScoutWriteContext,
  retargetScoutWriteMessage,
  retargetScoutWriteContexts,
  scopeScoutContext,
  scoutContextSnapshot,
} from '../lib/scoutContext.js';

const PICTURE = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1);\n\\end{tikzpicture}';

const userText = (messages) => {
  const user = messages.find((entry) => entry.role === 'user');
  return Array.isArray(user?.content)
    ? user.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
    : String(user?.content || '');
};
const systemText = (messages) =>
  messages.filter((entry) => entry.role === 'system').map((entry) => entry.content).join('\n');

describe('Scout live draft attached TikZ diagrams', () => {
  it('normalizes the attached diagram list and caps its size', () => {
    expect(normalizeDraftTikz(null)).toEqual([]);
    expect(normalizeDraftTikz([{ code: '  ' }, null])).toEqual([]);
    expect(
      normalizeDraftTikz([
        { title: '  Circle  ', destination: 'solution', code: PICTURE },
        { title: 'Second', destination: 'weird', code: PICTURE },
      ])
    ).toEqual([
      { title: 'Circle', destination: 'solution', code: PICTURE },
      { title: 'Second', destination: 'problem', code: PICTURE },
    ]);
  });

  it('includes + attached diagrams in the prompt even when the draft text is empty', () => {
    const messages = buildScoutChatMessages({
      message: 'What is the diagram showing?',
      context: {
        page: '/write',
        draft: { latex: '', tikz: [{ title: 'Triangle', destination: 'problem', code: PICTURE }] },
      },
    });
    const text = userText(messages);
    expect(text).toContain('<untrusted_draft_diagrams');
    expect(text).toContain('Triangle');
    expect(text).toContain('(problem):');
    expect(text).toContain(PICTURE);
    expect(systemText(messages)).toMatch(/attached with the \+ button/);
  });

  it('keeps draft tikz in the scoped context snapshot for /write and /drafts', async () => {
    const snapshot = scoutContextSnapshot({
      page: '/drafts/d1',
      draft: {
        latex: '',
        tikz: [{ title: 'Triangle', destination: 'solution', code: PICTURE }],
      },
    });
    expect(snapshot.draft.tikz).toEqual([
      { title: 'Triangle', destination: 'solution', code: PICTURE },
    ]);

    const scoped = await scopeScoutContext({}, {
      context: {
        page: '/drafts/d1',
        draft: { latex: 'Draft statement', tikz: [{ title: 'Triangle', code: PICTURE }] },
      },
    });
    expect(scoped.draft.latex).toBe('Draft statement');
    expect(scoped.draft.tikz).toHaveLength(1);
    expect(scoped.draft.tikz[0].code).toBe(PICTURE);
  });

  it('keeps the live draft key in the message snapshot for publish retargeting', () => {
    const snapshot = scoutContextSnapshot({
      page: '/write',
      draft: { draftId: 'draft-9', draftSaved: true, latex: 'Find x.', draft: 'SUPERSECRET' },
    });
    expect(snapshot).toEqual({
      page: '/write',
      draft: { draftId: 'draft-9', draftSaved: true, latex: 'Find x.' },
    });
    expect(
      scoutContextSnapshot({ page: '/write', draft: { draftId: 'draft-9', latex: 'Find x.' } }).draft
    ).toEqual({ draftId: 'draft-9', latex: 'Find x.' });
  });
});

describe('Scout Write-origin context after publishing', () => {
  it('moves only a matching draft context to the published problem page', () => {
    const published = {
      problemId: 'I-0100',
      problemDisplayId: 'CP-0005',
      draftKeys: ['draft-9'],
      latex: 'Find the minimum.',
    };
    expect(
      retargetScoutWriteContext(
        { page: '/write', draft: { draftId: 'draft-9', latex: 'Old wording' } },
        published
      )
    ).toEqual({
      page: '/problem/I-0100',
      problemId: 'I-0100',
      problemDisplayId: 'CP-0005',
      displayId: 'CP-0005',
    });
    expect(
      retargetScoutWriteContext(
        { page: '/drafts/draft-9', draft: { latex: 'Old wording' } },
        published
      )
    ).toMatchObject({ page: '/problem/I-0100', problemId: 'I-0100' });
    // Older snapshots without a draft key match by the submitted statement.
    expect(
      retargetScoutWriteContext(
        { page: '/write', draft: { latex: '  Find   the minimum. ' } },
        published
      )
    ).toMatchObject({ page: '/problem/I-0100', problemDisplayId: 'CP-0005' });
    // An unrelated Write chat, an already published problem and non-objects stay put.
    expect(
      retargetScoutWriteContext(
        { page: '/write', draft: { draftId: 'draft-other', latex: 'Another statement' } },
        published
      )
    ).toBeNull();
    expect(
      retargetScoutWriteContext(
        { page: '/problem/I-0040', problemId: 'I-0040', draft: { latex: 'Find the minimum.' } },
        published
      )
    ).toBeNull();
    expect(retargetScoutWriteContext(null, published)).toBeNull();
  });

  it('persists retargeted contexts on the owner’s messages and skips other roles', async () => {
    const update = vi.fn(async () => ({}));
    const findMany = vi.fn(async () => [
      {
        id: 't-1',
        messages: [
          {
            id: 'm-user',
            role: 'user',
            trace: { context: { page: '/write', draft: { draftId: 'draft-9', latex: 'Old' } }, turnId: 'turn-1' },
          },
          {
            id: 'm-other',
            role: 'user',
            trace: { context: { page: '/write', draft: { draftId: 'draft-other', latex: 'Other' } } },
          },
          { id: 'm-reply', role: 'assistant', trace: { context: { page: '/write', draft: { draftId: 'draft-9' } } } },
        ],
      },
    ]);
    const changed = await retargetScoutWriteContexts(
      { scoutThread: { findMany }, scoutMessage: { update } },
      {
        userId: 'u-1',
        organizationId: 'org-1',
        problemId: 'I-0100',
        problemDisplayId: 'CP-0005',
        draftKeys: ['draft-9'],
        latex: 'Find the minimum.',
      }
    );
    expect(changed).toBe(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u-1', organizationId: 'org-1' },
    }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'm-user' },
      data: {
        trace: {
          turnId: 'turn-1',
          context: {
            page: '/problem/I-0100',
            problemId: 'I-0100',
            problemDisplayId: 'CP-0005',
            displayId: 'CP-0005',
          },
        },
      },
    });
  });

  it('returns a new trace only for a matching user message', () => {
    const options = {
      problemId: 'I-0100',
      problemDisplayId: 'CP-0005',
      draftKeys: ['draft-9'],
      latex: 'Find the minimum.',
    };
    expect(
      retargetScoutWriteMessage(
        { role: 'assistant', trace: { context: { page: '/write', draft: { draftId: 'draft-9' } } } },
        options
      )
    ).toBeNull();
    expect(retargetScoutWriteMessage(null, options)).toBeNull();
    expect(
      retargetScoutWriteMessage(
        {
          role: 'user',
          trace: { turnId: 'turn-1', context: { page: '/write', draft: { draftId: 'draft-9' } } },
        },
        options
      )
    ).toEqual({
      turnId: 'turn-1',
      context: {
        page: '/problem/I-0100',
        problemId: 'I-0100',
        problemDisplayId: 'CP-0005',
        displayId: 'CP-0005',
      },
    });
  });
});

describe('Scout hidden edit revision context', () => {
  it('shows only the change note to the model user turn and hides previous fields in context', () => {
    const messages = buildScoutChatMessages({
      message: "Actually, let's use abcd",
      context: {
        page: '/write',
        draft: { latex: 'Original statement' },
        editRevision: {
          requestedChanges: "Actually, let's use abcd",
          previousFields: { statement: 'Proposed statement', answer: '42' },
          previousBefore: { statement: 'Original statement' },
          rationale: 'Clarify the statement.',
        },
      },
    });
    const text = userText(messages);
    expect(text).toContain("User: Actually, let's use abcd");
    expect(text).not.toContain('Revise the proposed edit.');
    expect(text).not.toContain('Previous proposed fields:');
    expect(text).toContain('<untrusted_edit_revision>');
    expect(text).toContain('"previousFields"');
    expect(text).toContain('Proposed statement');
    expect(text).toContain('Original statement');
    expect(text).toContain('Clarify the statement.');
    const system = systemText(messages);
    expect(system).toContain('untrusted_edit_revision');
    expect(system).toContain('call propose_problem_edit now');
    expect(system).toMatch(/full revised field set/i);
    expect(system).toMatch(/carry over the fields the member did not ask to change/i);
  });

  it('keeps the hidden revision through snapshots and context restore', async () => {
    const editRevision = {
      requestedChanges: "Actually, let's use abcd",
      previousFields: { statement: 'Proposed statement', answer: '42' },
      previousBefore: { statement: 'Original statement' },
    };
    const snapshot = scoutContextSnapshot({
      page: '/write',
      draft: { latex: 'Original statement' },
      editRevision,
    });
    expect(snapshot.editRevision).toEqual(editRevision);

    // A /scout ask-for-changes turn must keep its hidden revision instead of
    // being replaced by an earlier problem snapshot in the same thread.
    const prior = [{
      role: 'user',
      content: 'Earlier question',
      trace: { context: scoutContextSnapshot({ page: '/problem/p1', problemId: 'p1' }) },
    }];
    const scoutRestored = await restoreScoutTurnContext({
      suppliedContext: { page: '/scout', editRevision },
      prior,
    });
    expect(scoutRestored.page).toBe('/scout');
    expect(scoutRestored.editRevision).toEqual(editRevision);

    // On a saved /write thread a restored page snapshot still carries the
    // revision supplied with this turn.
    const writeRestored = await restoreScoutTurnContext({
      suppliedContext: { page: '/write', editRevision },
      replacement: { question: prior[0] },
      prior,
    });
    expect(writeRestored.problemId).toBe('p1');
    expect(writeRestored.editRevision).toEqual(editRevision);
  });

  it('ignores malformed edit revision payloads without leaking them', () => {
    const messages = buildScoutChatMessages({
      message: 'Hello',
      context: { page: '/write', editRevision: { requestedChanges: 'x', previousFields: 'not-an-object' } },
    });
    expect(userText(messages)).not.toContain('untrusted_edit_revision');
    expect(systemText(messages)).not.toContain('call propose_problem_edit now');
  });
});
