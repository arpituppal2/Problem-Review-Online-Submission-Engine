import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { getCurrentOrganization } from '../lib/organization.js';
import {
  CARD_TRIAL_DAYS,
  canManageBilling,
  ensureTrialReminderNotifications,
  getOrganizationEntitlement,
  getPlatformPricing,
  resolveTrialPair,
  stripePriceIdForTier,
} from '../lib/billing.js';
import {
  createCheckoutSession,
  getStripe,
  getStripeCustomer,
  getOrCreateStripeCustomer,
  createStripeCheckoutSession,
  createStripePortalSession,
  cancelSubscription,
} from '../lib/stripe.js';

const router = express.Router();

// Billing changes are limited to PROSE Managers/owners and roles explicitly
// granted workspace.billing. Read routes stay open to workspace members.
const requireBillingManager = (req, res, next) => {
  if (!canManageBilling(req.activeMembership, req.activeOrganization)) {
    return sendError(
      res,
      403,
      'BILLING_PERMISSION_REQUIRED',
      'Only PROSE Managers, owners, or roles with billing permission can change billing.'
    );
  }
  return next();
};

/* ═══════════════════════════════════════════════════════════════════
   BILLING ROUTES
═══════════════════════════════════════════════════════════════════ */

/* ── GET /api/billing/entitlement ─────────────────────────────
   Returns the current org's plan, usage, limits, and overage status.
   Used by the Dashboard to render usage bars and limit warnings. */
router.get('/entitlement', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 403, 'NO_TEAM_ACCESS', 'No team access found.');
    }
    // H: lazily emit the T-7 "trial ends soon" notification on the first
    // entitlement read inside the warning window (idempotent — one per trial).
    // Uses privilegedDb so system notifications can write even for read-only members.
    await ensureTrialReminderNotifications(privilegedDb, organization);
    const entitlement = await getOrganizationEntitlement(prisma, organization);
    // The portal button is Stripe-only: it needs a real Stripe customer behind
    // this org (settings.billing.stripeCustomerId, written by the webhook on
    // subscribe). Anything else has no portal, so the client hides the button
    // instead of 400ing on click.
    const stripePortalAvailable =
      Boolean(process.env.STRIPE_SECRET_KEY) &&
      Boolean(organization.settings?.billing?.stripeCustomerId);
    res.json({
      plan: {
        id: entitlement.plan.id,
        name: entitlement.plan.name,
        badge: entitlement.plan.badge,
        monthlyPrice: entitlement.plan.monthlyPrice,
        yearlyPrice: entitlement.plan.yearlyPrice,
        trialDays: entitlement.plan.trialDays,
        ctaLabel: entitlement.plan.ctaLabel,
        contactRequired: entitlement.plan.contactRequired,
        features: entitlement.plan.features,
      },
      billing: {
        status: entitlement.billing.status,
        lapsed: entitlement.billing.lapsed,
        frozen: entitlement.billing.frozen === true,
        cycle: entitlement.billing.cycle,
        trialEndsAt: entitlement.billing.trialEndsAt,
        trialWithCard: entitlement.billing.trialWithCard === true,
        complimentary: entitlement.billing.complimentary === true,
        cancelAtPeriodEnd: entitlement.billing.cancelAtPeriodEnd === true,
        graceEndsAt: entitlement.billing.graceEndsAt || null,
        frozenEndsAt: entitlement.billing.frozenEndsAt || null,
        expiresAt: entitlement.billing.expiresAt,
      },
      usage: {
        members: entitlement.usage.members,
        problems: entitlement.usage.problems,
        exams: entitlement.usage.exams,
      },
      limits: {
        members: entitlement.limits.members,
        problems: entitlement.limits.problems,
        exams: entitlement.limits.exams,
      },
      overages: {
        members: entitlement.overages.members,
        problems: entitlement.overages.problems,
        exams: entitlement.overages.exams,
      },
      exportAllowed: entitlement.exportAllowed,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      stripePortalAvailable,
    });
  } catch (error) {
    console.error('GET /billing/entitlement error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_PLAN_INFORMATION', 'Failed to load plan information.');
  }
});

/* ── POST /api/billing/upgrade-checkout ───────────────────────
   Creates a Stripe checkout session for an existing organization
   to upgrade its plan. Mirrors /api/user/stripe-checkout but with
   a simpler path for the Dashboard's "Upgrade" button. */
