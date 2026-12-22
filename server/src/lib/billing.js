import { DEFAULT_ORG_ID, ensureDefaultOrganization, hasPermission } from './organization.js';
import { privilegedDb } from './db.js';
import { notifyOrgBilling } from './mail.js';

export const PLATFORM_PRICING_SETTING = 'platformPricing';

const checkoutEnv = (plan, cycle) =>
  process.env[`HELCIM_${plan.toUpperCase()}_${cycle.toUpperCase()}_URL`] ||
  process.env[`PROSE_HELCIM_${plan.toUpperCase()}_${cycle.toUpperCase()}_URL`] ||
  '';

const helcimApiToken = () => process.env.HELCIM_API_TOKEN || process.env.PROSE_HELCIM_API_TOKEN || '';

export const DEFAULT_PRICING_TIERS = [
  {
    id: 'free',
    name: 'Sandbox',
    badge: 'Start',
    monthlyPrice: 0,
    yearlyPrice: 0,
    trialDays: 0,
    description: 'For a small team trying PROSE on a real workflow.',
    limits: { members: 5, problems: 50, exams: 6 },
    features: {
      exports: true,
      watermarkExports: true,
      acknowledgementRequired: true,
      prioritySupport: false,
    },
    ctaLabel: 'Create organization',
    contactRequired: false,
    checkout: { monthlyUrl: '', yearlyUrl: '' },
  },
  {
    id: 'starter',
    name: 'Invitational',
    badge: 'Small teams',
    monthlyPrice: 19,
    yearlyPrice: 190,
    trialDays: 0,
    description: 'For new organizations, nonprofits, and student-led teams.',
    limits: { members: 20, problems: 200, exams: 25 },
    features: {
      exports: true,
      watermarkExports: false,
      acknowledgementRequired: true,
      prioritySupport: false,
    },
    note: 'Student-run academic competition teams and educational nonprofits can apply for sponsored PROSE access. Approved organizations receive a specified plan and access period. Contact us with your organization, exam-production workflow, and expected team size.',
    ctaLabel: 'Choose Invitational',
    contactRequired: false,
    checkout: {
      monthlyUrl: checkoutEnv('starter', 'monthly'),
      yearlyUrl: checkoutEnv('starter', 'yearly'),
      stripeProductId: 'prod_VOrFzeLNXMtBNO',
      stripeMonthlyPriceId: 'price_1UO3X4I2H8FrWsm76MD6furw',
      stripeYearlyPriceId: 'price_1UO3X4I2H8FrWsm7jzYTj8xn',
    },
  },
  {
    id: 'hobbyist',
    name: 'Regional',
    badge: 'Working teams',
    monthlyPrice: 49,
    yearlyPrice: 490,
    trialDays: 30,
    description: 'For teams running a full write, review, and print cycle.',
    limits: { members: 50, problems: 1000, exams: 100 },
    features: {
      exports: true,
      watermarkExports: false,
      acknowledgementRequired: true,
      prioritySupport: false,
    },
    ctaLabel: 'Choose Regional',
    contactRequired: false,
    checkout: {
      monthlyUrl: checkoutEnv('hobbyist', 'monthly'),
      yearlyUrl: checkoutEnv('hobbyist', 'yearly'),
      stripeProductId: 'prod_VOrF9JdsqcGZIy',
      stripeMonthlyPriceId: 'price_1UO3X4I2H8FrWsm7UJM1Zio6',
      stripeYearlyPriceId: 'price_1UO3X4I2H8FrWsm7CkHO4kxM',
    },
  },
  {
    id: 'pro',
    name: 'National',
    badge: 'Multiple events',
    monthlyPrice: 149,
    yearlyPrice: 1490,
    trialDays: 0,
    description: 'For established teams running several exam cycles a year.',
    limits: { members: 200, problems: 5000, exams: 500 },
    features: {
      exports: true,
      watermarkExports: false,
      acknowledgementRequired: false,
      prioritySupport: true,
    },
    ctaLabel: 'Choose National',
    contactRequired: false,
    checkout: {
      monthlyUrl: checkoutEnv('pro', 'monthly'),
      yearlyUrl: checkoutEnv('pro', 'yearly'),
      stripeProductId: 'prod_VOrF1MZ6XyfL9r',
      stripeMonthlyPriceId: 'price_1UO3X4I2H8FrWsm7PxQJVM3p',
      stripeYearlyPriceId: 'price_1UO3X5I2H8FrWsm7iI2ZMnod',
    },
  },
  {
    id: 'max',
    name: 'Consortium',
    badge: 'Large programs',
    monthlyPrice: 499,
    yearlyPrice: 4990,
    trialDays: 0,
    description: 'For large programs running events year-round.',
    limits: { members: 500, problems: 20000, exams: 2000 },
    features: {
      exports: true,
      watermarkExports: false,
      acknowledgementRequired: false,
      prioritySupport: true,
    },
    ctaLabel: 'Choose Max',
    contactRequired: false,
    checkout: {
      monthlyUrl: checkoutEnv('max', 'monthly'),
      yearlyUrl: checkoutEnv('max', 'yearly'),
      stripeProductId: 'prod_VOrFglmCaluE42',
      stripeMonthlyPriceId: 'price_1UO3X5I2H8FrWsm7ZFwun8OF',
      stripeYearlyPriceId: 'price_1UO3X5I2H8FrWsm70y1VQyuD',
    },
  },
  {
    id: 'custom',
    name: 'Custom',
    badge: 'Custom scale',
    monthlyPrice: null,
    yearlyPrice: null,
    trialDays: 0,
    description: 'For teams that need custom limits, support, procurement, or deployment terms.',
    limits: { members: null, problems: null, exams: null },
    features: {
      exports: true,
      watermarkExports: false,
      acknowledgementRequired: false,
      prioritySupport: true,
    },
    ctaLabel: 'Request custom setup',
    contactRequired: true,
    checkout: { monthlyUrl: '', yearlyUrl: '' },
  },
];

