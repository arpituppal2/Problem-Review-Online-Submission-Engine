// getClientIp must not read the raw X-Forwarded-For header. A direct client
// can set that header arbitrarily and rotate it to bypass auth rate limits;
// req.ip (which honors Express's `trust proxy`) is spoof-resistant instead.
import { describe, it, expect } from 'vitest';
import { getClientIp } from '../middleware/rateLimit.js';

describe('getClientIp', () => {
  it('prefers req.ip over raw proxy headers', () => {
    const req = {
      ip: '203.0.113.7',
      socket: { remoteAddress: '10.0.0.5' },
      headers: { 'x-forwarded-for': '198.51.100.9', 'x-real-ip': '198.51.100.9' },
    };
    expect(getClientIp(req)).toBe('203.0.113.7');
  });

  it('falls back to the socket address when req.ip is absent', () => {
    const req = { socket: { remoteAddress: '10.0.0.5' }, headers: { 'x-forwarded-for': '198.51.100.9' } };
    expect(getClientIp(req)).toBe('10.0.0.5');
  });

  it('never trusts a spoofed X-Forwarded-For header on a direct connection', () => {
    // A direct connection has req.ip equal to the socket address; the spoofed
    // header must be ignored.
    const req = {
      ip: '203.0.113.7',
      socket: { remoteAddress: '203.0.113.7' },
      headers: { 'x-forwarded-for': '198.51.100.9' },
    };
    expect(getClientIp(req)).toBe('203.0.113.7');
  });
});
