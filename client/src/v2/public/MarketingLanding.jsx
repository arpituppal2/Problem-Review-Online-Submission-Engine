import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import TagPill from '../components/TagPill.jsx';
import { CHANGELOG_ENTRIES } from '../../data/changelog.js';
import PublicHeader, { PublicFooter } from './PublicChrome.jsx';
import LandingDesk from './LandingDesk.jsx';
import './public-pages.css';

/**
 * Light, Linear-tier marketing landing page for PROSE.
 * The desk preview is a real end-to-end workflow, not a still image. "for"
 * stays put; only the audience noun rides the vertical carousel, so the line
 * keeps its lead-in while the subject changes.
 */
const HERO_NOUNS = [
  'competition teams',
  'Olympiad teams',
  'math circles',
  'curriculum teams',
];

const SURFACES = [
  { title: 'Write', view: 'write' },
  { title: 'Review', view: 'review' },
  { title: 'Compile', view: 'exams' },
];

const STAGE_TABS = [
  [1, 'Draft'],
  [2, 'Problem'],
  [3, 'Review'],
  [4, 'Exam'],
];

const AU_STATEMENT =
  'Two weights $a$ and $b$ satisfy $3a + 2b = 31$ and $a + 2b = 13$. Find $a^{2} + 3ab - b$.';

const PAPER_ROWS = [
  { slot: 'Q1', code: 'JL-0001', title: 'Digit squares', topic: 'Number Theory' },
  { slot: 'Q2', code: 'JL-0002', title: 'A square in three residues', topic: 'Number Theory' },
  { slot: 'Q3', code: 'AC-0001', title: 'Altitude and tangent', topic: 'Geometry' },
  { slot: 'Q4', code: 'AU-0014', title: 'Two weights', topic: 'Algebra' },
  { slot: 'Q5', code: 'EF-0001', title: 'Between a hexagon and its incircle', topic: 'Geometry' },
];

/* The real Inventory page writes its column template onto every header and
   row (Inventory.jsx owns the widths and lets the user resize them). The
   marketing specimen reuses those classes, so it has to supply the same
   template or every cell auto-places on its own row. */
const INVENTORY_PREVIEW_GRID = '88px 110px 80px minmax(200px, 1fr) 96px 126px';

/* One problem (AU-0014) at the four points a writer meets it: being drafted
   in Write, sitting in the Inventory, opened blind in Review, and placed on
   the exam. Each panel borrows the real desk surface classes rather than a
   drawn approximation. */
