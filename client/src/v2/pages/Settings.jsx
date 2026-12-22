import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, BookOpen, ChevronLeft, ChevronDown, Check, Copy, Shield, ShieldCheck, User, UserRound, Users, CreditCard, Sparkles, Building2, Plus, Trash2, Bell, Inbox as InboxIcon, KeyRound, LifeBuoy, MessageSquare, Palette, RotateCcw, Monitor, Lock, Fingerprint, Tag } from 'lucide-react';
import { startRegistration } from '@simplewebauthn/browser';
import Header from '../shell/Header.jsx';
import Profile from './Profile.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useOptionalConfig } from '../../utils/ConfigContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import api from '../../utils/api.js';
import { DEFAULT_PRICING_CONFIG, formatLimit, formatPrice } from '../../utils/pricing.js';
import {
  deletePasskeyCredential,
  fetchPasskeyRegistrationOptions,
  fetchPasskeyStatus,
  isPasskeySupported,
  markPasskeyEnrolledOnDevice,
  verifyPasskeyRegistration,
} from '../../utils/passkey.js';
import { currentSessionDevice } from '../../utils/sessionDevice.js';
import { getThemePreference, resolveTheme, setThemePreference, THEME_SWAP_EVENT } from '../theme.js';
import {
  APPEARANCE_CHANGED_EVENT,
  CONTRAST_MAX,
  CONTRAST_MIN,
  customThemeEqualsDefault,
  getCustomTheme,
  getDefaultCustomTheme,
  hasCustomTheme,
  refreshCustomTheme,
  sanitizeCustomTheme,
  writeCustomTheme,
} from '../themeCustomization.js';
import {
  CODE_FONT_SIZES,
  CODE_FONT_WEIGHTS,
  CODE_FONT_WEIGHT_LABELS,
  CODE_THEMES,
  clearCodeAppearance,
  codeAppearanceEqualsDefault,
  getCodeAppearance,
  saveCodeAppearance,
} from '../codeTheme.js';
import { scoutUiEnabled } from '../../utils/scoutPrefs.js';
import ScoutMemorySettings from '../scout/ScoutMemorySettings.jsx';
import ScoutWidthSettings from '../scout/ScoutWidthSettings.jsx';
import { INBOX_GROUP_BY, INBOX_ORDER, readInboxPrefs, writeInboxPrefs } from '../inboxPrefs.js';
import { SupportDialog } from './ErrorPage.jsx';
import SettingsMembers from './settings/SettingsMembers.jsx';
import SettingsPermissions from './settings/SettingsPermissions.jsx';
import SettingsWorkspaceSecurity from './settings/SettingsWorkspaceSecurity.jsx';
import SettingsTags from './settings/SettingsTags.jsx';
import { HexColorField, ThemePreview, Toggle } from './settings/SettingsControls.jsx';
import './Settings.css';

const settingsGroups = (showScout) => [
  {
    group: 'Personal',
    sections: [
      'Profile',
      'Appearance',
      'Inbox',
      'Notifications',
      'Security & access',
      ...(showScout ? ['Scout'] : []),
    ],
  },
  {
    group: 'Workspace Admin',
    sections: [
      'Workspace',
      'Tags',
      'Members',
      'Roles',
      'Workspace security',
      'Integrations',
    ],
  },
  {
    group: 'PROSE Manager',
    sections: [
      'Billing',
    ],
  },
  {
    group: 'System',
    sections: [
      'Get Help',
    ],
  },
];


const SECTION_LABELS = {
  Workspace: 'General',
  Roles: 'Permissions',
};
const sectionLabel = (name) => SECTION_LABELS[name] || name;

const SECTION_ICONS = {
  Appearance: Palette,
  Profile: UserRound,
  Inbox: InboxIcon,
  Notifications: Bell,
  'Security & access': Lock,
  Scout: Sparkles,
  Workspace: Building2,
  Tags: Tag,
  Integrations: MessageSquare,
  Members: Users,
  Roles: ShieldCheck,
  'Workspace security': Shield,
  'Team Code': KeyRound,
  Billing: CreditCard,
  'Get Help': LifeBuoy,
};

const CODE_PREVIEW = String.raw`\documentclass{article}
\usepackage{amsmath}
\newcommand{\RR}{\mathbb{R}}

\begin{document}
Let $x \in \RR$. The inequality
$x^2 \ge 0$ holds for every real $x$.
\end{document}`;

