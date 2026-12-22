// The server exposes `POST /api/public/checkout` for the legacy Helcim path
// (per-tier checkoutUrl, a Helcim Pay JS checkoutToken, or a setupUrl
// fallback). Stripe is now the billing provider and the separate
// `/api/public/stripe-checkout` route is a supported checkout path. These pin
// the Helcim endpoint's contract and keep the Stripe route mounted and
// validating, without minting a live Checkout Session in tests.
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('public checkout (Helcim)', () => {
  it('returns a checkout shape for a paid plan', async () => {
    const res = await request(app).post('/api/public/checkout').send({ planId: 'pro', cycle: 'monthly' });
    expect(res.status).toBe(200);
    const body = res.body || {};
    const hasCheckout = body.checkoutUrl || body.checkoutToken || body.checkoutPending || body.setupUrl;
    expect(hasCheckout).toBeTruthy();
    // Never a Stripe shape.
    expect(body.sessionId).toBeUndefined();
  });

  it('rejects the free plan (no checkout required)', async () => {
    const res = await request(app).post('/api/public/checkout').send({ planId: 'free', cycle: 'monthly' });
    expect(res.status).toBe(400);
  });

  it('keeps the Stripe public endpoint mounted and validates the plan first', async () => {
    // An unknown tier is rejected before any session is created, so this check
    // never depends on live Stripe credentials or touches the live account.
    const res = await request(app)
      .post('/api/public/stripe-checkout')
      .send({ planId: 'invalid-tier-xyz', cycle: 'monthly' });
    expect(res.status).not.toBe(404);
    expect(res.status).toBe(process.env.STRIPE_SECRET_KEY ? 400 : 501);
  });
});
