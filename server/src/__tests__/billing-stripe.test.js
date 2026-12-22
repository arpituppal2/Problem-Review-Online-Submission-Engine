import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { DEFAULT_PRICING_TIERS, stripePriceIdForTier } from '../lib/billing.js';

describe('Stripe Billing Endpoints & Guards', () => {
  it('wires every paid tier to a Stripe product and monthly/yearly price', () => {
    for (const id of ['starter', 'hobbyist', 'pro', 'max']) {
      const tier = DEFAULT_PRICING_TIERS.find((item) => item.id === id);
      expect(tier).toBeTruthy();
      expect(tier.checkout.stripeProductId).toMatch(/^prod_/);
      expect(stripePriceIdForTier(tier, 'monthly')).toMatch(/^price_/);
      expect(stripePriceIdForTier(tier, 'yearly')).toMatch(/^price_/);
    }
  });

  it('guards /api/billing/entitlement (401 when unauthenticated)', async () => {
    const res = await request(app).get('/api/billing/entitlement');
    expect(res.status).toBe(401);
  });

  it('guards /api/billing/upgrade-checkout (401 when unauthenticated)', async () => {
    const res = await request(app)
      .post('/api/billing/upgrade-checkout')
      .send({ planId: 'starter', cycle: 'monthly' });
    expect(res.status).toBe(401);
  });

  it('guards /api/billing/portal (401 when unauthenticated)', async () => {
    const res = await request(app)
      .post('/api/billing/portal')
      .send({});
    expect(res.status).toBe(401);
  });

  it('guards /api/billing/cancel (401 when unauthenticated)', async () => {
    const res = await request(app)
      .post('/api/billing/cancel')
      .send({});
    expect(res.status).toBe(401);
  });

  it('guards /api/billing/plans (401 when unauthenticated)', async () => {
    const res = await request(app).get('/api/billing/plans');
    expect(res.status).toBe(401);
  });

  it('resolves public checkout and handles Stripe state cleanly', async () => {
    const res = await request(app)
      .post('/api/public/stripe-checkout')
      .send({ planId: 'invalid-tier-xyz', cycle: 'monthly' });

    // Must resolve (not 404 mount error)
    expect(res.status).not.toBe(404);
    if (process.env.STRIPE_SECRET_KEY) {
      expect(res.status).not.toBe(501);
    } else {
      expect(res.status).toBe(501);
      expect(res.body?.error?.code).toBe('STRIPE_NOT_CONFIGURED');
    }
  });

  it('validates webhook endpoint signature requirements', async () => {
    const res = await request(app)
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .send({ type: 'payment_intent.succeeded' });

    expect(res.status).not.toBe(404);
    if (process.env.STRIPE_WEBHOOK_SECRET) {
      expect(res.status).toBe(400);
    } else {
      expect(res.status).toBe(500);
      expect(res.body?.error?.code).toBe('WEBHOOK_NOT_CONFIGURED');
    }
  });
});
