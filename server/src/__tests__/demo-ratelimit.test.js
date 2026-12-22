// Regression: the demo proxy carries the ENTIRE demo app's traffic through one
// route (client/src/utils/DemoContext.jsx rewrites every /api/* call to
// /demo/proxy?__demoPath=...). A tight 20/min limit on that route made normal
// demo browsing 429 ("Too many demo requests") — a reviewer clicking through
// dashboard → inventory → exams → registry easily exceeds 20 requests a minute.
// The fix keeps session creation strict and gives the proxy a generous budget.
// This test pins that the proxy survives 25 requests, so the 20/min foot-gun
// cannot silently return.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

describe('demo mode rate limiting', () => {
  beforeEach(() => resetBurstBudget());

  it('creates a demo session', async () => {
    const res = await request(app).post('/api/demo/session').send({});
    expect(res.status).toBe(200);
    expect(res.body?.token).toBeTruthy();
  });

  it('serves 25 proxied requests (proxy budget is generous, not 20/min)', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    expect(session.status).toBe(200);
    const token = session.body.token;

    const statuses = [];
    for (let i = 0; i < 25; i++) {
      // The global burst limiter is 20 req/s; clear it each iteration so a
      // 429 here can only come from the demo proxy limiter (the thing under
      // test), never the burst limiter.
      resetBurstBudget();
      const res = await request(app)
        .get('/api/demo/proxy')
        .query({ __demoPath: '/config' })
        .set('Authorization', `Bearer ${token}`);
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429)).toHaveLength(0);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });
});
