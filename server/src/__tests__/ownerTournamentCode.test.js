import { describe, it, expect, vi, beforeEach } from 'vitest';

/*
 * Owner tournament-code fallback (HANDOFF-2026-08-23 §5.1):
 * isOwnerTournamentCode must accept EITHER the DB override or the env
 * baseline so a stale/rotated override can never lock the founder out.
 */
const mockPrisma = (value) => ({
  platformSetting: {
    findUnique: vi.fn(async () => (value === undefined ? null : { key: 'ownerTournamentCode', value })),
  },
});

describe('isOwnerTournamentCode dual-source fallback', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.PROSE_OWNER_TOURNAMENT_CODE = 'THISISMYOWNERPANEL';
  });

  it('accepts the env baseline when no override exists', async () => {
    const { isOwnerTournamentCode } = await import('../lib/security.js');
    expect(await isOwnerTournamentCode(mockPrisma(null), 'thisismyownerpanel')).toBe(true);
  });

  it('accepts the env baseline even when a DIFFERENT override is active', async () => {
    const { isOwnerTournamentCode } = await import('../lib/security.js');
    expect(await isOwnerTournamentCode(mockPrisma('ROTATED-CODE-2026'), 'THISISMYOWNERPANEL')).toBe(true);
  });

  it('accepts the rotated override itself', async () => {
    const { isOwnerTournamentCode } = await import('../lib/security.js');
    expect(await isOwnerTournamentCode(mockPrisma('ROTATED-CODE-2026'), 'rotated-code-2026')).toBe(true);
  });

  it('rejects non-matching codes case-insensitively normalized', async () => {
    const { isOwnerTournamentCode } = await import('../lib/security.js');
    expect(await isOwnerTournamentCode(mockPrisma('ROTATED-CODE-2026'), 'wrong-code')).toBe(false);
  });

  it('normalizes whitespace and case on both sides', async () => {
    const { isOwnerTournamentCode } = await import('../lib/security.js');
    expect(await isOwnerTournamentCode(mockPrisma('  rotated-code-2026 '), ' ROTATED-CODE-2026 ')).toBe(true);
  });
});
