// Password-reset helpers — token generation/hashing, client-IP extraction,
// same-network detection, and reset-URL construction. Pure unit tests (no DB)
// that lock down the forgot-password path.

import { describe, it, expect } from 'vitest';
import {
  createRawResetToken,
  hashResetToken,
  requestIp,
  requestSessionHash,
  sameNetwork,
  buildResetUrl,
  buildOtpResetUrl,
  RESET_TOKEN_TTL_MS,
} from '../lib/passwordResets.js';

describe('createRawResetToken', () => {
  it('returns a URL-safe 32-byte token (43 base64url chars)', () => {
    const token = createRawResetToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('produces unique tokens', () => {
    expect(createRawResetToken()).not.toBe(createRawResetToken());
  });
});

describe('hashResetToken', () => {
  it('is deterministic and hex-encoded', () => {
    const t = createRawResetToken();
    expect(hashResetToken(t)).toBe(hashResetToken(t));
    expect(hashResetToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never stores the raw token', () => {
    const t = createRawResetToken();
    expect(hashResetToken(t)).not.toContain(t);
  });
});

describe('requestIp', () => {
  it('ignores raw x-forwarded-for and uses req.ip', () => {
    expect(
      requestIp({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, ip: '9.9.9.9' })
    ).toBe('9.9.9.9');
  });

  it('falls back to socket remoteAddress', () => {
    expect(requestIp({ headers: {}, socket: { remoteAddress: '8.8.8.8' } })).toBe('8.8.8.8');
  });

  it('returns an empty string when no address is available', () => {
    expect(requestIp({ headers: {} })).toBe('');
  });
});

describe('requestSessionHash', () => {
  it('hashes the cookie token when present', () => {
    const req = { cookies: { token: 'session-token' }, headers: {} };
    expect(requestSessionHash(req)).toBe(hashResetToken('session-token'));
  });

  it('hashes the bearer token when no cookie is present', () => {
    const req = { cookies: {}, headers: { authorization: 'Bearer abc123' } };
    expect(requestSessionHash(req)).toBe(hashResetToken('abc123'));
  });

  it('returns null when no session token exists', () => {
    expect(requestSessionHash({ cookies: {}, headers: {} })).toBeNull();
  });
});

describe('sameNetwork', () => {
  it('matches identical IPs', () => {
    expect(sameNetwork('192.168.1.5', '192.168.1.5')).toBe(true);
  });

  it('matches two IPs in the same /24', () => {
    expect(sameNetwork('192.168.1.5', '192.168.1.99')).toBe(true);
  });

  it('rejects IPs in different /24s', () => {
    expect(sameNetwork('192.168.1.5', '192.168.2.5')).toBe(false);
  });

  it('treats IPv4-mapped IPv6 as its IPv4 form', () => {
    expect(sameNetwork('::ffff:192.168.1.5', '192.168.1.77')).toBe(true);
  });

  it('rejects missing addresses', () => {
    expect(sameNetwork('', '192.168.1.5')).toBe(false);
    expect(sameNetwork(null, null)).toBe(false);
  });
});

describe('buildResetUrl', () => {
  const withClientUrl = (value, fn) => {
    const prev = process.env.CLIENT_URL;
    if (value === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = value;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.CLIENT_URL;
      else process.env.CLIENT_URL = prev;
    }
  };

  it('uses CLIENT_URL and ignores the request Origin header', () => {
    withClientUrl('https://prose.app/', () => {
      const req = {
        get: (h) => (h === 'origin' ? 'https://evil.example' : undefined),
        protocol: 'http',
        host: 'localhost',
      };
      expect(buildResetUrl(req, 'tok')).toBe('https://prose.app/reset?token=tok');
    });
  });

  it('fails closed when CLIENT_URL is missing', () => {
    withClientUrl(undefined, () => {
      const req = { get: () => 'https://evil.example', protocol: 'http', host: 'localhost' };
      expect(() => buildResetUrl(req, 'tok')).toThrow('CLIENT_URL is not configured.');
    });
  });

  it('URL-encodes the token', () => {
    withClientUrl('https://prose.app', () => {
      const req = { get: () => 'https://evil.example', protocol: 'http', host: 'localhost' };
      expect(buildResetUrl(req, 'a/b+c')).toBe('https://prose.app/reset?token=a%2Fb%2Bc');
    });
  });
});

describe('buildOtpResetUrl', () => {
  const withClientUrl = (value, fn) => {
    const prev = process.env.CLIENT_URL;
    if (value === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = value;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.CLIENT_URL;
      else process.env.CLIENT_URL = prev;
    }
  };

  it('uses CLIENT_URL, ignores Origin, and includes the challenge and code', () => {
    withClientUrl('https://prose.app/', () => {
      const req = {
        get: (h) => (h === 'origin' ? 'https://evil.example' : undefined),
        protocol: 'http',
        host: 'localhost',
      };
      expect(buildOtpResetUrl(req, 'challenge-token', '123456')).toBe(
        'https://prose.app/reset-password?challenge=challenge-token&code=123456'
      );
    });
  });

  it('URL-encodes the challenge', () => {
    withClientUrl('https://client.example.com', () => {
      const req = { get: () => undefined, protocol: 'http', host: 'localhost' };
      expect(buildOtpResetUrl(req, 'a/b+c', '000000')).toBe(
        'https://client.example.com/reset-password?challenge=a%2Fb%2Bc&code=000000'
      );
    });
  });

  it('omits the code when it is missing', () => {
    withClientUrl('https://prose.app', () => {
      const req = { get: () => 'https://evil.example', protocol: 'http', host: 'localhost' };
      expect(buildOtpResetUrl(req, 'challenge-token', null)).toBe(
        'https://prose.app/reset-password?challenge=challenge-token'
      );
    });
  });
});

describe('RESET_TOKEN_TTL_MS', () => {
  it('is a 10-minute window', () => {
    expect(RESET_TOKEN_TTL_MS).toBe(10 * 60 * 1000);
  });
});