function CodeSettingsCard() {
  const [appearance, setAppearance] = useState(() => getCodeAppearance());
  const [status, setStatus] = useState('');
  const customized = !codeAppearanceEqualsDefault(appearance);

  const commit = (patch) => {
    setAppearance(saveCodeAppearance({ ...appearance, ...patch }));
    setStatus('');
  };

  const reset = () => {
    setAppearance(clearCodeAppearance());
    setStatus('Reset code appearance.');
  };

  return (
    <div className="v2-theme-card v2-code-card" role="group" aria-labelledby="v2-code-title">
      <div className="v2-theme-card__head">
        <div className="v2-theme-card__copy">
          <div className="v2-theme-card__title">
            <b id="v2-code-title">Code appearance</b>
          </div>
        </div>
        <button
          type="button"
          className="v2-theme-reset"
          onClick={reset}
          disabled={!customized}
        >
          <RotateCcw size={12} strokeWidth={1.8} />
          Reset
        </button>
      </div>

      <div className="v2-theme-rows">
        <div className="v2-theme-row">
          <label htmlFor="v2-code-theme">Code theme</label>
          <div className="v2-code-select-wrap">
            <select
              id="v2-code-theme"
              className="v2-code-select"
              value={appearance.theme}
              onChange={(event) => commit({ theme: event.target.value })}
            >
              {CODE_THEMES.map((theme) => (
                <option key={theme.id} value={theme.id}>{theme.label}</option>
              ))}
            </select>
            <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
          </div>
        </div>
        <div className="v2-theme-row">
          <label htmlFor="v2-code-size">Font size</label>
          <div className="v2-code-select-wrap">
            <select
              id="v2-code-size"
              className="v2-code-select"
              value={appearance.size}
              onChange={(event) => commit({ size: Number(event.target.value) })}
            >
              {CODE_FONT_SIZES.map((size) => (
                <option key={size} value={size}>{size} px</option>
              ))}
            </select>
            <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
          </div>
        </div>
        <div className="v2-theme-row">
          <label htmlFor="v2-code-weight">Font weight</label>
          <div className="v2-code-select-wrap">
            <select
              id="v2-code-weight"
              className="v2-code-select"
              value={appearance.weight}
              onChange={(event) => commit({ weight: Number(event.target.value) })}
            >
              {CODE_FONT_WEIGHTS.map((weight) => (
                <option key={weight} value={weight}>{CODE_FONT_WEIGHT_LABELS[weight]}</option>
              ))}
            </select>
            <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
          </div>
        </div>
      </div>

      <div className="v2-code-preview">
        <LatexEditor
          className="v2-code-preview__editor"
          value={CODE_PREVIEW}
          readOnly
          label="Code appearance preview"
          minHeight={176}
          maxHeight={220}
        />
      </div>
      {status ? (
        <p className="v2-set-status v2-theme-status" role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}

function ProfileSection() {
  return (
    <section className="v2-set-profile">
      <div className="v2-set-profile__view">
        <Profile embedded />
      </div>
      {/* Removing a member is an admin action: only a workspace admin can
          remove someone, and the account waits out a seven-day window before
          it is purged. A self-serve button here would bypass both. */}
    </section>
  );
}

/*
  Security & access — the Linear reference: Sessions first, then Passkeys.

  Sessions are stateless JWTs, so the only session the client can describe is
  the browser it is running in. Passkeys are real: status, enrollment and
  removal all go through the existing /auth/passkey endpoints.
*/
function SecuritySection({ user, onSignOut, isDemo }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ tone: '', text: '' });
  const supported = isPasskeySupported();
  const device = useMemo(() => currentSessionDevice(), []);
  const email = user?.email || 'your account';

  const load = async () => {
    if (isDemo) {
      setStatus({ known: false, supported: false, count: 0, credentials: [] });
      return;
    }
    setStatus(await fetchPasskeyStatus());
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  const addPasskey = async () => {
    if (busy) return;
    setBusy(true);
    setMsg({ tone: '', text: '' });
    try {
      const optionsJSON = await fetchPasskeyRegistrationOptions();
      if (!optionsJSON?.challenge) throw new Error('no registration challenge');
      const attestation = await startRegistration({ optionsJSON });
      await verifyPasskeyRegistration(attestation);
      markPasskeyEnrolledOnDevice();
      await load();
      setMsg({
        tone: 'ok',
        text: 'Passkey saved. Next time, sign in with your fingerprint, face or device PIN.',
      });
    } catch {
      setMsg({
        tone: 'error',
        text: 'Could not add a passkey here. The device prompt may have been cancelled, or this device has no passkey support.',
      });
    } finally {
      setBusy(false);
    }
  };

  const removePasskey = async (credential) => {
    const label = credential?.deviceLabel || 'this passkey';
    if (!window.confirm(`Remove ${label}? You will not be able to sign in with it anymore.`)) return;
    setBusy(true);
    setMsg({ tone: '', text: '' });
    try {
      await deletePasskeyCredential(credential.id);
      await load();
      setMsg({ tone: 'ok', text: 'Passkey removed.' });
    } catch {
      setMsg({ tone: 'error', text: 'Could not remove the passkey. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const credentials = Array.isArray(status?.credentials) ? status.credentials : [];
  const hasCredentials = credentials.length > 0;
  const blocked = isDemo || !supported || status?.supported === false;

  return (
    <section className="v2-set-security">
      <p className="v2-set-copy v2-sec-intro">
        Manage the devices and credentials that can access {email}.
      </p>

      <div className="v2-sec-group">
        <h2 className="v2-sec-title">Sessions</h2>
        <p className="v2-sec-sub">Devices logged into your account</p>
        <div className="v2-sec-card">
          <div className="v2-sec-session">
            <span className="v2-sec-session__icon" aria-hidden="true">
              <Monitor size={18} strokeWidth={1.6} />
            </span>
            <div className="v2-sec-session__body">
              <b>{device.label}</b>
              <p className="v2-sec-session__meta">
                <i className="v2-sec-dot" aria-hidden="true" />
                Current session{device.location ? ` · ${device.location}` : ''}
              </p>
            </div>
          </div>
          <div className="v2-sec-card__foot">
            <span>Signing out revokes every session, on every device.</span>
            <button type="button" className="v2-sec-quiet" onClick={() => onSignOut?.()}>
              Sign out everywhere
            </button>
          </div>
        </div>
      </div>

      <div className="v2-sec-group">
        <h2 className="v2-sec-title">Passkeys</h2>
        <p className="v2-sec-sub">
          Passkeys are a secure way to sign in to PROSE without a password.
        </p>
        <div className="v2-sec-card">
          {hasCredentials ? (
            <>
              {credentials.map((credential) => (
                <div className="v2-sec-passkey" key={credential.id}>
                  <span className="v2-sec-passkey__icon" aria-hidden="true">
                    <Fingerprint size={16} strokeWidth={1.7} />
                  </span>
                  <div className="v2-sec-passkey__body">
                    <b>{credential.deviceLabel || 'Passkey'}</b>
                    <p className="v2-sec-passkey__meta">
                      Added {new Date(credential.createdAt).toLocaleDateString()}
                      {credential.lastUsedAt
                        ? ` · Last used ${new Date(credential.lastUsedAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="v2-sec-quiet"
                    disabled={busy}
                    onClick={() => removePasskey(credential)}
                    aria-label={`Remove passkey ${credential.deviceLabel || ''}`.trim()}
                  >
                    Remove
                  </button>
                </div>
              ))}
              <div className="v2-sec-card__foot">
                <span>
                  {status.count || credentials.length} passkey
                  {(status.count || credentials.length) === 1 ? '' : 's'} on this account
                </span>
                <button
                  type="button"
                  className="v2-sec-quiet"
                  disabled={blocked || busy}
                  onClick={addPasskey}
                >
                  {busy ? 'Waiting for your device…' : 'New passkey'}
                </button>
              </div>
            </>
          ) : (
            <div className="v2-sec-empty">
              <span>No passkeys registered</span>
              <button
                type="button"
                className="v2-sec-quiet"
                disabled={blocked || busy}
                onClick={addPasskey}
              >
                {busy ? 'Waiting for your device…' : 'New passkey'}
              </button>
            </div>
          )}
        </div>
        {isDemo ? (
          <p className="v2-sec-note">Passkeys are unavailable in the demo workspace.</p>
        ) : !supported ? (
          <p className="v2-sec-note">This browser cannot store passkeys.</p>
        ) : status?.supported === false ? (
          <p className="v2-sec-note">Passkeys are not available for this account.</p>
        ) : status && status.known === false ? (
          <p className="v2-sec-note">Could not check this account&apos;s passkeys right now.</p>
        ) : null}
        {msg.text ? (
          <p className={`v2-sec-msg${msg.tone === 'error' ? ' is-error' : ''}`} role="status">
            {msg.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function BillingSection({ isDemo = false }) {
  const navigate = useNavigate();
  const [entitlement, setEntitlement] = useState(null);
  const [plans, setPlans] = useState(null);
  const [cycle, setCycle] = useState('yearly');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const [entitlementResponse, plansResponse] = await Promise.all([
          api.get('/billing/entitlement'),
          api.get('/billing/plans').catch(() => null),
        ]);
        if (cancelled) return;
        const nextEntitlement = entitlementResponse.data || null;
        setEntitlement(nextEntitlement);
        setPlans(plansResponse?.data || null);
        const planCycle = nextEntitlement?.billing?.cycle || nextEntitlement?.plan?.cycle;
        if (planCycle === 'monthly' || planCycle === 'yearly') setCycle(planCycle);
      } catch (err) {
        if (cancelled) return;
        setError(
          err?.response?.data?.error?.message ||
            "Couldn't load billing details. Try again in a moment."
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const billing = entitlement?.billing || {
    status: entitlement?.plan?.status || 'active',
    cycle: entitlement?.plan?.cycle || 'monthly',
    trialEndsAt: entitlement?.plan?.trialEndsAt || null,
    trialWithCard: false,
    cancelAtPeriodEnd: false,
    expiresAt: entitlement?.plan?.expiresAt || null,
  };
  const currentPlanId = entitlement?.plan?.id || 'free';
  const tiers = (
    Array.isArray(plans?.tiers) && plans.tiers.length
      ? plans.tiers
      : DEFAULT_PRICING_CONFIG.tiers
  ).filter((tier) => ['free', 'starter', 'hobbyist', 'pro', 'max'].includes(tier.id));
  const currentTier = tiers.find((tier) => tier.id === currentPlanId);
  const currentPrice =
    entitlement?.plan?.monthlyPrice !== undefined
      ? billing.cycle === 'yearly'
        ? entitlement.plan.yearlyPrice
        : entitlement.plan.monthlyPrice
      : billing.cycle === 'yearly'
        ? currentTier?.yearlyPrice
        : currentTier?.monthlyPrice;
  const stripeConfigured = plans?.stripeConfigured ?? entitlement?.stripeConfigured ?? false;
  const canPortal = isDemo || entitlement?.stripePortalAvailable === true;
  const trialing = billing.status === 'trialing';
  const trialNeedsCard = trialing && billing.trialWithCard !== true;
  const statusTone = ['past_due', 'frozen', 'unpaid'].includes(billing.status) ? 'warn' : 'good';
  const statusLabel =
    billing.status === 'trialing'
      ? 'Trial'
      : billing.status === 'past_due'
        ? 'Payment past due'
        : billing.status === 'frozen'
          ? 'Frozen'
          : billing.status === 'canceled'
            ? billing.cancelAtPeriodEnd
              ? 'Cancels at period end'
              : 'Canceled'
            : billing.status === 'unpaid'
              ? 'Unpaid'
              : billing.complimentary
                ? 'Complimentary'
                : 'Active subscription';
  const usageRows = entitlement?.usage
    ? [
        { label: 'Author seats', used: entitlement.usage.members, limit: entitlement.limits?.members },
        { label: 'Problem vault', used: entitlement.usage.problems, limit: entitlement.limits?.problems },
        { label: 'Exam packets', used: entitlement.usage.exams, limit: entitlement.limits?.exams },
      ]
    : [];
  const periodEnd = billing.expiresAt || billing.trialEndsAt || null;
  const periodLabel = billing.cancelAtPeriodEnd ? 'Access ends' : trialing ? 'Trial ends' : 'Renews';

  const billingError = (err, fallback) => err?.response?.data?.error?.message || fallback;
  const redirectTo = (url) => {
    if (!url) throw new Error('Stripe did not return a redirect URL.');
    window.location.assign(url);
  };

  const startCheckout = async (planId) => {
    if (busy) return;
    setBusy(planId);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post('/billing/upgrade-checkout', { planId, cycle });
      redirectTo(data?.url);
    } catch (err) {
      setError(billingError(err, "Couldn't start checkout. Try again in a moment."));
      setBusy('');
    }
  };

  const openPortal = async () => {
    if (busy) return;
    setBusy('portal');
    setError('');
    setNotice('');
    try {
      const { data } = await api.post('/billing/portal', { returnUrl: window.location.href });
      redirectTo(data?.url);
    } catch (err) {
      setError(billingError(err, "Couldn't open the billing portal. Try again in a moment."));
      setBusy('');
    }
  };

  const startCardTrial = async () => {
    if (busy) return;
    setBusy('trial');
    setError('');
    setNotice('');
    try {
      const { data } = await api.post('/billing/card-trial', {});
      redirectTo(data?.url);
    } catch (err) {
      setError(billingError(err, "Couldn't open Stripe Checkout to add a card."));
      setBusy('');
    }
  };

  const choosePlan = (tier) => {
    if (tier.id === currentPlanId) return;
    if (tier.contactRequired) {
      navigate('/contact?topic=enterprise');
      return;
    }
    if (tier.id === 'free') {
      if (canPortal) openPortal();
      else setNotice('The free plan is the default for workspaces without a subscription.');
      return;
    }
    if (!isDemo && !(stripeConfigured && tier.hasStripePrice === true)) {
      setError('Stripe checkout is not configured for this plan yet.');
      return;
    }
    startCheckout(tier.id);
  };

  if (loading) {
    return (
      <section className="v2-set-narrow">
        <div className="v2-set-title">Billing & Subscription</div>
        <p className="v2-set-copy">Loading your plan, usage, and Stripe billing details…</p>
      </section>
    );
  }

  if (error && !entitlement) {
    return (
      <section className="v2-set-narrow">
        <div className="v2-set-title">Billing & Subscription</div>
        <p className="v2-set-error" role="alert">{error}</p>
        <button type="button" className="v2-set-btn" onClick={() => window.location.reload()}>
          Try again
        </button>
      </section>
    );
  }

  const cardStyle = {
    border: 'var(--hairline) solid var(--line-2)',
    borderRadius: 10,
    background: 'var(--panel)',
  };

  return (
    <section className="v2-set-narrow">
      <div className="v2-set-title">Billing & Subscription</div>
      <p className="v2-set-copy">
        Your plan, usage, payment method, and invoices are managed through Stripe.
      </p>
      <div className="rule" />

      {error ? (
        <p className="v2-set-error" role="alert" style={{ marginBottom: 16 }}>{error}</p>
      ) : null}
      {notice ? (
        <p className="v2-set-status" role="status" style={{ marginBottom: 16 }}>{notice}</p>
      ) : null}

      {!stripeConfigured && !isDemo ? (
        <p className="v2-set-error" role="alert">
          Stripe is not configured on this server. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET
          before taking payments.
        </p>
      ) : null}

      {trialNeedsCard ? (
        <div style={{ ...cardStyle, padding: 14, marginBottom: 16, background: 'var(--warn-soft)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <b style={{ color: 'var(--t1)', fontSize: 13 }}>Your trial is running without a card.</b>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--t2)' }}>
              Add a payment method to extend the trial and keep the workspace on its current plan.
            </span>
          </div>
          <button
            type="button"
            className="v2-set-btn"
            style={{ height: 32, fontSize: 12, padding: '0 12px' }}
            onClick={startCardTrial}
            disabled={Boolean(busy)}
          >
            {busy === 'trial' ? 'Opening Stripe…' : 'Add a card'}
          </button>
        </div>
      ) : null}

      <div style={{ ...cardStyle, padding: 18, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 16, color: 'var(--t1)' }}>
                {entitlement?.plan?.name || currentTier?.name || 'Sandbox'}
              </b>
              <span style={{ fontSize: 11, fontWeight: 600, background: statusTone === 'warn' ? 'var(--warn-soft)' : 'rgba(21, 128, 61, 0.12)', color: statusTone === 'warn' ? 'var(--warn)' : 'var(--good)', padding: '2px 8px', borderRadius: 12 }}>
                {statusLabel}
              </span>
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--t3)' }}>
              {currentTier?.description || 'Your current workspace plan.'}
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--t1)' }}>
              {formatPrice(currentPrice, billing.cycle)}
            </div>
            {periodEnd ? (
              <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                {periodLabel}{' '}
                {new Date(periodEnd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
            ) : null}
          </div>
        </div>

        {usageRows.length > 0 ? (
          <div style={{ marginTop: 18, display: 'grid', gap: 12 }}>
            {usageRows.map((row) => {
              const limit = row.limit === null || row.limit === undefined ? null : Number(row.limit);
              const used = Number(row.used) || 0;
              const percent = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
              return (
                <div key={row.label}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--t2)', marginBottom: 6 }}>
                    <span>{row.label}</span>
                    <b>
                      {used.toLocaleString('en-US')} of {formatLimit(limit)}
                    </b>
                  </div>
                  {limit ? (
                    <div style={{ height: 6, borderRadius: 3, background: 'var(--hover)', overflow: 'hidden' }}>
                      <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent)', borderRadius: 3 }} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      <div style={{ marginBottom: 28 }}>
        <b style={{ color: 'var(--t1)', fontSize: 14 }}>Payment method and invoices</b>
        <div style={{ ...cardStyle, padding: 14, marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <b style={{ color: 'var(--t1)', fontSize: 13 }}>
              {canPortal ? 'Stripe Customer Portal' : 'No Stripe billing account yet'}
            </b>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)' }}>
              {canPortal
                ? 'Update the card, download receipts, or cancel the subscription.'
                : 'Choose a paid plan to start a Stripe subscription and unlock the portal.'}
            </span>
          </div>
          {canPortal ? (
            <button
              type="button"
              className="v2-set-btn"
              style={{ height: 32, fontSize: 12, padding: '0 12px' }}
              onClick={openPortal}
              disabled={Boolean(busy)}
            >
              {busy === 'portal' ? 'Opening…' : 'Open Stripe portal'}
            </button>
          ) : null}
        </div>
        <p className="v2-sec-note">
          Stripe emails a receipt for every payment. Past invoices and receipts can be downloaded from the portal.
        </p>
      </div>

      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <b style={{ color: 'var(--t1)', fontSize: 14 }}>Change plan</b>
          <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Billing cycle">
            <button
              type="button"
              className={cycle === 'yearly' ? 'v2-set-btn' : 'v2-set-btn secondary'}
              style={{ height: 28, fontSize: 12, padding: '0 12px' }}
              aria-pressed={cycle === 'yearly'}
              onClick={() => setCycle('yearly')}
            >
              Annual
            </button>
            <button
              type="button"
              className={cycle === 'monthly' ? 'v2-set-btn' : 'v2-set-btn secondary'}
              style={{ height: 28, fontSize: 12, padding: '0 12px' }}
              aria-pressed={cycle === 'monthly'}
              onClick={() => setCycle('monthly')}
            >
              Monthly
            </button>
          </div>
        </div>
        <p className="v2-sec-note" style={{ marginTop: 6 }}>
          A plan change starts a new Stripe subscription immediately. The previous subscription is canceled and is not prorated.
        </p>
        <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          {tiers.map((tier) => {
            const isCurrent = tier.id === currentPlanId;
            const contact = tier.contactRequired === true;
            const paid = tier.id !== 'free' && !contact;
            const stripeReady = isDemo || !paid || tier.hasStripePrice === true;
            const price = cycle === 'yearly' ? tier.yearlyPrice : tier.monthlyPrice;
            const label = isCurrent
              ? 'Current plan'
              : contact
                ? 'Contact us'
                : tier.id === 'free'
                  ? canPortal
                    ? 'Downgrade in portal'
                    : 'Free forever'
                  : stripeReady
                    ? `Choose ${tier.name}`
                    : 'Not available';
            const disabled =
              Boolean(busy) || isCurrent || (tier.id === 'free' && !canPortal) || (paid && !stripeReady);
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => choosePlan(tier)}
                disabled={disabled}
                style={{
                  border: isCurrent ? '2px solid var(--accent)' : 'var(--hairline) solid var(--line-2)',
                  background: isCurrent ? 'var(--hover)' : 'var(--panel)',
                  borderRadius: 8,
                  padding: '10px 10px',
                  textAlign: 'left',
                  cursor: disabled ? 'default' : 'pointer',
                  opacity: disabled && !isCurrent ? 0.65 : 1,
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--t1)' }}>{tier.name}</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)', margin: '4px 0' }}>
                  {formatPrice(price, cycle)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--t3)' }}>
                  {formatLimit(tier.limits?.members)} seats · {formatLimit(tier.limits?.problems)} problems
                </div>
                <span style={{ display: 'block', marginTop: 6, fontSize: 10, fontWeight: 600, color: isCurrent ? 'var(--accent)' : 'var(--t3)' }}>
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function WorkspaceSection({ organization, onSaved }) {
  const orgId = organization?.id;
  const [name, setName] = useState(organization?.name || 'Workspace');
  const [policy, setPolicy] = useState(organization?.problemIdPolicy || 'initials_sequence');
  const [prefix, setPrefix] = useState(organization?.problemIdPrefix || 'I');
  const [minimum, setMinimum] = useState(String(organization?.minimumAcceptedProblems ?? 0));
  const [requireEndorsement, setRequireEndorsement] = useState(organization?.requireEndorsements ?? true);
  const [unresolvedBlocks, setUnresolvedBlocks] = useState(organization?.unresolvedBlocksReady ?? true);
  const [teamCode, setTeamCode] = useState(organization?.tournamentCode || organization?.inviteCode || '');
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeRevealed, setCodeRevealed] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const maskedCode = '\u2022'.repeat(12);

  useEffect(() => {
    setName(organization?.name || 'Workspace');
    setPolicy(organization?.problemIdPolicy || 'initials_sequence');
    setPrefix(organization?.problemIdPrefix || 'I');
    setMinimum(String(organization?.minimumAcceptedProblems ?? 0));
    setRequireEndorsement(organization?.requireEndorsements ?? true);
    setUnresolvedBlocks(organization?.unresolvedBlocksReady ?? true);
    setTeamCode(organization?.tournamentCode || organization?.inviteCode || '');
    setCodeRevealed(false);
    setCodeError('');
  }, [organization?.id]);

  const loadTeamCode = async () => {
    if (teamCode || !orgId || codeBusy) return teamCode;
    setCodeBusy(true);
    setCodeError('');
    try {
      const { data } = await api.get('/workspace/code');
      const next = data?.tournamentCode || data?.inviteCode || '';
      if (!next) throw new Error('No team code returned.');
      setTeamCode(next);
      return next;
    } catch {
      setCodeError("Couldn't load the team code. Try again.");
      return '';
    } finally {
      setCodeBusy(false);
    }
  };

  const toggleCodeReveal = async () => {
    if (codeRevealed) {
      setCodeRevealed(false);
      return;
    }
    const code = teamCode || (await loadTeamCode());
    if (code) setCodeRevealed(true);
  };

  const copyCode = () => {
    if (!codeRevealed || !teamCode) return;
    navigator.clipboard?.writeText(teamCode);
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 2000);
  };

  const save = async (event) => {
    event.preventDefault();
    if (!orgId || busy) return;
    const nextPrefix = prefix.trim().toUpperCase();
    const nextMinimum = Math.max(0, parseInt(minimum, 10) || 0);
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const payload = {
        problemIdPolicy: policy,
        problemIdPrefix: nextPrefix,
        minimumAcceptedProblems: nextMinimum,
        requireEndorsements: requireEndorsement,
        unresolvedBlocksReady: unresolvedBlocks,
      };
      if (name && name !== organization?.name) payload.name = name;
      const { data } = await api.patch(`/organizations/${orgId}/settings`, payload);
      if (!data?.id) throw new Error('The server did not return the saved workspace.');
      setName(data.name || name);
      setPolicy(data.problemIdPolicy || policy);
      setPrefix(data.problemIdPrefix || nextPrefix);
      setMinimum(String(data.minimumAcceptedProblems ?? nextMinimum));
      setRequireEndorsement(data.requireEndorsements ?? requireEndorsement);
      setUnresolvedBlocks(data.unresolvedBlocksReady ?? unresolvedBlocks);
      setSaved('Workspace setup saved.');
      onSaved?.(data);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't save workspace setup. Your changes are still here; try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-set-narrow v2-set-workspace">
      <div className="v2-set-title">{name}</div>
      <p className="v2-set-copy">
        Configure your tournament desk, team join code, problem labeling policy, and peer review rules.
      </p>
      <div className="rule" />

      <div className="v2-set-field" style={{ marginBottom: 16 }}>
        <span className="lab">Workspace Join Code</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <div className="v2-set-input" style={{ display: 'flex', alignItems: 'center', fontFamily: 'var(--mono)', fontWeight: 600, letterSpacing: '0.06em', background: 'var(--hover)', color: 'var(--t1)' }} aria-label="Team code">
            {codeRevealed && teamCode ? teamCode : maskedCode}
          </div>
          <button
            type="button"
            className="v2-set-btn"
            onClick={toggleCodeReveal}
            aria-pressed={codeRevealed}
            disabled={!orgId || codeBusy}
          >
            {codeRevealed ? <Shield size={14} /> : <User size={14} />}
            {codeBusy ? 'Loading…' : codeRevealed ? 'Hide' : 'Reveal'}
          </button>
          <button type="button" className="v2-set-btn" onClick={copyCode} disabled={!codeRevealed || !teamCode}>
            {codeCopied ? <Check size={14} /> : <Copy size={14} />}
            {codeCopied ? 'Copied' : 'Copy code'}
          </button>
        </div>
        {codeError ? <p className="v2-set-copy" role="alert">{codeError}</p> : null}
      </div>

      <form className="v2-set-form" onSubmit={save}>
        <label className="v2-set-field" htmlFor="workspace-name">
          <span className="lab">Workspace Name</span>
          <input
            id="workspace-name"
            className="v2-set-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Los Angeles Math Tournament"
            disabled={!orgId || busy}
          />
        </label>

        <label className="v2-set-field" htmlFor="workspace-problem-policy">
          <span className="lab">Problem code policy</span>
          <select
            id="workspace-problem-policy"
            className="v2-set-input"
            value={policy}
            onChange={(event) => setPolicy(event.target.value)}
            disabled={!orgId || busy}
          >
            <option value="initials_sequence">Initials + sequence (e.g. AU-0014)</option>
            <option value="global_number">Workspace prefix + sequence (e.g. RMT-0014)</option>
            <option value="topic_sequence">Topic code + sequence (e.g. ALG-0014)</option>
          </select>
        </label>

        <label className="v2-set-field" htmlFor="workspace-problem-prefix">
          <span className="lab">Problem code prefix</span>
          <input
            id="workspace-problem-prefix"
            className="v2-set-input"
            value={prefix}
            onChange={(event) => setPrefix(event.target.value)}
            maxLength={8}
            autoComplete="off"
            disabled={!orgId || busy}
          />
        </label>

        <label className="v2-set-field" htmlFor="workspace-review-minimum">
          <span className="lab">Minimum accepted reviews</span>
          <input
            id="workspace-review-minimum"
            className="v2-set-input"
            type="number"
            min="0"
            max="20"
            value={minimum}
            onChange={(event) => setMinimum(event.target.value)}
            disabled={!orgId || busy}
          />
        </label>
        <p className="v2-set-hint">Number of peer reviews required before an accepted problem can be marked ready.</p>

        <div style={{ marginTop: 12 }}>
          <Toggle
            on={requireEndorsement}
            onChange={() => setRequireEndorsement((v) => !v)}
            title="Require endorsements for Ready stage"
            hint="At least one positive endorsement is required from a senior reviewer."
          />
          <Toggle
            on={unresolvedBlocks}
            onChange={() => setUnresolvedBlocks((v) => !v)}
            title="Unresolved feedback blocks Ready stage"
            hint="Problems with pending feedback items cannot be placed onto official exams."
          />
        </div>

        <div className="v2-set-form-actions" style={{ marginTop: 20 }}>
          <button type="submit" className="v2-set-btn" disabled={!orgId || busy}>
            {busy ? 'Saving…' : 'Save workspace setup'}
          </button>
          {saved ? <span className="v2-set-status" role="status">{saved}</span> : null}
        </div>
        {error ? <p className="v2-set-error" role="alert">{error}</p> : null}
      </form>
    </section>
  );
}

// Kept for the team-settings redesign; not mounted in the current layout yet.
// eslint-disable-next-line no-unused-vars
function MembersSection({ organization, isDemo }) {
  const [members, setMembers] = useState([]);
  const [, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const teamCode = organization?.tournamentCode || organization?.inviteCode || '';

  const DEMO_MEMBERS_ROSTER = [
    { id: 'm0-pending-1', name: 'Devon Smith', email: 'devon.smith@riverside.edu', role: 'Writer', rawRole: 'writer', initials: 'DS', joined: 'Yesterday', status: 'pending' },
    { id: 'm0-pending-2', name: 'Elena Rostova', email: 'elena.rostova@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'ER', joined: '3 days ago', status: 'pending' },
    { id: 'm1', name: 'Jordan Lee', email: 'jordan@riverside.edu', role: 'Director', rawRole: 'director', initials: 'JL', joined: 'March 2024', status: 'approved' },
    { id: 'm2', name: 'Alice Chen', email: 'alice.chen@riverside.edu', role: 'Director', rawRole: 'director', initials: 'AC', joined: 'April 2024', status: 'approved' },
    { id: 'm3', name: 'Ben Okafor', email: 'ben.okafor@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'BO', joined: 'May 2024', status: 'approved' },
    { id: 'm4', name: 'Chloe Park', email: 'chloe.park@riverside.edu', role: 'Writer', rawRole: 'writer', initials: 'CP', joined: 'June 2024', status: 'approved' },
    { id: 'm5', name: 'Rohan Mehta', email: 'rohan.mehta@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'RM', joined: 'July 2024', status: 'approved' },
    { id: 'm6', name: 'David Reyes', email: 'david.reyes@riverside.edu', role: 'Writer', rawRole: 'writer', initials: 'DR', joined: 'August 2024', status: 'approved' },
    { id: 'm7', name: 'Maya Lin', email: 'maya.lin@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'ML', joined: 'September 2024', status: 'approved' },
    { id: 'm8', name: 'Arpit Uppal', email: 'arpit@riverside.edu', role: 'Director', rawRole: 'director', initials: 'AU', joined: 'October 2024', status: 'approved' },
  ];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.get('/workspace/members')
      .then(({ data }) => {
        if (cancelled) return;
        if (Array.isArray(data) && data.length > 0) {
          setMembers(
            data.map((m) => {
              const userObj = m.user || m;
              const firstName = userObj.firstName || '';
              const lastName = userObj.lastName || '';
              const fullName = userObj.name || [firstName, lastName].filter(Boolean).join(' ') || 'Member';
              const rawRole = m.role || userObj.role || 'writer';
              const displayRole = (rawRole === 'prose_manager' || rawRole === 'director' || rawRole === 'admin')
                ? 'Director'
                : (rawRole === 'reviewer' ? 'Reviewer' : 'Writer');
              const initials = userObj.initials || m.initials || (firstName ? firstName[0] : (fullName ? fullName[0] : 'M')).toUpperCase();
              return {
                id: m.id || userObj.id || m.userId,
                name: fullName,
                email: userObj.email || m.email || 'member@prose.app',
                role: displayRole,
                rawRole: rawRole === 'prose_manager' ? 'director' : rawRole,
                initials: initials.slice(0, 3).toUpperCase(),
                joined: m.createdAt ? new Date(m.createdAt).toLocaleDateString() : 'Active',
                status: m.status || 'approved',
              };
            })
          );
        } else {
          setMembers(DEMO_MEMBERS_ROSTER);
        }
      })
      .catch(() => {
        if (!cancelled) setMembers(DEMO_MEMBERS_ROSTER);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [isDemo]);

  const pendingMembers = members.filter((m) => m.status === 'pending');
  const approvedMembers = members.filter((m) => m.status !== 'pending');

  const handleApproveMember = async (memberId) => {
    setMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, status: 'approved' } : m))
    );
    setStatusMsg('Approved member request.');
    setTimeout(() => setStatusMsg(''), 3000);
    try {
      await api.patch(`/workspace/members/${memberId}`, { status: 'approved' });
    } catch {
      /* In demo mode or offline, state is already updated locally */
    }
  };

  const handleDeclineMember = async (memberId) => {
    setMembers((prev) => prev.filter((m) => m.id !== memberId));
    setStatusMsg('Declined join request.');
    setTimeout(() => setStatusMsg(''), 3000);
    try {
      await api.delete(`/workspace/members/${memberId}`);
    } catch {
      /* In demo mode or offline, state is already updated locally */
    }
  };

  const handleRoleChange = async (memberId, newRole) => {
    const displayRole = newRole === 'director' ? 'Director' : newRole === 'reviewer' ? 'Reviewer' : 'Writer';
    const serverRole = newRole === 'director' ? 'prose_manager' : newRole;
    setMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, role: displayRole, rawRole: newRole } : m))
    );
    setStatusMsg(`Role updated to ${displayRole}.`);
    setTimeout(() => setStatusMsg(''), 3000);
    try {
      await api.patch(`/workspace/members/${memberId}`, { role: serverRole });
    } catch {
      /* In demo mode or offline, state is already updated locally */
    }
  };

  const handleRemoveMember = async (memberId) => {
    const target = members.find((m) => m.id === memberId);
    if (!target) return;
    if (!window.confirm(`Are you sure you want to remove ${target.name} from this workspace?`)) return;
    setMembers((prev) => prev.filter((m) => m.id !== memberId));
    setStatusMsg(`Removed ${target.name} from workspace.`);
    setTimeout(() => setStatusMsg(''), 3000);
    try {
      await api.delete(`/workspace/members/${memberId}`);
    } catch {
      /* In demo mode or offline, state is already updated locally */
    }
  };

  const copyCode = () => {
    navigator.clipboard?.writeText(teamCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <section className="v2-set-narrow">
      <div className="v2-set-title">Members & Permissions</div>
      <p className="v2-set-copy">
        Teammates join with your workspace code and enter as pending until a director approves them.
      </p>
      <div className="rule" />

      {/* Workspace Join Code */}
      <div className="v2-team-code-card">
        <div>
          <span className="lab" style={{ fontWeight: 600, color: 'var(--t1)' }}>Workspace Join Code</span>
          <p style={{ color: 'var(--t3)', fontSize: 12, margin: '4px 0 0' }}>
            Share this code with teammates. They enter it at <code style={{ fontFamily: 'var(--mono)', background: 'var(--hover)', padding: '1px 5px', borderRadius: 4 }}>/join</code> to request workspace access.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <div className="v2-set-input" style={{ display: 'flex', alignItems: 'center', fontFamily: 'var(--mono)', fontWeight: 600, letterSpacing: '0.06em', background: 'var(--panel)', color: 'var(--t1)', width: 'auto', minWidth: 120 }}>
            {teamCode}
          </div>
          <button type="button" className="v2-set-btn" onClick={copyCode}>
            {copiedCode ? <Check size={14} /> : <Copy size={14} />}
            {copiedCode ? 'Copied code' : 'Copy code'}
          </button>
        </div>
      </div>

      {statusMsg ? (
        <div className="v2-set-status" style={{ marginBottom: 16 }} role="status">
          {statusMsg}
        </div>
      ) : null}

      {/* Pending Join Requests (§7.22) */}
      <div style={{ marginBottom: 26 }}>
        <b style={{ color: 'var(--t1)', fontSize: 14 }}>
          Pending Join Requests {pendingMembers.length > 0 ? `(${pendingMembers.length})` : ''}
        </b>
        {pendingMembers.length > 0 ? (
          <div className="v2-pending-list" style={{ marginTop: 10 }}>
            {pendingMembers.map((req) => (
              <div className="v2-pending-card" key={req.id}>
                <div className="v2-member-who">
                  <div>
                    <b>{req.name}</b>
                    <span style={{ display: 'block', color: 'var(--t3)', fontSize: 12 }}>{req.email}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <select
                    className="v2-member-role-select"
                    value={req.rawRole || 'writer'}
                    onChange={(e) => handleRoleChange(req.id, e.target.value)}
                    aria-label={`Role for ${req.name}`}
                  >
                    <option value="writer">Assign as Writer</option>
                    <option value="reviewer">Assign as Reviewer</option>
                    <option value="director">Assign as Director</option>
                  </select>
                  <button
                    type="button"
                    className="v2-set-btn"
                    style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                    onClick={() => handleApproveMember(req.id)}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="v2-set-btn secondary"
                    style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                    onClick={() => handleDeclineMember(req.id)}
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="v2-pending-empty" style={{ marginTop: 8 }}>
            No pending join requests. When colleagues join with team code <b>{teamCode}</b> at <code>/join</code>, their requests will appear here for review.
          </div>
        )}
      </div>

      {/* Active Member Roster */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, marginTop: 16 }}>
        <b style={{ color: 'var(--t1)', fontSize: 14 }}>Active Roster ({approvedMembers.length})</b>
        <span style={{ color: 'var(--t3)', fontSize: 12 }}>
          {isDemo ? 'Demo Workspace Roster' : 'Approved Teammates'}
        </span>
      </div>

      <table className="v2-members-table">
        <thead>
          <tr>
            <th>Member</th>
            <th>Email</th>
            <th>Role</th>
            <th>Joined</th>
            <th style={{ textAlign: 'right' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {approvedMembers.map((m) => (
            <tr key={m.id}>
              <td>
                <div className="v2-member-who">
                  <b>{m.name}</b>
                </div>
              </td>
              <td>{m.email}</td>
              <td>
                <select
                  className="v2-member-role-select"
                  value={m.rawRole || 'writer'}
                  onChange={(e) => handleRoleChange(m.id, e.target.value)}
                  aria-label={`Change role for ${m.name}`}
                >
                  <option value="writer">Writer</option>
                  <option value="reviewer">Reviewer</option>
                  <option value="director">Director</option>
                </select>
              </td>
              <td style={{ color: 'var(--t3)', fontSize: 12 }}>{m.joined}</td>
              <td style={{ textAlign: 'right' }}>
                <button
                  type="button"
                  className="v2-member-del-btn"
                  onClick={() => handleRemoveMember(m.id)}
                  aria-label={`Remove ${m.name}`}
                  title="Remove from workspace"
                >
                  <Trash2 size={13} />
                  <span>Remove</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function InboxSection() {
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState(() => readInboxPrefs());
  const update = (patch) => setPrefs(writeInboxPrefs(patch));

  return (
    <section className="v2-set-narrow v2-set-board">
      <div className="v2-set-board__intro">
        <div className="v2-set-title">Inbox</div>
        <p className="v2-set-copy">
          Choose what appears in your Inbox and how notifications are grouped. These preferences
          apply to every device you use.
        </p>
      </div>
      <div className="v2-set-board__body">
        <Toggle
          on={prefs.unreadOnly}
          title="Show unread only"
          note="Hide read notifications until you turn this off."
          onToggle={() => update({ unreadOnly: !prefs.unreadOnly })}
        />
        <Toggle
          on={prefs.showRead}
          title="Show read notifications"
          note="Keep read notifications in the list after you open them."
          onToggle={() => update({ showRead: !prefs.showRead })}
        />
        <Toggle
          on={prefs.unreadFirst}
          title="Show unread first"
          note="Put unread notifications above read ones in every group."
          onToggle={() => update({ unreadFirst: !prefs.unreadFirst })}
        />
        <Toggle
          on={prefs.showArchived}
          title="Show archived"
          note="Open the archive instead of the active Inbox. Archived items are kept for 30 days."
          onToggle={() => update({ showArchived: !prefs.showArchived })}
        />
        <div className="v2-inbox-setting-row">
          <label htmlFor="v2-inbox-group">Group notifications by</label>
          <select
            id="v2-inbox-group"
            value={prefs.groupBy}
            onChange={(event) => update({ groupBy: event.target.value })}
          >
            {INBOX_GROUP_BY.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="v2-inbox-setting-row">
          <label htmlFor="v2-inbox-order">Ordering</label>
          <select
            id="v2-inbox-order"
            value={prefs.order}
            onChange={(event) => update({ order: event.target.value })}
          >
            {INBOX_ORDER.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="v2-set-btn secondary v2-set-board__action"
          onClick={() => navigate('/settings?section=Notifications')}
        >
          Notification delivery
        </button>
      </div>
    </section>
  );
}

function NotificationsSection({ user, applyUserPatch, isDemo }) {
  const [initialPrefs] = useState(() => {
    try {
      const stored = localStorage.getItem('prose_user_notifications');
      if (stored) return { ...(user?.preferences?.notifications || {}), ...JSON.parse(stored) };
    } catch {
      /* ignore */
    }
    return user?.preferences?.notifications || {};
  });
  const [reviews, setReviews] = useState(initialPrefs.reviews !== false);
  const [mentions, setMentions] = useState(initialPrefs.mentions !== false);
  const [weeklyDigest, setWeeklyDigest] = useState(initialPrefs.weeklyDigest === true);
  const [savedStatus, setSavedStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const toggle = async (key, currentVal, setter) => {
    const nextVal = !currentVal;
    setter(nextVal);
    const updated = {
      reviews: key === 'reviews' ? nextVal : reviews,
      mentions: key === 'mentions' ? nextVal : mentions,
      weeklyDigest: key === 'weeklyDigest' ? nextVal : weeklyDigest,
    };
    try {
      localStorage.setItem('prose_user_notifications', JSON.stringify(updated));
    } catch {
      /* ignore */
    }
    applyUserPatch?.({ preferences: { ...(user?.preferences || {}), notifications: updated } });

    if (isDemo) {
      setSavedStatus('Preferences saved.');
      setTimeout(() => setSavedStatus(''), 2500);
      return;
    }

    setBusy(true);
    setSavedStatus('');
    try {
      await api.patch('/user/preferences', { preferences: { notifications: updated } });
      setSavedStatus('Preferences saved.');
      setTimeout(() => setSavedStatus(''), 2500);
    } catch {
      setSavedStatus('Saved locally (offline).');
      setTimeout(() => setSavedStatus(''), 2500);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-set-narrow v2-set-board">
      <div className="v2-set-board__intro">
        <div className="v2-set-title">Notifications</div>
        <p className="v2-set-copy">Choose what reaches your inbox and email digest. Preferences sync to your account.</p>
      </div>
      <div className="v2-set-board__body">
        <Toggle
          on={reviews}
          title="Reviews and feedback"
          note="Receive updates when teammates review, endorse, or comment on your problems."
          onToggle={() => toggle('reviews', reviews, setReviews)}
          busy={busy}
        />
        <Toggle
          on={mentions}
          title="Mentions and replies"
          note="Direct pings and discussion thread responses across your active problem roster."
          onToggle={() => toggle('mentions', mentions, setMentions)}
          busy={busy}
        />
        <Toggle
          on={weeklyDigest}
          title="Weekly workspace digest"
          note="Comprehensive weekly digest with problem progression metrics and lock date alerts."
          onToggle={() => toggle('weeklyDigest', weeklyDigest, setWeeklyDigest)}
          busy={busy}
        />
        {savedStatus ? <p className="v2-set-status v2-set-board__status">{savedStatus}</p> : null}
      </div>
    </section>
  );
}

const DISCORD_EVENTS = [
  {
    key: 'newDiscussionThread',
    title: 'New discussion thread',
    note: 'When someone opens a new thread in Discussions, with its title, author, tags, linked problem code, short preview and link. Routine replies do not post here.',
    defaultOn: true,
  },
  {
    key: 'discussionReopened',
    title: 'Archived thread reopened',
    note: 'When a reply or restore reopens an archived thread, naming who reopened it with a link.',
    defaultOn: true,
  },
  {
    key: 'newProblems',
    title: 'New problem submitted',
    note: 'When an author drafts or submits a new problem proposal for peer review.',
    defaultOn: true,
  },
  {
    key: 'newReviews',
    title: 'Review submitted',
    note: 'When a committee member completes a blind attempt and submits peer review feedback.',
    defaultOn: false,
  },
  {
    key: 'testsolves',
    title: 'Test-solve completed',
    note: 'When an invited solver completes a timed test-solving session and logs metrics.',
    defaultOn: false,
  },
  {
    key: 'staleAlerts',
    title: 'Stale review alerts',
    note: 'When a problem has waited more than 7 days without a review.',
    defaultOn: true,
  },
];

const normalizeDiscordEvents = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  return DISCORD_EVENTS.reduce((next, event) => {
    const legacy = event.key === 'testsolves' ? 'testsolveCompleted' : null;
    const raw =
      source[event.key] !== undefined
        ? source[event.key]
        : legacy && source[legacy] !== undefined
          ? source[legacy]
          : undefined;
    next[event.key] = raw !== undefined ? Boolean(raw) : event.defaultOn;
    return next;
  }, {});
};

function IntegrationsSection({ organization, onSaved, isDemo }) {
  const orgId = organization?.id;
  const effectiveOrgId = orgId || (isDemo ? 'demo-org' : null);
  const initial = organization?.settings?.discord || {};
  const initialDiscussions = organization?.settings?.discussions || {};
  const [archiveAfterDays, setArchiveAfterDays] = useState(() =>
    [3, 7, 14].includes(Number(initialDiscussions.archiveAfterDays))
      ? Number(initialDiscussions.archiveAfterDays)
      : 7
  );
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(initial.webhookUrl || (isDemo ? 'https://discord.com/api/webhooks/123456789/prose-token' : ''));
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [connected, setConnected] = useState(Boolean(initial.webhookUrl) || isDemo);

  // Per-event notification toggles use the canonical server event keys.
  const [events, setEvents] = useState(() => normalizeDiscordEvents(initial.events));
  const [hasCustomizedEvents, setHasCustomizedEvents] = useState(Boolean(initial.events));

  const saveArchiveAfterDays = async (value) => {
    const next = [3, 7, 14].includes(Number(value)) ? Number(value) : 7;
    const previous = archiveAfterDays;
    setArchiveAfterDays(next);
    setError('');
    setMessage('');
    if (isDemo) {
      setMessage(`Threads now auto-archive after ${next} days of inactivity.`);
      return;
    }
    if (!orgId || archiveBusy) return;
    setArchiveBusy(true);
    try {
      const discussions = { ...initialDiscussions, archiveAfterDays: next };
      const { data } = await api.patch(`/organizations/${orgId}/settings`, {
        settings: { discussions },
      });
      if (data?.id) onSaved?.(data);
      setMessage(`Threads now auto-archive after ${next} days of inactivity.`);
    } catch (err) {
      setArchiveAfterDays(previous);
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't save the auto-archive window. Try again."
      );
    } finally {
      setArchiveBusy(false);
    }
  };

  const toggleEvent = async (key) => {
    const updatedEvents = {
      ...events,
      [key]: !events[key],
    };
    setHasCustomizedEvents(true);
    setEvents(updatedEvents);
    if (orgId && webhookUrl.trim()) {
      try {
        const discord = {
          ...initial,
          webhookUrl: webhookUrl.trim(),
          enabled: Boolean(webhookUrl.trim()),
          events: updatedEvents,
        };
        const { data } = await api.patch(`/organizations/${orgId}/settings`, {
          settings: { discord },
        });
        if (data?.id) onSaved?.(data);
      } catch {
        /* best-effort auto-save on toggle */
      }
    }
  };

  const save = async (event) => {
    event?.preventDefault?.();
    if (!effectiveOrgId || busy) return;
    const url = webhookUrl.trim();
    if (isDemo) {
      setConnected(Boolean(url));
      setMessage('Discord webhook saved.');
      return;
    }
    const discord = {
      ...initial,
      webhookUrl: url,
      enabled: Boolean(url),
      ...(hasCustomizedEvents || initial.events ? { events } : {}),
    };
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await api.patch(`/organizations/${orgId}/settings`, {
        settings: { discord },
      });
      if (!data?.id) throw new Error('The server did not return the saved workspace.');
      setConnected(Boolean(url));
      setMessage('Discord webhook saved.');
      onSaved?.(data);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't save the Discord webhook. Your URL is still here; try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!effectiveOrgId || busy) return;
    if (isDemo) {
      setWebhookUrl('');
      setConnected(false);
      setMessage('Discord webhook disconnected.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const discord = { ...initial, webhookUrl: '', enabled: false };
      const { data } = await api.patch(`/organizations/${orgId}/settings`, {
        settings: { discord },
      });
      setWebhookUrl('');
      setConnected(false);
      setMessage('Discord webhook disconnected.');
      onSaved?.(data);
    } catch {
      setError("Couldn't disconnect the Discord webhook. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    const url = webhookUrl.trim();
    if (!effectiveOrgId || !url || testing) return;
    if (isDemo) {
      setTesting(true);
      setTimeout(() => {
        setTesting(false);
        setMessage('Test message successfully sent to Discord channel #prose-updates.');
      }, 500);
      return;
    }
    setTesting(true);
    setError('');
    setMessage('');
    try {
      const { data } = await api.post(`/organizations/${orgId}/discord/test`, { webhookUrl: url });
      if (!data?.success) throw new Error('Discord did not accept the test message.');
      setMessage('Test message sent to Discord.');
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't send the Discord test message. Your URL is still here; try again."
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="v2-set-narrow v2-set-integrations">
      <div className="v2-set-title">Discord</div>
      <p className="v2-set-copy">
        Stream live tournament updates to your staff or writing committee Discord channel.
      </p>

      {/* Step-by-Step Setup Guide */}
      <div className="v2-integ-guide">
        <div className="v2-integ-guide__title">
          <Sparkles size={15} />
          <span>How to connect Discord in 3 steps</span>
        </div>
        <div className="v2-integ-steps">
          <div className="v2-integ-step">
            <span className="v2-integ-step__num">1</span>
            <div className="v2-integ-step__content">
              <b>Open channel settings:</b> In Discord, open your staff text channel (e.g. <code>#prose-updates</code>), click the ⚙ gear icon, and select <b>Integrations → Webhooks</b>.
            </div>
          </div>
          <div className="v2-integ-step">
            <span className="v2-integ-step__num">2</span>
            <div className="v2-integ-step__content">
              <b>Create webhook:</b> Click <b>New Webhook</b>, name it <code>PROSE Bot</code>, and click <b>Copy Webhook URL</b>.
            </div>
          </div>
          <div className="v2-integ-step">
            <span className="v2-integ-step__num">3</span>
            <div className="v2-integ-step__content">
              <b>Paste & verify:</b> Paste the webhook URL below, configure which events to notify, and click <b>Save Discord webhook</b>.
            </div>
          </div>
        </div>
      </div>

      {/* Zero Problem Leakage Guarantee */}
      <div className="v2-integ-security">
        <div className="v2-integ-security__header">
          <Shield size={15} />
          <b>Zero Problem Leakage Guarantee</b>
        </div>
        <p>
          P.R.O.S.E. never broadcasts problem statements, LaTeX source code, proposed solutions, numerical answers, hints, or testsolver work to Discord.
        </p>
        <p className="v2-integ-security__sub">
          Only sanitized metadata is transmitted: Problem Code (e.g. <code>GEO-0012</code>), Title, Topic tags, calibrated ELO rating, and a secure link for signed-in staff.
        </p>
      </div>

      <div className="rule" />

      {/* Webhook Configuration Form */}
      <form className="v2-set-form" onSubmit={save}>
        <label className="v2-set-field" htmlFor="workspace-discord-webhook">
          <span className="lab">Discord webhook URL</span>
          <input
            id="workspace-discord-webhook"
            className="v2-set-input"
            value={webhookUrl}
            onChange={(event) => setWebhookUrl(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            autoComplete="off"
            spellCheck={false}
            disabled={!effectiveOrgId || busy}
          />
        </label>
        <p className="v2-set-hint">
          The URL stays private to workspace directors and managers. No test message is sent unless you ask.
        </p>

        <div className="v2-set-form-actions">
          <button type="submit" className="v2-set-btn" disabled={!effectiveOrgId || busy}>
            {busy ? 'Saving…' : 'Save Discord webhook'}
          </button>
          <button
            type="button"
            className="v2-set-btn secondary"
            onClick={sendTest}
            disabled={!effectiveOrgId || !webhookUrl.trim() || testing}
          >
            {testing ? 'Sending…' : 'Send test message'}
          </button>
          {connected ? (
            <button
              type="button"
              className="v2-set-btn ghost danger"
              onClick={handleDisconnect}
              disabled={!effectiveOrgId || busy}
            >
              Disconnect
            </button>
          ) : null}
        </div>

        {connected ? (
          <div className="e-conn">
            <i className="e-live" />
            <span>Connected to Discord • Channel notifications active</span>
          </div>
        ) : null}

        {message ? <p className="v2-set-status" role="status">{message}</p> : null}
        {error ? <p className="v2-set-error" role="alert">{error}</p> : null}
      </form>

      {/* Discussions auto-archive window */}
      <div className="v2-integ-section-head" style={{ marginTop: 28 }}>
        <div className="v2-set-title">Discussions</div>
        <p className="v2-set-copy">
          Inactive threads archive automatically. Replying to an archived thread reopens it.
        </p>
      </div>
      <label className="v2-set-field" htmlFor="discussion-archive-days">
        <span className="lab">Auto-archive inactive threads after</span>
        <select
          id="discussion-archive-days"
          className="v2-set-select"
          value={archiveAfterDays}
          onChange={(event) => saveArchiveAfterDays(event.target.value)}
          disabled={archiveBusy}
        >
          <option value={3}>3 days</option>
          <option value={7}>7 days (default)</option>
          <option value={14}>14 days</option>
        </select>
      </label>

      {/* Events Filter Section */}
      <div className="v2-integ-section-head" style={{ marginTop: 28 }}>
        <div className="v2-set-title">Events</div>
        <p className="v2-set-copy">
          Select which tournament activities trigger an automated Discord message.
        </p>
      </div>
      <div className="v2-integ-events-list">
        {DISCORD_EVENTS.map((evt) => (
          <Toggle
            key={evt.key}
            on={Boolean(events[evt.key])}
            title={evt.title}
            note={evt.note}
            onToggle={() => toggleEvent(evt.key)}
            busy={busy}
          />
        ))}
      </div>

    </section>
  );
}

const ROLE_PRESETS = [
  {
    id: 'writer',
    name: 'Writer',
    description: 'Write and edit their own',
    isPreset: true,
    summary: 'Writers can draft and edit their own problems, view their own solutions. They cannot review others, assemble exams, or approve workspace members.',
    caps: {
      writeProblems: 'Any',
      editProblems: 'Own',
      reviewProblems: 'No',
      seeSolutions: 'Own',
      manageExams: 'No',
      publishExams: 'No',
      approveMembers: 'No',
      manageRoles: 'No',
      billing: 'No',
    },
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    description: 'Review anyone’s problems',
    isPreset: true,
    summary: 'Reviewers can complete blind problem review attempts, submit peer feedback and endorsements, draft problems. They cannot assemble exams or manage workspace settings.',
    caps: {
      writeProblems: 'Any',
      editProblems: 'Own',
      reviewProblems: 'Any',
      seeSolutions: 'Own',
      manageExams: 'No',
      publishExams: 'No',
      approveMembers: 'No',
      manageRoles: 'No',
      billing: 'No',
    },
  },
  {
    id: 'director',
    name: 'Director',
    description: 'Roles, members, and billing',
    isPreset: true,
    summary: 'Directors have full administrative control: approving member join requests, assembling exams, publishing official competition booklets, managing roles, and billing.',
    caps: {
      writeProblems: 'Any',
      editProblems: 'Any',
      reviewProblems: 'Any',
      seeSolutions: 'Any',
      manageExams: 'Any',
      publishExams: 'Any',
      approveMembers: 'Any',
      manageRoles: 'Any',
      billing: 'Any',
    },
  },
];

function getCapabilitiesList() {
  return [
    { key: 'writeProblems', label: 'Write problems', options: ['No', 'Any'] },
    { key: 'editProblems', label: 'Edit problems', options: ['No', 'Own', 'Any'] },
    { key: 'reviewProblems', label: 'Review problems', options: ['No', 'Any'] },
    { key: 'seeSolutions', label: 'See solutions', options: ['No', 'Own', 'Any'] },
    { key: 'manageExams', label: 'Manage exams', options: ['No', 'Own', 'Any'] },
    { key: 'publishExams', label: 'Publish exams', options: ['No', 'Any'] },
    { key: 'approveMembers', label: 'Approve join requests', options: ['No', 'Any'] },
    { key: 'manageRoles', label: 'Manage roles', options: ['No', 'Any'] },
    { key: 'billing', label: 'Billing', options: ['No', 'Any'] },
  ];
}

// Kept for the roles settings surface; not mounted in the current layout yet.
// eslint-disable-next-line no-unused-vars
function RolesSection() {
  const [selectedRoleId, setSelectedRoleId] = useState('director');
  const [customRoles, setCustomRoles] = useState([]);
  const [editingCustom, setEditingCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState('');

  const capabilities = getCapabilitiesList();
  const allRoles = [...ROLE_PRESETS, ...customRoles];
  const activeRole = allRoles.find((r) => r.id === selectedRoleId) || ROLE_PRESETS[2];

  const handleCapChange = (capKey, option) => {
    if (activeRole.isPreset) {
      setFeedbackMsg('Standard preset roles are read-only. Click "Duplicate to customize" below to create an editable role.');
      setTimeout(() => setFeedbackMsg(''), 4000);
      return;
    }
    setCustomRoles((prev) =>
      prev.map((r) =>
        r.id === activeRole.id
          ? { ...r, caps: { ...r.caps, [capKey]: option } }
          : r
      )
    );
  };

  const handleDuplicate = () => {
    const newId = `custom_${Date.now()}`;
    const newName = `${activeRole.name} (Custom)`;
    const duplicated = {
      id: newId,
      name: newName,
      description: `Customized based on ${activeRole.name}`,
      isPreset: false,
      summary: `Custom role derived from ${activeRole.name}. Capabilities are individually adjustable.`,
      caps: { ...activeRole.caps },
    };
    setCustomRoles((prev) => [...prev, duplicated]);
    setSelectedRoleId(newId);
    setFeedbackMsg(`Created "${newName}". You can now edit its capabilities.`);
    setTimeout(() => setFeedbackMsg(''), 4000);
  };

  const handleCreateCustom = () => {
    if (!customName.trim()) return;
    const newId = `custom_${Date.now()}`;
    const newRole = {
      id: newId,
      name: customName.trim(),
      description: 'Custom workspace role',
      isPreset: false,
      summary: `Custom workspace role: ${customName.trim()}. Permissions set below.`,
      caps: {
        writeProblems: 'Any',
        editProblems: 'Own',
        reviewProblems: 'No',
        seeSolutions: 'Own',
        manageExams: 'No',
        publishExams: 'No',
        approveMembers: 'No',
        manageRoles: 'No',
          billing: 'No',
      },
    };
    setCustomRoles((prev) => [...prev, newRole]);
    setSelectedRoleId(newId);
    setCustomName('');
    setEditingCustom(false);
    setFeedbackMsg(`Created custom role "${newRole.name}".`);
    setTimeout(() => setFeedbackMsg(''), 4000);
  };

  return (
    <section className="v2-set-roles">
      <div className="role-cards">
        {allRoles.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`role-card${selectedRoleId === r.id ? ' on' : ''}`}
            onClick={() => setSelectedRoleId(r.id)}
          >
            <b>{r.name}</b>
            <span>{r.description}</span>
          </button>
        ))}
        {!editingCustom ? (
          <button
            type="button"
            className="custom-role"
            onClick={() => setEditingCustom(true)}
          >
            + Custom role
          </button>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="text"
              className="v2-set-input"
              style={{ width: 130, height: 32, fontSize: 13 }}
              placeholder="Role name…"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateCustom()}
              autoFocus
            />
            <button
              type="button"
              className="v2-set-btn"
              style={{ height: 32, padding: '0 10px', fontSize: 12 }}
              onClick={handleCreateCustom}
            >
              Add
            </button>
            <button
              type="button"
              className="v2-set-btn secondary"
              style={{ height: 32, padding: '0 10px', fontSize: 12 }}
              onClick={() => { setEditingCustom(false); setCustomName(''); }}
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {feedbackMsg ? (
        <div className="v2-set-status" style={{ marginTop: 12, marginBottom: 12 }}>
          {feedbackMsg}
        </div>
      ) : null}

      <div className="perm-table" role="table" aria-label={`${activeRole.name} permissions`}>
        {capabilities.map((cap) => {
          const currentValue = activeRole.caps[cap.key] || 'No';
          return (
            <div className="perm-row" role="row" key={cap.key}>
              <span>{cap.label}</span>
              <div className="perm-seg" role="group" aria-label={`${cap.label} permission`}>
                {cap.options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={currentValue.toLowerCase() === opt.toLowerCase() ? 'on' : ''}
                    onClick={() => handleCapChange(cap.key, opt)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* English Role Summary Card (§7.14) */}
      <div className="role-summary-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <b>{activeRole.name} Summary</b>
          {activeRole.isPreset ? (
            <button
              type="button"
              className="v2-role-dup-btn"
              onClick={handleDuplicate}
            >
              Duplicate to customize
            </button>
          ) : null}
        </div>
        <p style={{ margin: 0, color: 'var(--t2)', fontSize: 13, lineHeight: 1.5 }}>
          {activeRole.summary}
        </p>
      </div>
    </section>
  );
}

function AppearanceSection({ theme, onTheme }) {
  const resolvedTheme = resolveTheme(theme);
  const appearanceMode = resolvedTheme === 'dark' ? 'dark' : 'light';
  const appearanceLabel = appearanceMode === 'dark' ? 'Dark' : 'Light';
  const isAwayFromDefault = (theme) =>
    hasCustomTheme(appearanceMode) && !customThemeEqualsDefault(theme, appearanceMode);
  const [customTheme, setCustomTheme] = useState(() => getCustomTheme(appearanceMode));
  const [customized, setCustomized] = useState(() =>
    isAwayFromDefault(getCustomTheme(appearanceMode))
  );
  const [themeStatus, setThemeStatus] = useState('');

  useEffect(() => {
    const current = getCustomTheme(appearanceMode);
    setCustomTheme(current);
    setCustomized(isAwayFromDefault(current));
    setThemeStatus('');
  }, [appearanceMode]);

  useEffect(() => {
    const sync = () => {
      const current = getCustomTheme(appearanceMode);
      setCustomTheme(current);
      setCustomized(isAwayFromDefault(current));
    };
    window.addEventListener(APPEARANCE_CHANGED_EVENT, sync);
    return () => window.removeEventListener(APPEARANCE_CHANGED_EVENT, sync);
  }, [appearanceMode]);

  const commitCustomTheme = (next) => {
    const safe = sanitizeCustomTheme(next, appearanceMode);
    setCustomTheme(safe);
    setThemeStatus('');
    writeCustomTheme(safe, appearanceMode);
    // Keep the palette stored at 30 so the slider never has to swap token
    // sets; the default values still count as un-customized for Reset.
    setCustomized(!customThemeEqualsDefault(safe, appearanceMode));
    refreshCustomTheme();
  };

  const resetThemeDefaults = () => {
    // Reset used to clear the palette and fall back to the hand-tuned tokens,
    // while moving the slider to 30 saved the derived palette. Both showed 30
    // but rendered differently. Reset now saves the same default palette, so
    // its 30 and the slider's 30 are one state.
    const defaults = { ...getDefaultCustomTheme(appearanceMode) };
    writeCustomTheme(defaults, appearanceMode);
    setCustomTheme(defaults);
    setCustomized(false);
    setThemeStatus(`${appearanceLabel} appearance reset.`);
    refreshCustomTheme();
  };

  const contrastFill =
    ((customTheme.contrast - CONTRAST_MIN) / (CONTRAST_MAX - CONTRAST_MIN)) * 100;

  return (
    <section className="v2-set-appearance">
      <div className="lab">Theme</div>
      <div className="v2-settings-themes">
        {['system', 'light', 'dark'].map((pref) => (
          <button
            key={pref}
            type="button"
            className={`v2-settings-tile${theme === pref ? ' on' : ''}`}
            onClick={() => onTheme(pref)}
          >
            <ThemePreview mode={pref} />
            <em>{pref[0].toUpperCase() + pref.slice(1)}</em>
          </button>
        ))}
      </div>

      <div className="v2-theme-card" role="group" aria-labelledby="v2-theme-title">
        <div className="v2-theme-card__head">
          <div className="v2-theme-card__copy">
            <div className="v2-theme-card__title">
              <b id="v2-theme-title">{appearanceLabel} appearance</b>
            </div>
          </div>
          <button
            type="button"
            className="v2-theme-reset"
            onClick={resetThemeDefaults}
            disabled={!customized}
          >
            <RotateCcw size={12} strokeWidth={1.8} />
            Reset
          </button>
        </div>

        <div className="v2-theme-rows">
          <div className="v2-theme-row">
            <label htmlFor="v2-theme-accent">Accent</label>
            <HexColorField
              id="v2-theme-accent"
              label="Accent"
              value={customTheme.accent}
              onChange={(accent) => commitCustomTheme({ ...customTheme, accent })}
            />
          </div>
          <div className="v2-theme-row">
            <label htmlFor="v2-theme-sidebar">Sidebar color</label>
            <HexColorField
              id="v2-theme-sidebar"
              label="Sidebar color"
              value={customTheme.sidebar}
              onChange={(sidebar) => commitCustomTheme({ ...customTheme, sidebar })}
            />
          </div>
          <div className="v2-theme-row">
            <label htmlFor="v2-theme-main">Main area color</label>
            <HexColorField
              id="v2-theme-main"
              label="Main area color"
              value={customTheme.background}
              onChange={(background) => commitCustomTheme({ ...customTheme, background })}
            />
          </div>
          <div className="v2-theme-row">
            <label htmlFor="v2-theme-contrast">Contrast</label>
            <div className="v2-theme-slider" style={{ '--range': `${contrastFill}%` }}>
              <input
                id="v2-theme-contrast"
                type="range"
                min={CONTRAST_MIN}
                max={CONTRAST_MAX}
                step="1"
                value={customTheme.contrast}
                onChange={(event) =>
                  commitCustomTheme({ ...customTheme, contrast: event.target.value })
                }
                aria-valuetext={`${customTheme.contrast}`}
              />
              <output htmlFor="v2-theme-contrast">{customTheme.contrast}</output>
            </div>
          </div>
        </div>

        {themeStatus ? (
          <p className="v2-set-status v2-theme-status" role="status">
            {themeStatus}
          </p>
        ) : null}
      </div>

      <CodeSettingsCard />
    </section>
  );
}

function ScoutSection({ scoutOn, onScout, scoutBusy, scoutError, scoutAvailable, user, applyUserPatch }) {
  const accountBriefOn = user?.preferences?.scoutDailyBriefEnabled === true;
  const [dailyBriefOn, setDailyBriefOn] = useState(accountBriefOn);
  const [dailyBriefBusy, setDailyBriefBusy] = useState(false);
  const [dailyBriefError, setDailyBriefError] = useState('');

  useEffect(() => {
    setDailyBriefOn(accountBriefOn);
  }, [accountBriefOn]);

  if (!scoutAvailable) return null;

  const toggleDailyBrief = async () => {
    if (dailyBriefBusy || !scoutOn) return;
    const next = !dailyBriefOn;
    const previous = dailyBriefOn;
    setDailyBriefOn(next);
    setDailyBriefBusy(true);
    setDailyBriefError('');
    try {
      await api.patch('/user/preferences', {
        preferences: { scoutDailyBriefEnabled: next },
      });
      applyUserPatch?.({
        preferences: { ...(user?.preferences || {}), scoutDailyBriefEnabled: next },
      });
    } catch {
      setDailyBriefOn(previous);
      setDailyBriefError("Couldn't save the Daily Brief setting. Your previous choice still applies.");
    } finally {
      setDailyBriefBusy(false);
    }
  };

  return (
    <section className="v2-set-narrow v2-scout-page">
      <div className="v2-scout-page__head">
        <div className="v2-set-title">Scout AI</div>
        <p className="v2-set-copy">
          Scout helps draft, review, benchmark difficulty, and tidy math competition problems. It
          never publishes on its own.
        </p>
      </div>
      <div className="v2-scout-card v2-scout-card--master">
        <div className="v2-scout-card__body">
          <Toggle
            on={scoutOn}
            title="Scout"
            note="Turn off to hide Scout for your account. Nothing else changes."
            onToggle={onScout}
            busy={scoutBusy}
          />
        </div>
      </div>
      {scoutError ? <p role="alert" className="v2-set-copy v2-scout-error">{scoutError}</p> : null}
      <section className="v2-scout-card" aria-labelledby="v2-scout-daily-brief-title">
        <div className="v2-scout-card__body">
          <div className="v2-scout-toggle-row">
            <div className="v2-scout-toggle-copy">
              <b id="v2-scout-daily-brief-title">Daily Brief</b>
              <p>
                Scout writes a private brief on Home for you once every 24 hours from your
                workspace work and problem checks. It does not send a notification.
                {scoutOn ? ' Open Home to read it.' : ' Turn Scout on to use Daily Brief.'}
              </p>
            </div>
            <button
              type="button"
              className={`v2-settings-swi${dailyBriefOn ? ' on' : ''}`}
              aria-label="Daily Brief"
              aria-pressed={dailyBriefOn}
              disabled={dailyBriefBusy || !scoutOn}
              onClick={toggleDailyBrief}
            >
              <span />
            </button>
          </div>
          {dailyBriefError ? (
            <p role="alert" className="v2-set-copy v2-scout-error">
              {dailyBriefError}
            </p>
          ) : null}
        </div>
      </section>
      <ScoutWidthSettings />
      {scoutOn ? <ScoutMemorySettings /> : null}
    </section>
  );
}

/* The only surface allowed to reveal the team code. It is masked until a
   Director explicitly reveals it, and rotation is a separate deliberate act. */
function TeamCodeSection({ organization, onSaved }) {
  const org = organization || {};
  const current = org.tournamentCode || org.inviteCode || '';
  const [code, setCode] = useState(current);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setCode(org.tournamentCode || org.inviteCode || '');
    setRevealed(false);
    setError('');
  }, [org.id, org.tournamentCode, org.inviteCode]);

  const masked = '\u2022'.repeat(12);

  const toggleReveal = async () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    if (code) {
      setRevealed(true);
      return;
    }
    if (!org.id || codeBusy) return;
    setCodeBusy(true);
    setError('');
    try {
      const { data } = await api.get('/workspace/code');
      const next = data?.tournamentCode || data?.inviteCode || '';
      if (!next) throw new Error('No team code returned.');
      setCode(next);
      setRevealed(true);
    } catch {
      setError("Couldn't load the team code. Try again.");
    } finally {
      setCodeBusy(false);
    }
  };

  const copy = () => {
    if (!revealed || !code) return;
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const rotate = async () => {
    if (busy) return;
    const confirmed = window.confirm(
      'Rotate the team code? Anyone holding the old code can no longer join this workspace.'
    );
    if (!confirmed) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post('/workspace/code/rotate');
      const next =
        data?.tournamentCode || data?.inviteCode || data?.organization?.tournamentCode || '';
      if (!next) throw new Error('No new code returned.');
      setCode(next);
      setRevealed(true);
      setNotice('New team code issued. Share it with your team.');
      onSaved?.(data?.organization || data);
    } catch {
      setError('Could not rotate the team code. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-set-narrow">
      <div className="v2-set-title">Team Code</div>
      <p className="v2-set-copy">
        Members join this workspace by entering the team code with their email at <code>/join</code>.
        The code is hidden by default so it cannot be read over a shoulder or captured in a screen
        share.
      </p>
      <div className="rule" />
      <div className="v2-set-field">
        <span className="lab">Current code</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
          <div
            className="v2-set-input"
            style={{
              display: 'flex',
              alignItems: 'center',
              fontFamily: 'var(--mono)',
              fontWeight: 600,
              letterSpacing: '0.06em',
              background: 'var(--hover)',
              color: 'var(--t1)',
            }}
            aria-label="Team code"
          >
            {revealed && code ? code : masked}
          </div>
          <button
            type="button"
            className="v2-set-btn"
            onClick={toggleReveal}
            aria-pressed={revealed}
            disabled={!org.id || codeBusy}
          >
            {revealed ? <Shield size={14} /> : <User size={14} />}
            {codeBusy ? 'Loading…' : revealed ? 'Hide' : 'Reveal'}
          </button>
          <button type="button" className="v2-set-btn" onClick={copy} disabled={!revealed || !code}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="v2-set-btn" onClick={rotate} disabled={busy || !org.id}>
            <Plus size={14} />
            {busy ? 'Rotating…' : 'Rotate code'}
          </button>
        </div>
        <p className="v2-set-hint">
          Only a Director can reveal or rotate this code. Rotating immediately invalidates the old one.
        </p>
        {notice ? <p className="v2-set-hint" role="status">{notice}</p> : null}
        {error ? <p className="v2-set-copy" role="alert">{error}</p> : null}
      </div>
    </section>
  );
}

export default function Settings() {
  const { user, applyUserPatch, logout } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const configContext = useOptionalConfig();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawQuerySection = searchParams.get('section');
  const querySection =
    rawQuerySection === 'Account'
      ? 'Profile'
      : rawQuerySection === 'Team Code'
        ? 'Workspace'
        : rawQuerySection === 'Teams'
          ? 'Roles'
          : rawQuerySection === 'Permissions'
          ? 'Roles'
          : rawQuerySection === 'Security'
            ? 'Workspace security'
            : rawQuerySection;
  const scoutAvailable = scoutUiEnabled() && Boolean(user);
  const groups = useMemo(() => settingsGroups(scoutAvailable), [scoutAvailable]);
  const visibleSections = useMemo(() => groups.flatMap((grp) => grp.sections), [groups]);
  const initialSection = !visibleSections.includes(querySection) ? 'Appearance' : querySection;
  const [section, setSection] = useState(initialSection);

  const [detail, setDetail] = useState(true);
  const [theme, setTheme] = useState(() => getThemePreference());

  useEffect(() => {
    const sync = () => setTheme(getThemePreference());
    window.addEventListener(THEME_SWAP_EVENT, sync);
    return () => window.removeEventListener(THEME_SWAP_EVENT, sync);
  }, []);
  const accountScoutOn =
    user?.scoutEnabled !== false && user?.preferences?.scoutEnabled !== false;
  const [scoutOn, setScoutOn] = useState(accountScoutOn);
  const [scoutBusy, setScoutBusy] = useState(false);
  const [scoutError, setScoutError] = useState('');
  const [supportOpen, setSupportOpen] = useState(false);

  useEffect(() => {
    setScoutOn(accountScoutOn);
  }, [accountScoutOn]);

  const toggleScout = async () => {
    if (scoutBusy) return;
    const next = !scoutOn;
    const previous = scoutOn;
    setScoutOn(next);
    setScoutBusy(true);
    setScoutError('');
    try {
      await api.patch('/user/preferences', { preferences: { scoutEnabled: next } });
      applyUserPatch?.({
        preferences: { ...(user?.preferences || {}), scoutEnabled: next },
        scoutEnabled: next,
      });
    } catch {
      setScoutOn(previous);
      setScoutError("Couldn't save the Scout setting. Your previous choice still applies.");
    } finally {
      setScoutBusy(false);
    }
  };

  useEffect(() => {
    if (querySection === 'Scout' && !scoutAvailable) {
      setSection('Profile');
      return;
    }
    if (querySection && visibleSections.includes(querySection) && querySection !== section) {
      setSection(querySection);
      setDetail(true);
    }
  }, [querySection, section, scoutAvailable, visibleSections]);

  useEffect(() => {
    if (!visibleSections.includes(section)) setSection('Appearance');
  }, [section, visibleSections]);

  const choose = (name) => {
    setSection(name);
    setDetail(true);
    setSearchParams({ section: name });
  };

  const pickTheme = (pref) => {
    // Move the selected tile inside the swap callback: after the old snapshot
    // exists and before the new one is captured. Updating it before starting
    // the transition makes the tile arrive one frame late.
    setThemePreference(pref, () => {
      flushSync(() => setTheme(pref));
    });
  };


  const saveOrganization = (next) => {
    if (!next?.id) return;
    applyUserPatch?.({
      organization: { ...(user?.organization || {}), ...next },
    });
    configContext?.refresh?.();
  };

  let body;
  if (section === 'Profile') {
    body = (
      <ProfileSection />
    );
  } else if (section === 'Security & access') {
    body = <SecuritySection user={user} onSignOut={logout} isDemo={isDemo} />;
  } else if (section === 'Appearance') {
    body = (
      <AppearanceSection theme={theme} onTheme={pickTheme} />
    );
  } else if (section === 'Inbox') {
    body = <InboxSection />;
  } else if (section === 'Notifications') {
    body = <NotificationsSection user={user} applyUserPatch={applyUserPatch} isDemo={isDemo} />;
  } else if (section === 'Billing') {
    body = <BillingSection organization={user?.organization} isDemo={isDemo} />;
  } else if (section === 'Workspace') {
    body = (
      <WorkspaceSection organization={user?.organization} onSaved={saveOrganization} />
    );
  } else if (section === 'Tags') {
    body = (
      <SettingsTags organization={user?.organization} onSaved={saveOrganization} />
    );
  } else if (section === 'Members') {
    body = <SettingsMembers isDemo={isDemo} />;
  } else if (section === 'Integrations') {
    body = <IntegrationsSection organization={user?.organization} onSaved={saveOrganization} isDemo={isDemo} />;
  } else if (section === 'Roles') {
    body = <SettingsPermissions isDemo={isDemo} />;
  } else if (section === 'Workspace security') {
    body = (
      <SettingsWorkspaceSecurity
        organization={user?.organization}
        organizationId={user?.organization?.id || user?.activeOrganizationId}
        isDemo={isDemo}
        onSaved={saveOrganization}
        onNavigate={choose}
      />
    );
  } else if (section === 'Team Code') {
    body = <TeamCodeSection organization={user?.organization} onSaved={saveOrganization} />;
  } else if (section === 'Get Help') {
    body = (
      <section className="v2-set-narrow v2-set-board v2-set-help">
        <div className="v2-set-board__intro">
          <div className="v2-set-title">Help &amp; support</div>
          <p className="v2-set-copy">
            Read the workspace guide, or contact the team if something is blocking you.
            Account, workspace, and billing questions are answered in the same place.
          </p>
        </div>
        <div className="v2-set-board__body v2-set-help__actions">
          <a
            className="v2-set-help__row"
            href="/help"
            aria-label="Open the help guide"
          >
            <span className="v2-set-help__icon" aria-hidden="true">
              <BookOpen size={16} strokeWidth={1.7} />
            </span>
            <span className="v2-set-help__copy">
              <b>Workspace guide</b>
              <span>Setup, roles, reviews, exams, and keyboard shortcuts.</span>
            </span>
            <span className="v2-set-help__go" aria-hidden="true">
              Open <ArrowUpRight size={13} strokeWidth={1.8} />
            </span>
          </a>
          <button
            type="button"
            className="v2-set-help__row"
            onClick={() => setSupportOpen(true)}
            aria-label="Contact support"
          >
            <span className="v2-set-help__icon" aria-hidden="true">
              <LifeBuoy size={16} strokeWidth={1.7} />
            </span>
            <span className="v2-set-help__copy">
              <b>Contact support</b>
              <span>Report a blocker or ask an account, workspace, or billing question.</span>
            </span>
            <span className="v2-set-help__go" aria-hidden="true">
              Contact <ArrowUpRight size={13} strokeWidth={1.8} />
            </span>
          </button>
        </div>
      </section>
    );
  } else if (section === 'Scout') {
    body = (
      <ScoutSection
        scoutOn={scoutOn}
        onScout={toggleScout}
        scoutBusy={scoutBusy}
        scoutError={scoutError}
        scoutAvailable={scoutAvailable}
        user={user}
        applyUserPatch={applyUserPatch}
      />
    );
  } else {
    body = <AppearanceSection theme={theme} onTheme={pickTheme} />;
  }

  return (
    <>
      <Header
        title={
          ['Members', 'Roles', 'Integrations', 'Workspace security'].includes(section)
            ? undefined
            : 'Settings'
        }
        className="v2-settings-hdr"
        showDemoButton={false}
        crumbs={
          <>
            {detail ? (
              <button
                type="button"
                className="v2-settings-back v2-only-phone"
                aria-label="Back to settings sections"
                onClick={() => setDetail(false)}
              >
                <ChevronLeft size={18} strokeWidth={1.6} />
              </button>
            ) : null}
            <b>{sectionLabel(section)}</b>
          </>
        }
      />
      <div
        className="v2-page v2-page--flush"
        style={{ display: 'flex', flexDirection: 'column', padding: 0 }}
      >
        <div className="v2-settings" data-mobile-detail={detail ? '1' : '0'}>
          <nav className="v2-settings-nav" aria-label="Settings sections">
            {groups.map((grp) => (
              <div key={grp.group} style={{ display: 'contents' }}>
                <div className="v2-settings-grp">
                  <span>{grp.group}</span>
                </div>
                {grp.sections.map((name) => {
                  const Icon = SECTION_ICONS[name];
                  return (
                    <button
                      key={name}
                      type="button"
                      className={`it${section === name ? ' on' : ''}`}
                      onClick={() => choose(name)}
                    >
                      {Icon ? <Icon size={16} strokeWidth={1.6} /> : null}
                      {sectionLabel(name)}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <div className="v2-settings-body">{body}</div>
        </div>
      </div>
      <SupportDialog open={supportOpen} onClose={() => setSupportOpen(false)} />
    </>
  );
}
