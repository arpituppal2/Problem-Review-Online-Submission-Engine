// Regression: the demo proxy had no /stats/cockpit or /registry/* handlers, so
// the Director Cockpit rendered empty ("0 problems written") and the Registry's
// "Index" column + "Similar problems" rail were silently empty — despite the
// demo seeding 21 problems, 3 exams, and a Hall of Fame. These pin the handlers
// so the cockpit and registry surfaces cannot silently regress to the `[]`
// fallback.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token, body) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`)
    .send(body);
};

describe('demo cockpit + registry', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('serves a populated cockpit strip + timeline', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/stats/cockpit', token);
    expect(res.status).toBe(200);
    const strip = res.body.strip;
    expect(strip).toBeTruthy();
    expect(strip.written).toBeGreaterThan(0);
    expect(strip.totalExams).toBe(6);
    expect(strip.examsAssembling).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(res.body.timeline)).toBe(true);
    expect(res.body.timeline.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.writers)).toBe(true);
    expect(res.body.writers.length).toBeGreaterThan(0);
    expect(res.body.reviewQueue.length).toBeGreaterThan(0);
    expect(res.body.reviewQueue.every((p) => Number.isFinite(Number(p.eloRating)))).toBe(true);
    // The queue is work for this reviewer: their own problems and anything
    // they already reviewed (I-0008 carries demo-user's fb6) stay out.
    expect(res.body.reviewQueue.map((p) => p.id)).not.toContain('I-0008');
    expect(res.body.reviewQueue.every((p) => p.authorId !== 'demo-user')).toBe(true);
    expect(res.body.needsReview.every((p) => Number.isFinite(Number(p.eloRating)))).toBe(true);
  });

  it('serves registry embedding status for requested ids', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/registry/status?ids=I-0001,I-0002,I-0003', token);
    expect(res.status).toBe(200);
    expect(res.body.statuses).toEqual({
      'I-0001': 'indexed',
      'I-0002': 'indexed',
      'I-0003': 'indexed',
    });
    expect(res.body.embeddingConfigured).toBe(false);
  });

  it('serves metadata-similar candidates for the registry rail', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/registry/similar/I-0001', token);
    expect(res.status).toBe(200);
    // Display ids match the seed ids (I-0001) so every surface shows the same
    // label; `id` remains the stable identifier.
    expect(res.body.source.id).toBe('I-0001');
    expect(res.body.fallback).toBe(true);
    expect(Array.isArray(res.body.candidates)).toBe(true);
    expect(res.body.candidates.length).toBeGreaterThan(0);
    const first = res.body.candidates[0];
    expect(typeof first.displayId).toBe('string');
    expect(typeof first.latex).toBe('string');
    expect(typeof first.author).toBe('string');
    expect(typeof first.reuseCount).toBe('number');
    // Self is excluded.
    expect(res.body.candidates.every((c) => c.id !== 'I-0001')).toBe(true);
  });

  it('returns 404 for an unknown registry problem', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/registry/similar/does-not-exist', token);
    expect(res.status).toBe(404);
  });
});
