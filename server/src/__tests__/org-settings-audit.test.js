import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_ROLE_POLICY,
  hasPermission,
  isProseManagerMembership,
  normalizeRolePolicy,
  requireAdminUser,
  requireManagerUser,
  serializeOrganization,
} from '../lib/organization.js';
import {
  DISCORD_EVENT_CATALOG,
  DISCORD_EVENT_KEYS,
  normalizeDiscordEventMap,
} from '../lib/discord.js';

const membership = (overrides = {}) => ({
  id: 'm1',
  userId: 'u1',
  organizationId: 'org1',
  role: 'contributor',
  status: 'approved',
  pageAccess: {},
  manualOverride: false,
  ...overrides,
});

const organization = (overrides = {}) => ({
  id: 'org1',
  slug: 'org',
  name: 'Org',
  shortName: 'ORG',
  allowedEmailDomains: [],
  customEmailsCiphertext: null,
  defaultPageAccess: {},
  settings: {},
  ...overrides,
});

describe('organization workspace permissions', () => {
  it('does not treat the global User.isAdmin flag as a workspace manager right', () => {
    expect(
      isProseManagerMembership(
        membership({ role: 'contributor', user: { isAdmin: true }, isAdmin: true }),
        organization()
      )
    ).toBe(false);
  });

  it('still recognizes managers, admins by role, owners and workspace creators', () => {
    expect(isProseManagerMembership(membership({ role: 'prose_manager' }))).toBe(true);
    expect(isProseManagerMembership(membership({ role: 'admin' }))).toBe(true);
    expect(isProseManagerMembership(membership({ role: 'owner' }))).toBe(true);
    expect(
      isProseManagerMembership(membership({ userId: 'creator' }), {
        settings: { creatorUserId: 'creator' },
      })
    ).toBe(true);
  });

  it('requires an approved manager membership in requireManagerUser', async () => {
    const org = organization();
    const contributor = membership({
      role: 'contributor',
      organization: org,
      user: { isAdmin: true },
    });
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          activeOrganizationId: 'org1',
          organizationMemberships: [contributor],
        }),
      },
    };
    expect(await requireManagerUser(prisma, 'u1')).toBe(false);
    expect(await requireAdminUser(prisma, 'u1')).toBe(false);

    const manager = membership({ role: 'prose_manager', organization: org });
    prisma.user.findUnique.mockResolvedValue({
      activeOrganizationId: 'org1',
      organizationMemberships: [manager],
    });
    expect(await requireManagerUser(prisma, 'u1')).toBe(true);
    expect(await requireAdminUser(prisma, 'u1')).toBe(true);
  });

  it('keeps special manager permissions on a role only when explicitly granted', () => {
    const base = {
      roles: [
        ...DEFAULT_ROLE_POLICY.roles,
        {
          id: 'billing_clerk',
          label: 'Billing clerk',
          rank: 20,
          permissions: {
            pages: { dashboard: true },
            actions: { 'workspace.billing': true, 'workspace.settings': false },
          },
        },
      ],
    };
    const policy = normalizeRolePolicy(base);
    const custom = policy.roles.find((role) => role.id === 'billing_clerk');
    expect(custom.permissions.actions['workspace.billing']).toBe(true);
    expect(custom.permissions.actions['workspace.settings']).toBe(false);

    const orgWithPolicy = organization({ settings: { rolePolicy: policy } });
    const customMembership = membership({ role: 'billing_clerk' });
    expect(hasPermission(customMembership, orgWithPolicy, 'workspace.billing')).toBe(true);
    expect(hasPermission(customMembership, orgWithPolicy, 'workspace.settings')).toBe(false);
    expect(hasPermission(membership({ role: 'contributor' }), orgWithPolicy, 'workspace.billing')).toBe(
      false
    );
    expect(hasPermission(membership({ role: 'prose_manager' }), orgWithPolicy, 'workspace.billing')).toBe(
      true
    );
  });

  it('does not give Admin protected permissions implicitly, but honors an explicit grant', () => {
    const admin = membership({ role: 'admin' });
    const defaultOrg = organization({
      settings: { rolePolicy: normalizeRolePolicy(DEFAULT_ROLE_POLICY) },
    });
    expect(hasPermission(admin, defaultOrg, 'workspace.billing')).toBe(false);
    expect(hasPermission(admin, defaultOrg, 'workspace.settings')).toBe(false);
    expect(hasPermission(admin, defaultOrg, 'roles.manage')).toBe(false);

    const grantedPolicy = {
      roles: DEFAULT_ROLE_POLICY.roles.map((role) =>
        role.id === 'admin'
          ? {
              ...role,
              permissions: {
                ...role.permissions,
                actions: { ...role.permissions.actions, 'workspace.billing': true },
              },
            }
          : role
      ),
    };
    const grantedOrg = organization({
      settings: { rolePolicy: normalizeRolePolicy(grantedPolicy) },
    });
    expect(hasPermission(admin, grantedOrg, 'workspace.billing')).toBe(true);
    expect(hasPermission(admin, grantedOrg, 'workspace.settings')).toBe(false);
  });
});

