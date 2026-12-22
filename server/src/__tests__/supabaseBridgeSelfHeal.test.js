// Accounts that never got a Supabase identity linked.
//
// In production a session needs that identity: it is the subject RLS enforces
// (`request.jwt.claim.sub`), so an unlinked account could not be scoped to
// itself. The old answer was to refuse its token with 401 INVALID_TOKEN, which
// the client read as a dead session — it cleared the token and signed the
// person out, and every fresh sign-in repeated the loop. The middleware now
// links the missing identity on the first authenticated request (the token is
// itself credential-proven) and, when the link genuinely cannot be made, says
// so with a code that keeps the session.
//
// DB-less: prisma, the RLS wrapper and the Supabase bridge are all mocked, and
// each case uses its own user id because the failure cooldown is per account.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

vi.mock('../lib/db.js', () => ({
  default: { user: { findUnique: vi.fn(), updateMany: vi.fn(async () => ({ count: 0 })) } },
  rlsClient: null,
}));
vi.mock('../lib/security.js', async (original) => ({
  ...(await original()),
  isOwnerEmail: (email) => email === 'owner@example.test',
}));
vi.mock('../lib/rls.js', () => ({
  runRequestInRlsContext: (id, req, _res, next) => {
    req.rlsUserId = id;
    next();
  },
}));
vi.mock('../lib/supabase.js', () => ({
  ensureSupabaseIdentity: vi.fn(async () => ({ id: 'linked-identity' })),
  supabaseBridgeConfigured: vi.fn(() => true),
}));

import prisma from '../lib/db.js';
import { ensureSupabaseIdentity, supabaseBridgeConfigured } from '../lib/supabase.js';
import { authenticate, clearBridgeFailure } from '../middleware/auth.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'bridge-self-heal-secret';

const account = (overrides = {}) => ({
  id: 'unbridged',
  email: 'member@example.test',
  emailCiphertext: null,
  disabled: false,
  emailVerifiedAt: new Date(),
  sessionVersion: 0,
  supabaseUserId: null,
  ...overrides,
});

const tokenFor = (user, extra = {}) =>
  jwt.sign({ userId: user.id, sessionVersion: user.sessionVersion, ...extra }, process.env.JWT_SECRET, {
    expiresIn: '7d',
  });

const run = async (value) => {
  const req = { method: 'GET', headers: {}, cookies: value ? { token: value } : {} };
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  await authenticate(req, res, next);
  return { req, res, next };
};

