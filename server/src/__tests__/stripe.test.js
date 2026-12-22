// Regression: the Stripe router declares absolute paths, so it must be mounted
// at root (after the body parser). A prior double-prefix mount made the
// self-serve checkout 404 and registered the routes before express.json, so
// JSON bodies never parsed. These pin route resolution + auth independently
// of any Stripe credentials.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('stripe route resolution', () => {
  it('reaches the public self-serve checkout (resolves; not a mount 404)', async () => {
    const res = await request(app)
      .post('/api/public/stripe-checkout')
      .send({ planId: 'pro', cycle: 'monthly' });
    // The route must resolve and parse the JSON body (404 would mean the mount
    // regressed). Without a Stripe key the guard answers 501 STRIPE_NOT_CONFIGURED;
    // with a key configured, an unknown plan is rejected with 400. Either status
    // proves resolution — the 501 branch only applies when Stripe is unconfigured.
    if (process.env.STRIPE_SECRET_KEY) {
      expect(res.status).not.toBe(404);
      expect(res.status).not.toBe(501);
    } else {
      expect(res.status).toBe(501);
      expect(res.body?.error?.code).toBe('STRIPE_NOT_CONFIGURED');
    }
  });

  it('guards the authenticated stripe-status route (401 when unauthenticated)', async () => {
    const res = await request(app).get('/api/user/stripe-status');
    expect(res.status).toBe(401);
  });

  it('reaches the webhook route with a raw body (500 when secret is unconfigured)', async () => {
    const res = await request(app)
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .send({});
    // Without a webhook secret the guard answers 500 WEBHOOK_NOT_CONFIGURED;
    // with one configured (prod .env), the raw-body route must still resolve
    // and reach Stripe's signature verification, which rejects the missing
    // header with 400. Either status proves the route is mounted correctly.
    if (process.env.STRIPE_WEBHOOK_SECRET) {
      expect(res.status).not.toBe(404);
      expect(res.status).toBe(400);
    } else {
      expect(res.status).toBe(500);
      expect(res.body?.error?.code).toBe('WEBHOOK_NOT_CONFIGURED');
    }
  });
});
