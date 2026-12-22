// The roster (Settings → Members) links each row to that member's profile, and
// the profile page reads the member through GET /api/admin/users/:id. Two
// properties have to hold for that link to be safe: the lookup is scoped to the
// caller's own organization, and a user from anywhere else is a 404 rather than
// a 403 (a 403 would confirm the account exists). Authorization itself is
// pinned structurally — dropping the gate must fail a test.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'manager';
    next();
  },
  requireAdmin: (_req, _res, next) => next(),
  requireManager: (_req, _res, next) => next(),
}));
vi.mock('../lib/db.js', () => {
  const db = {
    organizationMembership: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});
vi.mock('../lib/organization.js', async (original) => ({
  ...(await original()),
  getCurrentOrganization: vi.fn(async () => ({ id: 'org', name: 'Org', settings: {} })),
}));
import db from '../lib/db.js';
import adminRouter from '../routes/admin.js';

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);

const member = {
  id: 'member-1',
  email: 'member@example.test',
  firstName: 'Mem',
  lastName: 'Ber',
  initials: 'MB',
  isAdmin: false,
  disabled: false,
  pageAccess: {},
  createdAt: new Date('2026-01-02T00:00:00.000Z'),
  _count: { problems: 2, feedbacks: 1 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/admin/users/:id (member profile opened from the roster)', () => {
  it('returns the same member model the roster list uses', async () => {
    db.organizationMembership.findFirst.mockResolvedValue({
      id: 'membership-1',
      userId: member.id,
      organizationId: 'org',
      role: 'contributor',
      status: 'approved',
      pageAccess: {},
      user: member,
    });

    const res = await request(app).get('/api/admin/users/member-1');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: member.id, role: 'contributor', status: 'approved' });
    expect(res.body.membership).toBeTruthy();
    expect(db.organizationMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'member-1', organizationId: 'org' } })
    );
  });

  it('404s rather than 403s when the target is not in the caller’s organization', async () => {
    db.organizationMembership.findFirst.mockResolvedValue(null);

    const res = await request(app).get('/api/admin/users/stranger');

    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('USER_NOT_FOUND');
  });

  it('keeps the route behind authenticate + requireAdmin', () => {
    const source = readFileSync(new URL('../routes/admin.js', import.meta.url), 'utf8');
    expect(source).toMatch(/router\.get\('\/users\/:id', authenticate, requireAdmin/);
  });
});
