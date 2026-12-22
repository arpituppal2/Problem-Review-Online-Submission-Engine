// E1 phase 3a: bridgeLoginToSupabase unit tests. The supabase-js client is
// mocked; env vars are set before the lib is imported so config sees them.
import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.SUPABASE_URL = 'https://test-project.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.PROSE_FIELD_ENCRYPTION_KEY = 'test-field-encryption-key';

const mockAdmin = {
  listUsers: vi.fn(),
  createUser: vi.fn(),
  updateUserById: vi.fn(),
};
const mockAnonAuth = { signInWithPassword: vi.fn() };

const usersFound = (...users) =>
  mockAdmin.listUsers.mockImplementation(async ({ page } = {}) => ({
    data: { users: Number(page || 1) === 1 ? users.filter(Boolean) : [] },
  }));

vi.mock('@supabase/supabase-js', () => ({
  // The service-role key selects the admin client; the anon key the sign-in client.
  createClient: vi.fn((_url, key) => ({
    auth: key === process.env.SUPABASE_SERVICE_ROLE_KEY ? { admin: mockAdmin } : mockAnonAuth,
  })),
}));

const {
  bridgeLoginToSupabase,
  ensureSupabaseIdentity,
  initiateSupabasePasswordReset,
  updateSupabasePassword,
} = await import('../lib/supabase.js');
const { encryptValue } = await import('../lib/security.js');

const fakeUser = { id: 'user-1', email: 'Player@Example.com', supabaseUserId: null, emailVerifiedAt: new Date() };
const fakePrisma = { user: { update: vi.fn(async () => ({})) } };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('bridgeLoginToSupabase', () => {
  it('returns null when the auth user is missing (forced-reset path)', async () => {
    usersFound();

    const session = await bridgeLoginToSupabase(fakePrisma, fakeUser, 'hunter2');
    expect(session).toBeNull();
    expect(mockAdmin.createUser).not.toHaveBeenCalled();
  });

  it('reuses an existing auth user (no create, no relink)', async () => {
    usersFound({ id: 'auth-uuid-9', email: 'player@example.com' });
    mockAnonAuth.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'sb-token' } },
      error: null,
    });

    const existing = { ...fakeUser, supabaseUserId: 'auth-uuid-9' };
    const session = await bridgeLoginToSupabase(fakePrisma, existing, 'hunter2');

    expect(session.access_token).toBe('sb-token');
    expect(mockAdmin.createUser).not.toHaveBeenCalled();
    expect(mockAdmin.listUsers).not.toHaveBeenCalled();
    expect(fakePrisma.user.update).not.toHaveBeenCalled();
  });

  it('returns null when password sign-in fails (drift) so callers fall back to the app jwt', async () => {
    usersFound({ id: 'auth-uuid-9', email: 'player@example.com' });
    mockAnonAuth.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    });

    const session = await bridgeLoginToSupabase(fakePrisma, fakeUser, 'wrong-password');
    expect(session).toBeNull();
    expect(mockAdmin.updateUserById).not.toHaveBeenCalled();

  });

  it('signs a linked masked account in with its decrypted email without a directory lookup', async () => {
    const maskedUser = {
      id: 'user-1',
      email: 'user-placeholder@prose.local', // masked plaintext column
      emailCiphertext: encryptValue('Player@Example.com'),
      supabaseUserId: 'auth-uuid-9',
    };
    mockAnonAuth.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'sb-token' } },
      error: null,
    });

    const session = await bridgeLoginToSupabase(fakePrisma, maskedUser, 'hunter2');
    expect(session.access_token).toBe('sb-token');
    expect(mockAdmin.listUsers).not.toHaveBeenCalled();
    expect(mockAnonAuth.signInWithPassword).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'player@example.com' })
    );
  });
});

