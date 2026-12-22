import { describe, expect, it } from 'vitest';
import {
  LAPSE_GRACE_DAYS,
  billingFromSettings,
  canManageBilling,
} from '../lib/billing.js';
import { syncStripeSubscription } from '../lib/stripe.js';
import {
  handleInvoiceFailed,
  handleInvoiceSucceeded,
  handleSubscriptionChange,
  isStaleCheckoutSubscription,
} from '../routes/stripe.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const orgWith = (billing) => ({ settings: billing ? { billing } : {} });

const makeFakeDb = (initialOrg) => {
  let org = structuredClone(initialOrg);
  const updates = [];
  return {
    updates,
    organization: {
      findMany: async () => [org],
      findUnique: async () => org,
      findFirst: async () => ({ settings: {} }),
      update: async ({ data }) => {
        updates.push(data);
        org = { ...org, settings: data.settings };
        return org;
      },
    },
    organizationMembership: { findMany: async () => [] },
    notification: { createMany: async ({ data }) => ({ count: data.length }) },
    state: () => org,
  };
};

const subscriptionFor = (overrides = {}) => ({
  id: 'sub_current',
  customer: 'cus_1',
  status: 'unpaid',
  metadata: { tierId: 'pro' },
  items: {
    data: [
      {
        price: {
          id: 'price_pro',
          metadata: { tierId: 'pro' },
          recurring: { interval: 'month' },
        },
      },
    ],
  },
  current_period_end: Math.floor((NOW + 30 * DAY) / 1000),
  cancel_at_period_end: false,
  cancel_at: null,
  trial_end: null,
  ...overrides,
});

const billingOrg = (billing) => ({
  id: 'org1',
  slug: 'org1',
  settings: { billing },
});

describe('billing audit item 4 — billing permission guard', () => {
  it('allows approved prose managers, owners, and roles with workspace.billing', () => {
    const org = { settings: {} };
    expect(canManageBilling({ status: 'approved', role: 'prose_manager' }, org)).toBe(true);
    expect(canManageBilling({ status: 'approved', role: 'owner' }, org)).toBe(true);
    expect(canManageBilling({ status: 'approved', role: 'contributor' }, org)).toBe(false);
    expect(canManageBilling({ status: 'pending', role: 'prose_manager' }, org)).toBe(false);
    expect(canManageBilling(null, org)).toBe(false);

    const customOrg = {
      settings: {
        rolePolicy: {
          roles: [
            {
              id: 'billing_clerk',
              label: 'Billing Clerk',
              permissions: {
                pages: {},
                actions: { 'workspace.billing': true },
              },
            },
          ],
        },
      },
    };
    expect(
      canManageBilling(
        { status: 'approved', role: 'billing_clerk' },
        customOrg
      )
    ).toBe(true);
    expect(
      canManageBilling(
        { status: 'approved', role: 'billing_clerk' },
        { settings: {} }
      )
    ).toBe(false);
  });
});

