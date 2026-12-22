// POST /auth/passkey/login-options is a probe, not a login attempt. A missing
// credential must answer the same 200 `{ none: true }` no-op as every other
// failure so it neither leaks account existence nor fills the console with 401s.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn() },
  organization: { findUnique: vi.fn() },
  organizationMembership: { findUnique: vi.fn() },
}));

vi.mock('../routes/auth/shared.js', () => ({
  sendError: (res, status, code, message) => res.status(status).json({ error: { code, message } }),
  prisma: db,
  mintSessionToken: vi.fn(),
  authenticate: (_req, _res, next) => next(),
  canAdministerContent: () => false,
  canManageWorkspace: () => false,
  emailIdentityFilters: (email) => [{ email }],
  isOwnerTournamentCode: async () => false,
  normalizeEmail: (value) => String(value || '').trim().toLowerCase(),
  readEncrypted: (row, field) => row?.[field] || '',
  tournamentCodeHash: (code) => `hash:${code}`,
  archiveExpiredDeletion: async (_db, organization) => organization,
  DELETION_STATUS: { ARCHIVED: 'archived' },
  buildAuthenticationOptions: vi.fn(),
  buildRegistrationOptions: vi.fn(),
  peekChallenge: vi.fn(),
  deviceLabelFromUserAgent: () => 'Test device',
  evictOldestIfNeeded: vi.fn(),
  getUserCredentials: vi.fn(),
  verifyPasskeyAuthentication: vi.fn(),
  verifyPasskeyRegistration: vi.fn(),
  COOKIE_OPTS: {},
  USER_SELECT: {},
  safeUserPayload: vi.fn(),
  ensureMembershipForTeamAccess: vi.fn(),
  activeMembershipFor: vi.fn(),
  pendingAccessMessage: '',
}));

const shared = await import('../routes/auth/shared.js');
const { default: router } = await import('../routes/auth/passkeys.js');
const app = express().use(express.json()).use('/auth', router);

const probe = (identifier = 'member@example.test') =>
  request(app)
    .post('/auth/passkey/login-options')
    .send({ identifier, tournamentCode: 'TEAM' });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findFirst.mockResolvedValue({ id: 'user-1', disabled: false, emailVerifiedAt: new Date() });
  db.organization.findUnique.mockResolvedValue({ id: 'org-1' });
  db.organizationMembership.findUnique.mockResolvedValue({ id: 'membership-1' });
  shared.getUserCredentials.mockResolvedValue([]);
  shared.buildAuthenticationOptions.mockResolvedValue({ challenge: 'abc' });
});

describe('POST /auth/passkey/login-options', () => {
  it('answers a normal 200 no-op when the account has no passkey', async () => {
    const res = await probe();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ none: true });
  });

  it('does not reveal whether an unknown identifier exists', async () => {
    db.user.findFirst.mockResolvedValue(null);
    const res = await probe('missing@example.test');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ none: true });
  });

  it('returns WebAuthn options when the account has a credential', async () => {
    shared.getUserCredentials.mockResolvedValue([{ id: 'cred-1' }]);
    const res = await probe();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ challenge: 'abc' });
  });
});