describe('ensureSupabaseIdentity (registration)', () => {
  it('always marks provider-confirmed so Supabase never attempts mail delivery', async () => {
    usersFound();
    mockAdmin.createUser.mockResolvedValue({ data: { user: { id: 'unverified-provider' } } });
    await ensureSupabaseIdentity(fakePrisma, { ...fakeUser, emailVerifiedAt: null }, 'password');
    expect(mockAdmin.createUser).toHaveBeenCalledWith(expect.objectContaining({ email_confirm: true }));
  });
  it('creates a missing auth user and links the bridge column', async () => {
    usersFound();
    mockAdmin.createUser.mockResolvedValue({
      data: { user: { id: 'auth-uuid-1', email: 'player@example.com' } },
    });

    const authUser = await ensureSupabaseIdentity(fakePrisma, fakeUser, 'hunter2');

    expect(authUser.id).toBe('auth-uuid-1');
    expect(mockAdmin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'player@example.com', password: 'hunter2', email_confirm: true })
    );
    expect(fakePrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { supabaseUserId: 'auth-uuid-1' },
    });
  });

  it('reuses an existing auth user without relinking', async () => {
    usersFound({ id: 'auth-uuid-9', email: 'player@example.com' });

    const existing = { ...fakeUser, supabaseUserId: 'auth-uuid-9' };
    const authUser = await ensureSupabaseIdentity(fakePrisma, existing, 'hunter2');

    expect(authUser.id).toBe('auth-uuid-9');
    expect(mockAdmin.createUser).not.toHaveBeenCalled();
    expect(fakePrisma.user.update).not.toHaveBeenCalled();
  });

  it('finds an identity stored under an institutional alias instead of failing creation', async () => {
    const aliasUser = { id: 'user-2', email: 'student@g.school.edu', supabaseUserId: null };
    usersFound({ id: 'auth-alias', email: 'student@school.edu' });

    const authUser = await ensureSupabaseIdentity(fakePrisma, aliasUser, 'hunter2');

    expect(authUser.id).toBe('auth-alias');
    expect(mockAdmin.createUser).not.toHaveBeenCalled();
    expect(fakePrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-2' },
      data: { supabaseUserId: 'auth-alias' },
    });
  });

  it('creates a random-password identity when no password is available (middleware repair)', async () => {
    usersFound();
    mockAdmin.createUser.mockImplementation(async ({ email, password }) => ({
      data: { user: { id: 'auth-random', email, password } },
    }));

    const authUser = await ensureSupabaseIdentity(fakePrisma, fakeUser, null);

    expect(authUser.id).toBe('auth-random');
    const createArgs = mockAdmin.createUser.mock.calls[0][0];
    expect(createArgs.email).toBe('player@example.com');
    expect(typeof createArgs.password).toBe('string');
    expect(createArgs.password.length).toBeGreaterThan(16);
  });

  it('refuses to link when only the masked placeholder email is readable', async () => {
    const masked = {
      id: 'user-3',
      email: 'user-abc123@prose.local',
      emailCiphertext: null,
      supabaseUserId: null,
    };

    const authUser = await ensureSupabaseIdentity(fakePrisma, masked, 'hunter2');

    expect(authUser).toBeNull();
    expect(mockAdmin.listUsers).not.toHaveBeenCalled();
    expect(mockAdmin.createUser).not.toHaveBeenCalled();
  });

  it('uses the explicit email override when the stored email is unreadable', async () => {
    const masked = {
      id: 'user-4',
      email: 'user-abc123@prose.local',
      emailCiphertext: null,
      supabaseUserId: null,
    };
    usersFound({ id: 'auth-override', email: 'player@example.com' });

    const authUser = await ensureSupabaseIdentity(fakePrisma, masked, 'hunter2', {
      email: 'Player@Example.com',
    });

    expect(authUser.id).toBe('auth-override');
    expect(mockAdmin.listUsers).toHaveBeenCalled();
    expect(fakePrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-4' },
      data: { supabaseUserId: 'auth-override' },
    });
  });

  it('falls back to direct PostgreSQL auth.users when admin API fails', async () => {
    usersFound();
    mockAdmin.createUser.mockResolvedValue({
      data: null,
      error: { status: 401, message: 'Unregistered API key' },
    });
    fakePrisma.$queryRaw = vi.fn().mockResolvedValue([{ id: 'db-fallback-uuid', email: 'player@example.com' }]);

    const authUser = await ensureSupabaseIdentity(fakePrisma, fakeUser, 'hunter2');

    expect(authUser.id).toBe('db-fallback-uuid');
    expect(fakePrisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { supabaseUserId: 'db-fallback-uuid' },
    });
  });
});

describe('updateSupabasePassword (settings change-password sync)', () => {
  it('updates the bridged auth password via the admin client', async () => {
    mockAdmin.updateUserById.mockResolvedValue({
      data: { user: { id: 'auth-uuid-9', email: 'player@example.com' } },
      error: null,
    });

    const updated = await updateSupabasePassword('auth-uuid-9', 'new-password');
    expect(updated.id).toBe('auth-uuid-9');
    expect(mockAdmin.updateUserById).toHaveBeenCalledWith('auth-uuid-9', { password: 'new-password' });
  });

  it('returns null when the update fails (caller must fail closed)', async () => {
    mockAdmin.updateUserById.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await updateSupabasePassword('auth-uuid-9', 'new-password')).toBeNull();
  });

  it('returns null without a bridged id or password', async () => {
    expect(await updateSupabasePassword(null, 'x')).toBeNull();
    expect(await updateSupabasePassword('auth-uuid-9', '')).toBeNull();
    expect(mockAdmin.updateUserById).not.toHaveBeenCalled();
  });
});

describe('initiateSupabasePasswordReset (forced reset)', () => {
  it('returns the recovery action link', async () => {
    mockAdmin.generateLink = vi.fn().mockResolvedValue({
      data: { properties: { action_link: 'https://test-project.supabase.co/auth/v1/verify?token=abc' } },
      error: null,
    });

    const link = await initiateSupabasePasswordReset('Player@Example.com');
    expect(link).toBe('https://test-project.supabase.co/auth/v1/verify?token=abc');
    expect(mockAdmin.generateLink).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'recovery', email: 'player@example.com' })
    );
  });

  it('returns null when the link generation fails', async () => {
    mockAdmin.generateLink = vi.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });

    const link = await initiateSupabasePasswordReset('Player@Example.com');
    expect(link).toBeNull();
  });
});
