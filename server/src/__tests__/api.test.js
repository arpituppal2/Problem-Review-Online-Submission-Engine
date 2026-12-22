// E3 integration smoke: boots the full Express app via supertest (no listen).
// DB-dependent assertions tolerate the DB being up (CI service container) or
// down (local without Docker) so the suite is green in both environments;
// the /health/db state is asserted, not assumed.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('app boot (supertest smoke)', () => {
  it('responds on GET /health', async () => {
    const res = await request(app).get('/health');
    expect([200, 503]).toContain(res.status);
    expect(res.headers['content-type'] || '').toContain('json');
  });

  it('reports the database state on GET /health/db', async () => {
    const res = await request(app).get('/health/db');
    expect([200, 503]).toContain(res.status);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await request(app).get('/api/this-route-does-not-exist');
    expect(res.status).toBe(404);
  });

  it('returns public pricing config without auth', async () => {
    const res = await request(app).get('/api/public/pricing');
    expect([200, 503]).toContain(res.status);
  });
});

describe('request-id correlation (dx8)', () => {
  it('emits a unique x-request-id header per response', async () => {
    const a = await request(app).get('/health');
    const b = await request(app).get('/health');
    expect(a.headers['x-request-id']).toBeTruthy();
    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });

  it('honors a client-provided x-request-id for tracing', async () => {
    const res = await request(app).get('/health').set('x-request-id', 'client-trace-123');
    expect(res.headers['x-request-id']).toBe('client-trace-123');
  });

  it('caps an overlong client id at 64 chars', async () => {
    const long = 'x'.repeat(200);
    const res = await request(app).get('/health').set('x-request-id', long);
    expect(res.headers['x-request-id'].length).toBe(64);
  });
});
