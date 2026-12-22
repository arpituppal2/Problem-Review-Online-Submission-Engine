// Demo coherence gate.
//
// 1. Every seeded problem uses the author-initials display id while retaining
//    its stable internal id as an alias, so rows, deep links, and exam slots
//    all resolve to the same item.
// 2. Seeded discussion posts mention items by label ("@[I-0007]"). The demo
//    serializer must resolve those into real problem rows so the UI can render
//    a link instead of the raw bracket token.

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { makeDemoState } from '../routes/demo.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`);
};

describe('demo id and mention coherence', () => {
  it('labels every seeded problem with an author-initials id and keeps the old id as an alias', () => {
    const state = makeDemoState();
    const all = [...state.problems.current, ...state.archived.current];
    expect(all.length).toBeGreaterThan(0);
    for (const problem of all) {
      expect(problem.displayId, `problem ${problem.id}`).toMatch(/^[A-Z]{2}-\d{4}$/);
      expect(problem.displayIdAliases, `problem ${problem.id}`).toContain(problem.id);
    }
  });

  it('serves cockpit queue rows with initials display ids', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const res = await proxy('get', '/stats/cockpit', session.body.token);
    expect(res.status).toBe(200);
    const rows = [...(res.body.reviewQueue || []), ...(res.body.needsReview || [])];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.displayId, `row ${row.id}`).toMatch(/^[A-Z]{2}-\d{4}$/);
    }
  });

  it('resolves a seeded title mention to the problem row it names', async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    const res = await proxy('get', '/discussions/posts', session.body.token);
    expect(res.status).toBe(200);
    const post = res.body.find((entry) => (entry.title || '').includes('@[I-0007]'));
    expect(post).toBeTruthy();
    const mention = (post.mentions || []).find((entry) => entry.token === 'I-0007');
    expect(mention).toMatchObject({
      kind: 'problem',
      label: 'JL-0003',
      problem: { id: 'I-0007', displayId: 'JL-0003' },
    });
  });
});
