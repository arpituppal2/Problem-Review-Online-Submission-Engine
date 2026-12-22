import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'requester';
    next();
  },
  requireAdmin: (_req, _res, next) => next(),
  requireManager: (_req, _res, next) => next(),
  clearBridgeFailure: vi.fn(),
}));

vi.mock('../lib/db.js', () => {
  const db = {
    $transaction: vi.fn(async (fn) => fn(db)),
    problem: { findMany: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
    examProblem: { deleteMany: vi.fn() },
    organizationMembership: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    organization: { findUnique: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

vi.mock('../lib/organization.js', () => ({
  DEFAULT_PAGE_ACCESS: { dashboard: true },
  canManageWorkspace: vi.fn(() => true),
  getCurrentOrganization: vi.fn(async () => ({
    id: 'org',
    settings: {},
    defaultPageAccess: { dashboard: true },
  })),
  getOrganizationRolePolicy: vi.fn(() => ({ roles: [] })),
  hasPermission: vi.fn(() => true),
  isProseManagerMembership: vi.fn(() => true),
  roleRank: vi.fn(() => 10),
  serializeMembership: vi.fn((membership) => ({
    id: membership?.id,
    role: membership?.role,
    status: membership?.status,
  })),
  serializeOrganization: vi.fn((organization) => organization),
}));

vi.mock('../lib/billing.js', () => ({
  assertPlanAllows: vi.fn(async () => {}),
}));

vi.mock('../lib/accountErasure.js', () => ({
  assertCanEraseAccount: vi.fn(),
  eraseUserAccount: vi.fn(async () => ({ supabaseIdentityDeleted: true, deleted: true })),
}));

vi.mock('../lib/security.js', () => ({
  isErasedEmail: vi.fn(() => false),
  isOwnerEmail: vi.fn(() => false),
}));

vi.mock('../lib/supabase.js', () => ({
  ensureSupabaseIdentity: vi.fn(async () => null),
}));

vi.mock('../lib/problemIds.js', () => ({
  regenerateProblemDisplayIds: vi.fn(async () => ({ changed: 0 })),
}));

vi.mock('../lib/backfillEloEngine.js', () => ({
  executeTwoPassEloBackfill: vi.fn(),
}));

vi.mock('../lib/managementPolicy.js', () => ({
  getOrganizationManagementPolicy: vi.fn(() => ({})),
}));

vi.mock('../lib/passwordResets.js', () => ({
  RESET_TOKEN_TTL_MS: 600000,
  buildResetUrl: vi.fn(() => 'https://prose.test/reset'),
  createRawResetToken: vi.fn(() => 'raw-token'),
  hashResetToken: vi.fn(() => 'hash-token'),
  requestIp: vi.fn(() => '127.0.0.1'),
  requestSessionHash: vi.fn(() => null),
  writeSecurityAudit: vi.fn(async () => {}),
}));

vi.mock('../lib/secureRecords.js', () => ({
  isActiveAccount: vi.fn(() => true),
  serializeTournament: vi.fn((tournament) => tournament),
  serializeUser: vi.fn((user) => user),
  tournamentSecureData: vi.fn((value) => value),
  supportMessageSecureData: vi.fn((value) => ({ body: value })),
  supportTicketSecureData: vi.fn((value) => value),
}));

import db from '../lib/db.js';
import { assertPlanAllows } from '../lib/billing.js';
import adminRouter from '../routes/admin.js';

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);

const requesterMembership = {
  id: 'requester-membership',
  userId: 'requester',
  organizationId: 'org',
  role: 'prose_manager',
  status: 'approved',
  user: { id: 'requester', email: 'requester@example.test' },
};

const targetUser = {
  id: 'target',
  email: 'target@example.test',
  emailCiphertext: null,
  firstName: 'Tar',
  lastName: 'Get',
  initials: 'TG',
  mathExp: '',
  isAdmin: false,
  disabled: false,
  accountDeletionStatus: 'active',
  pageAccess: {},
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  supabaseUserId: 'supabase-target',
  _count: { problems: 2, feedbacks: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.organizationMembership.findFirst.mockImplementation(async ({ where }) =>
    where.userId === 'requester' ? requesterMembership : null
  );
  db.organizationMembership.count.mockResolvedValue(2);
  db.organizationMembership.create.mockResolvedValue({ id: 'new-membership' });
  db.organizationMembership.update.mockImplementation(async ({ data }) => ({
    ...targetUser,
    id: 'target-membership',
    userId: 'target',
    role: 'contributor',
    status: 'approved',
    ...data,
  }));
  db.organizationMembership.findUnique.mockImplementation(async ({ where }) => ({
    id: where.id,
    userId: 'target',
    organizationId: 'org',
    role: 'contributor',
    status: 'approved',
    pageAccess: { dashboard: true },
    user: targetUser,
  }));
});

describe('admin account-delete content disposition', () => {
  it('keeps problems on a published or frozen exam and wraps deletes in one transaction', async () => {
    db.organizationMembership.findFirst.mockImplementation(async ({ where }) => {
      if (where.userId === 'requester') return requesterMembership;
      return {
        id: 'target-membership',
        userId: 'target',
        organizationId: 'org',
        role: 'contributor',
        status: 'approved',
        user: targetUser,
      };
    });
    db.problem.findMany.mockResolvedValue([
      {
        id: 'draft-problem',
        stage: 'Idea',
        archiveStatus: 'Active',
        officialPlacements: [],
        examProblemAssignments: [
          { id: 'slot-1', pinnedRevisionId: null, pinnedContent: null, pinnedVersion: null, exam: { lifecycle: 'Draft', publishedAt: null } },
        ],
      },
      {
        id: 'published-problem',
        stage: 'Idea',
        archiveStatus: 'Active',
        officialPlacements: [],
        examProblemAssignments: [
          { id: 'slot-2', pinnedRevisionId: null, pinnedContent: null, pinnedVersion: null, exam: { lifecycle: 'Published', publishedAt: new Date() } },
        ],
      },
      {
        id: 'frozen-problem',
        stage: 'Idea',
        archiveStatus: 'Active',
        officialPlacements: [],
        examProblemAssignments: [
          { id: 'slot-3', pinnedRevisionId: null, pinnedContent: { latex: 'frozen' }, pinnedVersion: 1, exam: { lifecycle: 'Draft', publishedAt: null } },
        ],
      },
    ]);

    const res = await request(app)
      .delete('/api/admin/users/target/account')
      .send({ contentDisposition: 'delete' });

    expect(res.status).toBe(200);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.examProblem.deleteMany).toHaveBeenCalledWith({ where: { problemId: { in: ['draft-problem'] } } });
    expect(db.problem.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['draft-problem'] } } });
    expect(res.body.message).toContain('2 published problems kept');
  });
});

