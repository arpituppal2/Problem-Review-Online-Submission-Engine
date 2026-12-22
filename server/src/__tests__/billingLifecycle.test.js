// Billing lifecycle pure-logic tests. No DATABASE_URL required: billing.js is
// imported for its pure helpers, and runBillingSweep is exercised against an
// in-memory fake prisma (no network, no DB).
import { describe, expect, it } from 'vitest';
import {
  BILLING_MANAGE_PATH,
  CARD_TRIAL_DAYS,
  FROZEN_DAYS,
  GRACE_DAYS,
  SIGNUP_TRIALS,
  billingFromSettings,
  buildBillingNotice,
  computeFrozenEndsAt,
  computeGraceEndsAt,
  downgradeBillingForEndedSubscription,
  resolveTrialPair,
  runBillingSweep,
  signupTrialBillingSettings,
} from '../lib/billing.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-07T12:00:00.000Z').getTime();
const iso = (ms) => new Date(ms).toISOString();
const orgWith = (billing) => ({ settings: billing ? { billing } : {} });

// In-memory fake prisma: organizations in a Map, memberships fixed per org,
// notifications captured. Mirrors only the methods the sweep + notifier touch.
const makeFakePrisma = (orgs, membershipsByOrg = {}) => {
  const store = new Map(orgs.map((o) => [o.id, o]));
  const created = [];
  return {
    created,
    organization: {
      findMany: async () => [...store.values()],
      findUnique: async ({ where }) => store.get(where.id) || null,
      update: async ({ where, data }) => {
        const org = store.get(where.id);
        const next = { ...org, settings: data.settings };
        store.set(where.id, next);
        return next;
      },
    },
    organizationMembership: {
      findMany: async ({ where }) => membershipsByOrg[where?.organizationId] || [],
    },
    notification: {
      createMany: async ({ data }) => {
        created.push(...data);
        return { count: data.length };
      },
    },
  };
};

const managerMember = (userId, email) => ({
  userId,
  role: 'prose_manager',
  user: { email, emailCiphertext: null },
});

const plainMember = (userId, email) => ({
  userId,
  role: 'contributor',
  user: { email, emailCiphertext: null },
});

describe('grace computation (failedAt + 5d)', () => {
  it('sets graceEndsAt exactly GRACE_DAYS after the failure', () => {
    expect(GRACE_DAYS).toBe(5);
    expect(computeGraceEndsAt('2026-01-01T00:00:00.000Z')).toBe('2026-01-06T00:00:00.000Z');
  });
});

describe('freeze windows (grace end + 7d)', () => {
  it('sets frozenEndsAt exactly FROZEN_DAYS after grace expiry', () => {
    expect(FROZEN_DAYS).toBe(7);
    expect(computeFrozenEndsAt('2026-01-06T00:00:00.000Z')).toBe('2026-01-13T00:00:00.000Z');
  });

  it('billingFromSettings passes the freeze through and keeps the plan for reads', () => {
    const b = billingFromSettings(
      orgWith({ planId: 'pro', status: 'frozen', frozen: true, frozenEndsAt: iso(NOW + 3 * DAY) })
    );
    expect(b.frozen).toBe(true);
    expect(b.planId).toBe('pro');
    expect(b.lapsed).toBe(false);
  });
});

