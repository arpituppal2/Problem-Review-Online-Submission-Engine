import Stripe from 'stripe';
import prisma from '../lib/db.js';
import {
  LAPSE_GRACE_STATUSES,
  computeLapseGraceEndsAt,
  getPlatformPricing,
  getPlanFromPricing,
  stripePriceIdForTier,
} from './billing.js';
import { readEncrypted } from './security.js';

let stripeInstance = null;

export const getStripe = () => {
  if (!stripeInstance) {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not configured');
    }
    stripeInstance = new Stripe(secretKey, {
      apiVersion: '2024-06-20',
      typescript: true,
    });
  }
  return stripeInstance;
};


// Stable Stripe metadata discriminator. Derived from the repo/package name at
// runtime — no team or domain names embedded in source.
const PLATFORM_NAME = process.env.PLATFORM_NAME || 'PROSE';


// Create Checkout Session for subscription.
// Billing policy: NO proration and NO refunds anywhere in this lifecycle.
// Plan changes mint a fresh subscription (the checkout webhook cancels the
// leftovers; the plan switches immediately and the previous plan is not
// prorated). Downgrades/cancels go through the Stripe portal as
// cancel_at_period_end, and the webhook only downgrades at the boundary.
export const createCheckoutSession = async ({
  tier,
  cycle,
  customerEmail,
  customerId,
  organizationId,
  successUrl,
  cancelUrl,
  metadata = {},
  trialDays = 0,
}) => {
  const stripe = getStripe();

  const priceId = stripePriceIdForTier(tier, cycle);
  if (!priceId) {
    throw new Error(`No Stripe price ID for ${tier.id} ${cycle}`);
  }

  const sessionParams = {
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: {
      organizationId,
      tierId: tier.id,
      cycle,
      ...metadata,
    },
    subscription_data: {
      metadata: {
        organizationId,
        tierId: tier.id,
        cycle,
      },
      trial_period_days: trialDays > 0 ? trialDays : undefined,
    },
    allow_promotion_codes: true,
    billing_address_collection: 'required',
  };

  // Prefer an existing Stripe customer (card-trial / plan-change on a known
  // org) so checkout reuses the card/customer instead of minting duplicates.
  if (customerId) {
    sessionParams.customer = customerId;
  } else if (customerEmail) {
    sessionParams.customer_email = customerEmail;
  }

  const session = await stripe.checkout.sessions.create(sessionParams);
  return session;
};


// Get or create Stripe customer for organization
export const getOrCreateStripeCustomer = async (organization) => {
  const stripe = getStripe();

  // Check if we have a customer ID stored
  const billing = organization.settings?.billing || {};
  let customerId = billing.stripeCustomerId;

  if (customerId) {
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (!customer.deleted) {
        return customer;
      }
    } catch {
      // Customer deleted or not found, create new
    }
  }

  // Create new customer
  const owner = await prisma.user.findUnique({
    where: { id: organization.ownerId },
    select: { email: true, emailCiphertext: true },
  });

  // Emails are encrypted at rest (masked plaintext + ciphertext column).
  // Decrypt for Stripe so receipts and checkout prefills use the real
  // address; fall back to an internal placeholder when there is no owner
  // or the key is unavailable.
  const ownerEmail = readEncrypted(owner, 'email', 'emailCiphertext', '');
  const customer = await stripe.customers.create({
    email: ownerEmail || `org-${organization.id}@prose.internal`,
    name: organization.name || `Organization ${organization.id}`,
    metadata: {
      organizationId: organization.id,
      platform: PLATFORM_NAME,
    },
  });

  // Store customer ID in organization settings
  await prisma.organization.update({
    where: { id: organization.id },
    data: {
      settings: {
        ...(organization.settings || {}),
        billing: {
          ...billing,
          stripeCustomerId: customer.id,
        },
      },
    },
  });

  return customer;
};

export const getStripeCustomer = async (stripe, organizationId) => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { settings: true, name: true, ownerId: true },
  });
  if (!organization) return null;
  const billing = organization.settings?.billing || {};
  if (!billing.stripeCustomerId) return null;
  try {
    const customer = await stripe.customers.retrieve(billing.stripeCustomerId);
    return customer?.deleted ? null : customer;
  } catch {
    return null;
  }
};

