import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

vi.mock('../lib/db.js', () => ({
  default: { user: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 0 })) } },
  rlsClient: null,
}));
vi.mock('../lib/security.js', async (original) => ({
  ...(await original()), isOwnerEmail: (email) => email === 'owner@example.test',
}));
vi.mock('../lib/rls.js', () => ({
  runRequestInRlsContext: (id, req, _res, next) => { req.rlsUserId = id; next(); },
}));
// The bridge repair is mocked so this file stays offline; its own behaviour
// (single-flight, failure cooldown, linking the real row) is covered by
// supabaseBridgeSelfHeal.test.js.
vi.mock('../lib/supabase.js', () => ({
  ensureSupabaseIdentity: vi.fn(async () => ({ id: 'linked-identity' })),
  supabaseBridgeConfigured: () => true,
}));
import prisma from '../lib/db.js';
import { ensureSupabaseIdentity } from '../lib/supabase.js';
import { authenticate, decodeOptionalUser } from '../middleware/auth.js';
import { mintSessionToken } from '../lib/sessions.js';

let user;
const token = (payload = {}) => jwt.sign(
  { userId: user.id, sessionVersion: user.sessionVersion, ...payload },
  process.env.JWT_SECRET, { expiresIn: '7d' }
);
const run = async (value) => {
  const req = { method: 'GET', headers: {}, cookies: value ? { token: value } : {} };
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  await authenticate(req, res, next);
  return { req, res, next };
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'isolated-auth-session-secret');
  user = { id: 'user-1', sessionVersion: 0, disabled: false, email: 'player@example.test',
    emailVerifiedAt: new Date(), supabaseUserId: null };
  prisma.user.findUnique.mockImplementation(async () => user);
});
afterEach(() => vi.unstubAllEnvs());

describe('revocable app authentication', () => {
  it('accepts current app sessions and publishes verified account state', async () => {
    const { req, next } = await run(mintSessionToken(user));
    expect(next).toHaveBeenCalledOnce();
    expect(req).toMatchObject({ userId: user.id, authMode: 'app', emailVerified: true });
  });
  it('uses the bridged identity for production RLS', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    user.supabaseUserId = 'auth-uuid';
    const { req, next } = await run(token());
    expect(next).toHaveBeenCalledOnce();
    expect(req.rlsUserId).toBe('auth-uuid');
  });
  // An account with no Supabase identity cannot run under RLS in production,
  // but refusing its valid token used to read as "Invalid token", which made
  // the client sign the person out — every retry repeated the loop. The link is
  // now made on the first authenticated request instead.
  it('links an unbridged production account instead of refusing its valid token', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { req, next } = await run(token());
    expect(next).toHaveBeenCalledOnce();
    expect(req.supabaseUserId).toBe('linked-identity');
    expect(req.rlsUserId).toBe('linked-identity');
    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
  });
  it('keeps the session and names the account problem when the link cannot be made', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    ensureSupabaseIdentity.mockResolvedValueOnce(null);
    const { res, next } = await run(token());
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].error.code).toBe('ACCOUNT_LINK_PENDING');
  });
  it('permits owner sessions only for the actual enabled owner', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    user.email = 'owner@example.test';
    const ownerToken = mintSessionToken(user, { ownerMode: true });
    expect((await run(ownerToken)).next).toHaveBeenCalledOnce();
    user.email = 'player@example.test';
    expect((await run(ownerToken)).next).not.toHaveBeenCalled();
  });
  for (const reason of ['missing', 'versionless', 'stale', 'disabled', 'deleted', 'purpose', 'demo', 'provider', 'tampered']) {
    it(`rejects ${reason} sessions`, async () => {
      let value = token();
      if (reason === 'missing') value = null;
      if (reason === 'versionless') value = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
      if (reason === 'stale') user.sessionVersion += 1;
      if (reason === 'disabled') user.disabled = true;
      if (reason === 'deleted') prisma.user.findUnique.mockResolvedValue(null);
      if (reason === 'purpose') value = token({ purpose: 'register-verify' });
      if (reason === 'demo') value = token({ demoMode: true });
      if (reason === 'provider') value = jwt.sign({ sub: 'auth-id', aud: 'authenticated' }, 'provider-secret');
      if (reason === 'tampered') value += 'tampered';
      const { res, next } = await run(value);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(401);
    });
  }
  it('rejects account lookup failures', async () => {
    prisma.user.findUnique.mockRejectedValue(new Error('database unavailable'));
    const { res, next } = await run(token());
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
  it('optional personalization cannot use a revoked session', async () => {
    const value = token();
    const req = { method: 'GET', headers: { authorization: `Bearer ${value}` } };
    expect(await decodeOptionalUser(req)).toEqual({ userId: user.id, ownerMode: false });
    user.sessionVersion += 1;
    expect(await decodeOptionalUser(req)).toBeNull();
  });
  it('minting requires a database session generation and retains the correct lifetimes', () => {
    expect(() => mintSessionToken({ id: 'versionless' })).toThrow();
    for (const ownerMode of [false, true]) {
      const claims = jwt.verify(mintSessionToken(user, { ownerMode }), process.env.JWT_SECRET);
      expect(claims.sessionVersion).toBe(0);
      expect(claims.exp - claims.iat).toBe((ownerMode ? 12 : 7 * 24) * 3600);
    }
  });
});