export const DEFAULT_PRICING_CONFIG = {
  currency: 'USD',
  billingProvider: 'stripe',
  setupContactEmail: process.env.PROSE_SETUP_CONTACT_EMAIL || '',
  updatedAt: null,
  tiers: DEFAULT_PRICING_TIERS,
};

const cleanLimit = (value) => {
  if (value === null || value === '' || value === undefined) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const cleanPrice = (value) => {
  if (value === null || value === '' || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const cleanString = (value) => String(value || '').trim();

const normalizeTier = (input = {}, fallback = {}) => {
  const merged = { ...fallback, ...input };
  const fallbackLimits = fallback.limits || {};
  const fallbackFeatures = fallback.features || {};
  const fallbackCheckout = fallback.checkout || {};
  const limits = merged.limits || {};
  const features = merged.features || {};
  const checkout = merged.checkout || {};
  return {
    id:
      cleanString(merged.id || fallback.id)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '') || fallback.id,
    name: cleanString(merged.name || fallback.name),
    badge: cleanString(merged.badge || fallback.badge),
    monthlyPrice: cleanPrice(merged.monthlyPrice),
    yearlyPrice: cleanPrice(merged.yearlyPrice),
    trialDays: Math.max(0, Number.parseInt(merged.trialDays, 10) || 0),
    description: cleanString(merged.description || fallback.description),
    note: cleanString(merged.note || fallback.note),
    limits: {
      members: cleanLimit(limits.members ?? fallbackLimits.members),
      problems: cleanLimit(limits.problems ?? fallbackLimits.problems),
      exams: cleanLimit(limits.exams ?? fallbackLimits.exams),
    },
    features: {
      exports: features.exports !== undefined ? !!features.exports : fallbackFeatures.exports !== false,
      watermarkExports: !!(features.watermarkExports ?? fallbackFeatures.watermarkExports),
      acknowledgementRequired: !!(
        features.acknowledgementRequired ?? fallbackFeatures.acknowledgementRequired
      ),
      prioritySupport: !!(features.prioritySupport ?? fallbackFeatures.prioritySupport),
    },
    ctaLabel: cleanString(merged.ctaLabel || fallback.ctaLabel),
    contactRequired: !!(merged.contactRequired ?? fallback.contactRequired),
    checkout: {
      monthlyUrl: cleanString(checkout.monthlyUrl || fallbackCheckout.monthlyUrl),
      yearlyUrl: cleanString(checkout.yearlyUrl || fallbackCheckout.yearlyUrl),
      helcimMonthlyPlanId: cleanString(checkout.helcimMonthlyPlanId || fallbackCheckout.helcimMonthlyPlanId),
      helcimYearlyPlanId: cleanString(checkout.helcimYearlyPlanId || fallbackCheckout.helcimYearlyPlanId),
      stripeMonthlyPriceId: cleanString(
        checkout.stripeMonthlyPriceId || fallbackCheckout.stripeMonthlyPriceId
      ),
      stripeYearlyPriceId: cleanString(checkout.stripeYearlyPriceId || fallbackCheckout.stripeYearlyPriceId),
      stripeProductId: cleanString(checkout.stripeProductId || fallbackCheckout.stripeProductId),
    },
  };
};

export const normalizePricingConfig = (input = {}) => {
  const incoming = Array.isArray(input.tiers) ? input.tiers : [];
  const byId = new Map(incoming.map((tier) => [String(tier?.id || '').toLowerCase(), tier]));
  const tiers = DEFAULT_PRICING_TIERS.map((fallback) => normalizeTier(byId.get(fallback.id), fallback));
  const customExtras = incoming
    .filter(
      (tier) =>
        tier?.id && !DEFAULT_PRICING_TIERS.some((fallback) => fallback.id === String(tier.id).toLowerCase())
    )
    .map((tier) =>
      normalizeTier(tier, { id: tier.id, name: tier.name || tier.id, limits: {}, features: {}, checkout: {} })
    );
  return {
    currency: cleanString(input.currency || DEFAULT_PRICING_CONFIG.currency),
    billingProvider: cleanString(input.billingProvider || DEFAULT_PRICING_CONFIG.billingProvider),
    setupContactEmail: cleanString(input.setupContactEmail || DEFAULT_PRICING_CONFIG.setupContactEmail),
    updatedAt: input.updatedAt || null,
    tiers: [...tiers, ...customExtras],
  };
};

export const getPlatformPricing = async (prisma) => {
  const client = prisma || privilegedDb;
  const organization =
    (await client.organization.findFirst({
      where: { OR: [{ id: DEFAULT_ORG_ID }, { slug: 'lamt' }] },
      select: { settings: true },
    })) || (await ensureDefaultOrganization(privilegedDb));
  return normalizePricingConfig(organization?.settings?.[PLATFORM_PRICING_SETTING] || DEFAULT_PRICING_CONFIG);
};

export const writePlatformPricing = async (prisma, input) => {
  const client = prisma || privilegedDb;
  const organization = await ensureDefaultOrganization(client);
  const pricing = normalizePricingConfig({
    ...input,
    updatedAt: new Date().toISOString(),
  });
  await client.organization.update({
    where: { id: DEFAULT_ORG_ID },
    data: {
      settings: {
        ...(organization.settings || {}),
        [PLATFORM_PRICING_SETTING]: pricing,
      },
    },
  });
  return pricing;
};

/* T9 pricing rework: committed teams are grandfathered at their legacy plan.
   Either an owner/manager sets billing.grandfathered on the org, or the
   founder lists slugs in PROSE_GRANDFATHERED_ORG_SLUGS at hookup time. */
const grandfatheredSlugs = () =>
  (process.env.PROSE_GRANDFATHERED_ORG_SLUGS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export const isGrandfathered = (organization = {}) => {
  if (organization.settings?.billing?.grandfathered === true) return true;
  const slugs = grandfatheredSlugs();
  return slugs.length > 0 && slugs.includes(String(organization.slug || '').toLowerCase());
};

// Founder ask: every new workspace automatically starts a 30-day Regional trial,
// degrades to Sandbox when it ends, and members are warned in-app 7 days before.
// The trial is seeded at workspace creation (auth.js / proseOwner.js) and
// enforced lazily in billingFromSettings below, so no cron infra is needed.
export const TRIAL_DAYS = 30;

// Signup trial pick: Regional 30 days (planId 'hobbyist') or Consortium 14
// days (planId 'max'). Server clamps to these two pairs — anything else falls
// back to the default, so clients can never mint arbitrary trials.
export const SIGNUP_TRIALS = {
  hobbyist: { planId: 'hobbyist', days: 30 },
  max: { planId: 'max', days: 14 },
};

export const trialBillingSettings = (days = TRIAL_DAYS, planId = 'hobbyist') => {
  const now = new Date();
  return {
    planId,
    status: 'trialing',
    cycle: 'monthly',
    trialEndsAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString(),
    updatedAt: now.toISOString(),
  };
};

export const signupTrialBillingSettings = (trialPlan) => {
  const pair = SIGNUP_TRIALS[String(trialPlan || '').toLowerCase()] || SIGNUP_TRIALS.hobbyist;
  return trialBillingSettings(pair.days, pair.planId);
};

// Card-trial + dunning windows. SIGNUP_TRIALS above is the signup flow and
// stays 14d no-card; the with-card 60d trial lives only in resolveTrialPair
// (post-signup POST /billing/card-trial) and never feeds signup.
export const CARD_TRIAL_DAYS = 60;
export const GRACE_DAYS = 5;
export const FROZEN_DAYS = 7;
// A subscription that Stripe reports as unpaid, paused, incomplete, or
// incomplete_expired keeps its paid plan for seven days before it lapses.
// The timer is persisted on settings.billing so a sync does not extend it.
export const LAPSE_GRACE_DAYS = 7;
export const LAPSE_GRACE_STATUSES = ['unpaid', 'paused', 'incomplete', 'incomplete_expired'];

// Trial pair resolution (pure): 'max' -> 14d Consortium, 'hobbyist' -> 30d
// Regional, and the with-card variants ('max_card', 'hobbyist_card', or
// { withCard: true }) -> the same plan with a 60d window. Unknown input falls
// back to the Regional default so clients can never mint arbitrary trials.
export const resolveTrialPair = (trialPlan, { withCard = false } = {}) => {
  const key = String(trialPlan || '').toLowerCase();
  const cardKey = withCard || key === 'max_card' || key === 'hobbyist_card';
  const base = key.startsWith('max') ? SIGNUP_TRIALS.max : SIGNUP_TRIALS.hobbyist;
  if (cardKey) return { planId: base.planId, days: CARD_TRIAL_DAYS };
  return { planId: base.planId, days: base.days };
};

// Grace / freeze window math (pure, ISO in / ISO out).
export const computeGraceEndsAt = (failedAt, days = GRACE_DAYS) =>
  new Date(new Date(failedAt).getTime() + days * 24 * 60 * 60 * 1000).toISOString();

export const computeFrozenEndsAt = (graceEndsAt, days = FROZEN_DAYS) =>
  new Date(new Date(graceEndsAt).getTime() + days * 24 * 60 * 60 * 1000).toISOString();

export const computeLapseGraceEndsAt = (startedAt, days = LAPSE_GRACE_DAYS) =>
  new Date(new Date(startedAt).getTime() + days * 24 * 60 * 60 * 1000).toISOString();

// Billing changes are limited to PROSE Managers/owners and roles explicitly
// granted the workspace.billing permission. Reads stay open to all members.
export const canManageBilling = (membership, organization) =>
  hasPermission(membership, organization, 'workspace.billing');

// Canonical Stripe price lookup. Price IDs live under checkout.*
// (normalizeTier preserves only that shape); top-level IDs are read as a
// legacy fallback so older seeded rows keep working.
export const stripePriceIdForTier = (tier, cycle = 'monthly') =>
  cycle === 'yearly'
    ? tier?.checkout?.stripeYearlyPriceId || tier?.stripeYearlyPriceId || null
    : tier?.checkout?.stripeMonthlyPriceId || tier?.stripeMonthlyPriceId || null;

export const billingFromSettings = (organization = {}) => {
  const billing = organization.settings?.billing || {};
  const status = billing.status || 'active';
  // Status enforcement: once Stripe reports the subscription canceled or
  // unpaid, the paid plan stops applying. (Cancel-at-period-end keeps status
  // 'active' until the period ends, so the countdown banner still shows; the
  // webhook flips status at the boundary.) past_due keeps the plan during
  // Stripe's retry window so a transient payment failure doesn't lock the
  // team out mid-period. Every consumer (entitlement, requirePaid, owner
  // panel, banners) reads through here, so this is the single enforcement
  // point.
  //
  // Cancel-at-period-end grace: the downgrade writer records status
  // 'canceled' immediately but preserves expiresAt/currentPeriodEnd AND the
  // paid planId in previousPlanId. Access must continue until that boundary,
  // so a canceled record whose expiry is still in the future keeps the
  // previous plan (lapsed=false) and only degrades to free once the boundary
  // passes. Records without an expiry (legacy/manual cancels) lapse at once.
  // Lazy trial enforcement: a trialing workspace whose window has elapsed
  // degrades to Free right here, on every read — no cron job required.
  const trialEndsAt = billing.trialEndsAt || null;
  const trialExpired = status === 'trialing' && trialEndsAt && new Date(trialEndsAt).getTime() <= Date.now();
  // Stripe sync writes currentPeriodEnd; manual/legacy flows write
  // expiresAt. Trial workspaces fall back to trialEndsAt so the countdown
  // banner can warn 7 days out. Either way the banner uses this value.
  const expiresAt = billing.expiresAt || billing.currentPeriodEnd || trialEndsAt || null;
  const expiresAtMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  const canceledGrace =
    status === 'canceled' && Number.isFinite(expiresAtMs) && expiresAtMs > Date.now();
  // Non-active Stripe states get a persisted 7-day grace window. A record
  // without that window (legacy/manual unpaid) still lapses at once.
  const lapseGraceEndsAt = billing.lapseGraceEndsAt || null;
  const lapseGraceEndsMs = lapseGraceEndsAt ? new Date(lapseGraceEndsAt).getTime() : NaN;
  const lapseGraceActive =
    LAPSE_GRACE_STATUSES.includes(status) &&
    Number.isFinite(lapseGraceEndsMs) &&
    lapseGraceEndsMs > Date.now();
  const lapsed =
    status === 'canceled'
      ? !canceledGrace
      : LAPSE_GRACE_STATUSES.includes(status)
        ? !lapseGraceActive
        : false;
  // Complimentary grants (owner-gifted, never billed): an explicit expiry in
  // the past lapses like a trial. Uses ONLY the explicit expiry / period end
  // — never the trialEndsAt fallback, so a stale trial date on a comped org
  // can never instantly void the grant.
  const compExpiry =
    billing.complimentary === true ? billing.expiresAt || billing.currentPeriodEnd || null : null;
  const compExpired = compExpiry ? new Date(compExpiry).getTime() <= Date.now() : false;
  const basePlanId = billing.planId || 'free';
  return {
    planId: lapsed || trialExpired || compExpired ? 'free' : canceledGrace ? billing.previousPlanId || basePlanId : basePlanId,
    status,
    lapsed,
    trialExpired,
    // Freeze passthrough: status 'frozen' (set by the billing sweep after the
    // grace window) keeps the plan for reads — writes are blocked separately
    // in assertPlanAllows. Read defensively: either the status or the flag.
    frozen: billing.frozen === true || status === 'frozen',
    cycle: billing.cycle || 'monthly',
    trialEndsAt,
    expiresAt,
    // Dunning introspection for banners (past_due countdown, frozen notice).
    // Undefined on legacy records — every reader must fall back.
    graceEndsAt: billing.graceEndsAt || lapseGraceEndsAt || null,
    lapseGraceEndsAt,
    frozenEndsAt: billing.frozenEndsAt || null,
    trialWithCard: billing.trialWithCard === true,
    complimentary: billing.complimentary === true && !compExpired,
    cancelAtPeriodEnd: billing.cancelAtPeriodEnd === true,
    updatedAt: billing.updatedAt || null,
    // D6: surface grandfathered so the owner panel can count/report it.
    grandfathered: isGrandfathered(organization),
  };
};

// Downgrade mapping for an ended Stripe subscription (pure): resolves to plan
// free at period end. The record says 'canceled' immediately, but the paid
// planId is preserved in previousPlanId and the period end is preserved in
// expiresAt/currentPeriodEnd so billingFromSettings keeps access until the
// boundary (cancel_at_period_end semantics). Never nulls the period end —
// that would cut access at once and contradict the portal's "until period
// ends" promise. Merges over prevBilling; Stripe-owned keys it does not set
// (grandfathered, dunning markers, trial flags) survive untouched.
export const downgradeBillingForEndedSubscription = (prevBilling = {}, subscription = {}) => {
  const periodEnd = subscription.current_period_end
    ? new Date(subscription.current_period_end * 1000).toISOString()
    : prevBilling.currentPeriodEnd || prevBilling.expiresAt || null;
  return {
    ...prevBilling,
    planId: 'free',
    previousPlanId:
      prevBilling.previousPlanId ||
      (prevBilling.planId && prevBilling.planId !== 'free' ? prevBilling.planId : null),
    cycle: 'monthly',
    status: 'canceled',
    stripeSubscriptionId: null,
    currentPeriodEnd: periodEnd,
    expiresAt: periodEnd,
    frozen: false,
    frozenEndsAt: null,
    graceEndsAt: null,
    lapseGraceStartedAt: null,
    lapseGraceEndsAt: null,
    failedAt: null,
    complimentary: false,
    cancelAtPeriodEnd: false,
    cancelAt: null,
    updatedAt: new Date().toISOString(),
  };
};

export const getPlanFromPricing = (pricing, planId) => {
  const normalized = normalizePricingConfig(pricing);
  return normalized.tiers.find((tier) => tier.id === planId) || normalized.tiers[0];
};

export const checkoutUrlForTier = (tier, cycle = 'monthly') =>
  cycle === 'yearly'
    ? tier.checkout?.yearlyUrl || tier.checkout?.monthlyUrl || ''
    : tier.checkout?.monthlyUrl || tier.checkout?.yearlyUrl || '';

export const amountForTier = (tier, cycle = 'monthly') => {
  const value = cycle === 'yearly' ? tier?.yearlyPrice : tier?.monthlyPrice;
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
};

export const createHelcimCheckoutSession = async (tier, cycle = 'monthly', { currency = 'USD' } = {}) => {
  const apiToken = helcimApiToken();
  const amount = amountForTier(tier, cycle);
  if (!apiToken || !amount) return null;

  const invoiceNumber = `PROSE-${String(tier.id || 'plan').toUpperCase()}-${String(cycle).toUpperCase()}-${Date.now()}`;
  const response = await fetch('https://api.helcim.com/v2/helcim-pay/initialize', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-token': apiToken,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      paymentType: 'purchase',
      amount,
      currency,
      invoiceNumber,
      hasConvenienceFee: 1,
      confirmationScreen: true,
    }),
  });

  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(
      `Helcim checkout initialization failed: invalid response (${response.status}). Body: ${text.slice(0, 200)}`
    );
  }
  if (!response.ok || !payload?.checkoutToken) {
    const message =
      payload?.message || payload?.error || `Helcim checkout initialization failed (${response.status}).`;
    throw new Error(message);
  }

  return {
    provider: 'helcim-pay-js',
    checkoutToken: payload.checkoutToken,
  };
};