export const syncStripeSubscription = async (prisma, organization, subscription) => {
  const tierId = subscription.metadata?.tierId || subscription.items.data[0]?.price?.metadata?.tierId;
  const pricing = await getPlatformPricing(prisma);
  const plan = tierId ? getPlanFromPricing(pricing, tierId) : pricing.tiers[0];
  const cycle = subscription.items.data[0]?.price?.recurring?.interval === 'year' ? 'yearly' : 'monthly';
  const status = subscription.status;
  const currentPeriodEnd = new Date(subscription.current_period_end * 1000).toISOString();

  // Merge over the stored billing object: a full replace would wipe
  // non-Stripe keys the webhook does not own (grandfathered,
  // trialReminderSentAt, expiresAt, dunning markers, trialWithCard).
  const prevBilling = organization.settings?.billing || {};
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const graceStatus = LAPSE_GRACE_STATUSES.includes(status);
  let lapseGraceStartedAt = prevBilling.lapseGraceStartedAt || null;
  let lapseGraceEndsAt = prevBilling.lapseGraceEndsAt || null;
  if (graceStatus) {
    // Keep the first timer while the subscription stays in a lapsed state so
    // repeated syncs (or a page refresh) cannot extend the 7-day grace window.
    const startedMs = lapseGraceStartedAt ? new Date(lapseGraceStartedAt).getTime() : NaN;
    if (!Number.isFinite(startedMs) || !lapseGraceEndsAt) {
      lapseGraceStartedAt = nowIso;
      lapseGraceEndsAt = computeLapseGraceEndsAt(nowIso);
    }
  } else {
    lapseGraceStartedAt = null;
    lapseGraceEndsAt = null;
  }
  const graceEndsMs = lapseGraceEndsAt ? new Date(lapseGraceEndsAt).getTime() : NaN;
  const lapseGraceExpired = graceStatus && Number.isFinite(graceEndsMs) && graceEndsMs <= nowMs;
  const nextPlanId = lapseGraceExpired ? 'free' : plan.id;
  const previousPlanId = lapseGraceExpired
    ? prevBilling.previousPlanId ||
      (prevBilling.planId && prevBilling.planId !== 'free' ? prevBilling.planId : null)
    : prevBilling.previousPlanId ?? null;
  await prisma.organization.update({
    where: { id: organization.id },
    data: {
      settings: {
        ...(organization.settings || {}),
        billing: {
          ...prevBilling,
          planId: nextPlanId,
          previousPlanId,
          cycle,
          status,
          stripeCustomerId: subscription.customer,
          stripeSubscriptionId: subscription.id,
          stripeSubscriptionCreatedAt: subscription.created
            ? new Date(subscription.created * 1000).toISOString()
            : prevBilling.stripeSubscriptionCreatedAt || null,
          currentPeriodEnd,
          // Portal cancel_at_period_end must survive the sync: status stays
          // active with access until the boundary, and the webhook downgrades
          // only when the deleted event arrives.
          cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
          cancelAt: subscription.cancel_at
            ? new Date(subscription.cancel_at * 1000).toISOString()
            : null,
          trialEndsAt: subscription.trial_end ? new Date(subscription.trial_end * 1000).toISOString() : null,
          // Real money supersedes a comp grant: a workspace that subscribes
          // through Stripe stops being complimentary, or the comp banner
          // would survive on top of paid billing.
          complimentary: false,
          lapseGraceStartedAt,
          lapseGraceEndsAt,
          updatedAt: nowIso,
        },
      },
    },
  });
};

export const createStripeCheckoutSession = async (
  stripe,
  { priceId, customerId, customerEmail, successUrl, cancelUrl, metadata = {} }
) => {
  const sessionParams = {
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata,
    // Tag the subscription itself: the webhook resolves the tier from
    // subscription metadata (or the Price's tierId), never the session.
    subscription_data: {
      metadata: {
        organizationId: metadata.organizationId || '',
        tierId: metadata.planId || metadata.tierId || '',
        cycle: metadata.cycle || '',
      },
    },
    allow_promotion_codes: true,
    billing_address_collection: 'required',
  };

  if (customerId) {
    sessionParams.customer = customerId;
  } else if (customerEmail) {
    sessionParams.customerEmail = customerEmail;
  }

  const session = await stripe.checkout.sessions.create(sessionParams);
  return session;
};

export const createStripePortalSession = async (stripe, customerId, returnUrl) => {
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
  return session;
};


export const cancelSubscription = async (organizationId) => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { settings: true },
  });

  const subscriptionId = organization?.settings?.billing?.stripeSubscriptionId;
  if (!subscriptionId) return;

  await getStripe().subscriptions.cancel(subscriptionId);
};