router.post('/upgrade-checkout', authenticate, requireBillingManager, async (req, res) => {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      return sendError(
        res,
        501,
        'STRIPE_IS_NOT_CONFIGURED_CONTACT_THE_TEAM_TO_UPGRADE_YOUR_PLAN',
        'Stripe is not configured. Contact the team to upgrade your plan.'
      );
    }

    const pricing = await getPlatformPricing(prisma);
    const planId = String(req.body?.planId || '')
      .trim()
      .toLowerCase();
    const cycle =
      String(req.body?.cycle || 'monthly')
        .trim()
        .toLowerCase() === 'yearly'
        ? 'yearly'
        : 'monthly';
    const tier = pricing.tiers.find((item) => item.id === planId);

    if (!tier || tier.id === 'free') {
      return sendError(res, 400, 'INVALID_PLAN_SELECTED', 'Invalid plan selected.');
    }

    const priceId = stripePriceIdForTier(tier, cycle);

    if (!priceId) {
      return sendError(
        res,
        400,
        'THIS_PLAN_IS_NOT_AVAILABLE_FOR_ONLINE_CHECKOUT_CONTACT_THE_TEAM',
        'This plan is not available for online checkout. Contact the team.'
      );
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    let customer = null;
    try {
      customer = await getStripeCustomer(getStripe(), organization.id);
      if (!customer) {
        customer = await getOrCreateStripeCustomer(organization);
      }
    } catch {
      customer = null;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { email: true, name: true },
    });

    const clientBase =
      req.get('origin') ||
      process.env.CLIENT_URL ||
      req.headers.referer?.replace(/\/$/, '') ||
      'http://localhost:5173';
    const origin = clientBase.replace(/\/$/, '');
    // Duplicate-subscription guard: a double-click / retry must not mint a
    // second subscription for a price the workspace already holds. Best
    // effort — lookup failures fall through to checkout rather than 500ing.
    if (customer?.id) {
      try {
        const existing = await getStripe().subscriptions.list({
          customer: customer.id,
          status: 'active',
          limit: 10,
        });
        const alreadyHas = (existing.data || []).some((sub) =>
          (sub.items?.data || []).some((item) => item.price?.id === priceId)
        );
        if (alreadyHas) {
          return sendError(
            res,
            409,
            'SUBSCRIPTION_ALREADY_ACTIVE',
            'This workspace already has an active subscription for this plan. Manage it in the billing portal.'
          );
        }
      } catch {
        // fall through to checkout
      }
    }
    const session = await createStripeCheckoutSession(getStripe(), {
      priceId,
      customerId: customer?.id || undefined,
      customerEmail: !customer?.id ? user?.email : undefined,
      successUrl: `${origin}/dashboard?upgrade=success&plan=${planId}`,
      cancelUrl: `${origin}/dashboard?upgrade=canceled`,
      metadata: {
        planId: tier.id,
        cycle,
        organizationId: organization.id,
        // Mid-cycle upgrade to a DIFFERENT plan: the plan switches
        // immediately; the previous plan is not prorated (no proration or
        // refunds anywhere in this lifecycle). The checkout webhook syncs the
        // new subscription, then cancels the leftover subscriptions.
        checkoutType: 'plan_change',
      },
    });

    res.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('POST /billing/upgrade-checkout error:', error);
    sendError(res, 500, 'CHECKOUT_FAILED', 'Failed to start checkout.');
  }
});

/* ── POST /api/billing/card-trial ─────────────────────────
   Post-signup path: an org currently trialing WITHOUT a card attaches one via
   a Stripe checkout in trial mode (trial_period_days = 60, so the trial ends
   ~60 days from card add). The signup flow is untouched — this never seeds or
   alters signupTrialBillingSettings. On checkout.session.completed with
   checkoutType=trial_setup the webhook writes billing { status:'trialing',
   trialEndsAt:+60d, trialWithCard:true, stripeCustomerId,
   stripeSubscriptionId }. Notification errors never fail checkout
   (best-effort throughout). */
router.post('/card-trial', authenticate, requireBillingManager, async (req, res) => {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      return sendError(
        res,
        501,
        'STRIPE_IS_NOT_CONFIGURED_CONTACT_THE_TEAM_TO_ADD_A_CARD',
        'Stripe is not configured. Contact the team to add a card.'
      );
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 403, 'NO_TEAM_ACCESS', 'No team access found.');
    }
    const billing = organization.settings?.billing || {};
    const trialEndsMs = billing.trialEndsAt ? new Date(billing.trialEndsAt).getTime() : NaN;
    const eligible =
      billing.status === 'trialing' &&
      Number.isFinite(trialEndsMs) &&
      trialEndsMs > Date.now() &&
      billing.trialWithCard !== true &&
      !billing.stripeSubscriptionId;
    if (!eligible) {
      return sendError(
        res,
        409,
        'CARD_TRIAL_NOT_AVAILABLE',
        'This workspace is not eligible for a card trial (only active trials without a card qualify).'
      );
    }

    const pricing = await getPlatformPricing(prisma);
    const pair = resolveTrialPair(billing.planId || 'hobbyist', { withCard: true });
    const tier = pricing.tiers.find((item) => item.id === pair.planId) || pricing.tiers[0];
    const cycle = billing.cycle === 'yearly' ? 'yearly' : 'monthly';
    const priceId = stripePriceIdForTier(tier, cycle);
    if (!priceId) {
      return sendError(
        res,
        400,
        'THIS_PLAN_IS_NOT_AVAILABLE_FOR_ONLINE_CHECKOUT_CONTACT_THE_TEAM',
        'This plan is not available for online checkout. Contact the team.'
      );
    }

    let customer = null;
    try {
      customer = await getStripeCustomer(getStripe(), organization.id);
      if (!customer) {
        customer = await getOrCreateStripeCustomer(organization);
      }
    } catch {
      customer = null;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: { email: true, name: true },
    });

    const clientBase =
      req.get('origin') ||
      process.env.CLIENT_URL ||
      req.headers.referer?.replace(/\/$/, '') ||
      'http://localhost:5173';
    const origin = clientBase.replace(/\/$/, '');
    const session = await createCheckoutSession({
      tier,
      cycle,
      customerId: customer?.id || undefined,
      customerEmail: !customer?.id ? user?.email : undefined,
      organizationId: organization.id,
      successUrl: `${origin}/dashboard?upgrade=success&plan=${tier.id}&cardTrial=1`,
      cancelUrl: `${origin}/dashboard?upgrade=canceled`,
      metadata: { checkoutType: 'trial_setup' },
      trialDays: CARD_TRIAL_DAYS,
    });

    res.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('POST /billing/card-trial error:', error);
    sendError(res, 500, 'CHECKOUT_FAILED', 'Failed to start checkout.');
  }
});