const codeOf = (res) => res.json.mock.calls[0]?.[0]?.error?.code;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  supabaseBridgeConfigured.mockReturnValue(true);
  ensureSupabaseIdentity.mockResolvedValue({ id: 'linked-identity' });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('production identity self-heal', () => {
  it('links the missing identity and continues under the new subject', async () => {
    const user = account({ id: 'unbridged-a' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { req, next } = await run(tokenFor(user));

    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe('unbridged-a');
    expect(req.supabaseUserId).toBe('linked-identity');
    expect(req.rlsUserId).toBe('linked-identity');
    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
    expect(ensureSupabaseIdentity).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ id: 'unbridged-a' }),
      null,
      expect.objectContaining({ email: expect.any(String) })
    );
  });

  it('links once when overlapping requests arrive for the same account', async () => {
    const user = account({ id: 'unbridged-b' });
    prisma.user.findUnique.mockResolvedValue(user);
    let release;
    ensureSupabaseIdentity.mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ id: 'linked-b' }); })
    );

    const first = run(tokenFor(user));
    const second = run(tokenFor(user));
    // Both handlers reach the bridge on a later microtask; release once the
    // first one is actually waiting on it.
    while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const [a, b] = await Promise.all([first, second]);

    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
    expect(a.req.rlsUserId).toBe('linked-b');
    expect(b.req.rlsUserId).toBe('linked-b');
  });

  it('keeps the session and stops hammering Supabase while a link is failing', async () => {
    const user = account({ id: 'unbridged-c' });
    prisma.user.findUnique.mockResolvedValue(user);
    ensureSupabaseIdentity.mockResolvedValue(null);

    const first = await run(tokenFor(user));
    expect(first.next).not.toHaveBeenCalled();
    expect(first.res.status).toHaveBeenCalledWith(403);
    expect(codeOf(first.res)).toBe('ACCOUNT_LINK_PENDING');

    const second = await run(tokenFor(user));
    expect(codeOf(second.res)).toBe('ACCOUNT_LINK_PENDING');
    // The second request must not pay another outbound call.
    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
  });

  it('tries the link again once the cooldown has passed', async () => {
    vi.useFakeTimers();
    const user = account({ id: 'unbridged-d' });
    prisma.user.findUnique.mockResolvedValue(user);
    const value = tokenFor(user);
    ensureSupabaseIdentity.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'linked-d' });

    expect(codeOf((await run(value)).res)).toBe('ACCOUNT_LINK_PENDING');
    vi.advanceTimersByTime(6 * 60 * 1000);
    const retried = await run(value);

    expect(retried.next).toHaveBeenCalledOnce();
    expect(retried.req.rlsUserId).toBe('linked-d');
    expect(ensureSupabaseIdentity).toHaveBeenCalledTimes(2);
  });

  it('does not attempt a link when the service-role key is missing', async () => {
    supabaseBridgeConfigured.mockReturnValue(false);
    const user = account({ id: 'unbridged-e' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { res, next } = await run(tokenFor(user));

    expect(next).not.toHaveBeenCalled();
    expect(codeOf(res)).toBe('ACCOUNT_LINK_PENDING');
    expect(ensureSupabaseIdentity).not.toHaveBeenCalled();
  });

  it('leaves an already-linked account alone', async () => {
    const user = account({ id: 'bridged-1', supabaseUserId: 'existing-uuid' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { req, next } = await run(tokenFor(user));

    expect(next).toHaveBeenCalledOnce();
    expect(req.rlsUserId).toBe('existing-uuid');
    expect(ensureSupabaseIdentity).not.toHaveBeenCalled();
  });

  it('never links an owner session', async () => {
    const user = account({ id: 'owner-1', email: 'owner@example.test' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { req, next } = await run(tokenFor(user, { ownerMode: true }));

    expect(next).toHaveBeenCalledOnce();
    expect(req.ownerMode).toBe(true);
    expect(ensureSupabaseIdentity).not.toHaveBeenCalled();
  });

  it('heals outside production too — the link is attempted, not skipped', async () => {
    // The gate used to be NODE_ENV === 'production', so a dev instance never
    // repaired an account: every new signup stayed on a NULL supabaseUserId
    // and the only way to notice was reading the column by hand.
    vi.stubEnv('NODE_ENV', 'test');
    const user = account({ id: 'unbridged-f' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { req, next } = await run(tokenFor(user));

    expect(next).toHaveBeenCalledOnce();
    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
    expect(req.rlsUserId).toBe('linked-identity');
  });

  it('keeps serving outside production when the link itself fails', async () => {
    // Production must refuse an unlinked account (RLS has no subject to scope
    // to). Dev/test are not RLS-enforced, so a rotated or missing service key
    // degrades to an unlinked-but-working session instead of locking the
    // whole local workspace out of the app.
    vi.stubEnv('NODE_ENV', 'development');
    ensureSupabaseIdentity.mockResolvedValue(null);
    const user = account({ id: 'unbridged-g' });
    prisma.user.findUnique.mockResolvedValue(user);

    const { req, next, res } = await run(tokenFor(user));

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
    expect(req.rlsUserId).toBeUndefined();
    expect(ensureSupabaseIdentity).toHaveBeenCalledOnce();
  });

  it('allows immediate retry when clearBridgeFailure is called', async () => {
    const user = account({ id: 'unbridged-clear' });
    prisma.user.findUnique.mockResolvedValue(user);
    ensureSupabaseIdentity.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'linked-clear' });

    const first = await run(tokenFor(user));
    expect(codeOf(first.res)).toBe('ACCOUNT_LINK_PENDING');
    expect(ensureSupabaseIdentity).toHaveBeenCalledTimes(1);

    clearBridgeFailure(user.id);
    const retried = await run(tokenFor(user));
    expect(retried.next).toHaveBeenCalledOnce();
    expect(retried.req.rlsUserId).toBe('linked-clear');
    expect(ensureSupabaseIdentity).toHaveBeenCalledTimes(2);
  });
});
