// The maintenance gate is a kill switch, and its exempt list is the only exit
// from it. Two of those entries are load-bearing rather than convenient: the
// owner mints the owner-mode token that unlocks the panel through
// POST /api/auth/login, and the login page cannot reach that endpoint without
// first asking GET /api/auth/validate-team-code/:code. Exempting login while
// leaving the team-code step gated answered the owner's very first request 503
// and trapped them out of the surface that turns maintenance off — the same
// lockout the exempt list exists to prevent, one step further out.
//
// DB-free: `lib/db.js` is mocked, so this runs in the default suite.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/db.js', () => ({
  default: {
    platformSetting: { findUnique: vi.fn(async () => ({ value: 'true' })) },
    user: { findUnique: vi.fn(async () => null) },
  },
}));

const { maintenanceGate, MAINTENANCE_ERROR_CODE } = await import('../middleware/maintenance.js');

const OWNER_CODE = 'THISISMYOWNERPANEL';

// Minimal request/response shapes the gate reads and writes.
const run = async (path, { method = 'GET', headers = {} } = {}) => {
  const req = {
    path,
    method,
    originalUrl: path,
    headers,
    requestId: 'test-request',
  };
  const res = { locals: {}, statusCode: null, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.body = body;
    return res;
  };

  let nexted = false;
  await maintenanceGate(req, res, () => {
    nexted = true;
  });
  return { nexted, statusCode: res.statusCode, body: res.body };
};

describe('maintenance gate exempt paths', () => {
  it('keeps the whole owner login path reachable while the app is locked', async () => {
    const reachable = [
      '/health',
      '/health/db',
      '/api/public/maintenance',
      `/api/auth/validate-team-code/${OWNER_CODE}`, // the login page's first call
      '/api/auth/login', // mints the owner-mode token
      '/api/auth/me', // session bootstrap after that token lands
      '/api/prose-owner/maintenance', // the switch itself
    ];

    for (const path of reachable) {
      const result = await run(path);
      expect(result.nexted, `${path} must be reachable during maintenance`).toBe(true);
      expect(result.statusCode, `${path} must not be answered by the gate`).toBeNull();
    }
  });

  it('still locks every data surface', async () => {
    const locked = [
      '/api/views',
      '/api/user/notifications',
      '/api/exams',
      '/api/discussions/team-chat',
      '/api/auth/logout',
      '/api/auth/register',
    ];

    for (const path of locked) {
      const result = await run(path);
      expect(result.nexted, `${path} must stay gated`).toBe(false);
      expect(result.statusCode, `${path} must be 503`).toBe(503);
      expect(result.body?.error?.code, `${path} must report the maintenance code`).toBe(
        MAINTENANCE_ERROR_CODE
      );
    }
  });

  it('does not let a bare prefix match reach past the exemption', async () => {
    // The prefix exemption is exact-segment: a path that merely starts with the
    // exempt string must not inherit it.
    const result = await run('/api/auth/validate-team-code-anything/secret');
    expect(result.nexted).toBe(false);
    expect(result.statusCode).toBe(503);
  });
});
