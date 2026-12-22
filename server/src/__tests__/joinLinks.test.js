import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  joinLinkMatchesOrganization,
  mintJoinLinkToken,
  readJoinLinkToken,
  settingsWithRotatedJoinLink,
} from '../lib/joinLinks.js';

const organization = {
  id: 'org-1',
  tournamentCodeHash: 'team-code-hash-abc123',
  settings: {},
};

beforeEach(() => {
  process.env.JOIN_LINK_SECRET = 'join-link-test-secret';
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.JOIN_LINK_SECRET;
});

describe('workspace join links', () => {
  it('encrypts the workspace binding instead of carrying the team code', () => {
    const token = mintJoinLinkToken(organization);
    expect(token).not.toContain('team-code-hash-abc123');
    expect(token).not.toContain('org-1');
    expect(Buffer.from(token, 'base64url').toString('utf8')).not.toContain('team-code-hash-abc123');
    expect(Buffer.from(token, 'base64url').toString('utf8')).not.toContain('org-1');

    const payload = readJoinLinkToken(token);
    expect(payload.org).toBe('org-1');
    expect(joinLinkMatchesOrganization(payload, organization)).toBe(true);
  });

  it('rejects a modified token instead of decrypting a forged payload', () => {
    const token = mintJoinLinkToken(organization);
    const raw = Buffer.from(token, 'base64url');
    raw[raw.length - 5] ^= 0xff;
    expect(readJoinLinkToken(raw.toString('base64url'))).toBeNull();
  });

  it('invalidates old tokens when the team code or the join link rotates', () => {
    const payload = readJoinLinkToken(mintJoinLinkToken(organization));
    expect(joinLinkMatchesOrganization(payload, { ...organization, tournamentCodeHash: 'rotated' })).toBe(false);
    expect(
      joinLinkMatchesOrganization(payload, { ...organization, settings: { joinLinkVersion: 1 } })
    ).toBe(false);
  });

  it('expires after thirty days', () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const token = mintJoinLinkToken(organization);
    vi.spyOn(Date, 'now').mockReturnValue(now + 31 * 24 * 60 * 60 * 1000);
    expect(readJoinLinkToken(token)).toBeNull();
  });

  it('bumps the join-link version on rotation', () => {
    expect(settingsWithRotatedJoinLink({})).toEqual({ joinLinkVersion: 1 });
    expect(settingsWithRotatedJoinLink({ joinLinkVersion: 4, other: true })).toEqual({
      joinLinkVersion: 5,
      other: true,
    });
  });
});