describe('billing audit item 5 — stale Stripe events', () => {
  it('ignores subscription updated/deleted events for an old subscription', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
        currentPeriodEnd: iso(NOW + 30 * DAY),
      })
    );
    await handleSubscriptionChange(
      db,
      'cus_1',
      subscriptionFor({ id: 'sub_old', status: 'canceled' })
    );
    await handleSubscriptionChange(
      db,
      'cus_1',
      subscriptionFor({ id: 'sub_old', status: 'active' })
    );
    expect(db.updates).toHaveLength(0);
    expect(db.state().settings.billing.planId).toBe('pro');
  });

  it('applies a canceled event when the subscription id matches', async () => {
    const periodEnd = Math.floor((NOW + 10 * DAY) / 1000);
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
      })
    );
    await handleSubscriptionChange(
      db,
      'cus_1',
      subscriptionFor({ id: 'sub_current', status: 'canceled', current_period_end: periodEnd })
    );
    expect(db.updates).toHaveLength(1);
    expect(db.state().settings.billing.status).toBe('canceled');
    expect(db.state().settings.billing.planId).toBe('free');
    expect(db.state().settings.billing.previousPlanId).toBe('pro');
  });

  it('ignores a delayed checkout event for an older subscription', () => {
    const prev = {
      stripeSubscriptionId: 'sub_current',
      stripeSubscriptionCreatedAt: iso(NOW),
    };
    expect(
      isStaleCheckoutSubscription(
        prev,
        subscriptionFor({ id: 'sub_old', created: Math.floor((NOW - 60000) / 1000) })
      )
    ).toBe(true);
    expect(
      isStaleCheckoutSubscription(
        prev,
        subscriptionFor({ id: 'sub_new', created: Math.floor((NOW + 60000) / 1000) })
      )
    ).toBe(false);
    expect(isStaleCheckoutSubscription(prev, subscriptionFor({ id: 'sub_current' }))).toBe(false);
  });

  it('does not let a failed-invoice retry clear a frozen workspace', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'frozen',
        frozen: true,
        frozenEndsAt: iso(NOW + 2 * DAY),
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
      })
    );
    await handleInvoiceFailed(
      {
        id: 'in_1',
        customer: 'cus_1',
        subscription: 'sub_current',
        created: Math.floor(NOW / 1000),
      },
      db
    );
    expect(db.updates).toHaveLength(0);
    expect(db.state().settings.billing.status).toBe('frozen');
    expect(db.state().settings.billing.frozen).toBe(true);
  });

  it('ignores payment_failed for an old subscription or a superseded invoice', async () => {
    const active = billingOrg({
      planId: 'pro',
      status: 'active',
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_current',
      updatedAt: iso(NOW),
    });
    const db = makeFakeDb(active);
    await handleInvoiceFailed(
      {
        id: 'in_old_sub',
        customer: 'cus_1',
        subscription: 'sub_old',
        created: Math.floor((NOW + 5000) / 1000),
      },
      db
    );
    expect(db.updates).toHaveLength(0);

    await handleInvoiceFailed(
      {
        id: 'in_old_time',
        customer: 'cus_1',
        subscription: 'sub_current',
        created: Math.floor((NOW - 60 * 60 * 1000) / 1000),
      },
      db
    );
    expect(db.updates).toHaveLength(0);
    expect(db.state().settings.billing.status).toBe('active');
  });

  it('marks a workspace past_due for a current invoice and is idempotent', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
        updatedAt: iso(NOW - 60 * 60 * 1000),
      })
    );
    const invoice = {
      id: 'in_current',
      customer: 'cus_1',
      subscription: 'sub_current',
      created: Math.floor(NOW / 1000),
    };
    await handleInvoiceFailed(invoice, db);
    expect(db.updates).toHaveLength(1);
    expect(db.state().settings.billing.status).toBe('past_due');
    expect(db.state().settings.billing.frozen).not.toBe(true);

    await handleInvoiceFailed(invoice, db);
    expect(db.updates).toHaveLength(1);
  });

  it('ignores payment_succeeded from an old subscription', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'frozen',
        frozen: true,
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
      })
    );
    await handleInvoiceSucceeded(
      { id: 'in_old', customer: 'cus_1', subscription: 'sub_old' },
      db
    );
    expect(db.updates).toHaveLength(0);
    expect(db.state().settings.billing.status).toBe('frozen');
  });

  it('recovers a frozen workspace only with the current subscription invoice', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'frozen',
        frozen: true,
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
        lapseGraceEndsAt: iso(NOW - DAY),
      })
    );
    await handleInvoiceSucceeded(
      { id: 'in_current', customer: 'cus_1', subscription: 'sub_current' },
      db
    );
    expect(db.updates).toHaveLength(1);
    expect(db.state().settings.billing.status).toBe('active');
    expect(db.state().settings.billing.frozen).toBe(false);
    expect(db.state().settings.billing.lapseGraceEndsAt).toBeNull();
  });
});

