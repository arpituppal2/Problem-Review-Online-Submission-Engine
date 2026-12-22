// Auth edge cases — pure decision tables with no database access, so this
// suite runs under ALLOW_NO_DB=1. Covers server/src/lib/authEdgeCases.js,
// the source of truth mirrored by ResetPassword/Login/CreateOrganization.
import { describe, it, expect } from 'vitest';
import {
  MAX_RESET_IDENTITY_ATTEMPTS,
  RESET_SESSION_DEAD_CODES,
  normalizeJoinTeamCode,
  resetIdentityAttemptsExhausted,
  shouldClearResetSession,
  slugTruncationInfo,
  slugifyWorkspace,
} from '../lib/authEdgeCases.js';

describe('shouldClearResetSession', () => {
  it('clears only when the session itself is dead', () => {
    for (const code of [...RESET_SESSION_DEAD_CODES]) {
      expect(shouldClearResetSession(code)).toBe(true);
    }
  });

  it('preserves the session across field and credential errors', () => {
    expect(shouldClearResetSession('INVALIDRESETCREDENTIALSMESSAGE')).toBe(false);
    expect(shouldClearResetSession('ALL_FIELDS_ARE_REQUIRED')).toBe(false);
    expect(shouldClearResetSession('PASSWORDS_DO_NOT_MATCH')).toBe(false);
    expect(shouldClearResetSession('NEW_PASSWORD_MUST_BE_AT_LEAST_8_CHARACTERS')).toBe(false);
    expect(shouldClearResetSession('')).toBe(false);
    expect(shouldClearResetSession(undefined)).toBe(false);
  });
});

describe('resetIdentityAttemptsExhausted', () => {
  it('burns the session only at the attempt cap', () => {
    expect(resetIdentityAttemptsExhausted(MAX_RESET_IDENTITY_ATTEMPTS - 1)).toBe(false);
    expect(resetIdentityAttemptsExhausted(MAX_RESET_IDENTITY_ATTEMPTS)).toBe(true);
    expect(resetIdentityAttemptsExhausted(MAX_RESET_IDENTITY_ATTEMPTS + 3)).toBe(true);
  });

  it('honors a custom cap and falsy input', () => {
    expect(resetIdentityAttemptsExhausted(2, 3)).toBe(false);
    expect(resetIdentityAttemptsExhausted(3, 3)).toBe(true);
    expect(resetIdentityAttemptsExhausted(undefined)).toBe(false);
  });
});

describe('normalizeJoinTeamCode', () => {
  it('trims and uppercases join-link codes', () => {
    expect(normalizeJoinTeamCode(' ab12 ')).toBe('AB12');
    expect(normalizeJoinTeamCode('kx7q2m4p')).toBe('KX7Q2M4P');
  });

  it('keeps empty input empty', () => {
    expect(normalizeJoinTeamCode('')).toBe('');
    expect(normalizeJoinTeamCode(null)).toBe('');
    expect(normalizeJoinTeamCode(undefined)).toBe('');
  });
});

describe('slug truncation', () => {
  it('passes short names through untouched', () => {
    expect(slugTruncationInfo('Los Angeles Math Tournament')).toEqual({
      slug: 'los-angeles-math-tournament',
      truncated: false,
    });
    expect(slugifyWorkspace('LAMT')).toBe('lamt');
  });

  it('flags truncation and caps the slug at 60 chars', () => {
    const long = `Tournament of ${'Very Long Words '.repeat(10)}Champions`;
    const info = slugTruncationInfo(long);
    expect(info.truncated).toBe(true);
    expect(info.slug.length).toBeLessThanOrEqual(60);
    expect(info.slug).toBe(slugifyWorkspace(long));
  });

  it('treats an exactly-60-char slug as untruncated', () => {
    const exact = 'a'.repeat(60);
    expect(slugTruncationInfo(exact)).toEqual({ slug: exact, truncated: false });
    expect(slugTruncationInfo(`${exact}-b`).truncated).toBe(true);
  });

  it('handles empty input', () => {
    expect(slugTruncationInfo('')).toEqual({ slug: '', truncated: false });
  });
});