function StagePreview({ stage }) {
  if (stage === 1) {
    return (
      <div className="lp-stage">
        <div className="lp-stage__head">
          <span>Write Problem</span>
          <span className="lp-stage__chip">AU-0014 · Draft</span>
        </div>
        <div className="lp-app-compose__split">
          <div className="lp-app-compose__editor">
            <span className="lp-app-desk-label">Problem</span>
            <div className="lp-app-compose__code">
              <span className="lp-app-compose__ln">1</span>
              <pre>{`\\problem{AU-0014}
Two weights $a$ and $b$ satisfy
$3a + 2b = 31$ and $a + 2b = 13$.
Find $a^{2} + 3ab - b$.`}</pre>
            </div>
            <span className="lp-app-desk-label">Answer</span>
            <div className="lp-app-compose__input">133</div>
            <span className="lp-app-desk-label">Solution</span>
            <div className="lp-app-compose__code">
              <span className="lp-app-compose__ln">1</span>
              <pre>{`Subtracting gives $2a = 18$, so $a = 9$.
Then $b = 2$, and $a^2 + 3ab - b = 133$.`}</pre>
            </div>
          </div>
          <div className="lp-app-compose__preview">
            <span className="lp-app-desk-label">Preview</span>
            <div className="lp-app-compose__card">
              <KatexRenderer latex={AU_STATEMENT} block />
            </div>
            <div className="lp-app-compose__card lp-app-compose__card--row">
              <span>Answer</span>
              <b>133</b>
            </div>
            <div className="lp-app-compose__card">
              <KatexRenderer
                latex="Subtracting gives $2a=18$, so $a=9$ and $b=2$. Then $a^2+3ab-b=133$."
                block
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 2) {
    return (
      <div className="lp-stage">
        <div className="lp-stage__head">
          <span>Problem Inventory</span>
          <span className="lp-stage__chip">AU-0014 · In review</span>
        </div>
        <div className="v2-invx">
          <div className="v2-inv-main">
            <div className="v2-invx-list">
              <div
                className="v2-invx-header"
                role="row"
                style={{ gridTemplateColumns: INVENTORY_PREVIEW_GRID }}
              >
                {['Stage', 'Author', 'Code', 'Problem', 'Elo', 'Tags'].map((column) => (
                  <span className="v2-invx-col-btn" key={column}>
                    <span>{column}</span>
                  </span>
                ))}
              </div>
              <div
                className="v2-invx-row"
                role="row"
                style={{ gridTemplateColumns: INVENTORY_PREVIEW_GRID }}
              >
                <span className="v2-invx-stage-badge">
                  <span className="v2-invx-dot warn" aria-hidden="true" />
                  <span>In review</span>
                </span>
                <span className="v2-invx-author-text">Chloe Park</span>
                <span className="v2-invx-code">AU-0014</span>
                <span className="v2-invx-stmt">
                  <KatexRenderer latex={AU_STATEMENT} preview />
                </span>
                <span className="v2-invx-rating-cell">1,640</span>
                <span className="v2-invx-topic">
                  <TagPill tag="Algebra" className="v2-invx-topic-badge" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 3) {
    return (
      <div className="lp-stage">
        <div className="lp-stage__head">
          <span>Review Problems</span>
          <span className="lp-stage__chip">AU-0014 · Blind review</span>
        </div>
        <div className="lp-app-reviewdesk__bar">
          <span className="lp-app-code">AU-0014</span>
          <span className="lp-app-chip">Algebra</span>
          <span className="lp-app-reviewdesk__elo">ELO 1,640</span>
          <span className="lp-app-reviewdesk__timer">02:41</span>
        </div>
        <div className="lp-app-reviewdesk__split">
          <section className="lp-app-reviewdesk__problem">
            <span className="lp-app-desk-label">Item</span>
            <div className="lp-app-reviewdesk__stem">
              <KatexRenderer latex={AU_STATEMENT} block />
            </div>
          </section>
          <aside className="lp-app-reviewdesk__work">
            <span className="lp-app-desk-label">Your response</span>
            <div className="lp-app-compose__input">133</div>
            <span className="lp-app-desk-label">Your work</span>
            <div className="lp-app-reviewdesk__paper">
              <KatexRenderer latex="Subtracting gives $2a=18$, so $a=9$ and $b=2$." block />
            </div>
            <div className="lp-app-reviewdesk__scores">
              <div><span>Creativity</span><b>7</b></div>
              <div><span>Quality</span><b>8</b></div>
              <div><span>Difficulty</span><b>6</b></div>
            </div>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="lp-stage">
      <div className="lp-stage__head">
        <span>Exams</span>
        <span className="lp-stage__chip">Riverside Open 2026 · Ready</span>
      </div>
      <div className="lp-app-examdesk">
        <div className="lp-app-examdesk__main">
          <div className="lp-app-examdesk__head">
            <span>Paper slots</span>
            <b>10 / 10</b>
            <span className="lp-app-chip">Ready</span>
          </div>
          <div className="lp-app-examdesk__list">
            {PAPER_ROWS.map((row) => (
              <div
                className={`lp-app-examdesk__row${row.code === 'AU-0014' ? ' is-focus' : ''}`}
                key={row.code}
              >
                <span className="lp-app-examdesk__num">{row.slot}</span>
                <span className="lp-app-code">{row.code}</span>
                <b>{row.title}</b>
                <span>{row.topic}</span>
              </div>
            ))}
          </div>
        </div>
        <aside className="lp-app-examdesk__side">
          <span className="lp-app-desk-label">Compile</span>
          <div className="lp-app-examdesk__meta"><span>Target</span><b>Nov 12</b></div>
          <div className="lp-app-examdesk__meta"><span>Access</span><b>Workspace</b></div>
          <div className="lp-app-examdesk__meta"><span>Lead</span><b>Alice Chen</b></div>
          <span className="lp-app-examdesk__cta">Compile paper</span>
          <span className="lp-app-examdesk__foot">PDF · 10 problems · 4 topics</span>
        </aside>
      </div>
    </div>
  );
}

/* The phrase fades out, swaps, and fades back in on the same line box. It used
   to roll: a taller track slid through the line, and the outgoing phrase was
   painted outside the box (above the heading's first line) because a
   transformed text layer is not clipped reliably. One phrase at a time keeps
   every painted glyph inside the line. */
function RotatingNoun() {
  const [index, setIndex] = useState(0);
  const [fading, setFading] = useState(false);
  const active = index % HERO_NOUNS.length;

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setFading(true);
    }, 3200);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!fading) return undefined;
    const swap = setTimeout(() => {
      setIndex((value) => value + 1);
      setFading(false);
    }, 260);
    return () => clearTimeout(swap);
  }, [fading]);

  return (
    <>
      <span className="lp-hero__rotate-for" aria-hidden="true">
        for
      </span>
      <span
        className={`lp-hero__rotate${fading ? ' is-fading' : ''}`}
        aria-label={`for ${HERO_NOUNS[active]}`}
      >
        <span className="lp-hero__rotate-item" aria-hidden="true">
          {HERO_NOUNS[active]}
        </span>
      </span>
    </>
  );
}

