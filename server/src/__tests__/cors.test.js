// Regression: demo mode's proxied requests set an `X-PROSE-Demo: server` header
// (client/src/utils/DemoContext.jsx). The CORS allow-list must include it or the
// preflight is rejected and the whole demo mode (the public/YC entry point)
// silently fails to load. These pin the allow-list so it cannot regress.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('CORS allow-list', () => {
  it('allows the X-PROSE-Demo header in preflight for the demo proxy', async () => {
    const res = await request(app)
      .options('/api/demo/proxy')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'x-prose-demo');
    expect(res.status).toBe(204);
    const allow = String(res.headers['access-control-allow-headers'] || '').toLowerCase();
    expect(allow).toContain('x-prose-demo');
  });

  it('allows the x-prose-owner header in preflight for owner-desk API requests', async () => {
    const res = await request(app)
      .options('/api/prose-owner/workspaces')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization,x-prose-owner');
    expect(res.status).toBe(204);
    const allow = String(res.headers['access-control-allow-headers'] || '').toLowerCase();
    expect(allow).toContain('authorization');
    expect(allow).toContain('x-prose-owner');
  });

  it('allows the deployed client and the project preview, but rejects unrelated previews', async () => {
    const prodOrigins = [process.env.CLIENT_URL, ...String(process.env.CORS_ORIGINS || '').split(',')]
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    if (prodOrigins.length) {
      for (const origin of prodOrigins) {
        const allowed = await request(app)
          .options('/api/demo/proxy')
          .set('Origin', origin)
          .set('Access-Control-Request-Method', 'GET')
          .set('Access-Control-Request-Headers', 'x-prose-demo');
        expect(allowed.status).toBe(204);
        expect(allowed.headers['access-control-allow-origin']).toBe(origin);
      }
    } else {
      // No deployed origin configured (local/test env): an unlisted
      // production domain must NOT be trusted — deployed origins come
      // exclusively from CLIENT_URL / CORS_ORIGINS, never hardcoded.
      const unlisted = await request(app)
        .options('/api/demo/proxy')
        .set('Origin', 'https://prose.lamt.net')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'x-prose-demo');
      expect(unlisted.status).not.toBe(204);
      expect(unlisted.headers['access-control-allow-origin']).toBeUndefined();
    }

    const untrusted = await request(app)
      .options('/api/demo/proxy')
      .set('Origin', 'https://attacker.example')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'x-prose-demo');
    expect(untrusted.status).not.toBe(204);
    expect(untrusted.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reflects a known origin and honors credentials on a normal request', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('emits HSTS and restrictive browser permissions', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['strict-transport-security']).toContain('includeSubDomains');
    expect(res.headers['permissions-policy']).toBe(
      'camera=(self), microphone=(self), geolocation=(), payment=()'
    );
  });
});