export const createStripeCheckoutSession = async (
  tier,
  cycle = 'monthly',
  { successUrl, cancelUrl, customerEmail, metadata = {} } = {}
) => {
  const priceId =
    cycle === 'yearly' ? tier.checkout?.stripeYearlyPriceId : tier.checkout?.stripeMonthlyPriceId;
  if (!priceId) return null;

  const stripe = new (await import('stripe')).default(process.env.STRIPE_SECRET_KEY, {
    apiVersion: '2024-06-20',
  });

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url:
      successUrl || `${process.env.CLIENT_URL}/create-organization?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl || `${process.env.CLIENT_URL}/pricing`,
    customer_email: customerEmail,
    metadata: {
      ...metadata,
      tierId: tier.id,
      cycle,
    },
    subscription_data: {
      metadata: {
        tierId: tier.id,
        cycle,
      },
      trial_period_days: tier.trialDays > 0 ? tier.trialDays : undefined,
    },
    allow_promotion_codes: true,
    billing_address_collection: 'required',
  });

  return {
    provider: 'stripe',
    sessionId: session.id,
    url: session.url,
  };
};

// H: in-app trial reminders. The trial is enforced lazily (no cron); the
// reminder is emitted the same way — on the first entitlement read that sees
// the trial inside the warning window (or by the daily billing sweep).
// Idempotent via billing.trialReminderSentAt, so a team gets exactly one
// "ends soon" notification and one "trial ended" notification per trial.
// T-3: three days is late enough to be actionable, early enough to upgrade.
export const TRIAL_WARNING_DAYS = 3;

export const BILLING_MANAGE_PATH = '/settings?section=workspace&tab=billing';

// Role-aware billing notice copy (pure). Managers get the event + the
// manage/portal path; non-managers get the same event + "contact your
// workspace admin" and NO links, prices, or calendar dates (day-counts like
// "ends in 3 days" describe the event itself and are shared). payment_recovered
// is managers-only (memberTitle/memberMessage null -> notifyOrgBilling skips
// non-managers entirely). Returns the exact shape notifyOrgBilling consumes.
export const buildBillingNotice = (event, ctx = {}) => {
  const days = Number(ctx.daysLeft ?? ctx.daysRemaining);
  const daysText = Number.isFinite(days) ? `${Math.max(1, Math.ceil(days))} day${Math.ceil(days) === 1 ? '' : 's'}` : null;
  const trialLabel = ctx.trialLabel || 'Regional';
  const planName = ctx.planName && ctx.planName !== 'free' ? ctx.planName : 'workspace';
  const manageLine = 'Manage it in Settings → Plan & Billing.';
  const memberLine = 'Contact your workspace admin if you have questions.';
  switch (event) {
    case 'trial_ending':
      return {
        type: 'trial_ending',
        managerTitle: 'Your workspace trial is ending',
        managerMessage: `Your ${trialLabel} trial ends in ${daysText || 'a few days'}. After that this workspace moves to the Sandbox plan. ${manageLine}`,
        memberTitle: 'Your workspace trial is ending',
        memberMessage: `Your workspace trial ends in ${daysText || 'a few days'}. After that this workspace moves to the Sandbox plan. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    case 'trial_expired':
      return {
        type: 'trial_expired',
        managerTitle: 'Your workspace trial has ended',
        managerMessage: `The ${trialLabel} trial has ended and this workspace is now on the Sandbox plan. ${manageLine}`,
        memberTitle: 'Your workspace trial has ended',
        memberMessage: `The workspace trial has ended and the workspace is now on the Sandbox plan. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    case 'payment_failed':
      return {
        type: 'payment_failed',
        managerTitle: 'Payment failed for your workspace',
        managerMessage: `The latest payment for the ${planName} plan could not be collected. The workspace keeps working for ${GRACE_DAYS} days. ${manageLine}`,
        memberTitle: 'A workspace payment could not be collected',
        memberMessage: `A workspace payment could not be collected. The workspace keeps working for now. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    case 'billing_grace': {
      const day = Number(ctx.day) || 3;
      return {
        type: 'billing_grace',
        managerTitle: `Workspace payment still failing (reminder ${day})`,
        managerMessage: `Payment for the ${planName} plan is still failing${daysText ? ` with ${daysText} left before this workspace is frozen (reads only)` : ''}. ${manageLine}`,
        memberTitle: 'A workspace payment is still failing',
        memberMessage: `A workspace payment is still failing. If it is not resolved soon the workspace will become read-only. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    }
    case 'payment_recovered':
      return {
        type: 'payment_recovered',
        managerTitle: 'Workspace payment recovered',
        managerMessage: `Payment recovered — the ${planName} plan is active again. No action needed.`,
        memberTitle: null,
        memberMessage: null,
        actionPath: BILLING_MANAGE_PATH,
      };
    case 'billing_frozen':
      return {
        type: 'billing_frozen',
        managerTitle: 'This workspace is now frozen (read-only)',
        managerMessage: `This workspace is now frozen after the failed-payment grace period: browsing works but changes are blocked. ${manageLine}`,
        memberTitle: 'This workspace is now read-only',
        memberMessage: `This workspace is now read-only after a billing issue. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    case 'billing_downgraded':
      return {
        type: 'billing_downgraded',
        managerTitle: 'This workspace moved to the Sandbox plan',
        managerMessage: `This workspace moved to the Sandbox plan after the billing freeze expired. ${manageLine}`,
        memberTitle: 'This workspace moved to the Sandbox plan',
        memberMessage: `This workspace moved to the Sandbox plan. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
    default:
      return {
        type: String(event || 'billing'),
        managerTitle: 'Workspace billing update',
        managerMessage: `There is a billing update for this workspace. ${manageLine}`,
        memberTitle: 'Workspace billing update',
        memberMessage: `There is a billing update for this workspace. ${memberLine}`,
        actionPath: BILLING_MANAGE_PATH,
      };
  }
};

// Shared T-3 sender used by both the lazy entitlement path (first read inside
// the window) and the daily sweep. Same billing.trialReminderSentAt marker
// gates both, so overlapping runs never double-notify. Returns the recipient
// count, or null when nothing was sent.
export const sendTrialEndingReminder = async (prisma, organization, { now = Date.now() } = {}) => {
  const billing = organization.settings?.billing || {};
  if (billing.status !== 'trialing' || !billing.trialEndsAt) return null;
  const trialEndsAtMs = new Date(billing.trialEndsAt).getTime();
  if (!Number.isFinite(trialEndsAtMs) || trialEndsAtMs <= now) return null; // lapsed — sweep sends trial_expired
  if ((trialEndsAtMs - now) / (24 * 60 * 60 * 1000) > TRIAL_WARNING_DAYS) return null; // too early
  if (billing.trialReminderSentAt) return null; // already warned once

  const days = Math.max(1, Math.ceil((trialEndsAtMs - now) / (24 * 60 * 60 * 1000)));
  const baseLabel = billing.planId === 'max' ? 'Consortium' : 'Regional';
  const withCard = billing.trialWithCard === true;
  const trialLabel = withCard
    ? `${CARD_TRIAL_DAYS}-day ${baseLabel}`
    : billing.planId === 'max'
      ? '14-day Consortium'
      : '30-day Regional';
  const notice = buildBillingNotice('trial_ending', { daysLeft: days, trialLabel });
  let counts;
  try {
    counts = await notifyOrgBilling(prisma, organization.id, notice);
  } catch (error) {
    console.error('Trial reminder notify failed (best-effort):', error?.message || error);
    return null;
  }
  if (!counts.managerCount && !counts.memberCount) return null;
  await prisma.organization.update({
    where: { id: organization.id },
    data: {
      settings: {
        ...(organization.settings || {}),
        billing: { ...billing, trialReminderSentAt: new Date(now).toISOString() },
      },
    },
  });
  return counts.managerCount + counts.memberCount;
};

export const ensureTrialReminderNotifications = async (prisma, organization) =>
  sendTrialEndingReminder(prisma, organization);

// Daily billing sweep (lifecycle owner). Handles, per org:
//   - T-3 trial emails (same marker as the lazy entitlement path),
//   - trial-expired notice (once; the plan itself degrades lazily),
//   - grace day-3 reminder (day-1 is the payment_failed webhook itself),
//   - grace expiry -> 'frozen' for FROZEN_DAYS (reads allowed, writes blocked),
//   - frozen expiry -> planId 'free' (existing downgrade path).
//
// settings.billing is plain JSON (no migration). New keys are always read
// defensively: graceEndsAt/failedAt fall back to a fresh window, frozenEndsAt
// to a fresh window, and dunning.* markers default to unsent. Dunning state:
//   billing.dunning = { failedAt, graceEndsAt, lastFailedInvoiceId,
//     recoveredAt, recoveredInvoiceId, day1At, day3At, day5At }
// day1At is stamped by the invoice.payment_failed webhook; day3At/day5At by
// this sweep; recovery clears the top-level grace fields but keeps dunning
// history for audit. Every send is marker-gated, so Stripe retries and
// overlapping sweep/entitlement runs never double-notify.
export const runBillingSweep = async (prisma, { now = Date.now() } = {}) => {
  const outcome = {
    trialingReminded: 0,
    trialsExpired: 0,
    graceReminded: 0,
    frozen: 0,
    downgraded: 0,
    errors: 0,
  };
  let orgs;
  try {
    orgs = await prisma.organization.findMany({ select: { id: true, slug: true, settings: true } });
  } catch (error) {
    console.error('Billing sweep: could not list organizations:', error?.message || error);
    return outcome;
  }
  for (const org of orgs || []) {
    try {
      await sweepOneOrgBilling(prisma, org, { now, outcome });
    } catch (error) {
      outcome.errors += 1;
      console.error(`Billing sweep failed for org ${org?.id}:`, error?.message || error);
    }
  }
  return outcome;
};

const writeOrgBilling = (prisma, org, billing) =>
  prisma.organization.update({
    where: { id: org.id },
    data: { settings: { ...(org.settings || {}), billing } },
  });

const sweepOneOrgBilling = async (prisma, org, { now, outcome }) => {
  const billing = org?.settings?.billing || {};
  if (!billing || typeof billing !== 'object') return;
  const dunning = billing.dunning || {};

  // — Trialing: T-3 reminder + expired notice. —
  if (billing.status === 'trialing' && billing.trialEndsAt) {
    const endsAtMs = new Date(billing.trialEndsAt).getTime();
    if (Number.isFinite(endsAtMs)) {
      if (endsAtMs > now) {
        const sent = await sendTrialEndingReminder(prisma, org, { now });
        if (sent) outcome.trialingReminded += 1;
      } else if (!billing.trialExpiredSentAt) {
        const baseLabel = billing.planId === 'max' ? 'Consortium' : 'Regional';
        const notice = buildBillingNotice('trial_expired', { trialLabel: baseLabel });
        let counts;
        try {
          counts = await notifyOrgBilling(prisma, org.id, notice);
        } catch (error) {
          console.error('Trial-expired notify failed (best-effort):', error?.message || error);
        }
        if (counts.managerCount || counts.memberCount) {
          outcome.trialsExpired += 1;
          const refreshed = (await prisma.organization.findUnique({
            where: { id: org.id },
            select: { settings: true },
          }))?.settings?.billing || billing;
          await writeOrgBilling(prisma, { ...org, settings: { ...(org.settings || {}) } }, {
            ...refreshed,
            trialExpiredSentAt: new Date(now).toISOString(),
          });
        }
      }
    }
  }

  // — past_due: day-3 reminder, then freeze at grace expiry. —
  if (billing.status === 'past_due') {
    // Legacy past_due rows may predate failedAt/graceEndsAt: grant a fresh
    // window rather than freezing blindly.
    const failedAtMs = billing.failedAt
      ? new Date(billing.failedAt).getTime()
      : dunning.failedAt
        ? new Date(dunning.failedAt).getTime()
        : now;
    const failedAtIso = new Date(Number.isFinite(failedAtMs) ? failedAtMs : now).toISOString();
    const graceEndsAt = billing.graceEndsAt || computeGraceEndsAt(failedAtIso);
    const graceEndsMs = new Date(graceEndsAt).getTime();
    if (!billing.failedAt || !billing.graceEndsAt) {
      await writeOrgBilling(prisma, org, {
        ...billing,
        failedAt: billing.failedAt || failedAtIso,
        graceEndsAt,
        dunning: { ...dunning, failedAt: dunning.failedAt || failedAtIso, graceEndsAt },
      });
    }
    const ageDays = (now - new Date(failedAtIso).getTime()) / (24 * 60 * 60 * 1000);
    if (Number.isFinite(graceEndsMs) && now >= graceEndsMs) {
      // Grace expired -> frozen for FROZEN_DAYS. Reads stay allowed (the plan
      // is kept); writes block in assertPlanAllows. The day-5 marker doubles
      // as the freeze notice gate so the team hears exactly once.
      const frozenEndsAt = computeFrozenEndsAt(graceEndsAt);
      const notice = buildBillingNotice('billing_frozen', { planName: billing.planId });
      try {
        await notifyOrgBilling(prisma, org.id, notice);
      } catch (error) {
        console.error('Freeze notify failed (best-effort):', error?.message || error);
      }
      const current = (await prisma.organization.findUnique({
        where: { id: org.id },
        select: { settings: true },
      }))?.settings?.billing || billing;
      await writeOrgBilling(prisma, { ...org, settings: { ...(org.settings || {}) } }, {
        ...current,
        status: 'frozen',
        frozen: true,
        frozenEndsAt,
        graceEndsAt,
        dunning: { ...(current.dunning || dunning), day5At: new Date(now).toISOString() },
        updatedAt: new Date(now).toISOString(),
      });
      outcome.frozen += 1;
      return;
    }
    if (ageDays >= 3 && !dunning.day3At) {
      const notice = buildBillingNotice('billing_grace', {
        day: 3,
        daysRemaining: Math.max(1, Math.ceil((graceEndsMs - now) / (24 * 60 * 60 * 1000))),
        planName: billing.planId,
      });
      try {
        await notifyOrgBilling(prisma, org.id, notice);
      } catch (error) {
        console.error('Grace reminder notify failed (best-effort):', error?.message || error);
      }
      const current = (await prisma.organization.findUnique({
        where: { id: org.id },
        select: { settings: true },
      }))?.settings?.billing || billing;
      await writeOrgBilling(prisma, { ...org, settings: { ...(org.settings || {}) } }, {
        ...current,
        dunning: { ...(current.dunning || dunning), day3At: new Date(now).toISOString() },
      });
      outcome.graceReminded += 1;
    }
    return;
  }

  // — frozen: expiry -> free (existing downgrade path). —
  if (billing.status === 'frozen' || billing.frozen === true) {
    // Legacy frozen rows without a window get one fresh window, not an
    // instant downgrade.
    if (!billing.frozenEndsAt) {
      await writeOrgBilling(prisma, org, {
        ...billing,
        status: 'frozen',
        frozen: true,
        frozenEndsAt: new Date(now + FROZEN_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      });
      return;
    }
    if (new Date(billing.frozenEndsAt).getTime() <= now) {
      const notice = buildBillingNotice('billing_downgraded', { planName: billing.planId });
      try {
        await notifyOrgBilling(prisma, org.id, notice);
      } catch (error) {
        console.error('Downgrade notify failed (best-effort):', error?.message || error);
      }
      const current = (await prisma.organization.findUnique({
        where: { id: org.id },
        select: { settings: true },
      }))?.settings?.billing || billing;
      await writeOrgBilling(prisma, { ...org, settings: { ...(org.settings || {}) } }, {
        ...current,
        planId: 'free',
        previousPlanId:
          current.previousPlanId ||
          (current.planId && current.planId !== 'free' ? current.planId : null),
        cycle: 'monthly',
        status: 'expired',
        frozen: false,
        frozenEndsAt: null,
        graceEndsAt: null,
        failedAt: null,
        updatedAt: new Date(now).toISOString(),
      });
      outcome.downgraded += 1;
    }
  }
};

// In-process daily scheduler. Hobby runs one replica, so this is safe; at
// multi-replica the interval fires per replica and overlapping runs can
// double-notify (markers narrow but do not close the race) and double-hit
// Stripe — move to a single worker or PG advisory locks before scaling out.
// Timers are unref'd so tests/importers never hang on them.
export const startBillingSweep = (db, { intervalMs = 24 * 60 * 60 * 1000, delayMs = 60 * 1000 } = {}) => {
  const run = () => {
    runBillingSweep(db, {}).catch((error) =>
      console.error('Billing sweep failed:', error?.message || error));
  };
  const initial = setTimeout(run, delayMs);
  if (typeof initial.unref === 'function') initial.unref();
  const timer = setInterval(run, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return { initial, timer };
};

export const getOrganizationUsage = async (prisma, organizationId) => {
  const [members, problems, exams] = await Promise.all([
    prisma.organizationMembership.count({
      where: { organizationId, status: 'approved' },
    }),
    prisma.problem.count({
      where: { organizationId },
    }),
    prisma.exam.count({
      where: { organizationId },
    }),
  ]);
  return { members, problems, exams };
};

const overLimit = (usage, limit) => Number.isFinite(limit) && limit !== null && usage >= limit;
const currentlyOverLimit = (usage, limit) => Number.isFinite(limit) && limit !== null && usage > limit;

export const getOrganizationEntitlement = async (prisma, organization) => {
  const pricing = await getPlatformPricing(prisma);
  const billing = billingFromSettings(organization);
  const plan = getPlanFromPricing(pricing, billing.planId);
  const usage = await getOrganizationUsage(prisma, organization.id);
  const limits = plan.limits || {};
  const overages = {
    members: currentlyOverLimit(usage.members, limits.members),
    problems: currentlyOverLimit(usage.problems, limits.problems),
    exams: currentlyOverLimit(usage.exams, limits.exams),
  };
  return {
    pricing,
    billing,
    plan,
    usage,
    limits,
    overages,
    grandfathered: isGrandfathered(organization),
    exportAllowed: plan.features?.exports !== false && !Object.values(overages).some(Boolean),
  };
};

export const planLimitError = (message) => {
  const error = new Error(message);
  error.statusCode = 402;
  error.code = 'PLAN_LIMIT_REACHED';
  return error;
};

export const assertPlanAllows = async (prisma, organization, resource) => {
  const entitlement = await getOrganizationEntitlement(prisma, organization);
  // Frozen workspaces (failed payment, grace exhausted) are reads-only:
  // every write path goes through here, so one check blocks them all while
  // reads (entitlement fetches, exports eligibility, banners) keep working.
  if (entitlement.billing?.frozen) {
    throw planLimitError(
      'This workspace is frozen after a failed payment — browsing works, but changes are blocked until billing is resolved. Ask a workspace admin to update payment.'
    );
  }
  const usage = entitlement.usage?.[resource] || 0;
  const limit = entitlement.limits?.[resource];
  if (overLimit(usage, limit)) {
    const planName = entitlement.plan?.name || 'current';
    throw planLimitError(
      `Your ${planName} plan keeps all existing data, but it has reached the ${resource} limit. Upgrade or contact PROSE before adding more.`
    );
  }
  return entitlement;
};

export const assertPlanAllowsExport = async (prisma, organization) => {
  const entitlement = await getOrganizationEntitlement(prisma, organization);
  if (!entitlement.exportAllowed) {
    throw planLimitError(
      'Exports are paused because this workspace is over its current plan limits. Existing data is still available.'
    );
  }
  return entitlement;
};

