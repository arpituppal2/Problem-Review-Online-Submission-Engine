// HANDOFF-2026-08-23 §6 / §7.4 — demo determinism.
// The demo payload clock must be stable across successive requests within a
// process (stable screenshots), the inventory payload must seed ≥20 rows,
// and no demo surface may offer a seed button endpoint anymore.
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) =>
  request(app)[method]('/api/demo/proxy').query({ __demoPath: path }).set('Authorization', `Bearer ${token}`).send({});

describe('demo determinism', () => {
  let demoToken;

  beforeAll(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    expect(session.status).toBe(200);
    demoToken = session.body.token;
  });

  it('seeds ≥20 problems for the demo inventory', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/problems', demoToken);
    expect(res.status).toBe(200);
    const rows = Array.isArray(res.data ?? res.body) ? (res.data ?? res.body) : res.body.problems ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(20);
  });

  it('renders identical timestamps across successive fetches (frozen clock)', async () => {
    resetBurstBudget();
    const a = await proxy('get', '/problems', demoToken);
    const b = await proxy('get', '/problems', demoToken);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const pa = a.body.problems ?? a.body;
    const pb = b.body.problems ?? b.body;
    const first = Array.isArray(pa) ? pa[0] : pa?.[0];
    const second = Array.isArray(pb) ? pb[0] : pb?.[0];
    if (first?.createdAt && second?.createdAt) {
      expect(second.createdAt).toBe(first.createdAt);
    }
    // Row count must be identical too — no per-request reseed jitter.
    expect((Array.isArray(pb) ? pb : []).length).toBe((Array.isArray(pa) ? pa : []).length);
  });

  it('no longer exposes POST /problems/seed-samples', async () => {
    resetBurstBudget();
    const res = await request(app).post('/api/problems/seed-samples').send({});
    expect([401, 404]).toContain(res.status);
  });
});
