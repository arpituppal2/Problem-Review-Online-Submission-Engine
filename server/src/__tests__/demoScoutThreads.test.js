// Demo parity for Scout conversations. The quick-access row is fed by the same
// /ai/scout/threads API production uses, so demo mode needs a real in-memory
// thread store rather than a label-only fixture. These pin the contract the
// client depends on: turns create threads, recency is strictly ordered, an older
// thread moves forward when reused, archive is a state flag, and detail/delete
// round-trip.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// Open-ended demo turns are answered by the live Scout's model; the tests
// never reach the provider.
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

describe('demo Scout conversations', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    model.callNvidiaNim.mockReset();
    model.callNvidiaNim.mockImplementation(async ({ messages }) => {
      const last = [...messages].reverse().find((row) => row.role === 'user');
      return { content: `Scout: ${last?.content || ''}` };
    });
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('creates real threads, orders them by recency, archives, reads and deletes', async () => {
    const created = [];
    for (const title of ['Alpha review order', 'Beta lattice hint', 'Gamma exam slot', 'Delta proof check']) {
      const turn = await proxy('post', '/ai/scout/turns', token, { message: title });
      expect(turn.status).toBe(200);
      expect(turn.body.threadId).toBeTruthy();
      created.push(turn.body.threadId);
    }

    let list = await proxy('get', '/ai/scout/threads?limit=12', token);
    expect(list.status).toBe(200);
    expect(list.body.threads.slice(0, 4).map((row) => row.title)).toEqual([
      'Delta proof check',
      'Gamma exam slot',
      'Beta lattice hint',
      'Alpha review order',
    ]);

    // Reusing the oldest thread is a new turn, not a list reorder.
    const reused = await proxy('post', '/ai/scout/turns', token, {
      threadId: created[0],
      message: 'One more look at Alpha',
    });
    expect(reused.status).toBe(200);
    list = await proxy('get', '/ai/scout/threads', token);
    expect(list.body.threads.slice(0, 4).map((row) => row.title)).toEqual([
      'Alpha review order',
      'Delta proof check',
      'Gamma exam slot',
      'Beta lattice hint',
    ]);

    const archived = await proxy('patch', `/ai/scout/threads/${created[3]}`, token, {
      archived: true,
    });
    expect(archived.status).toBe(200);
    expect(archived.body.thread.archivedAt).toBeTruthy();

    const detail = await proxy('get', `/ai/scout/threads/${created[0]}`, token);
    expect(detail.status).toBe(200);
    expect(detail.body.thread.title).toBe('Alpha review order');
    const contents = detail.body.thread.messages.map((row) => row.content);
    expect(contents).toHaveLength(4);
    expect(contents[0]).toBe('Alpha review order');
    expect(contents[2]).toBe('One more look at Alpha');
    // Each turn answers in its own words: the old fixed demo line is gone, and
    // the reply is stored so a reload shows the same turn.
    expect(contents[1]).toContain('Alpha review order');
    expect(contents[3]).toContain('One more look at Alpha');
    expect(contents[1]).not.toBe(contents[3]);

    for (const threadId of created) {
      const removed = await proxy('delete', `/ai/scout/threads/${threadId}`, token);
      expect(removed.status).toBe(200);
    }
    const empty = await proxy('get', '/ai/scout/threads', token);
    expect(empty.body.threads).toEqual([]);
  });

  it('deletes, edits and clears demo memory notes in the session store', async () => {
    const first = await proxy('post', '/ai/scout/memories', token, {
      kind: 'format',
      key: 'preferred_nt_topic',
      value: 'Dislikes coordinate-bash Geometry',
    });
    expect(first.status).toBe(200);
    expect(first.body.memory.kind).toBe('instruction');
    expect(first.body.memory.value).toBe('Dislikes coordinate-bash Geometry');
    const reclassified = await proxy('post', '/ai/scout/memories', token, {
      kind: 'format',
      key: 'preferred_nt_topic',
      value: 'Dislikes coordinate-bash Geometry',
    });
    expect(reclassified.status).toBe(200);
    expect(reclassified.body.memory.id).toBe(first.body.memory.id);
    expect(reclassified.body.memory.kind).toBe('instruction');
    const afterReclassify = await proxy('get', '/ai/scout/memories', token);
    expect(afterReclassify.body.memories).toHaveLength(1);
    const second = await proxy('post', '/ai/scout/memories', token, {
      kind: 'about',
      key: 'team',
      value: 'Writes combinatorics for a university team.',
    });
    expect(second.status).toBe(200);

    const edited = await proxy('patch', `/ai/scout/memories/${second.body.memory.id}`, token, {
      value: 'Writes algebra for a university team.',
    });
    expect(edited.status).toBe(200);
    expect(edited.body.memory.value).toBe('Writes algebra for a university team.');

    const removed = await proxy('delete', `/ai/scout/memories/${first.body.memory.id}`, token);
    expect(removed.status).toBe(200);
    expect(removed.body.deleted).toBe(true);
    const afterOne = await proxy('get', '/ai/scout/memories', token);
    expect(afterOne.body.memories.map((row) => row.id)).toEqual([second.body.memory.id]);

    const cleared = await proxy('delete', `/ai/scout/memories/${second.body.memory.id}`, token);
    expect(cleared.status).toBe(200);
    const empty = await proxy('get', '/ai/scout/memories', token);
    expect(empty.body.memories).toEqual([]);
    const missing = await proxy('delete', '/ai/scout/memories/not-a-note', token);
    expect(missing.status).toBe(404);
  });

  it('keeps a revealed demo solution available to Scout on the problem page', async () => {
    const revealed = await proxy('get', '/problems/I-0040?reveal=1&field=solution', token);
    expect(revealed.status).toBe(200);
    expect(revealed.body.solution).toContain('Fix one of the four people');

    let seenMessages = [];
    model.callNvidiaNim.mockImplementationOnce(async ({ messages }) => {
      seenMessages = messages;
      return { content: 'Here is the solution walkthrough.' };
    });
    const turn = await proxy('post', '/ai/scout/turns', token, {
      message: 'walk me through the solution here on DR-0005',
      context: { page: '/problem/DR-0005' },
    });
    expect(turn.status).toBe(200);
    expect(turn.body.reply).toBe('Here is the solution walkthrough.');
    const system = seenMessages.find((row) => row.role === 'system')?.content || '';
    const allText = seenMessages
      .map((row) => (typeof row.content === 'string' ? row.content : JSON.stringify(row.content)))
      .join('\n');
    expect(allText).toContain('Fix one of the four people');
    expect(system).not.toContain('REVIEW_LOCK');
    expect(system).toContain('math verification yourself step by step');
  });

  it('retargets a Write Problem Scout question when the problem is published', async () => {
    const turn = await proxy('post', '/ai/scout/turns', token, {
      message: 'can you fix the typo of minimum',
      context: {
        page: '/write',
        draft: { draftId: 'draft-cp', latex: 'Find the smallest positive integer minimum.' },
      },
    });
    expect(turn.status).toBe(200);
    const threadId = turn.body.threadId;

    const published = await proxy('post', '/problems', token, {
      latex: 'Find the smallest positive integer minimum.',
      solution: 'Check all residues.',
      answer: '5',
      difficulty: '6',
      topics: ['Number Theory'],
      sourceDraftKeys: ['draft-cp'],
    });
    expect(published.status).toBe(200);
    expect(published.body.id).toBeTruthy();
    expect(published.body.displayId).toBeTruthy();

    const detail = await proxy('get', `/ai/scout/threads/${threadId}`, token);
    expect(detail.status).toBe(200);
    const question = detail.body.thread.messages.find((row) => row.role === 'user');
    expect(question.trace.context).toEqual({
      page: `/problem/${published.body.id}`,
      problemId: published.body.id,
      problemDisplayId: published.body.displayId,
      displayId: published.body.displayId,
    });
  });

  it('ignores client-supplied reveal flags and solution text for unrevealed demo problems', async () => {
    const turn = await proxy('post', '/ai/scout/turns', token, {
      message: 'walk me through the solution here on DR-0005',
      context: {
        page: '/problem/DR-0005',
        solutionRevealed: true,
        answerRevealed: true,
        solution: 'FAKE CLIENT SOLUTION',
        answer: 'FAKE CLIENT ANSWER',
        problem: { id: 'I-0040', solution: 'FAKE PROBLEM SOLUTION' },
      },
    });
    expect(turn.status).toBe(200);
    expect(model.callNvidiaNim).not.toHaveBeenCalled();
    expect(turn.body.reply).toMatch(/will not give|under review/i);
    expect(JSON.stringify(turn.body)).not.toContain('FAKE CLIENT SOLUTION');
    expect(JSON.stringify(turn.body)).not.toContain('FAKE PROBLEM SOLUTION');
    expect(JSON.stringify(turn.body)).not.toContain('Fix one of the four people');
  });
});
