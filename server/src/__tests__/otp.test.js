// OTP helpers — generation, hashing, and constant-time verification. Pure
// unit tests (no DB): these run always and lock down the account-verification
// path the founder flagged as highest priority ("communication is extremely
// important").

import { describe, it, expect } from 'vitest';
import { generateOtpCode, hashOtp, verifyOtp, OTP_LENGTH, OTP_TTL_MS } from '../lib/otp.js';

describe('generateOtpCode', () => {
  it('always returns a zero-padded 6-digit code', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateOtpCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });

  it('stays within the numeric range and pads leading zeros', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateOtpCode();
      const n = Number(code);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(999999);
    }
  });

  it('uses the configured length and TTL', () => {
    expect(OTP_LENGTH).toBe(6);
    expect(OTP_TTL_MS).toBe(10 * 60 * 1000);
  });
});

describe('hashOtp', () => {
  it('is deterministic and hex-encoded', () => {
    expect(hashOtp('123456')).toBe(hashOtp('123456'));
    expect(hashOtp('123456')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never stores the raw code', () => {
    expect(hashOtp('123456')).not.toContain('123456');
  });

  it('hashes the empty string to a stable value', () => {
    expect(hashOtp('')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOtp('')).toBe(hashOtp(''));
  });
});

describe('verifyOtp', () => {
  it('accepts the correct code', () => {
    expect(verifyOtp('123456', hashOtp('123456'))).toBe(true);
  });

  it('rejects a wrong code', () => {
    expect(verifyOtp('654321', hashOtp('123456'))).toBe(false);
  });

  it('rejects a same-length wrong code (timing-safe path)', () => {
    expect(verifyOtp('999999', hashOtp('123456'))).toBe(false);
  });

  it('rejects missing code or hash without throwing', () => {
    expect(verifyOtp('', hashOtp('123456'))).toBe(false);
    expect(verifyOtp('123456', '')).toBe(false);
    expect(verifyOtp(null, hashOtp('123456'))).toBe(false);
    expect(verifyOtp('123456', null)).toBe(false);
  });

  it('rejects a hash of a different length without throwing', () => {
    expect(verifyOtp('123456', 'deadbeef')).toBe(false);
  });
});
