import React from 'react';
import { Link } from 'react-router-dom';

/* Public pages scroll the body, not the window. Reset every document scroller
   so a footer link opened from the bottom of one page starts the next page at
   the top, including a link back to the page already on screen. */
function resetPublicScroll() {
  if (typeof window === 'undefined') return;
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export const footerColumns = [
  {
    title: 'Product',
    links: [
      { label: 'Demo', href: '/demo' },
      { label: 'Pricing', href: '/pricing' },
      { label: 'Documentation', href: '/docs' },
      { label: 'Changelog', href: '/changelog' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About', href: '/about' },
      { label: 'Contact us', href: '/contact' },
      { label: 'Grants', href: '/contact?topic=grant' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
      { label: 'Third-party notices', href: '/THIRD-PARTY-NOTICES.md', external: true },
    ],
  },
];

export const footerLinks = [
  { label: 'Documentation', href: '/docs' },
  { label: 'Privacy Policy', href: '/privacy' },
  { label: 'Terms of Service', href: '/terms' },
  { label: 'Third-party notices', href: '/THIRD-PARTY-NOTICES.md', external: true },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Changelog', href: '/changelog' },
  { label: 'Demo', href: '/demo' },
  { label: 'About', href: '/about' },
  { label: 'Contact us', href: '/contact' },
  { label: 'Grants', href: '/contact?topic=grant' },
];

export function ProseMark({ size = 22, className = '' }) {
  return (
    <img
      src="/logo.jpg"
      alt="PROSE"
      width={size}
      height={size}
      className={`v2-prose-mark ${className}`.trim()}
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        objectFit: 'contain',
        display: 'inline-block',
        verticalAlign: 'middle',
      }}
    />
  );
}

/* One navigation for every public route. The link set never changes between
   pages, so switching routes cannot shift the bar horizontally. */
const PUBLIC_NAV = [
  ['Pricing', '/pricing'],
  ['About', '/about'],
];

export default function PublicHeader({ mode = 'docs' }) {
  return (
    <header className={`v2-pub-header v2-pub-header--${mode}`}>
      <div className="v2-pub-header__inner">
        <Link to="/" className="v2-pub-brand" aria-label="P.R.O.S.E. home">
          <ProseMark />
          <span>P.R.O.S.E.</span>
        </Link>
        <nav className="v2-pub-nav" aria-label="Public">
          {PUBLIC_NAV.map(([label, to]) => (
            <div key={to} className="v2-pub-nav__item">
              <Link to={to}>{label}</Link>
            </div>
          ))}
        </nav>
        <div className="v2-pub-actions">
          <Link to="/demo" className="v2-pub-signin">
            Demo
          </Link>
          <Link to="/login" className="v2-pub-signin">
            Sign in
          </Link>
          <Link to="/create-organization" className="v2-pub-cta">
            Create a workspace
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="v2-pub-footer">
      <div className="v2-pub-footer__inner">
        <div className="v2-pub-footer__top">
          <div className="v2-pub-footer__identity">
            <Link
              to="/"
              className="v2-pub-footer__brand"
              aria-label="P.R.O.S.E. home"
              onClick={resetPublicScroll}
            >
              <ProseMark size={24} />
              <div className="v2-pub-footer__brand-text">
                <strong className="v2-pub-footer__title">P.R.O.S.E.</strong>
                <span className="v2-pub-footer__subtitle">Problem Review &amp; Online Submission Engine</span>
              </div>
            </Link>
            <p className="v2-pub-footer__copy">
              &copy; {new Date().getFullYear()} P.R.O.S.E. All rights reserved.
            </p>
          </div>

          <div className="v2-pub-footer__columns">
            {footerColumns.map((col) => (
              <div key={col.title} className="v2-pub-footer__col">
                <h4 className="v2-pub-footer__col-title">{col.title}</h4>
                <ul className="v2-pub-footer__col-links">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      {link.external ? (
                        <a href={link.href} className="v2-pub-footer__link" onClick={resetPublicScroll}>
                          {link.label}
                        </a>
                      ) : (
                        <Link to={link.href} className="v2-pub-footer__link" onClick={resetPublicScroll}>
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

      </div>
    </footer>
  );
}
