import React, { useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  BarChart2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Filter,
  House,
  Inbox,
  Layers,
  Library,
  ListChecks,
  ListFilter,
  MessagesSquare,
  MoreHorizontal,
  NotebookPen,
  Plus,
  Search,
  SlidersHorizontal,
  SquarePen,
  Trophy,
} from 'lucide-react';

import KatexRenderer from '../../components/KatexRenderer.jsx';
import TagPill from '../components/TagPill.jsx';
import 'katex/dist/katex.min.css';
import '../styles/primitives.css';
import '../styles/shell.css';
import '../pages/Home.css';
import '../pages/Inbox.css';
import '../pages/Inventory.css';

/* The hero preview is a still frame of the real workspace. Only the rail
   navigates; the header, search, filters, rows, inbox and editor are
   deliberately inert so the marketing surface never pretends to be the live
   demo. */

const REVIEW_QUEUE = [
  {
    code: 'RO-1042',
    latex:
      'Let $a$ and $b$ be positive integers with $a+b=17$ and $ab=60$. Find the value of $a^2+b^2$.',
    topic: 'Algebra',
    author: 'Maya Chen',
    elo: '1,640',
    age: '2m',
  },
  {
    code: 'RO-1038',
    latex:
      'A fair coin is flipped six times. What is the probability that exactly three consecutive flips land heads?',
    topic: 'Combinatorics',
    author: 'Elena Park',
    elo: '1,520',
    age: '18m',
  },
  {
    code: 'RO-1031',
    latex:
      'In triangle $ABC$, $\\angle A=42^\\circ$ and $AB=AC$. Find the measure of $\\angle B$.',
    topic: 'Geometry',
    author: 'Sam Rivera',
    elo: '1,410',
    age: '1h',
  },
];

const FEEDBACK_QUEUE = [
  {
    code: 'RO-1027',
    latex: 'Find the remainder when $3^{2026}$ is divided by $13$.',
    topic: 'Number Theory',
    author: 'Maya Chen',
    elo: '1,790',
    age: '3h',
  },
];

const DRAFTS = [
  { code: 'RO-1046', title: 'Crossing the river with weights', topic: 'Algebra', age: 'Yesterday' },
  { code: 'RO-1047', title: 'A lattice path with one turn', topic: 'Combinatorics', age: 'Yesterday' },
];

const EXAMS = [
  {
    code: 'EX-01',
    name: 'Riverside Open 2026',
    title: 'Riverside Open 2026',
    topic: 'Individual round · 9 of 10 placed',
    meta: 'Individual round · 9 of 10 placed',
    status: 'Draft',
    age: 'Draft',
  },
  {
    code: 'EX-02',
    name: 'Autumn Invitational',
    title: 'Autumn Invitational',
    topic: 'Team round · 6 of 8 placed',
    meta: 'Team round · 6 of 8 placed',
    status: 'Draft',
    age: 'Draft',
  },
];

/* The inventory is a real table in the app: stage, author, code, statement,
   Elo and tags. These rows use that grid and the same stage dots rather than
   the dashboard's queue rows. */