describe('trial pair resolution (incl. max_card 60d)', () => {
  it('keeps the signup pairs: hobbyist 30d, max 14d', () => {
    expect(resolveTrialPair('hobbyist')).toEqual({ planId: 'hobbyist', days: 30 });
    expect(resolveTrialPair('max')).toEqual({ planId: 'max', days: 14 });
  });

  it('resolves max_card to the max plan with a 60d window', () => {
    expect(CARD_TRIAL_DAYS).toBe(60);
    expect(resolveTrialPair('max_card')).toEqual({ planId: 'max', days: 60 });
    expect(resolveTrialPair('max', { withCard: true })).toEqual({ planId: 'max', days: 60 });
    expect(resolveTrialPair('hobbyist', { withCard: true })).toEqual({ planId: 'hobbyist', days: 60 });
  });

  it('falls back to Regional 30d for unknown input', () => {
    expect(resolveTrialPair('nonsense')).toEqual({ planId: 'hobbyist', days: 30 });
    expect(resolveTrialPair()).toEqual({ planId: 'hobbyist', days: 30 });
  });

  it('does not change SIGNUP_TRIALS (signup stays 14d no-card)', () => {
    expect(SIGNUP_TRIALS).toEqual({
      hobbyist: { planId: 'hobbyist', days: 30 },
      max: { planId: 'max', days: 14 },
    });
  });
});

