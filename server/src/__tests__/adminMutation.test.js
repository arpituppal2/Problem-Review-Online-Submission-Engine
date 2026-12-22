import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

// Isolate the handler's authorization ordering. Authentication itself has
// independent middleware/HTTP tests; no live accounts or provider calls.
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => { req.userId = 'requester'; next(); },
  requireAdmin: (_req, _res, next) => next(),
  requireManager: (_req, _res, next) => next(),
}));
vi.mock('../lib/db.js', () => {
  const db = { user: { update: vi.fn() }, organizationMembership: {
    findFirst: vi.fn(), count: vi.fn(), update: vi.fn(),
  } };
  return { default: db, privilegedDb: db, rlsClient: null };
});
vi.mock('../lib/organization.js', async (original) => ({
  ...(await original()), getCurrentOrganization: vi.fn(async () => ({ id: 'org' })),
  canManageWorkspace: vi.fn(), isProseManagerMembership: vi.fn(),
  roleRank: (role) => role === 'prose_manager' ? 100 : 50,
  hasPermission: vi.fn(() => false),
}));
import db from '../lib/db.js';
import adminRouter from '../routes/admin.js';
import { canManageWorkspace, isProseManagerMembership } from '../lib/organization.js';
const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);
let membership;
beforeEach(() => {
  vi.clearAllMocks();
  canManageWorkspace.mockReturnValue(false);
  isProseManagerMembership.mockReturnValue(false);
  membership = { id: 'target-membership', userId: 'target', organizationId: 'org',
    role: 'prose_manager', status: 'approved', user: { id: 'target', initials: 'TU' } };
  db.organizationMembership.findFirst.mockImplementation(async ({ where }) =>
    where.userId === 'requester' ? { role: 'reviewer', status: 'approved' } : membership);
  db.organizationMembership.count.mockResolvedValue(1);
  db.organizationMembership.update.mockImplementation(async ({ data }) => ({ ...membership, ...data }));
});
describe('admin privileged mutation ordering', () => {
  it('rank denial cannot disable an account before rejecting the request', async () => {
    const res = await request(app).patch('/api/admin/users/target').send({ disabled: true });
    expect(res.status).toBe(403);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.organizationMembership.update).not.toHaveBeenCalled();
  });
  it('last-manager denial leaves the account and membership unchanged', async () => {
    canManageWorkspace.mockReturnValue(true);
    const res = await request(app).patch('/api/admin/users/target').send({ disabled: true });
    expect(res.status).toBe(400);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.organizationMembership.update).not.toHaveBeenCalled();
  });
  it('invalid author code does not commit a requested disable', async () => {
    canManageWorkspace.mockReturnValue(true);
    db.organizationMembership.count.mockResolvedValue(2);
    const res = await request(app).patch('/api/admin/users/target').send({ disabled: true, initials: '' });
    expect(res.status).toBe(400);
    expect(db.user.update).not.toHaveBeenCalled();
  });
  it('authorized disable increments the session generation', async () => {
    canManageWorkspace.mockReturnValue(true);
    db.organizationMembership.count.mockResolvedValue(2);
    const res = await request(app).patch('/api/admin/users/target').send({ disabled: true });
    expect(res.status).toBe(200);
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'target' },
      data: { disabled: true, sessionVersion: { increment: 1 } } });
    expect(db.organizationMembership.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'disabled' }) }));
  });
});
