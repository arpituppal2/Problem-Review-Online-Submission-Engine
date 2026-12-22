import React, { useEffect, useState, useMemo } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Check,
  ChevronRight,
  Compass,
  Copy,
  FileText,
  HelpCircle,
  Lock,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import api from '../../utils/api.js';
import { getApiErrorMessage } from '../../lib/apiError.js';
import { CHANGELOG_ENTRIES, CHANGELOG_TAGS } from '../../data/changelog.js';
import PublicHeader, { PublicFooter } from './PublicChrome.jsx';
import './public-pages.css';

export const DOC_GROUPS = [
  {
    group: 'Getting Started',
    items: [
      { id: 'about', to: '/about', label: 'About P.R.O.S.E.', icon: Compass },
      { id: 'help', to: '/help', label: 'Help & Documentation', icon: BookOpen },
      { id: 'security', to: '/security', label: 'Security & RLS', icon: ShieldCheck },
    ],
  },
  {
    group: 'Contest Operations',
    items: [
      { id: 'changelog', to: '/changelog', label: 'Changelog', icon: Terminal },
      { id: 'contact', to: '/contact', label: 'Advisory & Support', icon: MessageSquare },
    ],
  },
  {
    group: 'Legal & Policy',
    items: [
      { id: 'privacy', to: '/privacy', label: 'Privacy Policy', icon: Lock },
      { id: 'terms', to: '/terms', label: 'Terms of Service', icon: FileText },
    ],
  },
];

export const DOC_LINKS = [
  ['about', '/about', 'About'],
  ['security', '/security', 'Security'],
  ['help', '/help', 'Help'],
  ['changelog', '/changelog', 'Changelog'],
  ['privacy', '/privacy', 'Privacy'],
  ['terms', '/terms', 'Terms'],
  ['contact', '/contact', 'Contact'],
];

const titles = {
  about: 'About',
  security: 'Security',
  help: 'Help & Documentation',
  changelog: 'Changelog',
  privacy: 'Privacy Policy',
  terms: 'Terms of Service',
  contact: 'Contact & Advisory Desk',
};

