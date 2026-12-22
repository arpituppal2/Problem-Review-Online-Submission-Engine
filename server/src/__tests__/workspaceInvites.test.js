import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, orgState, authState } = vi.hoisted(() => ({
  db: {
    organizationMembership: { findUnique: vi.fn(), count: vi.fn(), upsert: vi.fn() },
    workspaceInvite: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    user: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  orgState: { org: null, canManage: true },
  authState: { allowManager: true },
}));
vi.mock('../lib/db.js', () => ({ default: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'inviter';
    req.activeMembership = { role: 'manager', status: 'approved' };
    req.activeOrganization = orgState.org;
    next();
  },
  requireAdmin: (_req, _res, next) => next(),
}));
vi.mock('../lib/organization.js', () => ({
  DEFAULT_PAGE_ACCESS: {},
  ROLE_ACTIONS: {},
  ROLE_PAGE_KEYS: [],
  PROTECTED_MANAGER_PERMISSIONS: [],
  canAdministerContent: () => true,
  canManageWorkspace: () => orgState.canManage,
  getCurrentOrganization: async () => orgState.org,
  getOrganizationRolePolicy: () => ({ roles: [{ id: 'contributor' }, { id: 'newbie' }, { id: 'admin' }, { id: 'prose_manager' }] }),
  hasPermission: (_membership, _organization, permission) => permission === 'members.invite' && authState.allowManager,
  isProseManagerMembership: () => false,
  normalizeRolePolicy: (value) => value,
  normalizeRolePolicyHistory: () => [],
  roleRank: () => 1,
  serializeMembership: (value) => value,
  serializeOrganization: (value) => value,
  snapshotRolePolicy: (value) => value,
}));
vi.mock('../lib/security.js', () => ({
  emailIndex: (email) => `hash:${String(email).toLowerCase()}`,
  isErasedEmail: () => false,
  normalizeEmail: (email) => String(email || '').trim().toLowerCase(),
  readEncrypted: (row, field, _cipher, fallback) => row?.[field] ?? fallback,
}));
vi.mock('../lib/tournamentCodes.js', () => ({
  availableTournamentCodeHash: vi.fn(),
  readTournamentCodeFromSettings: () => 'TEAMCODE',
  sendTournamentCodeError: () => false,
  settingsWithTournamentCode: (settings) => settings,
}));
vi.mock('../lib/managementPolicy.js', () => ({
  DEFAULT_MANAGEMENT_POLICY: {},
  getOrganizationManagementPolicy: () => ({ statusRules: {} }),
  normalizeLeaderboardPoints: (value) => value,
  normalizeManagementHistory: () => [],
  normalizeManagementPolicy: (value) => value,
  normalizeSeason: (value) => value,
  normalizeStatusRules: (value) => value,
  normalizeTierRules: (value) => value,
  serializeManagementPolicy: (value) => value,
  snapshotManagementPolicy: (value) => value,
}));
vi.mock('../lib/secureRecords.js', () => ({
  isActiveAccount: () => true,
  serializeUser: (value) => value,
}));
vi.mock('../lib/deletionLifecycle.js', () => ({
  archiveExpiredDeletion: async (_db, org) => org,
  DELETION_STATUS: { ACTIVE: 'active', REQUESTED: 'requested', PENDING: 'pending', ARCHIVED: 'archived' },
}));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows: vi.fn().mockResolvedValue() }));

const { default: router } = await import('../routes/workspace.js');
const app = express().use(express.json()).use('/workspace', router);

const now = () => new Date();
const future = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const expired = () => new Date(Date.now() - 1000);
const inviteRow = (overrides = {}) => ({
  id: 'inv-1',
  organizationId: 'org-1',
  email: 'invitee@test.dev',
  emailHash: 'hash:invitee@test.dev',
  role: 'contributor',
  tokenHash: 'hashed-token',
  expiresAt: future(),
  acceptedAt: null,
  revokedAt: null,
  organization: { id: 'org-1', name: 'LAMT' },
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  orgState.org = {
    id: 'org-1', name: 'LAMT', createdAt: now(), topics: ['Algebra'],
    problemIdPolicy: 'initials_sequence', problemIdPrefix: 'P', minimumAcceptedProblems: 0, settings: {},
  };
  orgState.canManage = true;
  authState.allowManager = true;
  db.organizationMembership.findUnique.mockResolvedValue(null);
  db.organizationMembership.count.mockResolvedValue(1);
  db.organizationMembership.upsert.mockResolvedValue({ id: 'm1', status: 'approved' });
  db.workspaceInvite.findFirst.mockResolvedValue(null);
  db.workspaceInvite.findMany.mockResolvedValue([]);
  db.workspaceInvite.create.mockImplementation(async ({ data }) => ({ id: 'inv-1', ...data }));
  db.workspaceInvite.update.mockImplementation(async ({ data }) => ({ id: 'inv-1', ...data }));
  db.workspaceInvite.updateMany.mockResolvedValue({ count: 1 });
  db.workspaceInvite.count.mockResolvedValue(0);
  db.user.findFirst.mockResolvedValue({ id: 'invitee' });
  db.user.findUnique.mockResolvedValue({ id: 'invitee', email: 'invitee@test.dev', emailCiphertext: null });
  db.user.update.mockResolvedValue({});
  db.$transaction.mockImplementation(async (fn) => fn({
    workspaceInvite: db.workspaceInvite,
    organizationMembership: db.organizationMembership,
    user: db.user,
  }));
});

