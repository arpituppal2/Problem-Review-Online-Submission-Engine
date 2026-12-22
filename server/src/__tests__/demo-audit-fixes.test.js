// Focused checks for the public demo audit fixes: owner surfaces are closed,
// demo Scout notes stay per session/browser local state, review queues redact
// keys and block self/duplicate reviews, and seeded answers are correct.
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import { makeDemoState } from '../routes/demo.js';

const proxy = (method, path, token, body) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`)
    .send(body);
};

const newSession = async () => {
  resetBurstBudget();
  const res = await request(app).post('/api/demo/session').send({});
  expect(res.status).toBe(200);
  expect(res.body.token).toBeTruthy();
  return res.body.token;
};

describe('demo audit fixes', () => {
  let token;

  beforeEach(async () => {
    token = await newSession();
  });

  it('rejects every owner route even with demo owner headers', async () => {
    for (const [method, path] of [
      ['get', '/prose-owner/workspaces'],
      ['get', '/prose-owner/users'],
      ['get', '/prose-owner/audit-log'],
      ['get', '/prose-owner/data-integrity'],
      ['post', '/prose-owner/ai-strike-reset'],
      ['post', '/prose-owner/ratings/reset'],
    ]) {
      resetBurstBudget();
      const req = proxy(method, path, token, method === 'post' ? {} : undefined)
        .set('x-prose-owner', 'true')
        .set('x-owner-mode', 'true')
        .set('x-owner-code', 'DEMO-OWNER-2026');
      const res = await req;
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
    }
  });

  it('contains demo owner data for future demo-only surfaces without touching production', () => {
    const state = makeDemoState();
    expect(state.owner.users.length).toBeGreaterThan(0);
    expect(state.owner.users[0]).toMatchObject({
      id: expect.any(String),
      email: expect.any(String),
      workspaces: expect.any(Array),
    });
    expect(state.owner.dataIntegrity.totals).toMatchObject({
      duplicateKeyGroups: 0,
      keySwapRevisions: 0,
      problems: expect.any(Number),
    });
  });

  it('keeps demo Scout threads and memories isolated per session and restores them from a local snapshot', async () => {
    const first = await newSession();
    resetBurstBudget();
    const saved = await request(app)
      .put('/api/demo/scout-state')
      .set('Authorization', `Bearer ${first}`)
      .send({
        threads: [
          {
            id: 'thread-local-1',
            title: 'Visitor A notes',
            messages: [{ id: 'm1', role: 'user', content: 'hello' }],
          },
        ],
        memories: [{ id: 'mem-local-1', key: 'style', value: 'prefers hints', kind: 'about' }],
      });
    expect(saved.status).toBe(200);
    expect(saved.body.threads).toHaveLength(1);
    expect(saved.body.memories).toHaveLength(1);

    // A different visitor's fresh session must not see them.
    const second = await newSession();
    const other = await request(app)
      .get('/api/demo/scout-state')
      .set('Authorization', `Bearer ${second}`);
    expect(other.status).toBe(200);
    expect(other.body.threads).toEqual([]);
    expect(other.body.memories).toEqual([]);

    // Starting a new session with this visitor's saved localStorage snapshot
    // restores their notes without any server-side per-visitor store.
    resetBurstBudget();
    const restoredSession = await request(app)
      .post('/api/demo/session')
      .send({
        scoutState: {
          threads: [{ id: 'thread-local-2', title: 'Restored chat', messages: [] }],
          memories: [{ id: 'mem-local-2', key: 'tone', value: 'direct', kind: 'about' }],
        },
      });
    expect(restoredSession.status).toBe(200);
    const restored = await request(app)
      .get('/api/demo/scout-state')
      .set('Authorization', `Bearer ${restoredSession.body.token}`);
    expect(restored.body.threads[0].title).toBe('Restored chat');
    expect(restored.body.memories[0].value).toBe('direct');
  });

  it('redacts answers and notes from the demo review queue', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/feedback/reviewable', token);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    for (const row of res.body) {
      expect(row).not.toHaveProperty('answer');
      expect(row).not.toHaveProperty('solution');
      expect(row).not.toHaveProperty('notes');
      expect(row).not.toHaveProperty('sourceNotes');
    }

    resetBurstBudget();
    const next = await proxy('get', '/feedback/next', token);
    expect(next.status).toBe(200);
    if (next.body) {
      expect(next.body).not.toHaveProperty('answer');
      expect(next.body).not.toHaveProperty('solution');
    }
  });

  it('blocks self-review and duplicate review in the demo', async () => {
    resetBurstBudget();
    const self = await proxy('post', '/feedback', token, {
      problemId: 'I-0001',
      items: [{ text: 'Self endorsement', type: 'Endorse' }],
    });
    expect(self.status).toBe(403);

    resetBurstBudget();
    const first = await proxy('post', '/feedback', token, {
      problemId: 'I-0005',
      items: [{ text: 'Clear statement', type: 'Endorse' }],
    });
    expect(first.status).toBe(200);

    resetBurstBudget();
    const duplicate = await proxy('post', '/feedback', token, {
      problemId: 'I-0005',
      items: [{ text: 'Second review', type: 'Endorse' }],
    });
    expect(duplicate.status).toBe(409);
  });

  it('deletes demo support tickets instead of returning 501', async () => {
    resetBurstBudget();
    const created = await proxy('post', '/support/tickets', token, {
      subject: 'Demo ticket',
      body: 'Delete me',
    });
    expect(created.status).toBe(200);
    resetBurstBudget();
    const removed = await proxy('delete', `/support/tickets/${created.body.id}`, token);
    expect(removed.status).toBe(200);
    expect(removed.body.ok).toBe(true);
  });

  it('uses corrected math in the seed and client exam fixture', () => {
    const seed = readFileSync(new URL('../scripts/seed-demo.js', import.meta.url), 'utf8');
    expect(seed).toContain("answer: '48'");
    expect(seed).toContain('BX = s - b = 6$ and $XC = s - c = 8$');
    expect(seed).toContain("answer: '333'");
    expect(seed).toContain("answer: '1017088'");

    const exams = readFileSync(
      new URL('../../../client/src/v2/lib/exams.js', import.meta.url),
      'utf8'
    );
    const cp0031 = exams.match(/\{ code: 'CP-0031'[^\n]+\}/);
    expect(cp0031?.[0]).toContain("answer: '7'");
  });
});
