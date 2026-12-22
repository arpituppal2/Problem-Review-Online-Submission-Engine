import express from 'express';
import { sendError } from '../lib/apiError.js';
import { authenticate, requireWorkspaceAccess } from '../middleware/auth.js';
import { publicBillingRateLimiter } from '../middleware/rateLimit.js';
import prisma from '../lib/db.js';
import {
  CARD_TRIAL_DAYS,
  buildBillingNotice,
  canManageBilling,
  computeGraceEndsAt,
  downgradeBillingForEndedSubscription,
  getPlatformPricing,
  stripePriceIdForTier,
} from '../lib/billing.js';
import { notifyOrgBilling } from '../lib/mail.js';
import {
  getStripe,
  getStripeCustomer,
  syncStripeSubscription,
  createStripeCheckoutSession,
  createStripePortalSession,
} from '../lib/stripe.js';

const router = express.Router();

const requireStripe = (req, res, next) => {
  if (!process.env.STRIPE_SECRET_KEY) {
    return sendError(res, 501, 'STRIPE_NOT_CONFIGURED', 'Stripe not configured.');
  }
  next();
};

// Stripe checkout/portal mutate billing, so they require the same manager or
// workspace.billing permission as the /api/billing mutation routes.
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

// Public checkout for self-serve organization creation
router.post('/api/public/stripe-checkout', publicBillingRateLimiter, requireStripe, async (req, res) => {
  try {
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
    if (!stripePriceIdForTier(tier, 'monthly') && !stripePriceIdForTier(tier, 'yearly')) {
      return sendError(
        res,
        400,
        'THIS_PLAN_IS_NOT_AVAILABLE_VIA_STRIPE',
        'This plan is not available via Stripe.'
      );
    }

    const email = req.body?.email?.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendError(res, 400, 'INVALID_EMAIL_ADDRESS', 'Invalid email address.');
    }

      const priceId = stripePriceIdForTier(tier, cycle);
    if (!priceId) {
      return sendError(
        res,
        400,
        'CYCLE_BILLING_NOT_AVAILABLE_FOR_THIS_PLAN',
        `${cycle} billing not available for this plan.`
      );
    }

    const session = await createStripeCheckoutSession(getStripe(), {
      priceId,
      email,
      successUrl:
        process.env.STRIPE_SUCCESS_URL ||
        `${process.env.CLIENT_URL}/create-organization?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: process.env.STRIPE_CANCEL_URL || `${process.env.CLIENT_URL}/pricing`,
      metadata: {
        planId: tier.id,
        cycle,
        organizationId: '',
        checkoutType: 'self_serve',
      },
    });

    res.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('Stripe checkout error:', error);
    sendError(res, 500, 'CHECKOUT_FAILED', 'Failed to start checkout.');
  }
});

// Authenticated checkout for existing organization plan changes
router.post(
  '/api/user/stripe-checkout',
  authenticate,
  requireWorkspaceAccess(),
  requireBillingManager,
  requireStripe,
  async (req, res) => {
    try {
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
      if (!stripePriceIdForTier(tier, 'monthly') && !stripePriceIdForTier(tier, 'yearly')) {
        return sendError(
          res,
          400,
          'THIS_PLAN_IS_NOT_AVAILABLE_VIA_STRIPE',
          'This plan is not available via Stripe.'
        );
      }

    const priceId = stripePriceIdForTier(tier, cycle);
      if (!priceId) {
        return sendError(
          res,
          400,
          'CYCLE_BILLING_NOT_AVAILABLE_FOR_THIS_PLAN',
          `${cycle} billing not available for this plan.`
        );
      }

      const organization = req.activeOrganization;
      if (!organization || req.activeMembership?.status !== 'approved') {
        return sendError(res, 400, 'NO_ACTIVE_ORGANIZATION_FOUND', 'No active organization found.');
      }

      const customer = await getStripeCustomer(getStripe(), organization.id);

      const session = await createStripeCheckoutSession(getStripe(), {
        priceId,
        customerId: customer?.id,
        successUrl: `${process.env.CLIENT_URL}/prose-owner?checkout=success&tier=${planId}`,
        cancelUrl: `${process.env.CLIENT_URL}/prose-owner?checkout=canceled`,
        metadata: {
          planId: tier.id,
          cycle,
          organizationId: organization.id,
          checkoutType: 'plan_change',
        },
      });

      res.json({ sessionId: session.id, url: session.url });
    } catch (error) {
      console.error('Stripe checkout (auth) error:', error);
      sendError(res, 500, 'CHECKOUT_FAILED', 'Failed to start checkout.');
    }
  }
);

// Customer portal for subscription management
router.post(
  '/api/user/stripe-portal',
  authenticate,
  requireWorkspaceAccess(),
  requireBillingManager,
  requireStripe,
  async (req, res) => {
    try {
      const organization = req.activeOrganization;
      if (!organization || req.activeMembership?.status !== 'approved') {
        return sendError(res, 400, 'NO_ACTIVE_ORGANIZATION_FOUND', 'No active organization found.');
      }

      const customer = await getStripeCustomer(getStripe(), organization.id);

      if (!customer) {
        return sendError(
          res,
          400,
          'NO_STRIPE_CUSTOMER_FOUND_FOR_THIS_ORGANIZATION',
          'No Stripe customer found for this organization.'
        );
      }

      const session = await createStripePortalSession(
        getStripe(),
        customer.id,
        `${process.env.CLIENT_URL}/prose-owner`
      );
      res.json({ url: session.url });
    } catch (error) {
      console.error('Stripe portal error:', error);
      sendError(res, 500, 'PORTAL_FAILED', 'Failed to open billing portal.');
    }
  }
);

// Get current subscription status for organization
router.get('/api/user/stripe-status', authenticate, requireWorkspaceAccess(), async (req, res) => {
  try {
    const organization = req.activeOrganization;
    if (!organization || req.activeMembership?.status !== 'approved') {
      return res.json({ subscription: null });
    }

    const customer = await getStripeCustomer(getStripe(), organization.id);

    if (!customer) {
      return res.json({ subscription: null });
    }

    const subscriptions = await getStripe().subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 1,
    });

    const subscription = subscriptions.data[0] || null;
    // Reads stay open to members, but only billing managers may write the
    // synced Stripe state back to the workspace settings.
    if (subscription && canManageBilling(req.activeMembership, req.activeOrganization)) {
      await syncStripeSubscription(prisma, organization, subscription);
    }

    res.json({
      subscription: subscription
        ? {
            id: subscription.id,
            status: subscription.status,
            currentPeriodEnd: subscription.current_period_end,
            cancelAtPeriodEnd: subscription.cancel_at_period_end,
            items: subscription.items.data.map((item) => ({
              priceId: item.price.id,
              quantity: item.quantity,
            })),
          }
        : null,
    });
  } catch (error) {
    console.error('Stripe status error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_SUBSCRIPTION_STATUS', 'Failed to fetch subscription status.');
  }
});

// Stripe webhook handler
router.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.warn('STRIPE_WEBHOOK_SECRET not configured');
    return sendError(res, 500, 'WEBHOOK_NOT_CONFIGURED', 'Webhook not configured.');
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(req.body, sig, webhookSecret);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return sendError(res, 400, 'WEBHOOK_ERROR_ERR_MESSAGE', `Webhook Error: ${err.message}`);
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        if (session.mode === 'subscription') {
          await handleCheckoutCompleted(prisma, session);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object;
        const customerId = subscription.customer;
        await handleSubscriptionChange(prisma, customerId, subscription);
        break;
      }
      case 'invoice.payment_succeeded': {
        await handleInvoiceSucceeded(event.data.object);
        break;
      }
      case 'invoice.payment_failed': {
        await handleInvoiceFailed(event.data.object);
        break;
      }
      default:
    }
    res.json({ received: true });
  } catch (error) {
    // Webhook handlers never fail the delivery: log and 200 so Stripe stops
    // retrying a poison event. Every sub-handler is independently try/catch'd
    // too — this is the backstop.
    console.error('Webhook handler error:', error);
    res.json({ received: true });
  }
});

export const isStaleCheckoutSubscription = (prevBilling, subscription) => {
  const storedId = prevBilling?.stripeSubscriptionId || null;
  const incomingId = subscription?.id || null;
  if (!storedId || !incomingId || storedId === incomingId) return false;
  const storedMs =
    stripeTimeMs(prevBilling?.stripeSubscriptionCreatedAt) || stripeTimeMs(prevBilling?.updatedAt);
  const incomingMs = stripeTimeMs(subscription?.created);
  return Number.isFinite(storedMs) && Number.isFinite(incomingMs) && incomingMs < storedMs;
};

const handleCheckoutCompleted = async (prisma, session) => {
  const organizationId = session.metadata?.organizationId;
  const planId = session.metadata?.planId;

  const checkoutType = session.metadata?.checkoutType;

  if (!organizationId || !planId) {
    console.warn('Missing metadata in checkout session:', session.id);
    return;
  }

  const organization = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!organization) return;

  let subscription;
  try {
    subscription = await getStripe().subscriptions.retrieve(session.subscription);
  } catch (error) {
    console.error('Checkout webhook: could not retrieve subscription:', error?.message || error);
    return;
  }
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
  if (isStaleCheckoutSubscription(organization.settings?.billing || {}, subscription)) {
    console.warn(
      `Stale checkout subscription ${subscription.id} ignored for org ${organization.id}.`
    );
    return;
  }
  await syncStripeSubscription(prisma, organization, subscription);

  if (checkoutType === 'trial_setup') {
    // Card trial: the org was trialing without a card; attaching one extends
    // the trial to ~60 days from now. Prefer Stripe's trial_end (authoritative
    // for trial_period_days=60); fall back to now+60d.
    const trialEndsAt = subscription.trial_end
      ? new Date(subscription.trial_end * 1000).toISOString()
      : new Date(Date.now() + CARD_TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const current = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const currentBilling = current?.settings?.billing || {};
    await prisma.organization.update({
      where: { id: organizationId },
      data: {
        settings: {
          ...(current?.settings || {}),
          billing: {
            ...currentBilling,
            status: 'trialing',
            trialEndsAt,
            trialWithCard: true,
            complimentary: false,
            stripeCustomerId: customerId || currentBilling.stripeCustomerId || null,
            stripeSubscriptionId: subscription.id,
            updatedAt: new Date().toISOString(),
          },
        },
      },
    });
  }

  if (checkoutType === 'plan_change') {
    // Mid-cycle upgrade to a DIFFERENT plan: the new subscription is synced
    // above, so every other active/trialing subscription on this Stripe
    // customer is a leftover that would double-bill. Cancel them best-effort
    // (keep the newest): the plan switches immediately and the previous plan
    // is not prorated. Never fails the webhook.
    try {
      const stripe = getStripe();
      const [active, trialing] = await Promise.all([
        stripe.subscriptions.list({ customer: customerId, status: 'active', limit: 25 }),
        stripe.subscriptions.list({ customer: customerId, status: 'trialing', limit: 25 }),
      ]);
      const seen = new Map();
      for (const sub of [...(active.data || []), ...(trialing.data || [])]) {
        if (sub?.id) seen.set(sub.id, sub);
      }
      const ranked = [subscription, ...seen.values()].sort(
        (a, b) => (b?.created || 0) - (a?.created || 0)
      );
      const keepIds = new Set([ranked[0]?.id, subscription.id].filter(Boolean));
      for (const sub of seen.values()) {
        if (keepIds.has(sub.id)) continue;
        try {
          await stripe.subscriptions.cancel(sub.id);
        } catch (cancelError) {
          console.error(
            `plan_change cleanup: could not cancel leftover ${sub.id}:`,
            cancelError?.message || cancelError
          );
        }
      }
    } catch (error) {
      console.error('plan_change subscription cleanup failed (best-effort):', error?.message || error);
    }
  }

  if (checkoutType === 'self_serve' && organization.settings?.setupStatus !== 'completed') {
    const current = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (current?.settings?.setupStatus !== 'completed') {
      await prisma.organization.update({
        where: { id: organizationId },
        data: {
          settings: {
            ...(current?.settings || organization.settings || {}),
            setupStatus: 'completed',
            setupCompletedAt: new Date().toISOString(),
          },
        },
      });
    }
  }
};

const handleSubscriptionChange = async (prisma, customerId, subscription) => {
  // stripeCustomerId lives at settings.billing (written by
  // syncStripeSubscription) — there is no top-level column, so match in code.
  const candidates = await prisma.organization.findMany({
    select: { id: true, settings: true },
  });
  const organization = candidates.find(
    (org) => org.settings?.billing?.stripeCustomerId === customerId
  );
  if (!organization) return;
  const full = await prisma.organization.findUnique({ where: { id: organization.id } });
  if (!full) return;
  const prevBilling = full.settings?.billing || {};
  // Stale events from an old subscription (after a plan change) must never
  // overwrite the new subscription's plan or reopen a frozen workspace.
  const storedSubscriptionId = prevBilling.stripeSubscriptionId || null;
  const eventSubscriptionId = subscription?.id || null;
  if (
    storedSubscriptionId &&
    eventSubscriptionId &&
    storedSubscriptionId !== eventSubscriptionId
  ) {
    console.warn(
      `Stale subscription event ${eventSubscriptionId} ignored for org ${full.id} (stored ${storedSubscriptionId}).`
    );
    return;
  }
  // While the sweep owns a freeze, Stripe subscription updates must not
  // regress it: only payment_succeeded recovers, only delete (below)
  // downgrades, and the sweep owns the frozen clock.
  if (prevBilling.status === 'frozen' && subscription.status !== 'canceled') {
    console.warn(`Subscription ${subscription.id} updated while org ${full.id} is frozen — ignoring.`);
    return;
  }
  if (subscription.status === 'canceled') {
    // Downgrade/cancel path (portal cancel_at_period_end lands here at the
    // boundary): resolve to plan free at period end — the record says
    // 'canceled' now but billingFromSettings keeps access until the preserved
    // expiresAt/currentPeriodEnd.
    await prisma.organization.update({
      where: { id: full.id },
      data: {
        settings: {
          ...(full.settings || {}),
          billing: downgradeBillingForEndedSubscription(prevBilling, subscription),
        },
      },
    });
    return;
  }
  await syncStripeSubscription(prisma, full, subscription);
};

// Stripe customer -> org lookup shared by the invoice handlers. Best-effort:
// returns null (warn, no throw) when nothing matches.
const findOrgByStripeCustomer = async (prisma, customerId) => {
  if (!customerId) return null;
  const candidates = await prisma.organization.findMany({
    select: { id: true, settings: true },
  });
  const match = candidates.find((org) => org.settings?.billing?.stripeCustomerId === customerId);
  if (!match) return null;
  return prisma.organization.findUnique({ where: { id: match.id } });
};

const stripeIdOf = (value) => (typeof value === 'string' ? value : value?.id || null);

const stripeTimeMs = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 1e12 ? numeric : numeric * 1000;
    return Date.parse(value);
  }
  return NaN;
};

// invoice.payment_failed -> status past_due + graceEndsAt = now + 5d, then an
// org-wide role-aware notice (day-1; the sweep sends day-3 and day-5/freeze).
// Idempotent: Stripe retries the same invoice — skip when the stored billing
// already reflects it (same subscription + same invoice id). A failed-invoice
// retry must not reopen a frozen workspace, and a stale invoice from an old
// subscription or an already-superseded period must not mark a healthy
// workspace late. Never throws.
const handleInvoiceFailed = async (invoice, db = prisma) => {
  try {
    const customerId = stripeIdOf(invoice.customer);
    const organization = await findOrgByStripeCustomer(db, customerId);
    if (!organization) {
      console.warn(`payment_failed: no organization for Stripe customer ${customerId}`);
      return;
    }
    const billing = organization.settings?.billing || {};
    const dunning = billing.dunning || {};
    const subscriptionId = stripeIdOf(invoice.subscription);
    // A frozen workspace stays frozen: a failed-invoice retry must not clear
    // the freeze or restart the dunning clock.
    if (billing.status === 'frozen' || billing.frozen === true) return;
    if (billing.status === 'canceled' || billing.status === 'expired') return;
    if (
      billing.stripeSubscriptionId &&
      subscriptionId &&
      billing.stripeSubscriptionId !== subscriptionId
    ) {
      console.warn(`payment_failed: stale subscription ${subscriptionId} ignored for org ${organization.id}.`);
      return;
    }
    // Old invoices must not mark a healthy workspace late. If the workspace
    // is active/trialing and the stored billing changed after this invoice was
    // created, this delivery is stale.
    const invoiceCreatedMs = stripeTimeMs(invoice.created);
    const billingUpdatedMs = stripeTimeMs(billing.updatedAt);
    if (
      (billing.status === 'active' || billing.status === 'trialing') &&
      Number.isFinite(invoiceCreatedMs) &&
      Number.isFinite(billingUpdatedMs) &&
      invoiceCreatedMs < billingUpdatedMs
    ) {
      return;
    }
    if (
      billing.status === 'past_due' &&
      dunning.lastFailedInvoiceId === invoice.id &&
      (!subscriptionId || billing.stripeSubscriptionId === subscriptionId)
    ) {
      return; // already reflects this invoice
    }
    const nowIso = new Date().toISOString();
    const graceEndsAt = computeGraceEndsAt(nowIso);
    await db.organization.update({
      where: { id: organization.id },
      data: {
        settings: {
          ...(organization.settings || {}),
          billing: {
            ...billing,
            status: 'past_due',
            failedAt: nowIso,
            graceEndsAt,
            dunning: {
              ...dunning,
              failedAt: nowIso,
              graceEndsAt,
              lastFailedInvoiceId: invoice.id,
              day1At: dunning.day1At || nowIso,
            },
            updatedAt: nowIso,
          },
        },
      },
    });
    try {
      const notice = buildBillingNotice('payment_failed', { planName: billing.planId });
      await notifyOrgBilling(db, organization.id, notice);
    } catch (notifyError) {
      console.error('payment_failed notify failed (best-effort):', notifyError?.message || notifyError);
    }
  } catch (error) {
    console.error('handleInvoiceFailed failed (never fail the webhook):', error?.message || error);
  }
};

// invoice.payment_succeeded -> clear the grace fields, status active, and tell
// managers only ("payment recovered"). Steady-state renewals (active, no grace
// markers) need no write at all, so this is naturally quiet except after real
// trouble. Idempotent per invoice via dunning.recoveredInvoiceId. Old
// subscription invoices are ignored. Never throws.
const handleInvoiceSucceeded = async (invoice, db = prisma) => {
  try {
    const customerId = stripeIdOf(invoice.customer);
    const organization = await findOrgByStripeCustomer(db, customerId);
    if (!organization) {
      console.warn(`payment_succeeded: no organization for Stripe customer ${customerId}`);
      return;
    }
    const billing = organization.settings?.billing || {};
    const dunning = billing.dunning || {};
    const subscriptionId = stripeIdOf(invoice.subscription);
    if (
      billing.stripeSubscriptionId &&
      subscriptionId &&
      billing.stripeSubscriptionId !== subscriptionId
    ) {
      console.warn(`payment_succeeded: stale subscription ${subscriptionId} ignored for org ${organization.id}.`);
      return;
    }
    if (billing.status === 'canceled' || billing.status === 'expired') return;
    const troubled =
      billing.status === 'past_due' ||
      billing.status === 'frozen' ||
      billing.frozen === true ||
      billing.graceEndsAt ||
      billing.failedAt;
    if (!troubled) return; // routine renewal — nothing to recover, no write
    if (dunning.recoveredInvoiceId === invoice.id) return; // already recovered
    const nowIso = new Date().toISOString();
    await db.organization.update({
      where: { id: organization.id },
      data: {
        settings: {
          ...(organization.settings || {}),
          billing: {
            ...billing,
            status: 'active',
            frozen: false,
            failedAt: null,
            graceEndsAt: null,
            lapseGraceStartedAt: null,
            lapseGraceEndsAt: null,
            frozenEndsAt: null,
            dunning: {
              ...dunning,
              recoveredAt: nowIso,
              recoveredInvoiceId: invoice.id,
            },
            updatedAt: nowIso,
          },
        },
      },
    });
    try {
      const notice = buildBillingNotice('payment_recovered', { planName: billing.planId });
      await notifyOrgBilling(db, organization.id, notice);
    } catch (notifyError) {
      console.error('payment_recovered notify failed (best-effort):', notifyError?.message || notifyError);
    }
  } catch (error) {
    console.error('handleInvoiceSucceeded failed (never fail the webhook):', error?.message || error);
  }
};

export {
  handleCheckoutCompleted,
  handleInvoiceFailed,
  handleInvoiceSucceeded,
  handleSubscriptionChange,
};
export default router;
