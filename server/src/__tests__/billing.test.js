import { describe, expect, it } from 'vitest';
import {
  billingFromSettings,
  DEFAULT_PRICING_TIERS,
  isGrandfathered,
  trialBillingSettings,
} from '../lib/billing.js';

/*
 * billingFromSettings is the single enforcement point for plan status: every
 * consumer (entitlement, requirePaid, owner panel, banners) reads through it.
 * These tests pin the status gating (canceled/unpaid downgrade to free,
 * past_due keeps the plan during the retry window) and the expiry unification
 * (Stripe sync writes currentPeriodEnd; manual/legacy flows write expiresAt).
 */

const orgWith = (billing) => ({ settings: billing ? { billing } : {} });

describe('billingFromSettings — plan status gating', () => {
  it('defaults to free + active when no billing settings exist', () => {
    const b = billingFromSettings({});
    expect(b.planId).toBe('free');
    expect(b.status).toBe('active');
    expect(b.lapsed).toBe(false);
  });

  it('keeps the paid plan while the subscription is active', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'active' }));
    expect(b.planId).toBe('pro');
    expect(b.lapsed).toBe(false);
  });

  it('keeps the plan during the past_due retry window (grace)', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'past_due' }));
    expect(b.planId).toBe('pro');
    expect(b.lapsed).toBe(false);
  });

  it('downgrades to free once the subscription is canceled', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'canceled' }));
    expect(b.planId).toBe('free');
    expect(b.status).toBe('canceled');
    expect(b.lapsed).toBe(true);
  });

  it('flags grandfathered workspaces via the org settings flag', () => {
    const b = billingFromSettings({
      slug: 'legacy-team',
      settings: { billing: { planId: 'pro', status: 'active', grandfathered: true } },
    });
    expect(b.grandfathered).toBe(true);
    expect(b.planId).toBe('pro');
  });

  it('pricing ladder is coherent — monotonic prices and a consistent annual discount', () => {
    const paid = DEFAULT_PRICING_TIERS.filter((tier) => tier.monthlyPrice > 0);
    expect(paid.length).toBeGreaterThanOrEqual(3);
    // Strictly increasing monthly price (Pro must not be cheaper than Max).
    for (let i = 1; i < paid.length; i += 1) {
      expect(paid[i].monthlyPrice).toBeGreaterThan(paid[i - 1].monthlyPrice);
      expect(paid[i].yearlyPrice).toBeGreaterThan(paid[i - 1].yearlyPrice);
    }
    // Annual = 10x monthly (17% off) across every paid tier.
    for (const tier of paid) {
      expect(tier.yearlyPrice).toBe(tier.monthlyPrice * 10);
    }
    // Limits scale monotonically too.
    for (let i = 1; i < paid.length; i += 1) {
      expect(paid[i].limits.members).toBeGreaterThan(paid[i - 1].limits.members);
      expect(paid[i].limits.problems).toBeGreaterThan(paid[i - 1].limits.problems);
      expect(paid[i].limits.exams).toBeGreaterThan(paid[i - 1].limits.exams);
    }
  });

  it('flags grandfathered workspaces via the env slug list', () => {
    const previous = process.env.PROSE_GRANDFATHERED_ORG_SLUGS;
    process.env.PROSE_GRANDFATHERED_ORG_SLUGS = 'legacy-team, another-team';
    try {
      const b = billingFromSettings({ slug: 'LEGACY-TEAM', settings: {} });
      expect(b.grandfathered).toBe(true);
      expect(isGrandfathered({ slug: 'another-team' })).toBe(true);
      expect(isGrandfathered({ slug: 'new-team' })).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.PROSE_GRANDFATHERED_ORG_SLUGS;
      else process.env.PROSE_GRANDFATHERED_ORG_SLUGS = previous;
    }
  });

  it('downgrades to free when the subscription is unpaid', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'unpaid' }));
    expect(b.planId).toBe('free');
    expect(b.lapsed).toBe(true);
  });

  it('keeps the paid plan during an active trial', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'trialing', trialEndsAt: null }));
    expect(b.planId).toBe('pro');
    expect(b.lapsed).toBe(false);
  });

  it('keeps the pro trial while the window is open and exposes the expiry', () => {
    const future = new Date(Date.now() + 86400000).toISOString();
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'trialing', trialEndsAt: future }));
    expect(b.planId).toBe('pro');
    expect(b.trialExpired).toBe(false);
    // Trial expiry doubles as the banner countdown value.
    expect(b.expiresAt).toBe(future);
  });

  it('downgrades to free once the trial window has elapsed (lazy, no cron)', () => {
    const b = billingFromSettings(
      orgWith({ planId: 'pro', status: 'trialing', trialEndsAt: new Date(Date.now() - 1000).toISOString() })
    );
    expect(b.planId).toBe('free');
    expect(b.trialExpired).toBe(true);
    expect(b.status).toBe('trialing');
  });
});

describe('pricing — workspace tiers', () => {
  it('exposes the Regional tier and per-tier workspace limits', () => {
    const byId = Object.fromEntries(DEFAULT_PRICING_TIERS.map((t) => [t.id, t]));
    expect(byId.hobbyist).toBeDefined();
    expect(byId.hobbyist.monthlyPrice).toBe(49);
    expect(byId.hobbyist.limits.members).toBe(50);
    expect(byId.starter.monthlyPrice).toBe(19);
    expect(byId.starter.limits.members).toBe(20);
    expect(byId.starter.limits.exams).toBe(25);
    expect(byId.pro.limits.exams).toBe(500);
    expect(byId.max.limits.exams).toBe(2000);
    expect(byId.free.limits.problems).toBe(50);
  });

  it('seeds the trial on the Regional tier', () => {
    expect(trialBillingSettings().planId).toBe('hobbyist');
  });
});

describe('billingFromSettings — expiry unification', () => {
  it('treats Stripe currentPeriodEnd as the expiry when expiresAt is absent', () => {
    const periodEnd = '2026-09-01T00:00:00.000Z';
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'active', currentPeriodEnd: periodEnd }));
    expect(b.expiresAt).toBe(periodEnd);
  });

  it('prefers an explicit expiresAt (manual/legacy flows) over currentPeriodEnd', () => {
    const b = billingFromSettings(
      orgWith({
        planId: 'pro',
        status: 'active',
        expiresAt: '2026-08-15T00:00:00.000Z',
        currentPeriodEnd: '2026-09-01T00:00:00.000Z',
      })
    );
    expect(b.expiresAt).toBe('2026-08-15T00:00:00.000Z');
  });
});
