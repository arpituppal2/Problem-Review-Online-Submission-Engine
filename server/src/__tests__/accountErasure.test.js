// Account erasure — "erase the person, keep the work".
//
// Pure unit tests (no DB) for the authorization rules and the erasure itself.
// The stakes are one-way: if this drifts, a manager either cannot remove a
// person who asked to be forgotten, or the team loses the content that person
// authored. The two invariants asserted here are that the identity is fully
// destroyed and that no content table is ever touched.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import bcrypt from 'bcryptjs';

const deleteUser = vi.fn(async () => ({ error: null }));
vi.mock('../lib/supabase.js', () => ({
  getSupabaseAdmin: () => ({ auth: { admin: { deleteUser } } }),
}));

const { assertCanEraseAccount, eraseUserAccount } = await import('../lib/accountErasure.js');
const { erasedEmailFor, isErasedEmail } = await import('../lib/security.js');
const { serializeUser } = await import('../lib/secureRecords.js');

const CONTENT_MODELS = [
  'problem',
  'exam',
  'discussionPost',
  'discussionComment',
  'feedback',
  'problemRevision',
  'examRevision',
  'supportTicket',
  'securityAuditLog',
];

const PERSONAL_MODELS = [
  'passwordReset',
  'notification',
  'savedView',
  'funnelEvent',
  'subteamMember',
  'testsolveInvite',
  'discussionConversationMember',
  'organizationMembership',
];

const makePrisma = (user) => {
  const deletes = {};
  const prisma = {
    user: {
      findUnique: vi.fn(async () => user),
      update: vi.fn(async ({ data }) => ({ ...user, ...data })),
      delete: vi.fn(),
    },
    securityAuditLog: { create: vi.fn(async ({ data }) => data) },
  };
  for (const model of [...PERSONAL_MODELS, ...CONTENT_MODELS]) {
    // Merge rather than replace: securityAuditLog already carries the `create`
    // stub the audit write needs.
    prisma[model] = {
      ...(prisma[model] || {}),
      deleteMany: vi.fn(async (args) => {
        deletes[model] = args;
        return { count: 2 };
      }),
    };
  }
  return { prisma, deletes };
};

const targetUser = {
  id: 'u-1',
  email: 'person@school.edu',
  emailCiphertext: 'enc:v1:old',
  supabaseUserId: 'sb-1',
};

describe('assertCanEraseAccount', () => {
  const base = {
    requester: { userId: 'm-1', role: 'prose_manager', status: 'approved' },
    target: { userId: 'u-1', role: 'contributor', status: 'approved', isErased: false },
    isProseManager: () => true,
    approvedManagerCount: 3,
  };

  it('lets a PROSE Manager erase a contributor', () => {
    expect(() => assertCanEraseAccount(base)).not.toThrow();
  });

  it('refuses a non-manager', () => {
    expect(() =>
      assertCanEraseAccount({ ...base, isProseManager: () => false })
    ).toThrow(/Only PROSE Managers/);
  });

  it('refuses to delete your own account', () => {
    expect(() =>
      assertCanEraseAccount({
        ...base,
        requester: { userId: 'u-1', role: 'prose_manager', status: 'approved' },
      })
    ).toThrow(/your own account/);
  });

  it('refuses a peer manager unless the requester is the platform owner', () => {
    const target = { userId: 'm-2', role: 'prose_manager', status: 'approved', isErased: false };
    expect(() => assertCanEraseAccount({ ...base, target })).toThrow(
      /platform owner/
    );
    expect(() =>
      assertCanEraseAccount({ ...base, target, requesterIsPlatformOwner: true })
    ).not.toThrow();
  });

  it('refuses the last approved manager', () => {
    expect(() =>
      assertCanEraseAccount({
        ...base,
        requesterIsPlatformOwner: true,
        target: { userId: 'm-2', role: 'prose_manager', status: 'approved', isErased: false },
        approvedManagerCount: 1,
      })
    ).toThrow(/last approved PROSE Manager/);
  });

  it('refuses the workspace owner until ownership moves', () => {
    expect(() => assertCanEraseAccount({ ...base, targetIsWorkspaceOwner: true })).toThrow(
      /Transfer workspace ownership/
    );
  });

  it('refuses an account that is already erased', () => {
    expect(() =>
      assertCanEraseAccount({
        ...base,
        target: { userId: 'u-1', role: 'contributor', isErased: true },
      })
    ).toThrow(/already been deleted/);
  });

  it('404s a missing member', () => {
    expect(() => assertCanEraseAccount({ ...base, target: null })).toThrow(/User not found/);
  });
});

