// Regression: the auth cookie is SameSite=None (cross-site sent), so a forged
// cross-site request could ride a victim's session for a state change — a blind
// CSRF (the response can't be read, but the mutation still executes). The fix
// requires the Authorization header for POST/PATCH/PUT/DELETE and keeps the
// cookie fallback for reads only. These pin getRequestToken so it can't regress.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { getRequestToken } from '../middleware/auth.js';

const req = (method, headers = {}, cookies = {}) => ({ method, headers, cookies });

const MUTATIONS = ['POST', 'PATCH', 'PUT', 'DELETE'];

describe('CSRF guard (mutations require the Authorization header)', () => {
  it('rejects a cookie-only request on every mutation method', () => {
    for (const method of MUTATIONS) {
      expect(getRequestToken(req(method, {}, { token: 'cookie-token' }))).toBeNull();
    }
  });

  it('keeps the cookie fallback for reads', () => {
    expect(getRequestToken(req('GET', {}, { token: 'cookie-token' }))).toBe('cookie-token');
    expect(getRequestToken(req('HEAD', {}, { token: 'cookie-token' }))).toBe('cookie-token');
    expect(getRequestToken(req('OPTIONS', {}, { token: 'cookie-token' }))).toBe('cookie-token');
  });

  it('accepts the bearer header for mutations (cookie ignored)', () => {
    for (const method of MUTATIONS) {
      expect(
        getRequestToken(req(method, { authorization: 'Bearer header-token' }, { token: 'cookie-token' }))
      ).toBe('header-token');
    }
  });

  it('returns null when a mutation has neither header nor cookie', () => {
    expect(getRequestToken(req('POST'))).toBeNull();
  });

  it('rejects a cookie-only mutation at the real API boundary', async () => {
    const res = await request(app)
      .patch('/api/auth/me')
      .set('Cookie', 'token=cookie-token')
      .send({ mathExp: 'forged' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTHENTICATION_REQUIRED');
  });

  it('clears the auth cookie with secure attributes on logout', async () => {
    const res = await request(app).post('/api/auth/logout');
    const cookie = res.headers['set-cookie']?.find((value) => value.startsWith('token='));
    expect(cookie).toMatch(/token=;/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=None/);
  });
});