const INVENTORY_ROWS = [
  {
    code: 'EF-0003',
    stage: 'Published',
    dot: 'ok',
    author: 'Eva Fischer',
    latex: 'An isosceles trapezoid has bases $8$ and $18$ and legs of length $13$. Find its height.',
    tag: 'Geometry',
    elo: '1,910',
  },
  {
    code: 'DR-0003',
    stage: 'Published',
    dot: 'ok',
    author: 'David Reyes',
    latex: 'A circle has radius $6$. Two parallel chords of lengths $8$ and $10$ lie on opposite sides of its center. Find their distance.',
    tag: 'Geometry',
    elo: '1,840',
  },
  {
    code: 'HI-0002',
    stage: 'Draft',
    dot: 'accent',
    author: 'Hana Ito',
    latex: 'In how many ways can a $2 \\times 10$ rectangle be tiled by $2 \\times 1$ dominoes?',
    tag: 'Combinatorics',
    elo: '1,420',
  },
  {
    code: 'DR-0002',
    stage: 'Needs a fix',
    dot: 'bad',
    author: 'Farah Malik',
    latex: 'A cyclic quadrilateral has side lengths $3,4,5,6$. Find its area.',
    tag: 'Geometry',
    elo: '1,760',
  },
  {
    code: 'EF-0002',
    stage: 'Ready',
    dot: 'ok',
    author: 'Eva Fischer',
    latex: 'In how many ways can four non-attacking rooks be placed on a $5 \\times 5$ board?',
    tag: 'Combinatorics',
    elo: '1,580',
  },
  {
    code: 'JK-0002',
    stage: 'In review',
    dot: 'warn',
    author: 'Jules Kim',
    latex: 'Find the remainder when $3^{2026}$ is divided by $13$.',
    tag: 'Algebra',
    elo: '1,790',
  },
  {
    code: 'BO-0002',
    stage: 'Published',
    dot: 'ok',
    author: 'Ben Okafor',
    latex: 'Positive real numbers $a$ and $b$ satisfy $a+b=10$ and $ab=21$. Find $a^2+b^2$.',
    tag: 'Algebra',
    elo: '1,500',
  },
  {
    code: 'GS-0002',
    stage: 'Resolved',
    dot: 'ok',
    author: 'Gabriel Stone',
    latex: 'How many positive integers $n<100$ are divisible by neither $2$ nor $3$?',
    tag: 'Combinatorics',
    elo: '1,340',
  },
];

/* Inbox rows are notifications, not problem rows: a kind icon, one line of
   notification copy, a timestamp and an unread dot. The first row opens into
   the reading pane with the linked problem's facts. */
const INBOX_ROWS = [
  {
    code: 'RO-1042',
    kind: 'review',
    title: 'Review requested by Maya Chen',
    age: '2m',
    unread: true,
    Icon: ListChecks,
  },
  {
    code: 'EX-01',
    kind: 'placement',
    title: 'Exam updated by Elena Park',
    age: '18m',
    unread: true,
    Icon: Layers,
  },
  {
    code: 'RO-1031',
    kind: 'resolved',
    title: 'Review approved by Sam Rivera',
    age: '1h',
    unread: false,
    Icon: CheckCircle2,
  },
  {
    code: 'EX-02',
    kind: 'placement',
    title: 'Placement confirmed for Autumn Invitational',
    age: '3h',
    unread: false,
    Icon: Trophy,
  },
];

const SIDEBAR = [
  { id: 'home', label: 'Dashboard', icon: House, group: null },
  { id: 'inbox', label: 'Inbox', icon: Inbox, group: null, dot: true },
  { id: 'inventory', label: 'Problem Inventory', icon: Library, group: 'Problems' },
  { id: 'write', label: 'Write Problem', icon: SquarePen, group: 'Problems' },
  { id: 'drafts', label: 'Drafts', icon: NotebookPen, group: 'Problems' },
  { id: 'review', label: 'Review Problems', icon: ListChecks, group: 'Problems' },
  { id: 'exams', label: 'Exams', icon: Layers, group: 'Exams' },
  { id: 'archive', label: 'Archive', icon: Archive, group: 'Team' },
  { id: 'leaderboard', label: 'Leaderboard', icon: Trophy, group: 'Team' },
  { id: 'discussions', label: 'Discussions', icon: MessagesSquare, group: 'Team' },
];

const VIEW_TITLE = {
  home: 'Dashboard',
  inbox: 'Inbox',
  inventory: 'Inventory',
  write: 'Write Problem',
  drafts: 'Drafts',
  review: 'Review Problems',
  exams: 'Exams',
  archive: 'Archive',
  leaderboard: 'Leaderboard',
  discussions: 'Discussions',
};

const GROUPS = [
  { id: 'review', label: 'Needs your review', rows: REVIEW_QUEUE },
  { id: 'feedback', label: 'Feedback received', rows: FEEDBACK_QUEUE },
  { id: 'drafts', label: 'Drafts', rows: DRAFTS },
  { id: 'projects', label: 'Exams', rows: EXAMS },
];

const ARCHIVE_ROWS = [
  { code: 'RO-0894', title: 'A balanced ternary walk', meta: 'Algebra · published May 2026', status: 'Published' },
  { code: 'RO-0871', title: 'Two circles and a common tangent', meta: 'Geometry · published April 2026', status: 'Published' },
  { code: 'EX-14', title: 'Spring Sprint 2026', meta: 'Team round · 8 problems', status: 'Archived' },
  { code: 'RO-0866', title: 'A lattice path with one turn', meta: 'Combinatorics · published March 2026', status: 'Published' },
];