/* ── GET /api/billing/plans ───────────────────────────────────
   Returns the pricing tiers (public, but authenticated).
   Used by the Dashboard upgrade modal. */
router.get('/plans', authenticate, async (req, res) => {
  try {
    const pricing = await getPlatformPricing(prisma);
    res.json({
      currency: pricing.currency,
      billingProvider: pricing.billingProvider,
      setupContactEmail: pricing.setupContactEmail,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY),
      tiers: pricing.tiers.map((tier) => ({
        id: tier.id,
        name: tier.name,
        badge: tier.badge,
        monthlyPrice: tier.monthlyPrice,
        yearlyPrice: tier.yearlyPrice,
        trialDays: tier.trialDays,
        description: tier.description,
        note: tier.note,
        limits: tier.limits,
        features: tier.features,
        ctaLabel: tier.ctaLabel,
        contactRequired: tier.contactRequired,
        hasStripePrice: Boolean(process.env.STRIPE_SECRET_KEY) && (!!stripePriceIdForTier(tier, 'monthly') || !!stripePriceIdForTier(tier, 'yearly')),
      })),
    });
  } catch (error) {
    console.error('GET /billing/plans error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_PLANS', 'Failed to load plans.');
  }
});

/* ── POST /api/billing/cancel ────────────────────────────────────
   Cancels the organization's Stripe subscription.
   Only PROSE Managers can cancel. The subscription continues
   until the current billing period ends before downgrading. */
router.post('/cancel', authenticate, requireBillingManager, async (req, res) => {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      return sendError(
        res,
        501,
        'STRIPE_IS_NOT_CONFIGURED_CONTACT_THE_TEAM_TO_CANCEL_YOUR_PLAN',
        'Stripe is not configured. Contact the team to cancel your plan.'
      );
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 403, 'NO_TEAM_ACCESS', 'No team access found.');
    }

    await cancelSubscription(organization.id);

    res.json({
      message:
        'Subscription canceled. Your workspace will downgrade to Free when the current billing period ends.',
    });
  } catch (error) {
    console.error('POST /billing/cancel error:', error);
    sendError(res, 500, 'CANCEL_FAILED', 'Failed to cancel subscription.');
  }
});

/* ── POST /api/billing/portal ──────────────────────────────────
   Creates a Stripe Customer Portal session so users can manage
   their subscription (upgrade, cancel, update payment method).
   Only available for organizations with a Stripe customer ID. */
router.post('/portal', authenticate, requireBillingManager, async (req, res) => {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      return sendError(res, 501, 'STRIPE_IS_NOT_CONFIGURED', 'Stripe is not configured.');
    }

    const organization = await getCurrentOrganization(prisma, req.userId);
    let customer = await getStripeCustomer(getStripe(), organization.id);

    if (!customer) {
      try {
        customer = await getOrCreateStripeCustomer(organization);
      } catch (err) {
        console.warn('Could not auto-create Stripe customer for portal:', err?.message);
      }
    }

    if (!customer) {
      return sendError(
        res,
        400,
        'NO_STRIPE_BILLING_ACCOUNT',
        'This workspace is not billed through Stripe, so there is no Stripe portal to open.'
      );
    }

    const clientBase =
      req.get('origin') ||
      process.env.CLIENT_URL ||
      req.headers.referer?.replace(/\/$/, '') ||
      'http://localhost:5173';
    const returnUrl = req.body?.returnUrl || `${clientBase.replace(/\/$/, '')}/dashboard`;
    const session = await createStripePortalSession(getStripe(), customer.id, returnUrl);

    res.json({ url: session.url });
  } catch (error) {
    console.error('POST /billing/portal error:', error);
    sendError(res, 500, 'PORTAL_FAILED', 'Failed to open billing portal.');
  }
});

export default router;