function ContactForm() {
  const [searchParams] = useSearchParams();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    organization: '',
    audience: 'Program Director',
    topic: searchParams.get('topic') === 'grant' ? 'Grant Application' : 'General',
    question: '',
  });
  const [errors, setErrors] = useState({});
  const [result, setResult] = useState({ type: '', text: '' });
  const [busy, setBusy] = useState(false);

  const update = (field) => (event) => {
    setForm((previous) => ({ ...previous, [field]: event.target.value }));
    setErrors((previous) => ({ ...previous, [field]: '' }));
    setResult({ type: '', text: '' });
  };

  const submit = async (event) => {
    event.preventDefault();
    const next = {};
    if (!form.fullName.trim()) next.fullName = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = 'Enter a valid email.';
    if (!form.question.trim()) next.question = 'Tell us what you need.';
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy(true);
    setResult({ type: '', text: '' });
    try {
      await api.post('/public/support/tickets', {
        ...form,
        question: `[Topic: ${form.topic}] [Org: ${form.organization || 'N/A'}] [Role: ${form.audience}]\n\n${form.question}`,
        currentPath: '/contact',
      });
      setForm((previous) => ({ ...previous, question: '' }));
      setResult({ type: 'success', text: 'Inquiry received. It is now in the platform advisory queue for review.' });
    } catch (error) {
      setResult({ type: 'error', text: getApiErrorMessage(error, 'Could not send the message. Try again.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="v2-contact-form" onSubmit={submit} noValidate>
      <div className="v2-contact-row">
        <label>
          <span>Full name</span>
          <input aria-label="Full name" value={form.fullName} onChange={update('fullName')} aria-invalid={Boolean(errors.fullName)} />
          {errors.fullName ? <em>{errors.fullName}</em> : null}
        </label>
        <label>
          <span>Email</span>
          <input aria-label="Email" type="email" value={form.email} onChange={update('email')} aria-invalid={Boolean(errors.email)} />
          {errors.email ? <em>{errors.email}</em> : null}
        </label>
      </div>
      <label>
        <span>Team / Institution name</span>
        <input aria-label="Team or institution name" value={form.organization} onChange={update('organization')} />
      </label>
      <div className="v2-contact-row">
        <label>
          <span>Role</span>
          <select aria-label="Role" value={form.audience} onChange={update('audience')}>
            <option>Program Director</option>
            <option>Head Problem Writer</option>
            <option>Coach</option>
            <option>Student Club Organizer</option>
          </select>
        </label>
        <label>
          <span>Inquiry type</span>
          <select aria-label="Inquiry type" value={form.topic} onChange={update('topic')}>
            <option>Grant Application</option>
            <option>Tournament Setup</option>
            <option>Bug Report</option>
            <option>Feature Request</option>
            <option>General</option>
          </select>
        </label>
      </div>
      <label>
        <span>Details</span>
        <textarea aria-label="Details" rows={5} value={form.question} onChange={update('question')} aria-invalid={Boolean(errors.question)} />
        {errors.question ? <em>{errors.question}</em> : null}
      </label>
      {result.text ? (
        <p className={`v2-contact-result is-${result.type}`} role="status">
          {result.text}
        </p>
      ) : null}
      <button type="submit" className="v2-contact-submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send message'}
      </button>
    </form>
  );
}

function ChangelogBody() {
  const [activeTag, setActiveTag] = useState('all');

  const visibleWeeks = useMemo(() => {
    return CHANGELOG_ENTRIES.map((entry) => {
      const filteredHighlights = activeTag === 'all'
        ? entry.highlights
        : entry.highlights.filter((item) => item.type === activeTag);
      return {
        ...entry,
        filteredHighlights,
      };
    }).filter((entry) => entry.filteredHighlights.length > 0);
  }, [activeTag]);

  return (
    <div className="v2-changelog-feed">
      <div className="v2-changelog-tags" role="toolbar" aria-label="Filter changelog by category">
        {CHANGELOG_TAGS.map((tag) => (
          <button
            key={tag.id}
            type="button"
            className={`v2-changelog-tag-btn${activeTag === tag.id ? ' is-active' : ''}`}
            onClick={() => setActiveTag(tag.id)}
          >
            {tag.label}
          </button>
        ))}
      </div>

      {visibleWeeks.length === 0 ? (
        <div className="v2-docs-empty-state">
          <p>No updates matching the selected category.</p>
          <button type="button" className="v2-docs-reset-btn" onClick={() => setActiveTag('all')}>
            Show all updates
          </button>
        </div>
      ) : (
        visibleWeeks.map((entry) => (
          <article key={entry.date || entry.week} className="v2-changelog-week">
            <header className="v2-changelog-week-header">
              <div className="v2-changelog-week-title-row">
                <h2 className="v2-changelog-week-title">{entry.week}</h2>
                {entry.isLatest && (
                  <span className="v2-changelog-latest-badge">Latest Release</span>
                )}
              </div>
              {entry.summary && (
                <p className="v2-changelog-summary">{entry.summary}</p>
              )}
            </header>
            <ul className="v2-changelog-items">
              {entry.filteredHighlights.map((item, idx) => (
                <li key={item.title || idx} className="v2-changelog-item">
                  <div className="v2-changelog-item-header">
                    <span className={`v2-changelog-badge v2-changelog-badge--${item.type || 'improvement'}`}>
                      {item.badge || 'Improvement'}
                    </span>
                    <h3 className="v2-changelog-item-title">{item.title}</h3>
                  </div>
                  <p className="v2-changelog-item-desc">{item.description}</p>
                </li>
              ))}
            </ul>
          </article>
        ))
      )}
    </div>
  );
}

const bodies = {
  about: (
    <div className="v2-docs-content">
      <p className="v2-docs-intro">
        <strong>P.R.O.S.E.</strong> (Problem Review &amp; Online Submission Engine) is a private,
        collaborative operating desk architected for collegiate math tournament directors,
        high-school competition organizers, and university mathematics departments.
      </p>

      <section className="v2-docs-section" id="problem">
        <h2>The Problem with Math Contest Coordination</h2>
        <p>
          For decades, mathematics competition teams have been forced to organize authoring
          and vetting across an uncoordinated tangle of shared Google Docs, Overleaf projects,
          unsorted Discord channels, and fragile spreadsheets.
        </p>
        <div className="v2-docs-grid v2-docs-grid--2col">
          <div className="v2-docs-card">
            <h3>Accidental Solution Leakage</h3>
            <p>
              Shared documents expose answers and solutions prematurely to student test-solvers,
              ruining blind review validity and compromising contest integrity.
            </p>
          </div>
          <div className="v2-docs-card">
            <h3>LaTeX Formatting Chaos</h3>
            <p>
              Incompatible preamble macros, conflicting packages, and broken TikZ environments
              require days of frantic manual typesetting cleanup hours before print deadlines.
            </p>
          </div>
          <div className="v2-docs-card">
            <h3>Uncalibrated Difficulty Spikes</h3>
            <p>
              Without systematic peer calibration, exams suffer from clustered topics, duplicate
              theorems, and abrupt difficulty cliffs between rounds.
            </p>
          </div>
          <div className="v2-docs-card">
            <h3>Lost Feedback &amp; Errata</h3>
            <p>
              Critical suggestions, alternate solutions, and counterexamples get buried in Discord
              chat history without accountability or tracking.
            </p>
          </div>
        </div>
      </section>

      <section className="v2-docs-section" id="pillars">
        <h2>Core Architectural Pillars</h2>
        <div className="v2-docs-pillar">
          <h3>1. Cryptographic Zero-Leakage Confidentiality</h3>
          <p>
            Problem statements, solutions, answers, and author notes are field-encrypted at rest
            using AES-256-GCM when field encryption is enabled. Workspace scoping and PostgreSQL
            Row-Level Security (RLS) policies provide layered guards against cross-workspace access.
            Outgoing Discord notifications are built from event metadata and never include
            mathematical problem statements or solutions.
          </p>
        </div>
        <div className="v2-docs-pillar">
          <h3>2. Server-Enforced Blind Peer Review</h3>
          <p>
            Reviewers must solve each assigned problem and submit their independent work before
            the server reveals the author&apos;s official solution or existing peer feedback.
            True double-blind peer review eliminates author bias and catches obscure solver roadblocks.
          </p>
        </div>
        <div className="v2-docs-pillar">
          <h3>3. Embedded Tectonic Compilation Engine</h3>
          <p>
            P.R.O.S.E. compiles camera-ready contest packets directly through an embedded Tectonic
            compilation worker pool. Generate student competition booklets, proctor timing sheets,
            and comprehensive solutions manuals with zero local TeX distribution hassles.
          </p>
        </div>
        <div className="v2-docs-pillar">
          <h3>4. ELO Difficulty Calibration Engine</h3>
          <p>
            A continuous probabilistic rating engine models problem difficulty alongside author and
            reviewer calibration. Every review, solve attempt, and test-solve run refines the
            problem&apos;s predicted difficulty on an objective mathematical scale.
          </p>
        </div>
      </section>

      <section className="v2-docs-section" id="workflows">
        <h2>Built With Tournament Writers</h2>
        <p>
          P.R.O.S.E. is developed alongside the writers, reviewers, and directors who produce
          competition rounds every season. The workflow mirrors what a real problem committee
          does: draft, blind-solve, revise, assemble, compile, and archive. Workspaces are
          private by default, so no organization&apos;s materials are ever listed or shared
          without an explicit invitation.
        </p>
      </section>
    </div>
  ),
  security: (
    <div className="v2-docs-content">
      <p className="v2-docs-intro">
        P.R.O.S.E. was architected with a <strong>Zero-Leakage Guarantee</strong>. Mathematical
        competition problems represent hundreds of hours of creative intellectual property;
        premature exposure compromises competitive integrity.
      </p>

      <section className="v2-docs-section v2-sec" id="rls">
        <span className="v2-sec__num" aria-hidden="true">01</span>
        <div className="v2-sec__body">
          <h2>Multi-Tenant PostgreSQL RLS</h2>
          <p>
            Application queries are scoped to the authenticated workspace and its approved membership.
            PostgreSQL Row-Level Security (RLS) policies are defined for workspace tables and enabled
            during database setup, adding a database-engine guard against cross-workspace access.
          </p>
        </div>
      </section>

      <section className="v2-docs-section v2-sec" id="encryption">
        <span className="v2-sec__num" aria-hidden="true">02</span>
        <div className="v2-sec__body">
          <h2>AES-256-GCM Field Encryption &amp; Blind Serializers</h2>
          <p>
            Problem statements, official solutions, answer keys, author notes, and internal comments are
            encrypted with AES-256-GCM before writing to persistence when field encryption is enabled.
            Database backups, disk snapshots, and database-administrator views then contain ciphertext.
            Blind-review endpoints also strip solutions and peer remarks from review API responses until
            an independent attempt is submitted.
          </p>
        </div>
      </section>

      <section className="v2-docs-section v2-sec" id="sandbox">
        <span className="v2-sec__num" aria-hidden="true">03</span>
        <div className="v2-sec__body">
          <h2>Self-Hosted Tectonic Sandbox &amp; Forensic Watermarking</h2>
          <p>
            All LaTeX and Tectonic compilations execute in ephemeral sandboxes with shell escape
            (<code>\write18</code>) disabled, network access blocked, a hard per-document time limit, and a
            two-process concurrency ceiling. Every compiled packet carries a per-recipient identifier so a
            leaked proof can be traced to the copy it came from.
          </p>
        </div>
      </section>

      <section className="v2-docs-section v2-sec" id="auth">
        <span className="v2-sec__num" aria-hidden="true">04</span>
        <div className="v2-sec__body">
          <h2>In-Memory JWTs &amp; WebAuthn Passkeys</h2>
          <ul className="v2-docs-bullet-list">
            <li><strong>FIDO2 / WebAuthn passkeys:</strong> hardware keys, Touch ID, and Face ID, resolved automatically after the team code and email.</li>
            <li><strong>Short-lived sessions:</strong> the access token is held in this browser’s local storage only for a 15-minute idle window and is cleared on sign-out.</li>
            <li><strong>Instant revocation:</strong> a password change or security reset terminates every active session.</li>
          </ul>
        </div>
      </section>

      <div className="v2-sec-grid" aria-label="Additional controls">
        {[
          ['Blind review isolation', 'Solutions are removed server-side until an attempt is submitted.'],
          ['Metadata-only alerts', 'Workspace alerts use IDs, tags, author handles and timestamps; statements and solutions are not included.'],
          ['Peppered passwords', 'Argon2/bcrypt with a server-side secret.'],
          ['Deletion safeguard', '14-day recovery window, then cryptographic erasure.'],
          ['Audit trail', 'Every status change is attributed and timestamped.'],
          ['Export portability', 'Full workspace export on demand, in open formats.'],
        ].map(([title, body]) => (
          <div key={title} className="v2-sec-card">
            <b>{title}</b>
            <p>{body}</p>
          </div>
        ))}
      </div>

      <section className="v2-docs-section">
        <h2>Blind Review Network Isolation</h2>
        <p>
          Unlike client-side &quot;hidden&quot; elements, P.R.O.S.E. strips official solutions and peer remarks
          from review API responses until the reviewer has submitted an independent attempt.
          Authors and roles with explicit solution access can still receive solution content from
          endpoints intended for them.
        </p>
      </section>

      <section className="v2-docs-section">
        <h2>Zero-Leakage Webhooks &amp; Integrations</h2>
        <p>
          External integrations (such as Discord) send selected metadata for configured events:
          problem ID codes, mathematical subject tags, author handles, and event timestamps.
          Problem statements, formulas, and solutions are not included in external webhook payloads.
        </p>
      </section>

      <section className="v2-docs-section">
        <h2>14-Day Account Deletion Safeguard</h2>
        <p>
          Account deletion requests initiate an immediate session termination followed by a strict
          14-day recovery window. If uncancelled, all associated personal credentials and encrypted
          drafts are permanently cryptographically zeroed.
        </p>
      </section>
    </div>
  ),
  help: (
    <div className="v2-docs-content">
      <p className="v2-docs-intro">
        P.R.O.S.E. is organized around the way a problem committee actually works. Every surface
        below maps to one stage of that pipeline, and nothing on a page is decorative: every filter,
        toggle, and modal writes to the workspace. This guide documents each surface in the order a
        set is produced.
      </p>

      <div className="v2-docs-callout">
        <strong>Reach anything from the keyboard.</strong> <kbd>⌘K</kbd> (or <kbd>Ctrl+K</kbd>) opens
        Omni-Search from any screen. <kbd>⌘B</kbd> collapses the sidebar, and{' '}
        <kbd>Esc</kbd> closes the topmost dialog.
      </div>

      <section className="v2-docs-section" id="overview">
        <h2>1. Overview &amp; Velocity HUD — <code>/home</code></h2>
        <p>
          The Overview is the desk&apos;s control panel. The greeting names you and the primary
          <strong> + Write Problem</strong> action appears in the header on every visit.
        </p>
        <ul className="v2-docs-bullet-list">
          <li><strong>Quick actions:</strong> four cards open Review Problems (with the awaiting count), Write Problem, the Testsolve desk, and Exam Assembly.</li>
          <li><strong>Velocity HUD:</strong> four tiles report <em>Ready for exam</em>, <em>Review queue</em>, <em>Needs fixes</em>, and <em>Exams assembling</em>. Counts come from the live workspace, not a cache.</li>
          <li><strong>Customize Desk:</strong> toggles visibility, reorders, and resizes widgets — Review for others, Needs review (with reviewer comment excerpts and one-click <em>Open problem</em> / <em>Resolve fix</em>), Recent activity, Drafts, Discussions, and Leaderboard summary. Layout is stored per member.</li>
          <li><strong>Needs review widget:</strong> shows the newest reviewer comment for each blocked problem so you can resolve a fix without opening the queue.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="authoring">
        <h2>2. Problem Authoring, LaTeX Macros &amp; TikZ Studio — <code>/write</code></h2>
        <p>
          The composer is a two-column LaTeX workspace: source on the left, live KaTeX and TikZ
          preview on the right. Short captures belong in <strong>Drafts</strong>; this
          surface is for a complete problem, its solution and its answer key.
        </p>
        <ul className="v2-docs-bullet-list">
          <li><strong>Statement &amp; solution editors:</strong> CodeMirror 6 with LaTeX highlighting. Typing <code>\</code> opens a completion popover — <kbd>Tab</kbd> or <kbd>Enter</kbd> accepts. It covers <code>\frac</code>, <code>\binom</code>, <code>\sqrt</code>, <code>\sum</code>, <code>\prod</code>, <code>\int</code>, <code>\equiv \pmod</code>, <code>\triangle</code>, <code>\angle</code>, <code>\overline</code>, <code>\overrightarrow</code>, <code>\begin&#123;align*&#125;</code>, <code>\begin&#123;cases&#125;</code>, and <code>\includegraphics</code>.</li>
          <li><strong>Insert menu (+):</strong> attaches images, opens the <em>TikZ Diagram</em> studio with a live server render, and inserts display math.</li>
          <li><strong>Convention linter:</strong> a non-blocking bar flags a hyphen used as a minus in negative answers, an unescaped <code>%</code>, bare <code>sin</code>/<code>cos</code>/<code>log</code>, and straight quotes. <em>Format &amp; clean LaTeX</em> fixes them in one pass.</li>
          <li><strong>Expected response:</strong> the answer key used later by the proctor packet and by the review equivalence check.</li>
          <li><strong>Difficulty calibration:</strong> slider from 1 to 10 with hover anchors naming the competition level at each step.</li>
          <li><strong>Duplicate warning:</strong> as you type, the statement is compared against the workspace vault and surfaces &quot;Similar to AU-0012 (88% match)&quot; in the Notes panel.</li>
          <li><strong>Multiple solutions:</strong> attach labelled official solutions (for example <em>Solution 1: Synthetic</em>, <em>Solution 2: Algebraic</em>); the solutions booklet prints all of them in order.</li>
          <li><strong>Notes:</strong> sourcing, known duplicates, and instructions for reviewers.</li>
          <li><strong>Bottom bar:</strong> <em>Add to Drafts</em> and <em>Submit for review</em>.</li>
        </ul>
        <h3>Supported environments</h3>
        <ul className="v2-docs-bullet-list">
          <li><code>align*</code> — multi-line aligned derivations.</li>
          <li><code>cases</code> — piecewise definitions.</li>
          <li><code>matrix</code>, <code>pmatrix</code>, <code>bmatrix</code> — matrices and determinants.</li>
          <li><code>enumerate</code>, <code>itemize</code> — nested question parts.</li>
          <li><code>tikzpicture</code> — vector geometry and combinatorics figures.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="review">
        <h2>3. Blind Peer Review &amp; the 3-Axis Rubric — <code>/review</code></h2>
        <p>
          Review is deliberately two-phase, and the split is enforced by the server serializer, not
          by hidden markup. Inspecting the network response before you submit returns no solution,
          no answer key, and no author notes.
        </p>
        <h3>Phase 1 — blind solve</h3>
        <ul className="v2-docs-bullet-list">
          <li>The statement, topic, and a timer are shown. The queue never shows hints, reward penalties, or rating math.</li>
          <li><strong>Your response</strong> records the answer; <strong>Your work</strong> is a LaTeX editor with image upload for handwritten pages.</li>
          <li>Queue filters are human-facing: include/exclude topics, a difficulty range (or tier names Novice / Competitor / Expert / Olympiad), and ordering by <em>Recommended for you</em>, <em>Oldest waiting</em>, <em>Priority / Needs re-check</em>, or difficulty ascending/descending.</li>
        </ul>
        <h3>Phase 2 — reveal and evaluate</h3>
        <ul>
          <li>Submitting an attempt — or choosing <em>Give up &amp; reveal solution</em> — reveals author notes, the official solution, and the expected answer.</li>
          <li><strong>Testsolve outcome:</strong> Solved — Exact, Close / Math Equivalent, Solved Partially, or Incorrect / Incomplete. A normalized equivalence check preselects the exact match when it can.</li>
          <li><strong>Action items:</strong> flag anything that needs work as <em>Requires Fix (To do)</em>, or endorse the problem as <em>Ready</em>.</li>
          <li><strong>3-axis rubric, each 1–10:</strong> Creativity &amp; Originality, Perceived Difficulty, and Quality &amp; Polish. These three scores are what move the problem&apos;s calibrated difficulty and readiness.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="inventory">
        <h2>4. Problem Inventory, Semantic Search &amp; CSV Import — <code>/inventory</code></h2>
        <p>
          Inventory is a dense, scannable table of the entire vault. Stage tabs (All, Active, Needs
          review, Ready, Published) carry live counts, and the <em>Growth graph</em> toggle expands a
          stacked area chart of pipeline velocity.
        </p>
        <ul className="v2-docs-bullet-list">
          <li><strong>Filters:</strong> instant search, sort (Newest, Oldest, difficulty high→low or low→high), stage, multi-select tags including workspace custom tags, and difficulty.</li>
          <li><strong>Group by stage</strong> renders collapsible stage headers with counts; <strong>Archive</strong> reveals archived rows.</li>
          <li><strong>Rows</strong> carry the ID, a single-line KaTeX statement preview, topic, difficulty, date, and a quick archive control. Clicking a row opens the inspection view with Transfer, Archive, version history, <em>Open editor</em>, and collapsible Expected Answer / Expected Solution / Author Notes (blind-review rules apply).</li>
          <li><strong>CSV import:</strong> drag a file onto the Import modal. Headers are matched automatically for <code>statement</code>, <code>topics</code>, <code>difficulty</code>, <code>answer</code>, <code>solution</code>, <code>notes</code>, and <code>evalType</code>. A <code>.csv</code> template is downloadable from the same dialog.</li>
          <li><strong>Export:</strong> the current filter selection can be written out as CSV or as standalone <code>.tex</code> files.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="drafts">
        <h2>5. Drafts &amp; Problem Drafts — <code>/drafts</code></h2>
        <p>
          Drafts holds two kinds of work. <em>New draft</em> creates a private scratchpad note:
          plain LaTeX with personal tags and a rendered preview, and no route into the problem bank.
          A problem draft is written in Write, keeps Problem, Solution, Answer, notes, difficulty
          and tags together, and moves to review from there.
        </p>
        <ul className="v2-docs-bullet-list">
          <li>Scratchpad notes never become problems on their own; start a problem draft in Write when an idea is ready to structure and submit.</li>
          <li>Tags are personal to you and stay on the draft. Files sync to the workspace, so a draft started on one machine continues on another.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="assembly">
        <h2>6. Exam Assembly &amp; Packet Compilation — <code>/exams/:id</code></h2>
        <p>
          An exam has three synced modes: <strong>Slots</strong>, <strong>LaTeX Studio</strong>, and{' '}
          <strong>Print preview</strong>. The header also carries <em>Document settings</em>,{' '}
          <em>Re-check</em>, <em>Test-solve</em>, <em>Unpublish</em>, and the primary publish or
          download action.
        </p>
        <ul className="v2-docs-bullet-list">
          <li><strong>Slots:</strong> the left pane is a filterable problem bank (search by ID or text, topic, stage, difficulty) with a conflict badge on any problem already used in another round. Drag a problem into a numbered slot, or use <code>+</code> to assign. Reorder with drag or the arrow controls; the answer key and removal controls live on each slot.</li>
          <li><strong>Exam balance strip:</strong> live topic counts, a difficulty progression sparkline, and author distribution across the slotted problems.</li>
          <li><strong>LaTeX Studio:</strong> CodeMirror 6 source, bidirectionally synced with the slots list. Typing <code>\problem</code> opens a picker listing workspace problems with ID, topic, difficulty, and a KaTeX preview; <kbd>Tab</kbd> or <kbd>Enter</kbd> inserts <code>\problem&#123;I-0001&#125;</code>.</li>
          <li><strong>Assets &amp; logo:</strong> upload a tournament logo and diagram figures into the exam bundle, then insert <code>\includegraphics</code> from the toolbar.</li>
          <li><strong>Errors:</strong> compile diagnostics are line-mapped to the source editor and shown in a structured console beside the PDF preview.</li>
          <li><strong>Document settings:</strong> title, team/event, round, label, time limit, document kind (Exam, Power Round, Packet), multi-section manager, layout (Classic/Compact), header note, logo and placement, cover note, font size and body font, item numbering and weight, section titles, and page metadata.</li>
          <li><strong>Four exports:</strong> student booklet PDF, proctor answer key and grading summary PDF, full solutions booklet PDF, and a standalone <code>.zip</code> LaTeX source archive that opens in Overleaf.</li>
          <li><strong>Compilation behaviour:</strong> a source is only compiled on an explicit <em>Recompile</em> or <kbd>⌘Enter</kbd>. Identical sources return a cached PDF immediately, and every run is bounded by a hard timeout so a bad document cannot stall the desk.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="testsolve">
        <h2>7. Timed Test-Solve Operations — <code>/exams/:id/testsolve</code></h2>
        <ul className="v2-docs-bullet-list">
          <li>Solve the whole exam under a running clock with per-problem time recorded automatically.</li>
          <li>Scratch work autosaves continuously and survives a reload or a dropped connection.</li>
          <li>Flag an issue per slot — Ambiguous, Too easy, Too hard, Typo, or Known problem — and clear the flag with one click.</li>
          <li><strong>Test-solve results</strong> aggregates median solve time, accuracy, and flags per slot for directors.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="archive">
        <h2>8. Archive &amp; Hall of Fame — <code>/archive</code></h2>
        <ul className="v2-docs-bullet-list">
          <li>Two tabs, <strong>Published</strong> and <strong>Archived</strong>, with search, topic filter, difficulty filter, and a newest/oldest sort.</li>
          <li>Published exams appear as a card grid with an <em>Open exam</em> link and a PDF download.</li>
          <li>Published problems list ID, author, placement, a KaTeX preview, and the publication date. Any row opens the full problem inspection view.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="leaderboard">
        <h2>9. Contributor Leaderboard &amp; Points Policy — <code>/leaderboard</code></h2>
        <p>
          The leaderboard ranks contributors by the workspace&apos;s configured point weights, shown
          as a legend above the table.
        </p>
        <ul className="v2-docs-bullet-list">
          <li>Default weights: Published +8, Endorsed +5, Resolved +3, Idea +2, Needs review +2, Review given +0.5.</li>
          <li>Columns: rank, contributor (avatar, name, author initials), Published, Endorsed, Idea, Needs review, Resolved, Reviews, and Points.</li>
          <li>The season selector switches between the current season and all time; every numeric column sorts.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="discussions">
        <h2>10. Discussions, Direct Messages &amp; Live Chat — <code>/discussions</code></h2>
        <ul className="v2-docs-bullet-list">
          <li><strong>Threads tab:</strong> the default full-width feed has <em>Active</em> and <em>Archived</em> tabs plus search and tag filters. Each row shows the full thread title, the linked problem&apos;s canonical <code>displayId</code> chip, tags, author, reply count, and relative last activity.</li>
          <li><strong>Auto-archive:</strong> inactive threads archive after 7 days by default; workspace managers can choose 3, 7, or 14 days in Settings → Integrations. A new reply reopens an archived thread and returns it to Active.</li>
          <li><strong>Thread detail:</strong> the Opening Post card holds the title, tags, linked problem preview, body, reactions, and LaTeX. Replies nest up to two levels with a vertical guide line, and the clean composer reads <em>Write a reply...</em> with <code>@</code> teammate and problem-code autocomplete.</li>
          <li><strong>Direct Messages tab:</strong> a dedicated two-pane view with the conversation list on the left and the chat stream on the right, for 1:1 and group conversations with unread badges.</li>
          <li><strong>Discord webhook:</strong> the workspace webhook posts high-signal embeds for new threads (title, author, tags, linked problem, short preview, PROSE link) and reopened archived threads only; routine replies stay in PROSE.</li>
          <li><strong>Live chat</strong> lives in the bottom-left of the sidebar and streams in real time; messages render LaTeX.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="admin">
        <h2>11. Workspace Administration, RBAC &amp; Security — <code>/settings</code></h2>
        <p>
          Settings replaces the navigation rail with a dedicated settings rail headed{' '}
          <strong>‹ Back to workspace</strong>. Sections are grouped in a searchable rail for
          one-click reach.
        </p>
        <ul className="v2-docs-bullet-list">
          <li><strong>Account:</strong> Appearance, Profile, Inbox, Notifications, Security &amp; access.</li>
          <li><strong>Security &amp; access:</strong> Sessions names the browser and time zone behind the current session, with one account-wide sign-out. Passkeys can be enrolled, listed and removed here; the server stores only public keys.</li>
          <li><strong>Workspace:</strong> General &amp; Branding (including the masked Team Code), Members &amp; Join Requests, Teams, Permissions, Workspace security, Integrations, Tags &amp; Topics, Item IDs, Review Rules, Discord &amp; Webhooks.</li>
          <li><strong>Members:</strong> a searchable directory with role filters, inline role changes, pending applications with approve/decline, removal, CSV export and account-based invitations.</li>
          <li><strong>Teams:</strong> workspace subteams with editable name, description and color; each team opens its own General and Members panels, with per-team roles backed by the same workspace roster.</li>
          <li><strong>Permissions:</strong> the real workspace role policy, grouped by Content, Members and Workspace. Protected manager-only actions stay locked, and changes apply to everyone holding that role.</li>
          <li><strong>Workspace security:</strong> reveal or copy the team join code and link, manage approved email domains, and review the authentication method and integrations shortcut.</li>
          <li><strong>System:</strong> Plan &amp; Billing, Export &amp; Portability, Deletion, Get Help.</li>
          <li><strong>Team code:</strong> never shown in the main shell. It is masked in Settings → General until a Director presses <em>Reveal</em>.</li>
          <li><strong>Appearance:</strong> Light, Dark, and Auto switch with a short cross-fade rather than a flash. Each appearance can be tuned with Accent, Background and Contrast (15–100, default 30); text and borders adapt automatically, an unreadable accent is corrected, and Reset restores that appearance's defaults. Code appearance is separate: choose a code theme, size and weight for every LaTeX, TikZ and exam source editor, previewed in a live read-only editor.</li>
          <li><strong>Roles:</strong> membership is approved per member. Directors control roles and permissions, rotate the team code, define review rules, and configure webhook delivery.</li>
          <li><strong>Discord notifications</strong> for problem events use metadata only — problem ID, topic, author handle, timestamp — and never include official problem statements or solutions. Discussion-thread alerts may include the thread title and a short excerpt.</li>
          <li><strong>Portability:</strong> the whole vault or any filtered subset exports as CSV or <code>.tex</code> at any time.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="shortcuts">
        <h2>Keyboard reference</h2>
        <div className="v2-docs-table-wrap">
          <table className="v2-docs-table">
            <thead>
              <tr><th>Shortcut</th><th>Action</th></tr>
            </thead>
            <tbody>
              <tr><td><kbd>⌘K</kbd></td><td>Open Omni-Search</td></tr>
              <tr><td><kbd>⌘B</kbd></td><td>Collapse or expand the sidebar</td></tr>
              <tr><td><kbd>⌘Enter</kbd></td><td>Save draft / recompile the exam source</td></tr>
              <tr><td><kbd>Tab</kbd> / <kbd>Enter</kbd></td><td>Accept a LaTeX completion</td></tr>
              <tr><td><kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd></td><td>Move through and open a search result</td></tr>
              <tr><td><kbd>Esc</kbd></td><td>Close the topmost dialog</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  ),
  privacy: (
    <div className="v2-docs-content">
      <p className="v2-docs-intro">
        P.R.O.S.E. operates under a strict privacy standard designed for academic competitions,
        university departments, and student organizations.
      </p>

      <section className="v2-docs-section" id="ownership">
        <h2>Complete Ownership of Intellectual Property</h2>
        <p>
          Your organization retains 100% ownership, copyright, and publishing rights over all
          mathematical problems, diagrams, solutions, and exam packets created in your workspace.
          P.R.O.S.E. claims zero license, title, or claim over your competition material.
        </p>
      </section>

      <section className="v2-docs-section" id="ferpa">
        <h2>FERPA Compliance &amp; Student Solver Protection</h2>
        <p>
          We recognize that many test-solvers and problem writers are minors and university students.
          We do not collect unnecessary personal identifiable information, and we never sell, rent,
          license, or broker user data to third parties or data brokers.
        </p>
      </section>

      <section className="v2-docs-section" id="training">
        <h2>Zero Model Training Guarantee</h2>
        <p>
          Workspace content—including unreleased problem drafts, official solutions, review comments,
          and test-solver submissions—is <strong>never</strong> used to train, evaluate, or fine-tune
          public or commercial artificial intelligence models.
        </p>
      </section>

      <section className="v2-docs-section" id="portability">
        <h2>Data Portability &amp; Self-Service Export</h2>
        <p>
          You can export your workspace problem vault and exam archives at any time in standard LaTeX
          or structured JSON format. You are never locked into the platform.
        </p>
      </section>
    </div>
  ),
  terms: (
    <div className="v2-docs-content">
      <p className="v2-docs-intro">
        By accessing or using P.R.O.S.E., you agree to these Terms of Service. Please review them
        carefully before managing competition problem banks.
      </p>

      <section className="v2-docs-section" id="acceptable-use">
        <h2>1. Acceptable Use &amp; Academic Integrity</h2>
        <p>
          P.R.O.S.E. is designed exclusively for legitimate mathematics competitions, olympiad
          training clubs, and academic departments. You agree not to:
        </p>
        <ul className="v2-docs-bullet-list">
          <li>Disclose unreleased competition problems or answers to unauthorized individuals.</li>
          <li>Attempt to bypass blind review controls, multi-tenant boundaries, or access controls.</li>
          <li>Submit malicious LaTeX code designed to exploit compiler worker sandboxes.</li>
          <li>Use automated scripts to scrape or tamper with other workspaces.</li>
        </ul>
      </section>

      <section className="v2-docs-section" id="governance">
        <h2>2. Workspace Governance &amp; Custody</h2>
        <p>
          Each workspace is administered by a designated Director/Owner. Directors hold administrative
          authority to configure roles, invite members, approve join requests, and manage problem vaults.
          Our last-owner protection invariant guarantees that a workspace cannot be abandoned without
          transferring primary administrative custody.
        </p>
      </section>

      <section className="v2-docs-section" id="availability">
        <h2>3. Service Availability &amp; Backups</h2>
        <p>
          We strive for 99.9% availability during active competition authoring cycles. We maintain
          automated daily offsite snapshots and transactional point-in-time recovery to protect
          against catastrophic hardware failure.
        </p>
      </section>

      <section className="v2-docs-section" id="termination">
        <h2>4. Termination &amp; Data Erasure</h2>
        <p>
          You may terminate your account or workspace at any time. When an account deletion is
          requested, active sessions are immediately revoked, and a 14-day recovery grace period is
          provided before permanent cryptographic erasure takes effect.
        </p>
      </section>
    </div>
  ),
};

export function DocCallout({ type = 'info', title, children }) {
  const icon = type === 'tip' ? <Sparkles size={16} /> : type === 'warning' ? <Lock size={16} /> : <HelpCircle size={16} />;
  return (
    <aside className={`v2-doc-callout v2-doc-callout--${type}`} role="note">
      <div className="v2-doc-callout-icon">{icon}</div>
      <div className="v2-doc-callout-content">
        {title && <b className="v2-doc-callout-title">{title}</b>}
        <div>{children}</div>
      </div>
    </aside>
  );
}

export function DocCodeBox({ language = 'latex', code }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <div className="v2-doc-codebox">
      <div className="v2-doc-codebox-head">
        <span className="v2-doc-codebox-lang">{language}</span>
        <button type="button" className="v2-doc-codebox-copy" onClick={copy} aria-label="Copy code">
          {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="v2-doc-codebox-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function PublicDocs({ type = 'about' }) {
  const title = titles[type] || 'About';
  const location = useLocation();
  const [docSearch, setDocSearch] = useState('');

  useEffect(() => {
    document.title = `${title} — P.R.O.S.E.`;
  }, [title]);

  const activeGroup = useMemo(() => {
    for (const g of DOC_GROUPS) {
      if (g.items.some((item) => item.id === type)) return g.group;
    }
    return 'Getting Started';
  }, [type]);

  const filteredGroups = useMemo(() => {
    if (!docSearch.trim()) return DOC_GROUPS;
    const q = docSearch.toLowerCase();
    return DOC_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((item) => item.label.toLowerCase().includes(q) || item.id.includes(q)),
    })).filter((g) => g.items.length > 0);
  }, [docSearch]);

  // Deep links from the navbar preview menus land on the exact section.
  useEffect(() => {
    const id = String(location.hash || '').replace('#', '');
    if (!id) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    const node = document.getElementById(id);
    if (!node) return;
    // The public page scrolls the body, not the window; scrollIntoView follows
    // whichever ancestor owns the overflow and honours scroll-margin-top.
    node.scrollIntoView({ block: 'start', behavior: 'auto' });
  }, [type, location.hash]);

  return (
    <div className={`v2-public v2-docs-page v2-docs-page--${type}`} data-screen={type} data-theme="light">
      <PublicHeader />
      <div className="v2-docs">
        {/* Left navigation rail (grouped) */}
        <aside className="v2-docs-rail" aria-label="Documentation Navigation">
          <div className="v2-docs-search-wrap">
            <Search size={14} strokeWidth={1.8} className="v2-docs-search-icon" />
            <input
              type="text"
              placeholder="Search docs..."
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              className="v2-docs-search-input"
              aria-label="Filter documentation pages"
            />
          </div>

          <nav className="v2-docs-nav">
            {filteredGroups.map((group) => (
              <div key={group.group} className="v2-docs-group">
                <div className="v2-docs-group-title">{group.group}</div>
                {group.items.map((item) => {
                  const Icon = item.icon || FileText;
                  const isActive = item.id === type;
                  return (
                    <Link
                      key={item.id}
                      to={item.to}
                      className={`v2-docs-nav-link${isActive ? ' is-active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      <Icon size={15} strokeWidth={1.8} className="v2-docs-nav-icon" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        {/* Center Main Documentation Body */}
        <main className="v2-docs-main">
          {/* Breadcrumbs */}
          <nav className="v2-docs-breadcrumb" aria-label="Breadcrumb">
            <Link to="/help" className="v2-crumb-link">Docs</Link>
            <ChevronRight size={13} className="v2-crumb-sep" />
            <span className="v2-crumb-group">{activeGroup}</span>
            <ChevronRight size={13} className="v2-crumb-sep" />
            <span className="v2-crumb-current">{title}</span>
          </nav>

          <header className="v2-docs-header">
            <div className="v2-docs-tag">{activeGroup}</div>
            <h1>{title}</h1>
            <div className="v2-docs-meta">
              <span>Updated Fall 2026</span>
            </div>
          </header>

          <div className="v2-docs-body">
            {type === 'contact' ? (
              <div className="v2-docs-content">
                <section className="v2-docs-section" id="message">
                  <h2>Send Us a Message</h2>
                  <ContactForm />
                </section>
              </div>
            ) : type === 'changelog' ? (
              <ChangelogBody />
            ) : (
              bodies[type] || bodies.about
            )}
          </div>
        </main>

      </div>
      <PublicFooter />
    </div>
  );
}
