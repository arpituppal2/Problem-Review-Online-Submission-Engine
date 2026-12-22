// Demo parity for the global ⌘K content search (GET /search?q=). The demo
// fixtures store latex/name as plaintext, so content matches work in addition
// to the id/topic/type matches the encrypted real route uses. These pin the
// grouped shape the CommandPalette renders: { problems, exams, topics }.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) => {
  const req = request(app);
  return req[method]('/api/demo/proxy').query({ __demoPath: path }).set('Authorization', `Bearer ${token}`);
};

describe('demo global content search', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('returns the grouped shape for an empty query', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/search?q=', token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      problems: [],
      exams: [],
      topics: [],
      people: [],
      conversations: [],
    });
  });

  it('matches a person by initials code', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/search?q=JL', token);
    expect(res.status).toBe(200);
    const hit = res.body.people.find((p) => p.initials === 'JL');
    expect(hit).toBeTruthy();
    expect(typeof hit.name).toBe('string');
  });

  it('matches a displayId and returns the problem with a snippet', async () => {
    resetBurstBudget();
    // Display IDs are policy-derived (author prefix + per-prefix counter), so the
    // fixture id 'I-0001' is rekeyed on session init and the original is kept as
    // an alias. Query by alias and assert the current displayId, not the literal.
    const res = await proxy('get', '/search?q=I-0001', token);
    expect(res.status).toBe(200);
    expect(res.body.problems.length).toBeGreaterThan(0);
    const hit = res.body.problems[0];
    expect(hit.displayId).toBeTruthy();
    expect(hit.examType).toBeTruthy();
    expect(typeof hit.snippet).toBe('string');
    expect(typeof hit.author).toBe('string');
  });

  it('matches a topic and returns it in the topics group', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/search?q=Algebra', token);
    expect(res.status).toBe(200);
    expect(res.body.topics).toContain('Algebra');
    expect(res.body.problems.some((p) => (p.topics || []).includes('Algebra'))).toBe(true);
  });

  it('matches only conversations the demo member belongs to', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/search?q=Design', token);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.conversations)).toBe(true);
    expect(
      res.body.conversations.some((conversation) =>
        /design/i.test(conversation.title)
      )
    ).toBe(true);
    for (const conversation of res.body.conversations) {
      expect(conversation.id).toBeTruthy();
      expect(conversation.memberCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('matches an exam by name and returns round metadata', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/search?q=Review', token);
    expect(res.status).toBe(200);
    expect(res.body.exams.length).toBeGreaterThan(0);
    const first = res.body.exams[0];
    expect(typeof first.id).toBe('string');
    expect(typeof first.name).toBe('string');
  });
});
