import { describe, it, expect } from 'vitest';
import {
  DISCORD_GO_TTL_DAYS,
  discordGoPath,
  discordGoUrl,
  isSafeDiscordGoPath,
  mintDiscordGoToken,
  readDiscordGoToken,
} from '../lib/discordLinks.js';

describe('Discord Go link tokens', () => {
  it('mints and reads a signed workspace link token', () => {
    const token = mintDiscordGoToken({
      organizationId: 'org-1',
      organizationName: 'Los Angeles Math Tournament',
      path: '/feedback/AP-0002',
      now: 1_700_000_000_000,
    });
    const payload = readDiscordGoToken(token, 1_700_000_000_000);
    expect(payload).toMatchObject({
      org: 'org-1',
      name: 'Los Angeles Math Tournament',
      path: '/feedback/AP-0002',
    });
    expect(payload.exp).toBe(1_700_000_000_000 + DISCORD_GO_TTL_DAYS * 24 * 60 * 60 * 1000);
    expect(discordGoPath({ organizationId: 'org-1', path: '/feedback/AP-0002' })).toMatch(
      /^\/discord\/go\?token=/
    );
    expect(
      discordGoUrl({
        organizationId: 'org-1',
        path: '/feedback/AP-0002',
        baseUrl: 'https://prose.example/',
      })
    ).toMatch(/^https:\/\/prose\.example\/discord\/go\?token=/);
  });

  it('rejects tampered, expired, or unsafe tokens and paths', () => {
    const token = mintDiscordGoToken({
      organizationId: 'org-1',
      path: '/problem/AP-0002',
      now: 1_700_000_000_000,
    });
    const [encoded, signature] = token.split('.');
    const tampered = `${encoded}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    expect(readDiscordGoToken(tampered, 1_700_000_000_000)).toBeNull();
    expect(readDiscordGoToken(token, 1_700_000_000_000 + DISCORD_GO_TTL_DAYS * 24 * 60 * 60 * 1000)).toBeNull();
    expect(isSafeDiscordGoPath('/problem/AP-0002?tab=review')).toBe(true);
    expect(isSafeDiscordGoPath('https://evil.example/problem')).toBe(false);
    expect(isSafeDiscordGoPath('//evil.example/problem')).toBe(false);
    expect(isSafeDiscordGoPath('/\\evil.example')).toBe(false);
    expect(isSafeDiscordGoPath('/login')).toBe(false);
    expect(isSafeDiscordGoPath('/discord/go')).toBe(false);
    expect(() => mintDiscordGoToken({ organizationId: 'org-1', path: '//evil.example' })).toThrow();
  });
});
