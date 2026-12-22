// Org-deletion lifecycle — the reversible-deletion window that gates whether a
// pending-deletion org is archived. Pure unit tests (no DB) for the expiry
// gate; a regression here could archive an org before its reversal window
// closes (data loss).

import { describe, it, expect, vi } from 'vitest';
import { deletionWindowExpired, archiveExpiredDeletion, DELETION_STATUS } from '../lib/deletionLifecycle.js';

describe('deletionWindowExpired', () => {
  const now = new Date('2026-08-16T00:00:00Z');

  it('is false for a non-pending org', () => {
    expect(
      deletionWindowExpired({ deletionStatus: DELETION_STATUS.ACTIVE, deletionReversibleUntil: now }, now)
    ).toBe(false);
  });

  it('is false while the window is still open', () => {
    const future = new Date(now.getTime() + 60_000);
    expect(
      deletionWindowExpired({ deletionStatus: DELETION_STATUS.PENDING, deletionReversibleUntil: future }, now)
    ).toBe(false);
  });

  it('is true once the window closes', () => {
    const past = new Date(now.getTime() - 60_000);
    expect(
      deletionWindowExpired({ deletionStatus: DELETION_STATUS.PENDING, deletionReversibleUntil: past }, now)
    ).toBe(true);
  });

  it('is false when no reversible-until timestamp exists', () => {
    expect(deletionWindowExpired({ deletionStatus: DELETION_STATUS.PENDING }, now)).toBe(false);
  });

  it('is false for a missing org', () => {
    expect(deletionWindowExpired(null, now)).toBe(false);
    expect(deletionWindowExpired(undefined, now)).toBe(false);
  });
});

describe('archiveExpiredDeletion', () => {
  it('returns the org unchanged when the window has not expired', async () => {
    const org = { id: '1', deletionStatus: DELETION_STATUS.ACTIVE };
    const prisma = { organization: { update: vi.fn() } };
    const result = await archiveExpiredDeletion(prisma, org);
    expect(result).toBe(org);
    expect(prisma.organization.update).not.toHaveBeenCalled();
  });

  it('archives a pending org whose window expired', async () => {
    const org = {
      id: '1',
      deletionStatus: DELETION_STATUS.PENDING,
      deletionReversibleUntil: new Date(Date.now() - 60_000),
    };
    const archived = { ...org, deletionStatus: DELETION_STATUS.ARCHIVED };
    const prisma = { organization: { update: vi.fn().mockResolvedValue(archived) } };
    const result = await archiveExpiredDeletion(prisma, org);
    expect(result).toBe(archived);
    expect(prisma.organization.update).toHaveBeenCalledWith({
      where: { id: '1' },
      data: { deletionStatus: DELETION_STATUS.ARCHIVED },
    });
  });
});