export default function MarketingLanding({ variant = 'landing' }) {
  const demoMode = variant === 'demo';
  const [specimen, setSpecimen] = useState(1);
  const [surface, setSurface] = useState(0);
  const [surfacePaused, setSurfacePaused] = useState(false);
  const previewRef = useRef(null);

  const latestChangelog = CHANGELOG_ENTRIES[0] || {
    week: 'Current Week',
    highlights: [],
  };

  useEffect(() => {
    document.title = demoMode
      ? 'P.R.O.S.E. — Where academic teams get written'
      : 'P.R.O.S.E. — The operating system for academic competitions';
  }, [demoMode]);

  useEffect(() => {
    if (typeof window === 'undefined' || surfacePaused) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) setSurface((index) => (index + 1) % SURFACES.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [surfacePaused]);

  /* The hero is a still of a fixed 1200px desk. Scale that whole desk to the
     frame only when the frame is narrower than the desk; the desk keeps its
     real layout and, on a normal desktop, is shown at full size. The lower
     edge is cropped by the next section, like a poster, rather than shrunk to
     fit the fold. */
  useEffect(() => {
    const frame = previewRef.current;
    if (!frame) return undefined;

    let alive = true;
    const update = () => {
      if (!alive) return;
      const host = frame.parentElement;
      const hostWidth = host?.clientWidth || 0;
      if (window.innerWidth < 701 || !hostWidth) {
        frame.style.removeProperty('--lp-preview-scale');
        frame.style.removeProperty('width');
        frame.style.height = '';
        return;
      }

      const scale = Math.max(0.5, Math.min(1, hostWidth / 1200));
      frame.style.setProperty('--lp-preview-scale', scale.toFixed(4));
      frame.style.height = `${(800 * scale).toFixed(1)}px`;
      frame.style.removeProperty('width');
    };

    update();
    const frameId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(update) : null;
    document.fonts?.ready.then(update);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(frame);
    window.addEventListener('resize', update);
    return () => {
      alive = false;
      if (frameId != null) cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <div
      className={`v2-public v2-mkt v2-mkt--${variant}`}
      data-screen={demoMode ? 'demo' : 'landing'}
      data-theme="light"
    >
      <PublicHeader mode={demoMode ? 'demo' : 'landing'} />

      <main className="v2-mkt-main">
        {/* ── 1. HERO SECTION ────────────────────────────────────────── */}
        <section className="lp-hero" aria-labelledby="lp-hero-title">
          <h1 id="lp-hero-title">
            <span className="lp-hero__title-line">The operating system</span>
            <span className="lp-hero__title-line lp-hero__noun-line">
              <RotatingNoun />
            </span>
          </h1>

          <p className="lp-hero__subtitle">
            Write problems, review solutions, and compile exams in one desk.
          </p>

          {/* The real workspace, scaled as one still at narrower frames. */}
          <div className="lp-hero__app" ref={previewRef}>
            <LandingDesk />
          </div>
        </section>

        {/* ── 2. THREE SURFACES ──────────────────────────────────────── */}
        <section className="lp-bento-section" id="pipeline" aria-labelledby="lp-bento-title">
          <div className="lp-container-wide">
            <div className="lp-section-header">
              <h2 id="lp-bento-title">From draft to camera-ready.</h2>
            </div>

            <div
              className="lp-carousel"
              onMouseEnter={() => setSurfacePaused(true)}
              onMouseLeave={() => setSurfacePaused(false)}
            >
              <div className="lp-carousel__bar">
                <h3>{SURFACES[surface].title}</h3>
                <div className="lp-carousel__nav">
                  <button
                    type="button"
                    aria-label="Previous surface"
                    onClick={() =>
                      setSurface((index) => (index - 1 + SURFACES.length) % SURFACES.length)
                    }
                  >
                    <ArrowLeft size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next surface"
                    onClick={() => setSurface((index) => (index + 1) % SURFACES.length)}
                  >
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="lp-feature__shot" aria-hidden="true" inert={true}>
                <LandingDesk
                  key={SURFACES[surface].view}
                  initialView={SURFACES[surface].view}
                  fragment
                />
              </div>
              <div className="lp-carousel__dots">
                {SURFACES.map((item, index) => (
                  <button
                    key={item.title}
                    type="button"
                    className={index === surface ? 'on' : ''}
                    aria-label={`Show ${item.title}`}
                    aria-current={index === surface ? 'true' : undefined}
                    onClick={() => setSurface(index)}
                  />
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ── 3. WORKSPACE STAGE SPECIMEN ────────────────────────────── */}
        <section className="lp-specimen" aria-labelledby="lp-specimen-title">
          <div className="lp-container-wide">
            <header className="lp-specimen__head">
              <h2 id="lp-specimen-title">Every stage, in the desk.</h2>
            </header>

            <div className="lp-specimen__tabs" role="tablist" aria-label="Workspace stages">
              {STAGE_TABS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`lp-specimen-tab-${id}`}
                  aria-selected={specimen === id}
                  aria-controls="lp-specimen-panel"
                  className={specimen === id ? 'on' : ''}
                  onClick={() => setSpecimen(id)}
                >
                  <b>{id}. {label}</b>
                </button>
              ))}
            </div>

            <div
              className="lp-specimen__panel"
              id="lp-specimen-panel"
              role="tabpanel"
              aria-labelledby={`lp-specimen-tab-${specimen}`}
            >
              <StagePreview stage={specimen} />
            </div>
          </div>
        </section>

        {/* ── 4. VELOCITY PROOF (WEEKLY CHANGELOG TICKER) ───────────── */}
        <section className="lp-velocity" aria-labelledby="lp-velocity-title">
          <div className="lp-container-wide">
            <div className="lp-velocity-card">
              <div className="lp-velocity-head">
                <h2 id="lp-velocity-title">Shipped every single week.</h2>
                <p>
                  PROSE evolves in lockstep with academic teams and competition writers. Here is what released in our latest weekly sprint ({latestChangelog.week}):
                </p>
              </div>

              <div className="lp-velocity-list">
                {latestChangelog.highlights.slice(0, 3).map((item, idx) => (
                  <div key={idx} className="lp-velocity-item">
                    <div className="lp-velocity-item__top">
                      <strong className="lp-velocity-item__title">{item.title}</strong>
                    </div>
                    <p className="lp-velocity-item__desc">{item.description}</p>
                  </div>
                ))}
              </div>

              <div className="lp-velocity-footer">
                <Link to="/changelog" className="lp-link-arrow">
                  <span>Browse full release changelog</span>
                  <ArrowRight size={13} strokeWidth={2} />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── 5. OUTRO CALL TO ACTION ────────────────────────────────── */}
        <section className="lp-close" aria-labelledby="lp-close-title">
          <div className="lp-container-wide">
            <div className="lp-close__inner">
              <h2 id="lp-close-title">Where the next set gets built.</h2>
              <div className="lp-close__actions">
                <Link to="/create-organization" className="lp-btn lp-btn--primary lp-btn--lg">
                  <span>Create a workspace</span>
                  <ArrowRight size={15} strokeWidth={2} />
                </Link>
                <Link to="/demo" className="lp-btn lp-btn--secondary lp-btn--lg">
                  <span>Open demo</span>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
