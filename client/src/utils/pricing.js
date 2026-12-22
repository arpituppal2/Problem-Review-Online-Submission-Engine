const checkoutEnv = (plan, cycle) =>
  import.meta.env?.[`VITE_HELCIM_${plan.toUpperCase()}_${cycle.toUpperCase()}_URL`] || '';

const commonFeatures = {
  exports: true,
  watermarkExports: false,
  acknowledgementRequired: true,
  prioritySupport: false,
};

export const DEFAULT_PRICING_CONFIG = {
  currency: 'USD',
  billingProvider: 'stripe',
  setupContactEmail: '',
  tiers: [
    {
      id: 'free',
      name: 'Sandbox',
      badge: 'Start',
      monthlyPrice: 0,
      yearlyPrice: 0,
      trialDays: 0,
      description: 'For up to 5 writers trying P.R.O.S.E. on a real workflow.',
      limits: { members: 5, problems: 50, exams: 6 },
      features: { ...commonFeatures, watermarkExports: true },
      note: 'Includes the core workspace for small teams getting started.',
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
      description: 'For one school club of up to 20 writers, including student-led teams.',
      limits: { members: 20, problems: 200, exams: 25 },
      features: { ...commonFeatures },
      note: 'Student-run academic competition teams and educational nonprofits can apply for sponsored P.R.O.S.E. access. Approved organizations receive a specified plan and access period. Contact us with your organization, exam-production workflow, and expected team size.',
      ctaLabel: 'Choose Invitational',
      contactRequired: false,
      checkout: {
        monthlyUrl: checkoutEnv('starter', 'monthly'),
        yearlyUrl: checkoutEnv('starter', 'yearly'),
      },
    },
    {
      id: 'hobbyist',
      name: 'Regional',
      badge: 'Full cycle',
      monthlyPrice: 49,
      yearlyPrice: 490,
      trialDays: 30,
      description: 'For up to 50 writers running one full competition cycle.',
      limits: { members: 50, problems: 1000, exams: 100 },
      features: { ...commonFeatures },
      ctaLabel: 'Choose Regional',
      contactRequired: false,
      checkout: {
        monthlyUrl: checkoutEnv('hobbyist', 'monthly'),
        yearlyUrl: checkoutEnv('hobbyist', 'yearly'),
      },
    },
    {
      id: 'pro',
      name: 'National',
      badge: 'Multiple events',
      monthlyPrice: 149,
      yearlyPrice: 1490,
      trialDays: 0,
      description: 'For up to 200 writers with several competitions going at once.',
      limits: { members: 200, problems: 5000, exams: 500 },
      features: { ...commonFeatures, acknowledgementRequired: false, prioritySupport: true },
      ctaLabel: 'Choose National',
      contactRequired: false,
      checkout: { monthlyUrl: checkoutEnv('pro', 'monthly'), yearlyUrl: checkoutEnv('pro', 'yearly') },
    },
    {
      id: 'max',
      name: 'Consortium',
      badge: 'Large programs',
      monthlyPrice: 499,
      yearlyPrice: 4990,
      trialDays: 0,
      description: 'For up to 500 writers running events year-round.',
      limits: { members: 500, problems: 20000, exams: 2000 },
      features: { ...commonFeatures, acknowledgementRequired: false, prioritySupport: true },
      ctaLabel: 'Choose Max',
      contactRequired: false,
      checkout: { monthlyUrl: checkoutEnv('max', 'monthly'), yearlyUrl: checkoutEnv('max', 'yearly') },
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
  ],
};

export const normalizePricingConfig = (config) => ({
  ...DEFAULT_PRICING_CONFIG,
  ...(config || {}),
  tiers: Array.isArray(config?.tiers) && config.tiers.length ? config.tiers : DEFAULT_PRICING_CONFIG.tiers,
});

// Canonical sponsored-access (grant) paragraph — single source of truth for
// the student-club / nonprofit grant copy rendered on Pricing, Landing, and
// Contact. Derived from the Invitational tier note; do not duplicate the
// literal elsewhere.
export const SPONSORED_ACCESS_NOTE = DEFAULT_PRICING_CONFIG.tiers.find(
  (tier) => tier.id === 'starter'
).note;

export const formatLimit = (value) =>
  value === null || value === undefined ? 'Custom' : Number(value).toLocaleString();

export const formatPrice = (value, cycle) => {
  if (value === null || value === undefined || value === '') return 'Contact';
  if (Number(value) === 0) return 'Free';
  return `$${Number(value).toLocaleString()}${cycle === 'yearly' ? '/yr' : '/mo'}`;
};

export const annualSavingsPercent = (tier) => {
  const monthly = Number(tier?.monthlyPrice);
  const yearly = Number(tier?.yearlyPrice);
  if (!Number.isFinite(monthly) || !Number.isFinite(yearly) || monthly <= 0 || yearly <= 0) return 0;

  const monthlyAnnualized = monthly * 12;
  if (yearly >= monthlyAnnualized) return 0;

  return Math.round(((monthlyAnnualized - yearly) / monthlyAnnualized) * 100);
};

export const checkoutUrlForTier = (tier, cycle) =>
  cycle === 'yearly'
    ? tier.checkout?.yearlyUrl || tier.checkout?.monthlyUrl || ''
    : tier.checkout?.monthlyUrl || tier.checkout?.yearlyUrl || '';