describe('new-workspace invites', () => {
  it('creates a single-use token without sending an email', async () => {
    const res = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['Invitee@test.dev'], role: 'contributor' });

    expect(res.status).toBe(200);
    expect(res.body.emailSent).toBe(false);
    expect(res.body.results[0]).toMatchObject({ email: 'invitee@test.dev', status: 'invited' });
    expect(res.body.results[0].acceptPath).toMatch(/^\/join\?invite=/);
    expect(db.workspaceInvite.create).toHaveBeenCalledOnce();
    const created = db.workspaceInvite.create.mock.calls[0][0].data;
    expect(created.tokenHash).toHaveLength(64);
    expect(created.tokenHash).not.toBe(res.body.results[0].acceptPath.split('invite=')[1]);
    expect(created.organizationId).toBe('org-1');
  });

  it('rotates the existing pending invite instead of creating a duplicate', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    const res = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['invitee@test.dev'], role: 'contributor' });

    expect(res.status).toBe(200);
    expect(res.body.results[0].status).toBe('already_invited');
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
    expect(db.workspaceInvite.update).toHaveBeenCalledOnce();
    expect(res.body.results[0].acceptPath).toMatch(/^\/join\?invite=/);
  });

  it('refuses invites after the new-workspace window', async () => {
    orgState.org.createdAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const res = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['invitee@test.dev'], role: 'contributor' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVITE_WINDOW_CLOSED');
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
  });

  it('refuses a caller without workspace-management permission', async () => {
    authState.allowManager = false;
    const res = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['invitee@test.dev'], role: 'contributor' });
    expect(res.status).toBe(403);
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
  });

  it('refuses the protected manager role and malformed email lists', async () => {
    const protectedRole = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['invitee@test.dev'], role: 'prose_manager' });
    expect(protectedRole.status).toBe(400);
    expect(protectedRole.body.error.code).toBe('INVITE_ROLE_NOT_ALLOWED');

    const empty = await request(app).post('/workspace/invites').send({ emails: [], role: 'contributor' });
    expect(empty.status).toBe(400);
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
  });

  it('returns no success payload when invite persistence fails', async () => {
    db.workspaceInvite.create.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app)
      .post('/workspace/invites')
      .send({ emails: ['invitee@test.dev'], role: 'contributor' });
    expect(res.status).toBe(500);
    expect(res.body.results).toBeUndefined();
  });

  it('accepts a valid invite and approves the matching member', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, organizationId: 'org-1' });
    expect(db.workspaceInvite.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'inv-1', acceptedAt: null, revokedAt: null }),
      data: expect.objectContaining({ acceptedById: 'inviter' }),
    });
    expect(db.organizationMembership.upsert).toHaveBeenCalledWith({
      where: { userId_organizationId: { userId: 'inviter', organizationId: 'org-1' } },
      update: expect.objectContaining({ status: 'approved', role: 'contributor' }),
      create: expect.objectContaining({ status: 'approved', role: 'contributor' }),
    });
  });

  it('rejects an expired token', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow({ expiresAt: expired() }));
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITE_EXPIRED');
    expect(db.workspaceInvite.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an already-used token', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow({ acceptedAt: new Date() }));
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITE_ALREADY_USED');
  });

  it('rejects a token used by a different email', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    db.user.findUnique.mockResolvedValue({ id: 'other', email: 'other@test.dev', emailCiphertext: null });
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVITE_EMAIL_MISMATCH');
  });

  it('rejects an invite for someone who is already an approved member', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    db.organizationMembership.findUnique.mockResolvedValue({ id: 'm1', status: 'approved' });
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_A_MEMBER');
  });

  it('completes an existing pending membership instead of duplicating its setup', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    db.organizationMembership.findUnique.mockResolvedValue({ id: 'm1', status: 'pending' });
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(200);
    expect(db.organizationMembership.upsert).toHaveBeenCalledOnce();
    expect(db.organizationMembership.upsert.mock.calls[0][0].update).toMatchObject({
      status: 'approved',
      role: 'contributor',
    });
  });

  it('returns 409 when a concurrent accept already claimed the token', async () => {
    db.workspaceInvite.findFirst.mockResolvedValue(inviteRow());
    db.workspaceInvite.updateMany.mockResolvedValue({ count: 0 });
    const res = await request(app).post('/workspace/invites/accept').send({ token: 'raw-token' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITE_ALREADY_USED');
    expect(db.organizationMembership.upsert).not.toHaveBeenCalled();
  });
});
