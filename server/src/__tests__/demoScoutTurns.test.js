// Demo Scout turns do the work instead of repeating one placeholder line.
// Each turn is answered from the demo workspace's own rows: a problem request
// opens the closest match, a diagram is a TikZ figure, a draft is a statement
// the editor can open, a compile fix is a safe patch, and an exam request
// reads the exam's real slots. A follow-up gets its own reply, and the trace
// stored with the reply keeps the action, the card payload and the sources
// after a reload.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// Open-ended demo turns are answered by the live Scout's model; the tests
// swap a stub in so no provider call is made.
const model = vi.hoisted(() => ({ callNvidiaNim: vi.fn() }));
vi.mock('../lib/nvidiaNimClient.js', () => ({ callNvidiaNim: model.callNvidiaNim }));

const { app } = await import('../index.js');
const { resetBurstBudget } = await import('../middleware/rateLimit.js');

const proxy = (method, path, token, body) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`)
    .send(body);
};

const ask = (token, message, extra = {}, threadId = null) =>
  proxy('post', '/ai/scout/turns', token, {
    ...(threadId ? { threadId } : {}),
    message,
    context: { page: '/scout', ...extra },
  });

afterEach(() => {
  delete process.env.PROSE_SCOUT_COMPACT_TURNS;
});

describe('demo Scout turns', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    model.callNvidiaNim.mockReset();
    model.callNvidiaNim.mockImplementation(async ({ messages }) => {
      const last = [...messages].reverse().find((row) => row.role === 'user');
      const prompt = String(last?.content || '');
      const toolRows = messages.filter((row) => row.role === 'tool');
      if (/\bgeo problem around 1200 elo\b/i.test(prompt)) {
        if (!toolRows.length) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_search',
              type: 'function',
              function: { name: 'search_problems', arguments: JSON.stringify({ topic: 'Geometry', limit: 10 }) },
            }],
          };
        }
        const lastTool = toolRows[toolRows.length - 1];
        if (lastTool.name === 'search_problems') {
          const start = lastTool.content.indexOf('{');
          const end = lastTool.content.lastIndexOf('}');
          const payload = JSON.parse(lastTool.content.slice(start, end + 1));
          const row = payload.rows?.[0];
          if (row) {
            return {
              content: '',
              toolCalls: [{
                id: 'call_open',
                type: 'function',
                function: { name: 'open_problem', arguments: JSON.stringify({ reference: row.code }) },
              }],
            };
          }
        }
        if (lastTool.name === 'open_problem') {
          const start = lastTool.content.indexOf('{');
          const end = lastTool.content.lastIndexOf('}');
          const payload = JSON.parse(lastTool.content.slice(start, end + 1));
          return { content: `I found a Geometry problem: ${payload.code}.`, toolCalls: [] };
        }
      }
      if (/\bdraft a geometry problem\b/i.test(prompt)) {
        if (!toolRows.length) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_draft',
              type: 'function',
              function: {
                name: 'draft_problem',
                arguments: JSON.stringify({
                  statement: 'Find the area of a triangle with base $6$ and height $4$.',
                  solution: 'Use $A=\\tfrac12 bh$.',
                  answer: '12',
                  topic: 'Geometry',
                  difficulty: 3,
                }),
              },
            }],
          };
        }
        return { content: 'Here is a Geometry draft for the editor.', toolCalls: [] };
      }
      return { content: `Scout: ${prompt}` };
    });
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('opens the closest Geometry problem for a topic and rating request', async () => {
    const res = await ask(token, 'Take me to a geo problem around 1200 elo');
    expect(res.status).toBe(200);
    expect(res.body.skill).toBe('chat');
    expect(res.body.reply).toMatch(/Geometry/);
    expect(res.body.reply).not.toBe(
      'Tell me if you want a diagram, a draft, a source fix, or a look at an exam.'
    );
    expect(res.body.action).toMatchObject({ type: 'navigate', path: expect.stringMatching(/^\/problem\//) });
    expect(res.body.action.label).toMatch(/^Go to /);
    expect(res.body.sources?.[0]?.path).toBe(res.body.action.path);

    // The stored reply keeps the action and the source, so a reload shows the
    // same Go-to chip and the same Sources fold.
    const detail = await proxy('get', `/ai/scout/threads/${res.body.threadId}`, token);
    const reply = detail.body.thread.messages.filter((row) => row.role === 'assistant')[0];
    expect(reply.trace.action).toBe('navigate');
    expect(reply.trace.actionPath).toBe(res.body.action.path);
    expect(reply.trace.actionLabel).toBe(res.body.action.label);
    expect(reply.trace.sources[0].path).toBe(res.body.action.path);

    // The opened row really is a Geometry problem in the demo bank.
    const problem = await proxy('get', `/problems/${res.body.action.path.split('/').pop()}`, token);
    expect(problem.status).toBe(200);
    expect(problem.body.topics).toContain('Geometry');
  });

  it('answers a follow-up in its own words instead of going silent', async () => {
    const first = await ask(token, 'Take me to a geo problem around 1200 elo');
    const threadId = first.body.threadId;
    const second = await ask(token, 'tesing', {}, threadId);
    expect(second.status).toBe(200);
    expect(second.body.threadId).toBe(threadId);
    expect(second.body.reply).toContain('tesing');
    expect(second.body.reply).not.toBe(first.body.reply);
    // The follow-up went to the model with the thread's own tail, not to a
    // canned demo line.
    const call = model.callNvidiaNim.mock.calls.at(-1)[0];
    expect(call.messages.at(-1).content).toContain('tesing');
    expect(call.messages.some((row) => row.role === 'assistant')).toBe(true);

    const detail = await proxy('get', `/ai/scout/threads/${threadId}`, token);
    expect(detail.body.thread.messages).toHaveLength(4);
    const replies = detail.body.thread.messages
      .filter((row) => row.role === 'assistant')
      .map((row) => row.content);
    expect(replies[1]).toContain('tesing');
    expect(replies[0]).not.toBe(replies[1]);
  });

  it('runs diagram, draft, compile fix, filter and exam prompts through the unified model loop', async () => {
    for (const [message, extra] of [
      ['Draw a tikz triangle', {}],
      ['Draft a geometry problem', { page: '/write' }],
      ['fix the compile error', { exam: { source: '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}' } }],
      ['Filter geometry drafts', {}],
      ['Review the exam', { exam: { examId: 'exam-1' } }],
      ['Suggest problems for this exam', { exam: { examId: 'exam-1' } }],
    ]) {
      const res = await ask(token, message, extra);
      expect(res.status, message).toBe(200);
      expect(res.body.skill, message).toBe('chat');
      expect(res.body.reply, message).toBeTruthy();
    }
  });

  it('keeps a draft tool payload on the stored reply so a reload can apply it', async () => {
    const draft = await ask(token, 'Draft a geometry problem', { page: '/write' });
    expect(draft.status).toBe(200);
    expect(draft.body.proposal.type).toBe('draft');
    expect(draft.body.proposal.topic).toBe('Geometry');
    const detail = await proxy('get', `/ai/scout/threads/${draft.body.threadId}`, token);
    const reply = detail.body.thread.messages.find((row) => row.role === 'assistant');
    expect(reply.trace.proposal).toBe('draft');
    expect(reply.trace.payload).toMatchObject({
      type: 'draft',
      statement: draft.body.proposal.statement,
    });
  });

  it('records a proposal decision once and a rating on the reply', async () => {
    const tikz = await ask(token, 'Draw a tikz triangle');
    const detail = await proxy('get', `/ai/scout/threads/${tikz.body.threadId}`, token);
    const messageId = detail.body.thread.messages.find((row) => row.role === 'assistant').id;
    const proposalId = `${messageId}:0`;

    const decided = await proxy('patch', `/ai/scout/messages/${messageId}/actions`, token, {
      proposalId,
      decision: 'accept',
    });
    expect(decided.status).toBe(200);
    expect(decided.body.actions[proposalId].decision).toBe('accept');

    const again = await proxy('patch', `/ai/scout/messages/${messageId}/actions`, token, {
      proposalId,
      decision: 'accept',
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_DECIDED');

    const rated = await proxy('post', `/ai/scout/turns/${messageId}/feedback`, token, {
      rating: 'up',
    });
    expect(rated.status).toBe(200);
    expect(rated.body.feedback.rating).toBe('up');

    const after = await proxy('get', `/ai/scout/threads/${tikz.body.threadId}`, token);
    const stored = after.body.thread.messages.find((row) => row.id === messageId);
    expect(stored.actions[proposalId].decision).toBe('accept');
    expect(stored.actions.feedback.rating).toBe('up');
  });

  it('answers an open question with the live model and the page context', async () => {
    const res = await ask(token, 'How should I pace an AIME set?');
    expect(res.status).toBe(200);
    expect(res.body.reply).toContain('How should I pace an AIME set?');
    expect(res.body.reply.startsWith('Scout:')).toBe(true);
    const call = model.callNvidiaNim.mock.calls.at(-1)[0];
    expect(call.messages[0].role).toBe('system');
    expect(call.messages[0].content).toContain('Scout');
    expect(call.messages.at(-1).content).toContain('[Current Page Context: /scout]');
  });

  it('answers what it can do through the model, not a fixed script', async () => {
    const res = await ask(token, 'What can you do?');
    expect(res.status).toBe(200);
    expect(res.body.reply).toContain('Scout:');
    expect(res.body.reply).not.toContain('I propose; you approve');
    expect(model.callNvidiaNim).toHaveBeenCalled();
  });

  it('says so plainly when the model cannot answer', async () => {
    model.callNvidiaNim.mockRejectedValueOnce(
      Object.assign(new Error('AI_OFFLINE'), { code: 'AI_OFFLINE' })
    );
    const res = await ask(token, 'How should I pace an AIME set?');
    expect(res.status).toBe(200);
    expect(res.body.reply).toContain('Scout is offline right now');
  });

  it('retries one reply and edits a question without leaving duplicate rows', async () => {
    const first = await ask(token, 'First demo question');
    const threadId = first.body.threadId;
    await ask(token, 'Second demo question', {}, threadId);
    const before = await proxy('get', `/ai/scout/threads/${threadId}`, token);
    const rows = before.body.thread.messages;
    expect(rows).toHaveLength(4);

    const retried = await proxy('post', '/ai/scout/turns', token, {
      threadId,
      revision: { mode: 'retry', messageId: rows[3].id, expectedTailId: rows[3].id },
    });
    expect(retried.status).toBe(200);
    expect(retried.body.thread.messages).toHaveLength(4);
    expect(retried.body.thread.messages[2].content).toBe('Second demo question');
    expect(retried.body.thread.messages[3].content).not.toBe(rows[3].id);
    expect(retried.body.thread.messages[3].content).toContain('Second demo question');

    const edited = await proxy('post', '/ai/scout/turns', token, {
      threadId,
      message: 'Edited demo question',
      revision: { mode: 'edit', messageId: rows[0].id, expectedTailId: retried.body.thread.messages[3].id, discardLater: true },
    });
    expect(edited.status).toBe(200);
    const after = await proxy('get', `/ai/scout/threads/${threadId}`, token);
    expect(after.body.thread.messages).toHaveLength(2);
    expect(after.body.thread.messages[0].content).toBe('Edited demo question');

    const stale = await proxy('post', '/ai/scout/turns', token, {
      threadId,
      revision: { mode: 'retry', messageId: after.body.thread.messages[1].id, expectedTailId: 'old-tail' },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('THREAD_CHANGED');
  });

  it('compacts a long demo chat and sends its summary to the model', async () => {
    process.env.PROSE_SCOUT_COMPACT_TURNS = '4';
    let res = await ask(token, 'Question 1');
    const threadId = res.body.threadId;
    for (let i = 2; i <= 4; i += 1) {
      res = await ask(token, `Question ${i}`, {}, threadId);
    }
    expect(res.body.compaction).toMatchObject({ compacted: true, folded: 2 });
    const detail = await proxy('get', `/ai/scout/threads/${threadId}`, token);
    expect(detail.body.thread.summary).toContain('Earlier in this thread:');
    expect(detail.body.thread.messages).toHaveLength(8);

    await ask(token, 'Question 5', {}, threadId);
    const sent = model.callNvidiaNim.mock.calls.at(-1)[0].messages;
    const summaryRow = sent.find((row) => row.content.includes('Earlier chat summary'));
    expect(summaryRow?.role).toBe('user');
    expect(summaryRow.content).toMatch(/reference only/i);
  });

  it('answers the dock path with the same turn as the Scout page', async () => {
    const page = await ask(token, 'Take me to a geo problem around 1200 elo');
    const dock = await proxy('post', '/ai/scout', token, {
      message: 'Take me to a geo problem around 1200 elo',
      context: { page: '/scout' },
    });
    expect(dock.status).toBe(200);
    expect(dock.body.reply).toBe(page.body.reply);
    expect(dock.body.action).toEqual(page.body.action);
  });
});
