import { describe, it, expect } from 'vitest';
import { sendError, badRequest, notFound, forbidden } from '../lib/apiError.js';

const makeRes = (requestId) => ({
  locals: { requestId },
  statusCode: 0,
  body: null,
  status(c) {
    this.statusCode = c;
    return this;
  },
  json(b) {
    this.body = b;
    return this;
  },
});

describe('sendError (dx6 envelope)', () => {
  it('returns the structured envelope with defaults', () => {
    const res = makeRes();
    const out = sendError(res);
    expect(res.statusCode).toBe(500);
    expect(out).toBe(res);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' } });
  });

  it('includes code, message, and requestId', () => {
    const res = makeRes('rid-abc');
    sendError(res, 500, 'ADMIN_FETCH_FAILED', 'Failed to fetch users');
    expect(res.body).toEqual({
      error: { code: 'ADMIN_FETCH_FAILED', message: 'Failed to fetch users', requestId: 'rid-abc' },
    });
  });

  it('includes details when provided and omits requestId when absent', () => {
    const res = makeRes();
    sendError(res, 400, 'BAD_INPUT', 'Invalid fields', { field: 'email' });
    expect(res.body).toEqual({
      error: { code: 'BAD_INPUT', message: 'Invalid fields', details: { field: 'email' } },
    });
    expect(res.body.error).not.toHaveProperty('requestId');
  });

  it('convenience helpers set the right statuses', () => {
    const a = makeRes();
    badRequest(a, 'BAD', 'nope');
    expect(a.statusCode).toBe(400);

    const b = makeRes();
    notFound(b, 'MISSING', 'gone');
    expect(b.statusCode).toBe(404);

    const c = makeRes();
    forbidden(c, 'NO', 'denied');
    expect(c.statusCode).toBe(403);
  });
});