describe('admin user refresh', () => {
  it('404s instead of importing a user with no membership in this workspace', async () => {
    const res = await request(app).post('/api/admin/users/stranger/refresh');

    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('USER_NOT_FOUND');
    expect(db.organizationMembership.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('does not clear global disabled or switch activeOrganizationId', async () => {
    db.organizationMembership.findFirst.mockImplementation(async ({ where }) => {
      if (where.userId === 'requester') return requesterMembership;
      return {
        id: 'target-membership',
        userId: 'target',
        organizationId: 'org',
        role: 'contributor',
        status: 'approved',
        pageAccess: { dashboard: true },
        user: targetUser,
      };
    });

    const res = await request(app).post('/api/admin/users/target/refresh');

    expect(res.status).toBe(200);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.organizationMembership.update).not.toHaveBeenCalled();
    expect(res.body.user.disabled).toBe(false);
  });

  it('refuses to restore a disabled account through refresh', async () => {
    db.organizationMembership.findFirst.mockImplementation(async ({ where }) => {
      if (where.userId === 'requester') return requesterMembership;
      return {
        id: 'target-membership',
        userId: 'target',
        organizationId: 'org',
        role: 'contributor',
        status: 'approved',
        user: { ...targetUser, disabled: true },
      };
    });

    const res = await request(app).post('/api/admin/users/target/refresh');

    expect(res.status).toBe(409);
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.organizationMembership.update).not.toHaveBeenCalled();
  });

  it('checks plan limits before approving an existing pending membership', async () => {
    db.organizationMembership.findFirst.mockImplementation(async ({ where }) => {
      if (where.userId === 'requester') return requesterMembership;
      return {
        id: 'target-membership',
        userId: 'target',
        organizationId: 'org',
        role: 'contributor',
        status: 'pending',
        pageAccess: {},
        user: targetUser,
      };
    });

    const res = await request(app).post('/api/admin/users/target/refresh');

    expect(res.status).toBe(200);
    expect(assertPlanAllows).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'org' }), 'members');
    expect(db.organizationMembership.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'target-membership' },
        data: expect.objectContaining({ status: 'approved' }),
      })
    );
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