describe('role-aware copy selection', () => {
  const events = [
    'trial_ending',
    'trial_expired',
    'payment_failed',
    'billing_grace',
    'billing_frozen',
    'billing_downgraded',
  ];

  it.each(events)('%s: members get the event + admin line, no links/prices/dates', (event) => {
    const notice = buildBillingNotice(event, {
      daysLeft: 3,
      daysRemaining: 2,
      day: 3,
      trialLabel: '30-day Regional',
      planName: 'pro',
    });
    expect(notice.memberTitle).toBeTruthy();
    expect(notice.memberMessage).toMatch(/workspace admin/i);
    expect(notice.memberMessage).not.toMatch(/https?:\/\//);
    expect(notice.memberMessage).not.toMatch(/\/settings/);
    expect(notice.memberMessage).not.toMatch(/\$/);
    expect(notice.memberMessage).not.toMatch(/20\d\d-\d\d-\d\d/); // no calendar dates
    expect(notice.managerMessage).toBeTruthy();
    expect(notice.actionPath).toBe(BILLING_MANAGE_PATH);
  });

  it('payment_recovered is managers-only', () => {
    const notice = buildBillingNotice('payment_recovered', { planName: 'pro' });
    expect(notice.memberTitle).toBeNull();
    expect(notice.memberMessage).toBeNull();
    expect(notice.managerMessage).toMatch(/recover/i);
  });

  it('trial_ending copy keeps the legacy countdown phrasing', () => {
    const notice = buildBillingNotice('trial_ending', { daysLeft: 3, trialLabel: '30-day Regional' });
    expect(notice.memberMessage).toMatch(/trial ends in 3 days/i);
    expect(notice.managerMessage).toMatch(/trial ends in 3 days/i);
  });
});

describe('downgrade-to-free mapping (ended subscription)', () => {
  const prev = {
    planId: 'pro',
    status: 'active',
    cycle: 'monthly',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    grandfathered: true,
  };
  const periodEnd = Math.floor((NOW - DAY) / 1000); // yesterday

  it('resolves to free + canceled while preserving the period end', () => {
    const next = downgradeBillingForEndedSubscription(prev, {
      status: 'canceled',
      current_period_end: periodEnd,
    });
    expect(next.planId).toBe('free');
    expect(next.status).toBe('canceled');
    expect(next.stripeSubscriptionId).toBeNull();
    expect(next.stripeCustomerId).toBe('cus_1');
    expect(next.currentPeriodEnd).toBe(iso(periodEnd * 1000));
    expect(next.expiresAt).toBe(iso(periodEnd * 1000));
    expect(next.previousPlanId).toBe('pro');
    expect(next.grandfathered).toBe(true); // non-Stripe keys survive
  });

  it('falls back to the stored period end when Stripe sends none', () => {
    const next = downgradeBillingForEndedSubscription(
      { ...prev, currentPeriodEnd: iso(NOW + DAY) },
      { status: 'canceled' }
    );
    expect(next.expiresAt).toBe(iso(NOW + DAY));
  });

  it('billingFromSettings keeps access until the preserved boundary, then frees', () => {
    const during = billingFromSettings(
      orgWith({
        planId: 'free',
        previousPlanId: 'pro',
        status: 'canceled',
        expiresAt: new Date(Date.now() + 5 * DAY).toISOString(),
      })
    );
    expect(during.planId).toBe('pro');
    expect(during.lapsed).toBe(false);

    const after = billingFromSettings(
      orgWith({
        planId: 'free',
        previousPlanId: 'pro',
        status: 'canceled',
        expiresAt: new Date(Date.now() - DAY).toISOString(),
      })
    );
    expect(after.planId).toBe('free');
    expect(after.lapsed).toBe(true);
  });

  it('legacy cancels without an expiry still lapse at once', () => {
    const b = billingFromSettings(orgWith({ planId: 'pro', status: 'canceled' }));
    expect(b.planId).toBe('free');
    expect(b.lapsed).toBe(true);
  });
});

describe('runBillingSweep (fake prisma, fixed clock)', () => {
  it('moves past_due with an expired grace to frozen', async () => {
    const failedAt = iso(NOW - 6 * DAY);
    const prisma = makeFakePrisma(
      [
        {
          id: 'org1',
          slug: 'org1',
          settings: {
            billing: {
              planId: 'pro',
              status: 'past_due',
              failedAt,
              graceEndsAt: iso(NOW - DAY),
              dunning: { failedAt, day1At: failedAt },
            },
          },
        },
      ],
      { org1: [managerMember('u1', 'mgr@test.dev')] }
    );
    const outcome = await runBillingSweep(prisma, { now: NOW });
    expect(outcome.frozen).toBe(1);
    const billing = (await prisma.organization.findUnique({ where: { id: 'org1' } })).settings.billing;
    expect(billing.status).toBe('frozen');
    expect(billing.frozen).toBe(true);
    expect(billing.frozenEndsAt).toBe(iso(NOW - DAY + 7 * DAY));
    expect(prisma.created.some((n) => n.type === 'billing_frozen')).toBe(true);
  });

  it('moves expired frozen to free', async () => {
    const prisma = makeFakePrisma(
      [
        {
          id: 'org2',
          slug: 'org2',
          settings: {
            billing: {
              planId: 'pro',
              status: 'frozen',
              frozen: true,
              frozenEndsAt: iso(NOW - DAY),
            },
          },
        },
      ],
      { org2: [managerMember('u1', 'mgr@test.dev')] }
    );
    const outcome = await runBillingSweep(prisma, { now: NOW });
    expect(outcome.downgraded).toBe(1);
    const billing = (await prisma.organization.findUnique({ where: { id: 'org2' } })).settings.billing;
    expect(billing.planId).toBe('free');
    expect(billing.status).toBe('expired');
    expect(billing.frozen).toBe(false);
    expect(prisma.created.some((n) => n.type === 'billing_downgraded')).toBe(true);
  });

  it('sends the T-3 trial reminder once (idempotent across runs)', async () => {
    const org = {
      id: 'org3',
      slug: 'org3',
      settings: {
        billing: { planId: 'hobbyist', status: 'trialing', trialEndsAt: iso(NOW + 2 * DAY) },
      },
    };
    const prisma = makeFakePrisma([org], {
      org3: [managerMember('u1', 'mgr@test.dev'), plainMember('u2', 'member@test.dev')],
    });
    const first = await runBillingSweep(prisma, { now: NOW });
    expect(first.trialingReminded).toBe(1);
    const trialNotes = prisma.created.filter((n) => n.type === 'trial_ending');
    expect(trialNotes).toHaveLength(2); // manager + member
    expect(trialNotes.find((n) => n.userId === 'u1').actionPath).toBe(BILLING_MANAGE_PATH);
    expect(trialNotes.find((n) => n.userId === 'u2').actionPath).toBeNull();
    const second = await runBillingSweep(prisma, { now: NOW });
    expect(second.trialingReminded).toBe(0);
    expect(prisma.created.filter((n) => n.type === 'trial_ending')).toHaveLength(2);
  });

  it('leaves fresh past_due and active orgs alone', async () => {
    const prisma = makeFakePrisma([
      {
        id: 'org4',
        slug: 'org4',
        settings: {
          billing: {
            planId: 'pro',
            status: 'past_due',
            failedAt: iso(NOW),
            graceEndsAt: iso(NOW + 5 * DAY),
            dunning: { failedAt: iso(NOW), day1At: iso(NOW) },
          },
        },
      },
      { id: 'org5', slug: 'org5', settings: { billing: { planId: 'pro', status: 'active' } } },
    ]);
    const outcome = await runBillingSweep(prisma, { now: NOW });
    expect(outcome).toMatchObject({ frozen: 0, downgraded: 0, graceReminded: 0, errors: 0 });
    expect(prisma.created).toHaveLength(0);
  });
});

describe('complimentary grants', () => {
  const org = (billing) => ({ settings: { billing } });
  it('active comp without expiry keeps the plan and surfaces the flag', () => {
    const b = billingFromSettings(org({ planId: 'max', status: 'active', complimentary: true }));
    expect(b.planId).toBe('max');
    expect(b.complimentary).toBe(true);
  });
  it('comp with future expiry keeps the plan', () => {
    const b = billingFromSettings(
      org({
        planId: 'pro',
        status: 'active',
        complimentary: true,
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      })
    );
    expect(b.planId).toBe('pro');
    expect(b.complimentary).toBe(true);
  });
  it('comp with past expiry degrades to free and clears the flag', () => {
    const b = billingFromSettings(
      org({
        planId: 'pro',
        status: 'active',
        complimentary: true,
        expiresAt: new Date(Date.now() - 86400000).toISOString(),
      })
    );
    expect(b.planId).toBe('free');
    expect(b.complimentary).toBe(false);
  });
  it('a stale trialEndsAt never voids an undated comp grant', () => {
    const b = billingFromSettings(
      org({
        planId: 'max',
        status: 'active',
        complimentary: true,
        trialEndsAt: new Date(Date.now() - 86400000).toISOString(),
      })
    );
    expect(b.planId).toBe('max');
    expect(b.complimentary).toBe(true);
  });
});

describe('signup trial clamp (shortened rail sends ?plan= straight through)', () => {
  it("seeds a 14d Consortium trial for 'max'", () => {
    const before = Date.now();
    const s = signupTrialBillingSettings('max');
    expect(s.planId).toBe('max');
    expect(s.status).toBe('trialing');
    expect(s.cycle).toBe('monthly');
    const endsAt = new Date(s.trialEndsAt).getTime();
    expect(endsAt - before).toBeGreaterThan(13 * DAY);
    expect(endsAt - before).toBeLessThanOrEqual(15 * DAY);
  });

  it("seeds a 30d Regional trial for 'hobbyist'", () => {
    const before = Date.now();
    const s = signupTrialBillingSettings('hobbyist');
    expect(s.planId).toBe('hobbyist');
    expect(s.status).toBe('trialing');
    const endsAt = new Date(s.trialEndsAt).getTime();
    expect(endsAt - before).toBeGreaterThan(29 * DAY);
    expect(endsAt - before).toBeLessThanOrEqual(31 * DAY);
  });

  it('is case-insensitive', () => {
    expect(signupTrialBillingSettings('MAX').planId).toBe('max');
    expect(signupTrialBillingSettings('Hobbyist').planId).toBe('hobbyist');
  });

  it('falls back to Regional 30d for pricing-tier ids, junk, and empty input', () => {
    for (const input of ['pro', 'invitational', 'free', 'max_card', 'nonsense', '', null, undefined, 42]) {
      const s = signupTrialBillingSettings(input);
      expect(s.planId).toBe('hobbyist');
      expect(s.status).toBe('trialing');
    }
  });
});