describe('billing audit item 6 — 7-day grace for lapsed Stripe states', () => {
  it('keeps active and trialing plans', () => {
    expect(billingFromSettings(orgWith({ planId: 'pro', status: 'active' })).planId).toBe('pro');
    expect(billingFromSettings(orgWith({ planId: 'pro', status: 'trialing' })).planId).toBe('pro');
  });

  it('keeps unpaid and paused plans during the 7-day grace and lapses after it', () => {
    const future = iso(NOW + 3 * DAY);
    const past = iso(NOW - 1);
    for (const status of ['unpaid', 'paused', 'incomplete', 'incomplete_expired']) {
      const during = billingFromSettings(
        orgWith({ planId: 'pro', status, lapseGraceEndsAt: future })
      );
      expect(during.planId).toBe('pro');
      expect(during.lapsed).toBe(false);
      expect(during.graceEndsAt).toBe(future);

      const after = billingFromSettings(
        orgWith({ planId: 'pro', status, lapseGraceEndsAt: past })
      );
      expect(after.planId).toBe('free');
      expect(after.lapsed).toBe(true);
    }
  });

  it('still lapses unpaid without any grace window', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'unpaid' }));
    expect(b.planId).toBe('free');
    expect(b.lapsed).toBe(true);
  });

  it('starts a 7-day timer on sync and does not reset it on repeated syncs', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
      })
    );
    await syncStripeSubscription(db, db.state(), subscriptionFor({ status: 'unpaid' }));
    const first = db.state().settings.billing;
    expect(first.status).toBe('unpaid');
    expect(first.planId).toBe('pro');
    expect(first.lapseGraceStartedAt).toBeTruthy();
    const firstStart = first.lapseGraceStartedAt;
    const endMs = new Date(first.lapseGraceEndsAt).getTime();
    expect(endMs - new Date(firstStart).getTime()).toBe(LAPSE_GRACE_DAYS * DAY);
    expect(endMs).toBeGreaterThan(NOW + 6.9 * DAY);

    // Move the stored window earlier, then sync again: it must be preserved.
    const preservedStart = iso(NOW - 2 * DAY);
    const preservedEnd = iso(NOW + 5 * DAY);
    const preservedOrg = {
      ...db.state(),
      settings: {
        ...db.state().settings,
        billing: {
          ...db.state().settings.billing,
          lapseGraceStartedAt: preservedStart,
          lapseGraceEndsAt: preservedEnd,
        },
      },
    };
    await syncStripeSubscription(db, preservedOrg, subscriptionFor({ status: 'paused' }));
    const second = db.state().settings.billing;
    expect(second.lapseGraceStartedAt).toBe(preservedStart);
    expect(second.lapseGraceEndsAt).toBe(preservedEnd);
    expect(second.planId).toBe('pro');
  });

  it('clears the grace timer on return to active and downgrades after expiry', async () => {
    const db = makeFakeDb(
      billingOrg({
        planId: 'pro',
        status: 'unpaid',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_current',
        lapseGraceStartedAt: iso(NOW - 8 * DAY),
        lapseGraceEndsAt: iso(NOW - DAY),
      })
    );
    await syncStripeSubscription(db, db.state(), subscriptionFor({ status: 'unpaid' }));
    const expired = db.state().settings.billing;
    expect(expired.planId).toBe('free');
    expect(expired.previousPlanId).toBe('pro');
    expect(expired.status).toBe('unpaid');
    expect(billingFromSettings(db.state()).planId).toBe('free');

    await syncStripeSubscription(db, db.state(), subscriptionFor({ status: 'active' }));
    const active = db.state().settings.billing;
    expect(active.planId).toBe('pro');
    expect(active.lapseGraceStartedAt).toBeNull();
    expect(active.lapseGraceEndsAt).toBeNull();
  });
});