describe('eraseUserAccount', () => {
  beforeEach(() => {
    deleteUser.mockClear();
  });

  it('destroys the identity and keeps every content table untouched', async () => {
    const { prisma, deletes } = makePrisma(targetUser);
    const result = await eraseUserAccount(prisma, {
      userId: 'u-1',
      organizationId: 'org-1',
      actorUserId: 'm-1',
    });

    // 1. Identity provider revoked.
    expect(deleteUser).toHaveBeenCalledWith('sb-1');
    expect(result.supabaseIdentityDeleted).toBe(true);

    // 2. The row survives as a tombstone with no identifying field left.
    const { data } = prisma.user.update.mock.calls[0][0];
    expect(data.email).toBe(erasedEmailFor('u-1'));
    expect(isErasedEmail(data.email)).toBe(true);
    expect(data.emailHash).toBeNull();
    expect(data.emailCiphertext).toBeNull();
    expect(data.firstName).toBe('Deleted');
    expect(data.lastName).toBe('user');
    expect(data.firstNameCiphertext).toBeNull();
    expect(data.lastNameCiphertext).toBeNull();
    expect(data.mathExpCiphertext).toBeNull();
    expect(data.photoUrl).toBeNull();
    expect(data.supabaseUserId).toBeNull();
    expect(data.disabled).toBe(true);
    expect(data.sessionVersion).toEqual({ increment: 1 });
    expect(data.isAdmin).toBe(false);
    expect(data.activeOrganizationId).toBeNull();
    expect(data.initials).toBe('DEL');
    // passwordVersion 0 is the "no recoverable password" marker; the stored
    // value is not a hash of anything, so no password can ever match it.
    expect(data.passwordVersion).toBe(0);
    expect(await bcrypt.compare('', data.password)).toBe(false);
    expect(await bcrypt.compare('hunter2', data.password)).toBe(false);

    // 3. Content is never deleted — the row still authors problems, posts and
    //    the revision history those relations require.
    for (const model of CONTENT_MODELS) {
      expect(prisma[model].deleteMany).not.toHaveBeenCalled();
    }
    expect(prisma.user.delete).not.toHaveBeenCalled();

    // 4. Personal rows and every workspace membership go.
    expect(deletes.notification.where).toEqual({ userId: 'u-1' });
    expect(deletes.passwordReset.where).toEqual({ targetUserId: 'u-1' });
    expect(deletes.organizationMembership.where).toEqual({ userId: 'u-1' });
    // Shared saved views are workspace presets; only private ones go.
    expect(deletes.savedView.where).toEqual({ createdById: 'u-1', isShared: false });

    // 5. Audited, with the outcome recorded.
    const audit = prisma.securityAuditLog.create.mock.calls[0][0].data;
    expect(audit.eventType).toBe('account.erased');
    expect(audit.targetUserId).toBe('u-1');
    expect(audit.actorUserId).toBe('m-1');
    expect(audit.metadata.contentKept).toBe(true);
  });

  it('reports a warning instead of claiming success when Supabase refuses', async () => {
    deleteUser.mockResolvedValueOnce({ error: { message: 'boom' } });
    const { prisma } = makePrisma(targetUser);
    const result = await eraseUserAccount(prisma, { userId: 'u-1' });
    expect(result.supabaseIdentityDeleted).toBe(false);
    // The app-side erasure still happened.
    expect(prisma.user.update).toHaveBeenCalled();
  });

  it('refuses to erase the same account twice', async () => {
    const { prisma } = makePrisma({ ...targetUser, email: erasedEmailFor('u-1') });
    await expect(eraseUserAccount(prisma, { userId: 'u-1' })).rejects.toThrow(
      /already been deleted/
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('skips the auth call when the account was never bridged', async () => {
    const { prisma } = makePrisma({ ...targetUser, supabaseUserId: null });
    const result = await eraseUserAccount(prisma, { userId: 'u-1' });
    expect(deleteUser).not.toHaveBeenCalled();
    expect(result.supabaseIdentityDeleted).toBe(true);
  });
});

describe('route wiring', () => {
  it('registers permanent deletion without disturbing remove-access', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
    const { default: router } = await import('../routes/admin.js');
    const routes = router.stack
      .filter((layer) => layer.route)
      .map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`);
    expect(routes).toContain('DELETE /users/:id/account');
    // The older membership-only removal stays exactly where it was: removing
    // team access and erasing the account are different operations.
    expect(routes).toContain('DELETE /users/:id');
  });
});

describe('erased accounts read as deleted users', () => {
  it('flags an erased email and hides the identity in serialized users', () => {
    expect(isErasedEmail('person@school.edu')).toBe(false);
    expect(isErasedEmail(erasedEmailFor('u-1'))).toBe(true);
    const safe = serializeUser({ id: 'u-1', email: erasedEmailFor('u-1'), firstName: 'Deleted', lastName: 'user' });
    expect(safe.isErased).toBe(true);
    expect(safe.password).toBeUndefined();
    expect(safe.emailHash).toBeUndefined();
  });
});