const STANDINGS = [
  { rank: 1, name: 'Maya Chen', initials: 'MC', problems: 24, reviews: 61, points: '9,840' },
  { rank: 2, name: 'Rohan Mehta', initials: 'RM', problems: 21, reviews: 54, points: '9,210' },
  { rank: 3, name: 'Elena Park', initials: 'EP', problems: 19, reviews: 48, points: '8,760' },
  { rank: 4, name: 'Jordan Lee', initials: 'JL', problems: 17, reviews: 43, points: '8,120' },
];

const DISCUSSION_POSTS = [
  { id: 'm1', name: 'Maya Chen', initials: 'MC', when: '2:14 PM', body: 'P7 is doing two jobs. I’d keep both equations and ask for a + b.' },
  { id: 'm2', name: 'Rohan Mehta', initials: 'RM', when: '2:26 PM', body: 'Then a = 9, b = 2, and the value is 133.' },
  { id: 'm3', name: 'Jordan Lee', initials: 'JL', when: '2:31 PM', body: 'Leaving it. Subtraction is the path we want here.' },
];

const EXAM_PROBLEMS = [
  { code: 'JL-0001', title: 'Digit squares', topic: 'Number Theory' },
  { code: 'JL-0002', title: 'A square in three residues', topic: 'Number Theory' },
  { code: 'AC-0001', title: 'Altitude and tangent', topic: 'Geometry' },
  { code: 'EF-0001', title: 'Between a hexagon and its incircle', topic: 'Geometry' },
  { code: 'HI-0001', title: 'A remainder mod 13', topic: 'Number Theory' },
  { code: 'EF-0002', title: 'Non-attacking rooks', topic: 'Combinatorics' },
];

function Row({ row }) {
  const isDraft = Boolean(row.title);
  return (
    <div className="v2-hub-row has-code">
      <span className="v2-hub-row__code">{row.code}</span>
      <span className="v2-hub-row__title">
        {isDraft ? row.title : <KatexRenderer latex={row.latex} preview />}
      </span>
      <span className="v2-hub-row__meta">
        <span className="v2-hub-row__extra">{row.topic || row.meta}</span>
        {row.author ? <span className="v2-hub-row__author">{row.author}</span> : null}
        {row.elo ? (
          <span className="v2-hub-row__elo">
            <span className="v2-hub-row__elo-label">ELO</span>
            {row.elo}
          </span>
        ) : null}
        {row.age ? <span className="v2-hub-row__age">{row.age}</span> : null}
      </span>
    </div>
  );
}

function Group({ group }) {
  return (
    <section className="v2-hub-group" data-tone={group.id}>
      <div className="v2-hub-group__hd">
        <span className="v2-hub-group__chevron" aria-hidden="true">
          <ChevronRight size={12} strokeWidth={2.2} />
        </span>
        <span className="v2-hub-group__link">
          <span className="v2-hub-group__title">{group.label}</span>
          <span className="v2-hub-group__count">{group.rows.length}</span>
        </span>
      </div>
      <div className="v2-hub-rows">
        {group.rows.map((row) => (
          <Row key={row.code} row={row} />
        ))}
      </div>
    </section>
  );
}

function PageHead({ title, sub }) {
  return (
    <div className="lp-app-listhead">
      <h2>{title}</h2>
      {sub ? <p>{sub}</p> : null}
    </div>
  );
}

