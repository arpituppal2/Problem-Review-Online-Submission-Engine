// INVITE_CODE seeding semantics. INVITE_CODE exists to bootstrap a database
// that has no team code yet; it must never re-seed an organization that already
// has one, or a code rotated in the admin panel silently reverts on the next
// boot/redeploy and the stored display copy stops matching the verifier.
//
// These are pure unit tests with a fake Prisma — no database.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ensureDefaultOrganization } from '../lib/organization.js';
import { readTournamentCodeFromSettings, settingsWithTournamentCode } from '../lib/tournamentCodes.js';
import { tournamentCodeHash } from '../lib/security.js';

const SEEDED = 'BRUINSATLAMT';
const ROTATED = 'ROTATED-IN-PANEL';

/**
 * Prisma double that records the upsert payload. Empty-result stubs answer the
 * unrelated backfill/theme work ensureDefaultOrganization also does, so these
 * tests stay focused on the team-code seed without a database.
 */
const EMPTY_MODEL = {
  findMany: async () => [],
  findUnique: async () => null,
  findFirst: async () => null,
  count: async () => 0,
  create: async () => ({}),
  createMany: async () => ({ count: 0 }),
  update: async () => ({}),
  updateMany: async () => ({ count: 0 }),
  deleteMany: async () => ({ count: 0 }),
};

const fakePrisma = (existingOrg) => {
  const upserts = [];
  const models = {};
  const stub = (model) => {
    if (!models[model]) models[model] = { ...EMPTY_MODEL };
    return models[model];
  };
  const prisma = new Proxy(
    {
      organization: {
        ...stub('organization'),
        findUnique: async () => existingOrg,
        upsert: async (args) => {
          upserts.push(args);
          return {
            id: existingOrg?.id || 'lamt-default',
            tournamentCodeHash: existingOrg?.tournamentCodeHash || args.create.tournamentCodeHash,
            settings: existingOrg?.settings || args.create.settings,
            themeSettings: { id: 'theme-1' },
          };
        },
      },
    },
    { get: (target, prop) => (prop in target ? target[prop] : stub(String(prop))) }
  );
  return { upserts, prisma };
};

describe('ensureDefaultOrganization: INVITE_CODE is a one-time seed', () => {
  const previous = process.env.INVITE_CODE;

  beforeEach(() => {
    process.env.INVITE_CODE = SEEDED;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.INVITE_CODE;
    else process.env.INVITE_CODE = previous;
  });

  it('never rewrites the team code of an organization that already has one', async () => {
    const { prisma, upserts } = fakePrisma({
      id: 'lamt-default',
      tournamentCodeHash: tournamentCodeHash(ROTATED),
      settings: settingsWithTournamentCode({}, ROTATED),
    });
    await ensureDefaultOrganization(prisma);

    const { update } = upserts[0];
    expect(update).not.toHaveProperty('tournamentCodeHash');
    expect(update).not.toHaveProperty('settings');
    // The non-code work still happens on every boot.
    expect(update).toHaveProperty('allowedEmailDomainHashes');
  });

  it('leaves the rotated code readable after a restart', async () => {
    const existing = {
      id: 'lamt-default',
      tournamentCodeHash: tournamentCodeHash(ROTATED),
      settings: settingsWithTournamentCode({}, ROTATED),
    };
    await ensureDefaultOrganization(fakePrisma(existing).prisma);

    // Re-read exactly as the admin panel would (GET /tournament/code).
    expect(readTournamentCodeFromSettings(existing)).toBe(ROTATED);
  });

  it('seeds a brand-new database from INVITE_CODE, hash and display copy together', async () => {
    const { prisma, upserts } = fakePrisma(null);
    await ensureDefaultOrganization(prisma);

    const { create } = upserts[0];
    expect(create.tournamentCodeHash).toBe(tournamentCodeHash(SEEDED));
    // The display copy is persisted, so the database alone can show the code —
    // the env var is not needed to read it back after the first boot.
    expect(
      readTournamentCodeFromSettings({
        tournamentCodeHash: create.tournamentCodeHash,
        settings: create.settings,
      })
    ).toBe(SEEDED);
  });

  it('seeds an existing organization that has no code yet without dropping its settings', async () => {
    const { prisma, upserts } = fakePrisma({
      id: 'lamt-default',
      tournamentCodeHash: null,
      settings: { sharpCorners: true },
    });
    await ensureDefaultOrganization(prisma);

    const { update } = upserts[0];
    expect(update.tournamentCodeHash).toBe(tournamentCodeHash(SEEDED));
    expect(update.settings.sharpCorners).toBe(true);
    expect(
      readTournamentCodeFromSettings({
        tournamentCodeHash: update.tournamentCodeHash,
        settings: update.settings,
      })
    ).toBe(SEEDED);
  });
});