describe('organization payload redaction', () => {
  const rawOrg = organization({
    customEmailsCiphertext: null,
    settings: {
      latexMacros: [{ name: 'R' }],
      discussions: { archiveAfterDays: 7 },
      requireEndorsements: false,
      unresolvedBlocksReady: true,
      billing: { planId: 'team', stripeCustomerId: 'cus_secret' },
      accessControl: { status: 'banned', message: 'private' },
      platformPricing: { team: 1 },
      creatorUserId: 'creator',
      customWebhooks: [{ url: 'https://example.test' }],
      discord: {
        enabled: true,
        webhookUrl: 'https://discord.com/api/webhooks/123/secret',
        events: { newProblems: false },
      },
    },
  });

  it('sends only member-safe settings to ordinary members', () => {
    const payload = serializeOrganization(rawOrg);
    expect(payload.settings).toEqual({
      latexMacros: [{ name: 'R' }],
      discussions: { archiveAfterDays: 7 },
      requireEndorsements: false,
      unresolvedBlocksReady: true,
    });
    expect(payload.settings).not.toHaveProperty('billing');
    expect(payload.settings).not.toHaveProperty('accessControl');
    expect(payload.settings).not.toHaveProperty('platformPricing');
    expect(payload.settings).not.toHaveProperty('creatorUserId');
    expect(payload.settings).not.toHaveProperty('discord');
    expect(payload.customEmails).toEqual([]);
    expect(payload.requireEndorsements).toBe(false);
    expect(payload.unresolvedBlocksReady).toBe(true);
  });

  it('lets managers receive the Discord webhook but never billing or ownership markers', () => {
    const payload = serializeOrganization(rawOrg, { canManage: true });
    expect(payload.settings.discord.webhookUrl).toBe('https://discord.com/api/webhooks/123/secret');
    expect(payload.settings).not.toHaveProperty('billing');
    expect(payload.settings).not.toHaveProperty('creatorUserId');
    expect(payload.settings).not.toHaveProperty('customWebhooks');
  });
});

describe('Discord event catalog', () => {
  it('uses the server event keys and maps the old testsolve key', () => {
    expect(DISCORD_EVENT_KEYS).toEqual(DISCORD_EVENT_CATALOG.map((entry) => entry.key));
    expect(DISCORD_EVENT_KEYS).toContain('testsolves');
    expect(DISCORD_EVENT_KEYS).not.toContain('testsolveCompleted');
    const events = normalizeDiscordEventMap({ testsolveCompleted: false, newProblems: false });
    expect(events.testsolves).toBe(false);
    expect(events.newProblems).toBe(false);
    expect(events.newReviews).toBe(true);
  });
});