function ArchiveSurface() {
  return (
    <div className="v2-page lp-app-page">
      <PageHead title="Archive" />
      <div className="lp-app-archive">
        {ARCHIVE_ROWS.map((row) => (
          <div className="lp-app-archive__row" key={row.code}>
            <span className="lp-app-archive__icon">
              <Archive size={15} strokeWidth={1.7} />
            </span>
            <span className="lp-app-archive__copy">
              <b>{row.title}</b>
              <em>{row.meta}</em>
            </span>
            <span className="lp-app-code">{row.code}</span>
            <span className="lp-app-chip">{row.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function LeaderboardSurface() {
  return (
    <div className="v2-page lp-app-page">
      <PageHead title="Leaderboard" />
      <div className="lp-app-board">
        <div className="lp-app-board__head">
          <span>#</span>
          <span>Member</span>
          <span>Problems</span>
          <span>Reviews</span>
          <span>Points</span>
        </div>
        {STANDINGS.map((row) => (
          <div
            className={`lp-app-board__row${row.name === 'Jordan Lee' ? ' is-you' : ''}`}
            key={row.name}
          >
            <span className="lp-app-board__rank">{row.rank}</span>
            <span className="lp-app-board__who">
              <span className="lp-app-board__av">{row.initials}</span>
              {row.name}
            </span>
            <span>{row.problems}</span>
            <span>{row.reviews}</span>
            <b>{row.points}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function DiscussionsSurface() {
  return (
    <div className="v2-page lp-app-page">
      <PageHead title="Discussions" />
      <div className="lp-app-disc">
        <div className="lp-app-disc__channels">
          <span className="on"># pw-general</span>
          <span># general</span>
          <span className="lp-app-disc__channelmeta">8 members</span>
        </div>
        <div className="lp-app-disc__thread">
          <div className="lp-app-disc__topic">
            <b>Round Planning &amp; Test Organizers</b>
            <span>#pw-general · 6 replies</span>
          </div>
          {DISCUSSION_POSTS.map((post) => (
            <div className="lp-app-disc__post" key={post.id}>
              <span className="lp-app-disc__av">{post.initials}</span>
              <span className="lp-app-disc__copy">
                <span className="lp-app-disc__by">
                  <b>{post.name}</b>
                  <time>{post.when}</time>
                </span>
                <p>{post.body}</p>
              </span>
            </div>
          ))}
          <div className="lp-app-disc__composer">
            <span>Message #pw-general</span>
            <span className="lp-app-disc__send">↑</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function WriteDeskSurface() {
  return (
    <div className="v2-page lp-app-page lp-app-compose">
      <div className="lp-app-compose__split">
        <div className="lp-app-compose__editor">
          <span className="lp-app-desk-label">Problem</span>
          <div className="lp-app-compose__code">
            <span className="lp-app-compose__ln">1</span>
            <pre>{`Let $a$ and $b$ be positive integers
with $a + b = 17$ and $ab = 60$.
Find $a^2 + b^2$.`}</pre>
          </div>
          <span className="lp-app-desk-label">Answer</span>
          <div className="lp-app-compose__input">169</div>
          <span className="lp-app-desk-label">Solution</span>
          <div className="lp-app-compose__code">
            <span className="lp-app-compose__ln">1</span>
            <pre>{`Since $(a+b)^2 = a^2 + 2ab + b^2$,
$289 = a^2 + b^2 + 120$,
so $a^2 + b^2 = 169$.`}</pre>
          </div>
        </div>
        <div className="lp-app-compose__preview">
          <span className="lp-app-desk-label">Preview</span>
          <div className="lp-app-compose__card">
            <KatexRenderer
              latex="Let $a$ and $b$ be positive integers with $a + b = 17$ and $ab = 60$. Find $a^2 + b^2$."
              block
            />
          </div>
          <div className="lp-app-compose__card lp-app-compose__card--row">
            <span>Answer</span>
            <b>169</b>
          </div>
          <div className="lp-app-compose__card">
            <KatexRenderer
              latex="Since $(a+b)^2 = a^2 + 2ab + b^2$, we have $289 = a^2 + b^2 + 120$. Hence $a^2 + b^2 = 169$."
              block
            />
          </div>
        </div>
      </div>
      <div className="lp-app-compose__foot">
        <div>
          <span className="lp-app-desk-label">Notes (Optional)</span>
          <div className="lp-app-compose__note">Private notes for reviewers: source, intent, edge cases.</div>
        </div>
        <div>
          <span className="lp-app-desk-label">Difficulty</span>
          <div className="lp-app-compose__difficulty">5 / 10</div>
        </div>
        <div>
          <span className="lp-app-desk-label">Tags</span>
          <div className="lp-app-compose__tags">
            <span>Algebra</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReviewDeskSurface() {
  return (
    <div className="v2-page lp-app-page lp-app-reviewdesk">
      <div className="lp-app-reviewdesk__bar">
        <span className="lp-app-code">AC-0001</span>
        <span className="lp-app-chip">Geometry</span>
        <span className="lp-app-chip">Algebra</span>
        <span className="lp-app-reviewdesk__elo">ELO 2,318</span>
        <span className="lp-app-reviewdesk__timer">02:41</span>
      </div>
      <div className="lp-app-reviewdesk__split">
        <section className="lp-app-reviewdesk__problem">
          <span className="lp-app-desk-label">Item</span>
          <div className="lp-app-reviewdesk__stem">
            <KatexRenderer
              latex="Let $ABC$ be an acute triangle with circumcircle $\Gamma$. The altitude from $A$ meets $BC$ at $D$ and meets $\Gamma$ again at $E$. The tangent to $\Gamma$ at $A$ meets line $BC$ at $T$. Given $BD = 3$, $DC = 5$, and $AD = 4$, find $AT^2$."
              block
            />
          </div>
          <svg
            className="lp-app-reviewdesk__diagram"
            viewBox="0 0 320 170"
            aria-hidden="true"
          >
            <line x1="24" y1="140" x2="292" y2="140" />
            <line x1="24" y1="140" x2="160" y2="28" />
            <line x1="160" y1="28" x2="108" y2="140" />
            <line x1="160" y1="28" x2="214" y2="140" />
            <line x1="160" y1="28" x2="160" y2="140" />
            <text x="14" y="152">T</text>
            <text x="98" y="152">B</text>
            <text x="160" y="152">D</text>
            <text x="216" y="152">C</text>
            <text x="154" y="20">A</text>
          </svg>
        </section>
        <aside className="lp-app-reviewdesk__work">
          <span className="lp-app-desk-label">Your response</span>
          <div className="lp-app-compose__input">1025/4</div>
          <span className="lp-app-desk-label">Your work</span>
          <div className="lp-app-reviewdesk__paper">
            <KatexRenderer
              latex="By tangent–secant from $T$, $AT^2 = TB \cdot TC = \frac{25}{2}\cdot\frac{41}{2} = \frac{1025}{4}$."
              block
            />
          </div>
          <div className="lp-app-reviewdesk__scores">
            <div>
              <span>Creativity</span>
              <b>8</b>
            </div>
            <div>
              <span>Quality</span>
              <b>9</b>
            </div>
            <div>
              <span>Difficulty</span>
              <b>7</b>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function ExamDeskSurface() {
  return (
    <div className="v2-page lp-app-page">
      <PageHead title="Demo 2026 — Review Run" />
      <div className="lp-app-examdesk">
        <div className="lp-app-examdesk__main">
          <div className="lp-app-examdesk__head">
            <span>Paper slots</span>
            <b>6 / 6</b>
            <span className="lp-app-chip">Ready</span>
          </div>
          <div className="lp-app-examdesk__list">
            {EXAM_PROBLEMS.map((problem, index) => (
              <div className="lp-app-examdesk__row" key={problem.code}>
                <span className="lp-app-examdesk__num">Q{index + 1}</span>
                <span className="lp-app-code">{problem.code}</span>
                <b>{problem.title}</b>
                <span>{problem.topic}</span>
              </div>
            ))}
          </div>
          <div className="lp-app-examdesk__activity">
            <span className="lp-app-desk-label">Activity</span>
            <div className="lp-app-examdesk__event">
              <span className="lp-app-examdesk__avatar">AC</span>
              <span>
                <b>Alice Chen</b> created this exam
              </span>
              <time>Mar 6</time>
            </div>
            <div className="lp-app-examdesk__event">
              <span className="lp-app-examdesk__avatar">JL</span>
              <span>
                <b>Jordan Lee</b> placed Q6
              </span>
              <time>2h ago</time>
            </div>
          </div>
        </div>
        <aside className="lp-app-examdesk__side">
          <span className="lp-app-desk-label">Compile</span>
          <div className="lp-app-examdesk__meta">
            <span>Target</span>
            <b>Nov 12</b>
          </div>
          <div className="lp-app-examdesk__meta">
            <span>Access</span>
            <b>Workspace</b>
          </div>
          <div className="lp-app-examdesk__meta">
            <span>Lead</span>
            <b>Alice Chen</b>
          </div>
          <span className="lp-app-examdesk__cta">Compile paper</span>
          <span className="lp-app-examdesk__foot">PDF · 6 problems · 4 topics</span>
        </aside>
      </div>
    </div>
  );
}

function PreviewHeader({ title, inbox = false, newLabel = 'New Problem' }) {
  return (
    <header className={`v2-hdr${inbox ? ' v2-hdr--inbox' : ''}`}>
      <h1 className="v2-sr-only">{title}</h1>
      <div className="v2-crumb">
        <b>{title}</b>
      </div>
      {inbox ? (
        <div className="v2-hdr__actions">
          <div className="v2-inbox-tools">
            <span className="ib v2-inbox-tool" aria-hidden="true">
              <Inbox size={15} strokeWidth={1.7} />
            </span>
            <span className="ib v2-inbox-tool" aria-hidden="true">
              <ListFilter size={15} strokeWidth={1.7} />
            </span>
            <span className="ib v2-inbox-tool" aria-hidden="true">
              <SlidersHorizontal size={15} strokeWidth={1.7} />
            </span>
          </div>
        </div>
      ) : (
        <div className="r">
          <span className="v2-hdr-new-btn" aria-hidden="true">
            <Plus size={13} strokeWidth={2} />
            {newLabel}
          </span>
        </div>
      )}
    </header>
  );
}

function InboxSurface() {
  return (
    <div className="v2-inbox-shell">
      <PreviewHeader title="Inbox" inbox />
      <span className="v2-inbox-divider" aria-hidden="true" />
      <div className="v2-page" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div className="v2-inbox">
          <div className="v2-inbox-list" role="list">
            <div className="v2-inbox-day">
              <span>Today</span>
              <em>2</em>
            </div>
            {INBOX_ROWS.slice(0, 2).map((item, index) => (
              <div
                key={item.code}
                role="listitem"
                className={`v2-inbox-row${index === 0 ? ' on' : ''}${item.unread ? ' unread' : ''}`}
              >
                <span className={`av v2-inbox-av kind-${item.kind}`} aria-hidden="true">
                  <item.Icon size={13} strokeWidth={1.8} />
                </span>
                <span className="ttl">{item.title}</span>
                <span className="v2-inbox-meta">
                  <span className="when">{item.age}</span>
                  <span className="ud" aria-hidden="true" />
                </span>
              </div>
            ))}
            <div className="v2-inbox-day">
              <span>Yesterday</span>
              <em>2</em>
            </div>
            {INBOX_ROWS.slice(2).map((item) => (
              <div
                key={item.code}
                role="listitem"
                className={`v2-inbox-row${item.unread ? ' unread' : ''}`}
              >
                <span className={`av v2-inbox-av kind-${item.kind}`} aria-hidden="true">
                  <item.Icon size={13} strokeWidth={1.8} />
                </span>
                <span className="ttl">{item.title}</span>
                <span className="v2-inbox-meta">
                  <span className="when">{item.age}</span>
                  <span className="ud" aria-hidden="true" />
                </span>
              </div>
            ))}
          </div>

          <div className="v2-inbox-resizer" aria-hidden="true" />

          <div className="v2-inbox-detail">
            <div className="v2-inbox-detail__top">
              <div className="v2-inbox-detail__bar">
                <span className="v2-inbox-back" aria-hidden="true">Inbox</span>
                <ChevronRight className="v2-inbox-crumb-chev" size={12} strokeWidth={1.8} aria-hidden="true" />
                <span className="v2-inbox-crumb-kind">Review</span>
                <span className="v2-inbox-crumb-sep" aria-hidden="true">/</span>
                <span className="v2-inbox-crumb-current mono">RO-1042</span>
              </div>
              <div className="v2-inbox-detail__bar-actions">
                <span className="btn secondary">Mark done</span>
                <span className="btn primary v2-inbox-open">Open Problem</span>
                <span className="ib" aria-hidden="true">
                  <MoreHorizontal size={16} strokeWidth={1.6} />
                </span>
              </div>
            </div>

            <div className="v2-inbox-detail__body">
              <div className="v2-inbox-main">
                <div className="v2-inbox-headline">
                  <h2>Review requested</h2>
                  <div className="v2-inbox-sub">
                    <span className="av v2-inbox-av kind-review" aria-hidden="true">
                      <ListChecks size={11} strokeWidth={1.8} />
                    </span>
                    <b>Maya Chen</b>
                    <span aria-hidden="true">·</span>
                    <time>2m</time>
                  </div>
                </div>

                <div className="v2-inbox-quote">
                  Could you check whether the factorization step is complete before I send it back?
                </div>

                <div className="v2-inbox-section-label">Problem statement</div>
                <div className="v2-inbox-stem">
                  <KatexRenderer
                    latex="Let $a$ and $b$ be positive integers with $a+b=17$ and $ab=60$. Find the value of $a^2+b^2$."
                    block
                  />
                </div>
              </div>

              <aside className="v2-inbox-inspector" aria-hidden="true">
                <section className="v2-inbox-inspector__section">
                  <div className="v2-inbox-inspector__heading">
                    <span>Problem</span>
                    <span className="v2-inbox-inspector__code mono">RO-1042</span>
                  </div>
                  <div className="v2-inbox-property">
                    <span className="v2-inbox-property__label">Status</span>
                    <span className="v2-inbox-property__value">In review</span>
                  </div>
                  <div className="v2-inbox-property">
                    <span className="v2-inbox-property__label">Elo rating</span>
                    <span className="v2-inbox-property__value">1640</span>
                  </div>
                  <div className="v2-inbox-inspector__tags">
                    <TagPill tag="Algebra" className="v2-inbox-tag" />
                  </div>
                </section>
              </aside>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function InventorySurface() {
  const columns = ['Stage', 'Author', 'Code', 'Problem', 'Elo', 'Tags'];
  return (
    <div className="v2-invx">
      <div className="v2-inv-main">
        <PreviewHeader title="Inventory" newLabel="New problem" />

        <div className="v2-invx-viewbar">
          <div className="v2-invx-actions">
            <div className="v2-invx-search" aria-hidden="true">
              <Search size={15} strokeWidth={1.6} />
              <span>Search problems</span>
            </div>
            <span className="v2-invx-iconbtn" aria-hidden="true">
              <BarChart2 size={15} strokeWidth={1.8} />
            </span>
            <span className="v2-invx-iconbtn" aria-hidden="true">
              <Filter size={15} strokeWidth={1.8} />
            </span>
            <span className="v2-invx-iconbtn" aria-hidden="true">
              <SlidersHorizontal size={15} strokeWidth={1.8} />
            </span>
          </div>
        </div>

        <div className="v2-invx-list">
          <div className="v2-invx-header" role="row">
            {columns.map((column) => (
              <span className="v2-invx-col-btn" key={column}>
                <span>{column}</span>
                <ArrowUpDown size={11} strokeWidth={1.5} aria-hidden="true" />
              </span>
            ))}
          </div>

          {INVENTORY_ROWS.map((row) => (
            <div className="v2-invx-row" role="row" key={row.code}>
              <span className="v2-invx-stage-badge">
                <span className={`v2-invx-dot ${row.dot}`} aria-hidden="true" />
                <span>{row.stage}</span>
              </span>
              <span className="v2-invx-author-text">{row.author}</span>
              <span className="v2-invx-code">{row.code}</span>
              <span className="v2-invx-stmt">
                <KatexRenderer latex={row.latex} preview />
              </span>
              <span className="v2-invx-rating-cell">{row.elo}</span>
              <span className="v2-invx-topic">
                <TagPill tag={row.tag} className="v2-invx-topic-badge" />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function LandingDesk({ initialView = 'home', fragment = false }) {
  const [view, setView] = useState(initialView);
  const pageTitle = VIEW_TITLE[view] || 'Dashboard';
  const activeSurface =
    view === 'review' ? <ReviewDeskSurface /> :
    view === 'exams' ? <ExamDeskSurface /> :
    view === 'write' ? <WriteDeskSurface /> : null;

  return (
    <div className={`lp-live-app${fragment ? ' lp-live-app--fragment' : ''}`}>
      <div
        className="v2-app"
        data-device-mode="desktop"
        data-statusbar="off"
        data-collapsed="0"
        data-peek="0"
        style={{ '--side': fragment ? '0px' : '244px' }}
      >
        {fragment ? null : (
        <aside className="v2-side" aria-label="Workspace">
          <div className="v2-brand">
            <span className="v2-brand__name lp-app-brand" title="Demo Review Workspace">
              Demo Review Workspace
            </span>
            <span className="v2-brand__acts">
              <span className="lp-app-iconbtn" aria-hidden="true">
                <Search size={15} strokeWidth={1.5} />
              </span>
            </span>
          </div>

          <div className="v2-sidebar-search-row">
            <div className="v2-sidebar-search-bar" aria-hidden="true">
              <Search size={15} strokeWidth={1.6} />
              <span className="v2-sidebar-search-label">Search...</span>
            </div>
          </div>

          <nav className="v2-nav" aria-label="Workspace">
            <div className="v2-nav-sec">
              {SIDEBAR.filter((item) => !item.group).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    type="button"
                    className={`v2-it${view === item.id ? ' on' : ''}`}
                    aria-current={view === item.id ? 'page' : undefined}
                    key={item.id}
                    onClick={() => setView(item.id)}
                  >
                    <Icon size={16} strokeWidth={1.5} />
                    <span className="v2-it__lab">{item.label}</span>
                    {item.dot ? <i className="dot" /> : null}
                  </button>
                );
              })}
            </div>

            {['Problems', 'Exams', 'Team'].map((groupName) => {
              const items = SIDEBAR.filter((item) => item.group === groupName);
              if (!items.length) return null;
              return (
                <div className="v2-nav-sec" key={groupName}>
                  <div className="v2-grp v2-it__lab">
                    {groupName}
                    <ChevronDown size={14} strokeWidth={1.6} />
                  </div>
                  <div className="v2-grp-body">
                    <div className="v2-grp-body__in">
                      {items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            type="button"
                            className={`v2-it${view === item.id ? ' on' : ''}`}
                            aria-current={view === item.id ? 'page' : undefined}
                            key={item.id}
                            onClick={() => setView(item.id)}
                          >
                            <Icon size={16} strokeWidth={1.5} />
                            <span className="v2-it__lab">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="v2-foot">
            <div className="v2-foot-row">
              <span className="v2-me lp-app-account">
                <span className="v2-me__logo" aria-hidden="true">
                  <span className="lp-app-avatar">JL</span>
                </span>
                <span className="who v2-it__lab">
                  <b>Jordan Lee</b>
                  <span>1,480</span>
                </span>
                <ChevronsUpDown size={13} strokeWidth={1.7} aria-hidden="true" />
              </span>
            </div>
          </div>
        </aside>
        )}

        <main className={`v2-panel${fragment ? ' v2-panel--fragment' : ''}`}>
          <div className="v2-panel__content">
            {fragment ? activeSurface : (
            <>
            {view === 'inbox' ? <InboxSurface /> : null}
            {view === 'inventory' ? <InventorySurface /> : null}

            {view !== 'inbox' && view !== 'inventory' ? (
              <>
                <PreviewHeader
                  title={pageTitle}
                  newLabel={view === 'exams' ? 'New exam' : view === 'review' ? 'Browse' : 'New Problem'}
                />

                {view === 'home' ? (
                  <div className="v2-page v2-page--home">
                    <div className="v2-hub">
                      <div className="v2-hub-masthead">
                        <h1 className="v2-hub-greeting">The day hasn’t spoiled the ending, Jordan.</h1>
                        <p className="v2-hub-greeting__sub">What are we working on today?</p>
                        <span className="v2-hub-filter">
                          <span className="v2-hub-filter__summary" aria-hidden="true">
                            <SlidersHorizontal size={13} strokeWidth={1.7} />
                          </span>
                        </span>
                      </div>

                      <div className="v2-hub-list">
                        {GROUPS.map((group) => (
                          <Group key={group.id} group={group} />
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeSurface}

                {view === 'drafts' ? (
                  <div className="v2-page lp-app-page">
                    <PageHead title="Drafts" />
                    <div className="v2-hub-list">
                      {DRAFTS.map((draft) => (
                        <Row key={draft.code} row={draft} />
                      ))}
                    </div>
                  </div>
                ) : null}

                {view === 'archive' ? <ArchiveSurface /> : null}
                {view === 'leaderboard' ? <LeaderboardSurface /> : null}
                {view === 'discussions' ? <DiscussionsSurface /> : null}
              </>
            ) : null}
            </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
