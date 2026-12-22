import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DEFAULT_PRICING_CONFIG, formatLimit } from '../../utils/pricing.js';
import PublicHeader, { PublicFooter } from './PublicChrome.jsx';
import './public-pages.css';

const money = (value) => `$${Number(value).toLocaleString('en-US')}`;

const COMPARISON_SECTIONS = [
  {
    category: 'Problem Vault & Authoring',
    features: [
      { name: 'Problem Storage Vault', values: ['50', '200', '1,000', '5,000', '20,000'] },
      { name: 'Real-time KaTeX Math Typesetting', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'TikZ & Vector Diagram Engine', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'Draft Revision History', values: ['7 days', '30 days', '1 year', 'Unlimited', 'Unlimited'] },
      { name: 'ELO Difficulty Calibration', values: ['Basic', 'Standard', 'Advanced', 'Priority', 'Dedicated'] },
      { name: 'Bulk LaTeX / CSV Import', values: ['—', 'Included', 'Included', 'Included', 'Included'] },
    ],
  },
  {
    category: 'Blind Review & Verification',
    features: [
      { name: 'Author Seats', values: ['5', '20', '50', '200', '500'] },
      { name: 'Cryptographic Blind Review', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: '3-Axis Rubric Scoring', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'Errata & Action Items Workflow', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'Endorsement Approval Gates', values: ['1 approval', '2 approvals', 'Customizable', 'Customizable', 'Customizable'] },
      { name: 'Timed Test-Solve Solvers', values: ['Unlimited', 'Unlimited', 'Unlimited', 'Unlimited', 'Unlimited'] },
    ],
  },
  {
    category: 'Exam Assembly & Compiling',
    features: [
      { name: 'Active Exam Packets', values: ['2 exams', '25 exams', 'Unlimited', 'Unlimited', 'Unlimited'] },
      { name: 'Tectonic PDF Compiler', values: ['Watermarked', 'Camera-ready', 'Camera-ready', 'Priority queue', 'Dedicated cluster'] },
      { name: 'Student / Proctor / Solution Exports', values: ['Basic', 'Full', 'Full', 'Full', 'Full'] },
      { name: 'Custom Tournament Covers & Logos', values: ['—', 'Included', 'Included', 'Included', 'Custom Preambles'] },
    ],
  },
  {
    category: 'Security & Cryptographic Isolation',
    features: [
      { name: 'PostgreSQL Row-Level Security', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'AES-256-GCM Field Encryption', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'FIDO2 / WebAuthn Passkeys', values: ['Included', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'Discord & Outgoing Webhooks', values: ['—', 'Included', 'Included', 'Included', 'Included'] },
      { name: 'Audit Logging & Deletion Grace', values: ['14 days', '14 days', '14 days', '14 days', '14 days'] },
    ],
  },
  {
    category: 'Workspace Operations & Support',
    features: [
      { name: 'Support Response Time', values: ['48 hours', '24 hours', '12 hours', '4 hours', 'Dedicated 24/7 Desk'] },
      { name: 'Onboarding & Migration Assistance', values: ['Self-serve', 'Self-serve', 'Included', 'Included', 'Dedicated Liaison'] },
    ],
  },
];

const FAQS = [
  {
    q: 'Do candidate test-solvers require paid author seats?',
    a: 'No. Test-solvers do not consume your licensed author seats. You can generate unlimited single-use test-solve invitations for mock exam trials without paying per solver.',
  },
  {
    q: 'How do student-run tournaments qualify for 100% sponsored grants?',
    a: 'We provide full platform sponsorship for qualifying non-profit student clubs and regional middle/high-school competitions. Reach out to our advisory desk with your organization details to activate your grant.',
  },
  {
    q: 'Can our committee upgrade or add author seats mid-season?',
    a: 'Yes. Upgrades and seat adjustments take effect instantly with prorated billing. Your existing problem banks, blind reviews, and exam packets remain completely intact.',
  },
  {
    q: 'Who owns the mathematical problems and solutions created in P.R.O.S.E.?',
    a: 'Your tournament organization retains 100% ownership, copyright, and publication authority over all problems and solutions. P.R.O.S.E. claims zero license or ownership over your intellectual property.',
  },
  {
    q: 'How does the 30-day Regional trial work?',
    a: 'You receive immediate, unrestricted access to all Regional tier capabilities—including up to 50 author seats, 1,000 problem vault capacity, and camera-ready Tectonic compiling—with no upfront credit card required.',
  },
  {
    q: 'What happens to our problem vault when our competition season concludes?',
    a: 'Your problem bank and compiled packets remain securely stored and accessible. You can export your entire vault in standard LaTeX or structured JSON format at any time without lock-in.',
  },
];

export default function PublicPricing() {
  const [cycle, setCycle] = useState('yearly');
  const tiers = DEFAULT_PRICING_CONFIG.tiers.filter((tier) => tier.id !== 'custom');
  const regional = tiers.find((tier) => tier.id === 'hobbyist');
  const savingMonths = Math.max(
    1,
    Math.round((regional.monthlyPrice * 12 - regional.yearlyPrice) / regional.monthlyPrice)
  );

  useEffect(() => {
    document.title = 'Pricing & Plans — P.R.O.S.E.';
  }, []);

  const trialHref = (tier) => `/create-organization?plan=${tier.id}`;

  return (
    <div className="v2-public v2-pricing-page" data-screen="pricing" data-theme="light">
      <PublicHeader />
      <main className="v2-pricing">
        <header className="v2-pricing-head">
          <h1>Priced by author seat, built for committees.</h1>
          <p className="v2-pricing-lede">
            Free forever for solo writers and school clubs. Scaled for regional programs and national
            departments.
          </p>

          <div className="v2-billing-toggle" role="group" aria-label="Billing cycle">
            <button
              type="button"
              className={cycle === 'yearly' ? 'is-active' : ''}
              aria-pressed={cycle === 'yearly'}
              onClick={() => setCycle('yearly')}
            >
              Annual · {savingMonths} months free
            </button>
            <button
              type="button"
              className={cycle === 'monthly' ? 'is-active' : ''}
              aria-pressed={cycle === 'monthly'}
              onClick={() => setCycle('monthly')}
            >
              Monthly
            </button>
          </div>
        </header>

        <aside className="v2-grant-strip">
          <p>
            <strong>100% sponsored grants</strong> for student-run clubs &amp; nonprofits. Contact with
            org, workflow, and team size.
          </p>
          <Link to="/contact?topic=grant">Apply for grant</Link>
        </aside>

        <div className="v2-tier-grid">
          {tiers.map((tier) => (
            <article
              key={tier.id}
              className={`v2-tier-card${tier.id === 'hobbyist' ? ' is-featured' : ''}`}
            >
              {tier.id === 'hobbyist' && (
                <div className="v2-tier-badge">30-day trial</div>
              )}
              <h3>{tier.name}</h3>
              <div className="v2-tier-price">
                {money(cycle === 'yearly' ? tier.yearlyPrice : tier.monthlyPrice)}
                <span>/{cycle === 'yearly' ? 'yr' : 'mo'}</span>
              </div>
              <ul>
                <li><strong>{formatLimit(tier.limits.members)}</strong> author seats</li>
                <li><strong>{formatLimit(tier.limits.problems)}</strong> problem vault</li>
                <li>
                  {tier.id === 'free'
                    ? 'Watermarked PDFs'
                    : tier.id === 'starter'
                      ? '25 exam packets'
                      : tier.id === 'hobbyist'
                        ? 'Camera-ready Tectonic'
                        : tier.id === 'pro'
                          ? 'Priority compile pool'
                          : 'Dedicated liaison & SLA'}
                </li>
              </ul>
              <Link to={trialHref(tier)} className="v2-tier-cta">
                {tier.id === 'free' ? 'Start Free' : 'Choose Plan'}
              </Link>
            </article>
          ))}
        </div>

        {/* Feature Comparison Matrix */}
        <section className="v2-pricing-matrix-section">
          <div className="v2-section-head">
            <h2>Detailed Capability Comparison</h2>
            <p>Every tier includes multi-tenant Postgres RLS, field-level encryption, and true blind peer review.</p>
          </div>

          <div className="v2-pricing-matrix-wrap">
            <table className="v2-pricing-matrix">
              <thead>
                <tr>
                  <th className="v2-matrix-feature-col">Feature</th>
                  <th>Sandbox</th>
                  <th>Invitational</th>
                  <th className="is-highlight">Regional</th>
                  <th>National</th>
                  <th>Consortium</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_SECTIONS.map((section) => (
                  <React.Fragment key={section.category}>
                    <tr className="v2-matrix-category-group">
                      <td colSpan={6} className="v2-matrix-category-title">
                        {section.category}
                      </td>
                    </tr>
                    {section.features.map((feat) => (
                      <tr key={feat.name} className="v2-matrix-row">
                        <td className="v2-matrix-feature-name">{feat.name}</td>
                        {feat.values.map((val, idx) => (
                          <td key={idx} className={idx === 2 ? 'is-highlight' : ''}>
                            {val}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section className="v2-pricing-faq-section">
          <div className="v2-section-head">
            <h2>Frequently Asked Questions</h2>
            <p>Common questions from tournament directors, department chairs, and head problem writers.</p>
          </div>

          <div className="v2-pricing-faq-grid">
            {FAQS.map((faq) => (
              <article key={faq.q} className="v2-pricing-faq-card">
                <h3>{faq.q}</h3>
                <p>{faq.a}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Institutional Callout */}
        <aside className="v2-pricing-enterprise">
          <div className="v2-pricing-enterprise-content">
            <h3>Collegiate Circuits &amp; National Olympiads</h3>
            <p>
              Custom SAML/SSO authentication, isolated single-tenant database clusters, dedicated high-volume
              Tectonic compilation nodes, and tailored committee onboarding.
            </p>
          </div>
          <Link to="/contact?topic=enterprise" className="v2-pricing-enterprise-cta">
            Contact Tournament Desk
          </Link>
        </aside>
      </main>
      <PublicFooter />
    </div>
  );
}
