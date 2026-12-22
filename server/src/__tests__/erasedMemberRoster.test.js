// Erased accounts must not be listed as members.
//
// Erasure keeps the User row as a tombstone and deletes its memberships, but
// that membership cleanup is best-effort (lib/accountErasure.js wraps each
// delete so one failure cannot abort a deletion the person was promised), and
// deletions that ran before the cleanup existed left the row behind. A survivor
// is a teammate nobody can manage: every action on it answers
// ACCOUNT_ALREADY_DELETED, it kept a seat, and it read as a live member in the
// Members table — the bug this asserts against.
//
// Both rosters the client reads are covered: GET /api/admin/users (the Members
// table) and GET /api/workspace/members. DB-free — lib/db.js is mocked, so this
// runs in the default suite where the drift would otherwise be invisible.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { erasedEmailFor } from '../lib/security.js';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => {
    req.userId = 'requester';
    next();
  },
  requireAdmin: (_req, _res, next) => next(),
  requireManager: (_req, _res, next) => next(),
}));

const findMany = vi.fn();
vi.mock('../lib/db.js', () => {
  const db = { organizationMembership: { findMany: (...args) => findMany(...args) } };
  return { default: db, privilegedDb: db, rlsClient: null };
});

vi.mock('../lib/organization.js', async (original) => ({
  ...(await original()),
  getCurrentOrganization: vi.fn(async () => ({ id: 'org' })),
  canManageWorkspace: vi.fn(() => false),
  isProseManagerMembership: vi.fn(() => false),
  hasPermission: vi.fn(() => false),
}));

const adminRouter = (await import('../routes/admin.js')).default;
const workspaceRouter = (await import('../routes/workspace.js')).default;

const app = express();
app.use(express.json());
app.use('/api/admin', adminRouter);
app.use('/api/workspace', workspaceRouter);

// An erased account exactly as eraseUserAccount leaves it: sentinel email in the
// plaintext column, ciphertext and blind index cleared, disabled, no name.
const erasedMember = {
  id: 'm-erased',
  userId: 'u-erased',
  organizationId: 'org',
  role: 'contributor',
  status: 'approved',
  user: {
    id: 'u-erased',
    email: erasedEmailFor('u-erased'),
    emailCiphertext: null,
    firstName: 'Deleted',
    lastName: 'user',
    mathExp: '',
    initials: 'DEL',
    disabled: true,
  },
};

// A live member, including one whose email is sealed in ciphertext — the
// erasure sentinel is plaintext, but a real roster row is encrypted at rest and
// must not be mistaken for one.
const liveMember = {
  id: 'm-live',
  userId: 'u-live',
  organizationId: 'org',
  role: 'contributor',
  status: 'approved',
  user: {
    id: 'u-live',
    email: '__encrypted__',
    emailCiphertext: 'v1:not-a-real-ciphertext',
    firstName: 'Live',
    lastName: 'Member',
    mathExp: '',
    initials: 'LM',
    disabled: false,
  },
};

// A disabled-but-alive member must stay listed: managers re-enable those.
const disabledMember = {
  ...liveMember,
  id: 'm-disabled',
  userId: 'u-disabled',
  status: 'disabled',
  user: { ...liveMember.user, id: 'u-disabled', initials: 'DM', disabled: true },
};

describe('erased accounts are not listed as members', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findMany.mockResolvedValue([erasedMember, liveMember, disabledMember]);
  });

  it('GET /api/admin/users omits the erased account and keeps everyone else', async () => {
    const res = await request(app).get('/api/admin/users');
    expect(res.status).toBe(200);
    const ids = res.body.map((u) => u.id);
    expect(ids).not.toContain('u-erased');
    expect(ids).toContain('u-live');
    expect(ids).toContain('u-disabled');
  });

  it('GET /api/workspace/members omits the erased account and keeps everyone else', async () => {
    const res = await request(app).get('/api/workspace/members');
    expect(res.status).toBe(200);
    const ids = res.body.map((m) => m.user.id);
    expect(ids).not.toContain('u-erased');
    expect(ids).toContain('u-live');
    expect(ids).toContain('u-disabled');
  });

  it('does not treat an encrypted live email as an erased one', async () => {
    // A regression guard on the predicate itself: reading the ciphertext column
    // instead of running the serializer would either leak "__encrypted__" or,
    // worse, hide every member whose email is sealed at rest.
    const res = await request(app).get('/api/admin/users');
    const live = res.body.find((u) => u.id === 'u-live');
    expect(live).toBeTruthy();
    expect(live.email).not.toBe('__encrypted__');
  });
});
