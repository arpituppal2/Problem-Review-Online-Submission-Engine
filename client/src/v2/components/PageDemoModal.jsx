// Vitest compiles this component with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { CornerDownLeft, X } from 'lucide-react';
import './PageDemoModal.css';

/**
 * Authentic V1-style interactive page tour.
 * Walks through real DOM elements on the page with a spotlight overlay and
 * contextual guidance tooltips.
 */

const PAGE_TOURS = {
  home: [
    {
      target: '.v2-hub-greeting',
      title: 'Command Hub',
      content: 'Your daily workspace desk. The queues below organize problems across every review stage, so you can see what needs attention first.',
    },
    {
      target: 'section[data-tone="review"]',
      title: 'Needs Your Review',
      content: 'Problems assigned to you for test-solving. Open one to read it blind, submit your work, and calibrate its difficulty.',
    },
    {
      target: 'section[data-tone="feedback"]',
      title: 'Feedback Received',
      content: 'Feedback and ratings returned on problems you authored, gathered here so you can revise statements and answer keys.',
    },
    {
      target: 'section[data-tone="drafts"]',
      title: 'Active Drafts',
      content: 'Resume private problem drafts before sending them to the committee. Drafts stay out of the bank until you submit them.',
    },
    {
      target: 'section[data-tone="projects"]',
      title: 'Exam Readiness',
      content: 'Exams you can work on now, with their placed-problem count and current test-solve status.',
    },
    {
      target: 'section[data-tone="activity"]',
      title: 'Recent Activity',
      content: 'The latest revisions, reviews, and placements across the workspace. Each row opens the problem or exam it references.',
    },
    {
      target: '.v2-hdr-new-btn',
      title: 'Author New Problems',
      content: 'Start a new problem here, or press ⌘K anywhere in the workspace to search for an existing one.',
    },
  ],
  inbox: [
    {
      target: '.v2-inbox-tools',
      title: 'Filter the Feed',
      content: 'The toolbar does the reading work. The inbox icon toggles unread only; the filter icon opens type, read state, sender, problem, stage, and time filters; the sliders icon holds grouping, sort order, unread-first, bulk select, and archive actions.',
    },
    {
      target: '.v2-inbox-list',
      title: 'Grouped by Day',
      content: 'Notifications are grouped by arrival day, newest first. Unread rows carry a filled marker, and the counts follow the current filters.',
    },
    {
      target: '.v2-inbox-row.unread, .v2-inbox-row',
      title: 'Open a Notification',
      content: 'Opening a row is the real reading flow, so this guide opens one for you. The selected row is marked read and its full message loads in the right-hand pane.',
      action: 'click',
    },
    {
      target: '.v2-inbox-detail',
      title: 'Read and Act',
      content: 'The detail pane keeps the whole message, its sender, date, stage, and linked problem together. Open the referenced problem, mark the item done, archive it, or reply from here; the record stays in the feed until you archive it.',
      keep: '.v2-inbox-row',
    },
    {
      target: '.v2-inbox-resizer',
      title: 'Resize the Reading Pane',
      content: 'Drag this divider, or focus it and use the arrow keys, to give long notifications more room. The split is remembered for the next visit.',
    },
  ],
  review: [
    {
      target: '.v2-review-problem-pane',
      title: 'Blind Problem Desk',
      content: 'Read the statement and solve it without the official answer visible. That keeps difficulty calibration honest.',
    },
    {
      target: '.v2-review-ansrow',
      title: 'Commit to an Answer',
      content: 'Enter the answer you reached before revealing the solution. The review desk records it with your attempt.',
    },
    {
      target: '.v2-review-field',
      title: 'Show Your Work',
      content: 'Write the reasoning in LaTeX. It stays attached to this attempt and is what reviewers see when grading.',
    },
    {
      target: '.v2-review-preview-pane',
      title: 'Rendered Preview',
      content: 'Your answer and work render as the committee will read them, so notation and formatting problems show up immediately.',
    },
    {
      target: '.v2-review-submitrow',
      title: 'Submit Work',
      content: 'Submit the attempt when you are ready. The solution and grading controls unlock after the work is recorded.',
    },
  ],
  write: [
    {
      target: '.v2-write__problem-field',
      title: 'Problem Statement',
      content: 'Write the statement in LaTeX. Inline math uses $...$; display math uses $$...$$. The preview on the right follows as you type.',
    },
    {
      target: '.v2-write__problem-field .v2-write__insert',
      title: 'Insert an Image or Diagram',
      content: 'The plus button attaches a PNG, JPEG, or PDF, or opens the TikZ diagram editor. Inserted assets travel with the problem.',
    },
    {
      target: '.v2-write__problem-field .v2-write__resize-grip',
      title: 'Resize the Editors',
      content: 'Drag this divider to give a long statement more room, or focus the arrow keys on it for precise resizing.',
    },
    {
      target: '.v2-write__answer-input',
      title: 'Verified Answer',
      content: 'Enter the exact answer used for grading and review. Math is allowed, so $\\frac{3}{4}$ is clearer than a typed fraction.',
    },
    {
      target: '.v2-write__field:nth-of-type(3)',
      title: 'Full Solution',
      content: 'Write the complete solution and proof. Reviewers see it only after they submit their own attempt.',
    },
    {
      target: '.v2-write__preview-card',
      title: 'Live Preview',
      content: 'This is the rendered problem, at the same height as its editor. Alignment errors, broken commands, and missing assets show up here.',
    },
    {
      target: '.v2-write__meta-row',
      title: 'Notes, Difficulty & Tags',
      content: 'Private notes help reviewers understand intent. Difficulty places the problem on the 1–10 scale; tags control where it can be found in the bank.',
    },
    {
      target: '.v2-write__drafts-btn',
      title: 'Your Drafts',
      content: 'Open the draft list to resume earlier work. Drafts autosave while you write and stay private until submitted.',
    },
    {
      target: '.v2-write__actions',
      title: 'Save or Submit',
      content: 'Add to Drafts keeps a private copy. Submit for review sends the completed problem, answer, and solution to the committee.',
    },
  ],
  newExam: [
    {
      target: '.v2-exam-creation__head',
      title: 'Create an Exam',
      content: 'Name the paper and choose its event, round, time limit, and number of problem slots before anything is created.',
    },
    {
      target: '.v2-exam-creation__grid .v2-exam-field',
      title: 'The Paper',
      content: 'The essentials live on the left. A new exam starts with an empty source and no placed problems.',
    },
    {
      target: '.v2-exam-panel--properties',
      title: 'Working Properties',
      content: 'Priority, lead, and target date are optional, but they make the paper show up correctly on the exam desk.',
    },
    {
      target: '.v2-exam-formactions',
      title: 'Create or Cancel',
      content: 'Create exam opens the builder with a starter LaTeX project. Cancel leaves the desk without creating anything.',
    },
  ],
  exams: [
    {
      target: '.v2-exam-head',
      title: 'Competition Exam Rounds',
      content: 'Every paper you have access to, grouped by status. The header is also where a new exam starts.',
    },
    {
      target: '.v2-exam-new',
      title: 'Create an Exam',
      content: 'Start a paper with its own LaTeX files, problem slots, and test-solve settings.',
    },
    {
      target: '.v2-exam-list__body',
      title: 'Filter the Papers',
      content: 'Switch between current, all, and published papers, then narrow the table by name, lead, or readiness.',
    },
    {
      target: '.v2-exam-table__head',
      title: 'Paper Progress at a Glance',
      content: 'Each column answers one question: who leads it, when it is due, how many problem slots are placed, and what stage the paper is in.',
    },
    {
      target: '.v2-exam-table__row',
      title: 'Open a Paper',
      content: 'Click a row to open the exam overview. From there you can edit the source, place problems, and invite test-solvers.',
    },
  ],
  examDetail: [
    {
      target: '.v2-exam-hero',
      title: 'Exam Overview',
      content: 'The paper’s status, round, owner, and last update live here. Use the header actions to edit or review the source.',
    },
    {
      target: '.v2-exam-panel:first-of-type',
      title: 'Paper slots',
      content: 'Placed counts, test-solve state, and the target date sit together. The percentage is the share of problem slots filled, not a review stage.',
    },
    {
      target: '.v2-exam-slot-preview',
      title: 'Placed Problems',
      content: 'The paper’s question slots in order. Click one to open the problem and check its statement or answer.',
    },
    {
      target: '.v2-exam-timeline',
      title: 'Document Activity',
      content: 'Every change to the paper is recorded here, newest first, so you can see who touched what and when.',
    },
    {
      target: '.v2-exam-commentbox',
      title: 'Committee Comments',
      content: 'Discuss the paper in place. Comments stay attached to this exam instead of scattering into chat.',
    },
    {
      target: '.v2-exam-rail__section--testsolve',
      title: 'Send to Test-solvers',
      content: 'Lock the paper, set its password and time limit, and invite teammates. Results come back to this same rail.',
    },
  ],
  examEditor: [
    {
      target: '.v2-exam-file-tree',
      title: 'Paper Files',
      content: 'The exam is a small LaTeX project. Switch between the paper, cover, solutions, and rubric without leaving the builder.',
    },
    {
      target: '.v2-exam-editor-body',
      title: 'LaTeX Source',
      content: 'Edit the source directly. The comments at the top of exam.tex are the full PROSE token reference; \\problem{ID} expands into the placed problem’s statement during compilation.',
    },
    {
      target: '.v2-exam-editor-body',
      title: 'Problem Tokens & Labels',
      content: 'A bare \\problem{ID} prints P[1], P[2], ... Add a second brace to choose the whole label: {1.a}, {1)}, {6.b.A}, {Definition 1}, {Example}, or {Proof}. [points=5] appends points, * removes the label, and \\problem{ID@v3} pins an old revision. Literal # needs escaping, as in {\\#.}.',
    },
    {
      target: '.v2-exam-file-tree__action',
      title: 'Images & Diagrams',
      content: 'Upload PNG, JPEG, or PDF here, open the asset, then Insert into document. TikZ and tikzcd can be typed directly into any .tex file; their packages are added automatically when the source uses them.',
    },
    {
      target: '.v2-exam-preview',
      title: 'Compiled PDF',
      content: 'The compiled paper renders beside the source. Scroll, zoom, and switch pages without losing your place.',
    },
    {
      target: '.v2-exam-recompile',
      title: 'Recompile',
      content: 'Run TeX Live again after a change. The preview dims while the build is in progress, then fades in the new PDF.',
    },
    {
      target: '.v2-exam-quick-download',
      title: 'Download the PDF',
      content: 'Grab the compiled paper for proofing or distribution. The compilation menu beside Recompile can also export the whole bundle.',
    },
    {
      target: '.v2-exam-history-open',
      title: 'Version History',
      content: 'Open the history to compare earlier source versions and restore one if a revision went the wrong way.',
    },
  ],
  problemDetail: [
    {
      target: '.v2-pd__topbar',
      title: 'Problem Record',
      content: 'The top bar is the action surface: review the problem, open its history, or move into a fix revision.',
    },
    {
      target: '.v2-pd-statement .latex-block',
      title: 'The Statement',
      content: 'The approved LaTeX renders here with figures intact. Long statements stay in their own column while the rail holds properties.',
    },
    {
      target: '.v2-pd-folds',
      title: 'Answer & Solution',
      content: 'Held closed until you deliberately reveal them, so reading a problem for review stays blind.',
    },
    {
      target: '.v2-pd-rail',
      title: 'Properties',
      content: 'Stage, difficulty, rating, tags, and the author’s metadata sit in the rail without competing with the statement.',
    },
    {
      target: '.v2-pd-reviews',
      title: 'Review Issues',
      content: 'Reviewer notes and requested changes collect here. Open issues and resolved history stay side by side, so the rail shows what still needs attention and what the author already fixed.',
    },
    {
      target: '.v2-pd-activity',
      title: 'Activity',
      content: 'Revisions, comments, and status changes collect at the bottom, with subscriptions available beside the timeline.',
    },
  ],
  fix: [
    {
      target: '.v2-write__problem-field',
      title: 'Revise the Statement',
      content: 'Edit the source that reviewers flagged. The existing statement stays visible until your replacement is submitted.',
    },
    {
      target: '.v2-write__answer-input',
      title: 'Correct the Answer',
      content: 'Update the verified answer alongside the statement, using the same LaTeX rules as the original problem.',
    },
    {
      target: '.v2-write__field:nth-of-type(3)',
      title: 'Revise the Solution',
      content: 'Keep the proof aligned with the new statement and answer. Reviewers compare this revision against the recorded feedback.',
    },
    {
      target: '.v2-fix-preview-pane',
      title: 'Revision Preview',
      content: 'The revised problem renders beside the editor so you can catch a broken command before expanding the feedback panel.',
    },
    {
      target: '.v2-fix__meta-row',
      title: 'Difficulty & Tags',
      content: 'Adjust the calibrated difficulty and topics if the revision changes the problem’s scope.',
    },
    {
      target: '.v2-fix-expand-feedback',
      title: 'Expand Feedback',
      content: 'Open the reviewer feedback from the top status row beside the stage when you are ready to compare it against the revision. Commit changes stays in the bottom action bar.',
    },
  ],
  profile: [
    {
      target: '.v2-prof-hero',
      title: 'Member Profile',
      content: 'Identity, role, and contribution totals share one header, so a profile is readable before any table.',
    },
    {
      target: '.v2-prof-stats',
      title: 'Contribution Stats',
      content: 'Points, items, reviews, and endorsements are the four signals behind the member’s workspace standing.',
    },
    {
      target: '.v2-prof-breakdown',
      title: 'Points Breakdown',
      content: 'Each contribution type and its weight is listed here, ending in the total shown in the header.',
    },
    {
      target: '.v2-prof-body > main',
      title: 'Submissions',
      content: 'The member’s problems are grouped by stage, with direct links into the same inventory and review desks.',
    },
  ],
  myWork: [
    {
      target: '.v2-hdr',
      title: 'Your Work',
      content: 'This desk narrows the bank to contributions tied to you: problems you wrote or reviews you submitted.',
    },
    {
      target: '.v2-mywork__table',
      title: 'Contribution Table',
      content: 'Code, statement, stage, rating, and the last update sit in one row, with the column set matching the page.',
    },
    {
      target: '.v2-mywork__row',
      title: 'Open a Contribution',
      content: 'Click a row to open the problem or review it references. Nothing here is a separate copy of the bank.',
    },
    {
      target: '.v2-mywork__main',
      title: 'Statement Preview',
      content: 'The statement stays visible in the row, so you can identify the problem without opening it first.',
    },
  ],
  inventory: [
    {
      target: '.v2-invx-new',
      title: 'Add to the Bank',
      content: 'Start a new problem directly from the inventory. It opens in the Write desk with a blank draft.',
    },
    {
      target: '.v2-invx-viewbar',
      title: 'Filter & Search Desk',
      content: 'Scope the desk to ready, needs-fix, or your own work, then filter by stage, difficulty, or tags.',
    },
    {
      target: '.v2-invx-search',
      title: 'Search by ID or Text',
      content: 'Type a problem ID or a phrase from the statement. The table updates as you type.',
    },
    {
      target: '.v2-invx-header',
      title: 'The Whole Bank',
      content: 'Stage, author, code, statement, rating, and topic sit in one row. Click a statement to open the problem page.',
    },
    {
      target: '.v2-invx-row',
      title: 'Direct Navigation & Quick Preview',
      content: 'Click the statement or ID to open the full problem. Click the row’s whitespace for a quick preview without leaving the inventory.',
    },
  ],
  discussions: [
    {
      target: '.v2-disc-topbar',
      title: 'Threads and Direct Messages',
      content: 'Switch between the Threads feed and the dedicated Direct Messages workspace here. The unread badge on Direct Messages counts waiting messages.',
    },
    {
      target: '.v2-disc-feedview',
      title: 'Full-Width Thread Feed',
      content: 'Active and Archived tabs sit beside search and tag filters. Each row shows the full thread title, a canonical problem chip, tags, author, reply count, and last activity.',
    },
    {
      target: '.v2-disc-trow',
      title: 'Open a Thread',
      content: 'Click a thread to read its Opening Post card and replies. Inactive threads archive automatically and leave the Active feed.',
      action: 'click',
    },
    {
      target: '.v2-disc-opcard',
      title: 'Opening Post Card',
      content: 'The opening post is visually separate from the discussion. Its title, tags, linked problem preview, body, and reactions stay at the top while replies nest below with guide lines.',
    },
    {
      target: '.v2-disc-elastic-composer',
      title: 'Write a Reply',
      content: 'The composer grows as you write. Use @ to mention a teammate or search a problem code; problem references always show their canonical display ID.',
    },
    {
      target: '.v2-disc-tabs button:nth-child(2)',
      title: 'Direct Messages Tab',
      content: 'Open the dedicated Direct Messages tab for a clean two-pane view: conversation list on the left, chat stream on the right.',
      action: 'click',
    },
    {
      target: '.v2-disc-dmview',
      title: 'Two-Pane Messages',
      content: '1:1 and group conversations share one list with unread badges, while the selected chat stays open beside them.',
    },
  ],
  testsolveResults: [
    {
      target: '.v2-hdr',
      title: 'Test-solve Results',
      content: 'Results collect each attempt against the paper, with answers, timing, issues, and the current rating.',
    },
    {
      target: '.v2-exam-results__stats',
      title: 'The Headline Numbers',
      content: 'Problems, solvers, solve rate, and the flagged responses across the paper.',
    },
    {
      target: '.v2-exam-results__grid--head',
      title: 'Compare Problems',
      content: 'Scan solved counts, score, median time, and issue tags, then open a problem for its full statement and responses.',
    },
    {
      target: '.v2-exam-results__row',
      title: 'Open a Problem',
      content: 'The guide selects the first paper problem for you. Its statement and every solver response load in the inspector on the right.',
      action: 'click',
    },
    {
      target: '.v2-exam-results__aside',
      title: 'Solver Detail',
      content: 'Move through the paper problem by problem; drag the divider to resize the inspector.',
    },
    {
      target: '.v2-exam-response',
      title: 'Read Each Attempt',
      content: 'Expand a solver to read their work, comment, and issue tags.',
    },
  ],
  testsolve: [
    {
      target: '.v2-exam-take__problem, .v2-exam-overall',
      title: 'Read the Paper',
      content: 'The statement is presented exactly as the solver sees it. Work through the problem before using the answer field.',
    },
    {
      target: '.v2-exam-take__timer',
      title: 'Time Remaining',
      content: 'The clock follows the session’s server start time, so refreshing the page does not give you a fresh limit.',
    },
    {
      target: '.v2-exam-work',
      title: 'Your Work',
      content: 'Write the full solution here. LaTeX is supported, and the draft is saved to this tab as you go.',
    },
    {
      target: '.v2-exam-answer',
      title: 'Your Answer',
      content: 'Record the exact answer you reached. The author sees it with your work and notes.',
    },
    {
      target: '.v2-exam-flags',
      title: 'Flag an Issue',
      content: 'Mark ambiguity, typos, or calibration problems while they are fresh. Flags are attached to this problem, not the whole paper.',
    },
    {
      target: '.v2-exam-pager',
      title: 'Move Through the Paper',
      content: 'Use the pager to reach every problem in the packet. Submit from the header when the whole attempt is ready.',
    },
  ],
  drafts: [
    {
      target: '.v2-drafts__head',
      title: 'Private Drafts',
      content: 'Everything you saved but have not submitted lives here. Drafts are visible only to you until they enter review.',
    },
    {
      target: '.v2-drafts__new',
      title: 'Start Another Draft',
      content: 'Open a blank problem in the Write desk. The draft saves locally as you type, with no review notification.',
    },
    {
      target: '.v2-drafts__grid',
      title: 'Resume Where You Left Off',
      content: 'Each card carries the statement preview and the last edit time, so an unfinished proof is easy to find.',
    },
    {
      target: '.v2-draft-card',
      title: 'Open a Draft',
      content: 'Click a card to return to the Write desk. Submit it when the statement, answer, and solution are complete.',
    },
  ],
  archive: [
    {
      target: '.v2-archive-scopes',
      title: 'Three Archive Views',
      content: 'Library holds exam papers, Published holds archive entries marked for publication, and Archived holds problems removed from the active bank. The count beside each view tells you what is inside.',
    },
    {
      target: '.v2-archive-actions',
      title: 'Filter, Sort, Resize',
      content: 'Filter narrows by archive reason, or by year and round in the Hall of Fame. Click any column heading to sort by it; click again to reverse, and a third time to return to newest first. Drag the dividers in the Title and Reason headers to resize those columns for the statements you read most.',
    },
    {
      target: '.v2-archive-row.head',
      title: 'Read the Decision Trail',
      content: 'Code, title, reason, author and archive date explain why and when an entry left the active bank. The reason is the committee’s record: retired, duplicate, superseded, saved for later, or published.',
    },
    {
      target: '.v2-archive-row:not(.head)',
      title: 'Inspect or Restore',
      content: 'Click a row to open its statement and history without leaving the archive. An archived row’s restore action moves the problem back to the inventory when it is ready to return.',
    },
    {
      target: '.v2-sidebar-search-bar',
      title: 'Search from Here — or Anywhere',
      content: 'Use the universal search instead of a page-level box. Click the workspace search or press ⌘K / Ctrl+K to search problems, exams, conversations, people, and pages; matches from the page you are on appear first.',
    },
  ],
  leaderboard: [
    {
      target: '.v2-lb-tabs',
      title: 'Season Scope',
      content: 'Switch between the current season and all-time standings without losing your place on the board.',
    },
    {
      target: '.v2-lb-toolbar',
      title: 'Search the Board',
      content: 'Filter by contributor name, then read the columns for published work, endorsements, reviews, and rating.',
    },
    {
      target: '.v2-lb-tr.head',
      title: 'How the Board Is Scored',
      content: 'Each column is a contribution signal. The ordering combines them into the workspace rating shown at the end.',
    },
    {
      target: '.v2-lb-tr.podiumed',
      title: 'The Podium',
      content: 'The top three contributors for the selected period, with their strongest contribution counts called out.',
    },
    {
      target: '.v2-lb-tr.me',
      title: 'Your Standing',
      content: 'Your row is highlighted wherever you rank, so you can compare your contribution mix with the rest of the team.',
    },
  ],
  settings: [
    {
      target: '.v2-settings-themes',
      title: 'Appearance',
      content: 'Choose System, Light, or Dark. The setting applies across the workspace and follows the operating system when set to System.',
    },
    {
      target: '.v2-theme-card:not(.v2-code-card)',
      title: 'Workspace Colors',
      content: 'Tune the accent, sidebar, and main-area colors with the pickers. Reset restores the current theme’s defaults.',
    },
    {
      target: '.v2-code-card',
      title: 'Code Appearance',
      content: 'Set the LaTeX editor’s theme, font size, and weight independently from the rest of the workspace.',
    },
    {
      target: '.v2-code-preview',
      title: 'Live Code Preview',
      content: 'Changes preview here before you leave the page, so a new font size never makes the source unreadable.',
    },
  ],
  universal: [
    {
      target: 'aside.v2-side',
      title: 'Navigation Rail',
      content: 'Switch between Dashboard, Problem Inventory, Review Desk, Exams, and Workspace Settings.',
    },
    {
      target: '.v2-sidebar-search-bar',
      title: 'Quick Search (⌘K)',
      content: 'Press ⌘K or Ctrl+K anywhere to instantly jump to problems, exams, or team members.',
    },
  ],
};

function resolveTourKey(pathname, customGuideKey) {
  if (customGuideKey && PAGE_TOURS[customGuideKey]) return customGuideKey;
  if (!pathname) return 'universal';
  if (pathname === '/home' || pathname === '/dashboard' || pathname === '/') return 'home';
  if (pathname.startsWith('/inbox')) return 'inbox';
  if (pathname.startsWith('/review')) return 'review';
  if (pathname.startsWith('/problem/') && pathname.endsWith('/fix')) return 'fix';
  if (pathname.startsWith('/problem/')) return 'problemDetail';
  if (pathname.startsWith('/profile') || pathname.startsWith('/users/')) return 'profile';
  if (pathname.startsWith('/my-problems') || pathname.startsWith('/my-reviews')) return 'myWork';
  if (pathname.startsWith('/write')) return 'write';
  if (pathname.startsWith('/drafts') || pathname.startsWith('/scratchpad')) return 'drafts';
  if (pathname.startsWith('/archive') || pathname.startsWith('/library')) return 'archive';
  if (pathname.startsWith('/leaderboard')) return 'leaderboard';
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin') || pathname.startsWith('/manager')) return 'settings';
  if (pathname.startsWith('/inventory')) return 'inventory';
  if (pathname.startsWith('/discussions')) return 'discussions';
  if (/^\/exams\/[^/]+\/testsolve\/results$/.test(pathname)) return 'testsolveResults';
  if (/^\/exams\/[^/]+\/testsolve$/.test(pathname)) return 'testsolve';
  if (pathname === '/exams/new/review') return 'examEditor';
  if (pathname === '/exams/new') return 'newExam';
  if (/^\/exams\/[^/]+\/(?:edit|review)$/.test(pathname)) return 'examEditor';
  if (pathname.startsWith('/exams/')) return 'examDetail';
  if (pathname.startsWith('/exams')) return 'exams';
  return 'universal';
}

export default function PageDemoModal({ open, onClose, customGuideKey }) {
  const { pathname } = useLocation();
  const [stepIndex, setStepIndex] = useState(0);
  const [spotRect, setSpotRect] = useState(null);
  const [tipPos, setTipPos] = useState({ left: 24, top: 24, width: 320 });
  const [tipHeight, setTipHeight] = useState(190);
  const tipRef = useRef(null);

  const tourKey = resolveTourKey(pathname, customGuideKey);
  const baseSteps = PAGE_TOURS[tourKey] || PAGE_TOURS.universal;
  /* Some surfaces share a route but not a DOM: /exams/:id/testsolve shows a
     start form before a session exists, then the paper afterwards. Keep only
     the steps that can actually be spotlighted right now; fall back to the
     full tour in test/SSR environments where no page DOM is mounted. */
  const steps = useMemo(() => {
    if (!open || typeof document === 'undefined') return baseSteps;
    const present = baseSteps.filter((step) => {
      // A step marked "keep" may describe a pane that an earlier step opens.
      // A selector keeps it only when the trigger (here, a notification row)
      // exists, so an empty Inbox does not explain an empty detail pane.
      if (step.keep) {
        return typeof step.keep === 'string' ? Boolean(document.querySelector(step.keep)) : true;
      }
      if (!step.target) return true;
      return step.target.split(',').some((selector) => document.querySelector(selector.trim()));
    });
    // Keep the full tour when there is no page DOM at all (tests/SSR). A kept
    // step alone must not collapse a five-step walkthrough into one card.
    const hasRealTarget = present.some(
      (step) => step.target && step.target.split(',').some((selector) => document.querySelector(selector.trim()))
    );
    return hasRealTarget ? present : baseSteps;
  }, [open, baseSteps]);
  const currentStep = steps[stepIndex] || steps[0];
  const stepAction = currentStep?.action;
  const stepTarget = currentStep?.target;
  const isLast = stepIndex >= steps.length - 1;

  // Reset to step 0 whenever the tour is opened
  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open, tourKey]);

  // A few steps demonstrate the page instead of only pointing at it. Run the
  // action once when the step becomes active; the element is still mounted
  // under the backdrop, so a real click opens the real pane.
  useEffect(() => {
    if (!open || stepAction !== 'click' || !stepTarget || typeof document === 'undefined') {
      return undefined;
    }
    const targetEl = stepTarget
      .split(',')
      .map((selector) => document.querySelector(selector.trim()))
      .find(Boolean);
    if (!targetEl || typeof targetEl.click !== 'function') return undefined;
    const timer = setTimeout(() => {
      if (targetEl.isConnected) targetEl.click();
    }, 180);
    return () => clearTimeout(timer);
  }, [open, stepIndex, tourKey, stepAction, stepTarget]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      // Buttons inside the card handle Enter before this listener runs;
      // ignore buttons elsewhere so their native activation is not doubled.
      if (event.key === 'Enter' && event.target?.closest?.('button')) return;
      if (event.key === 'Escape') {
        onClose?.();
      } else if (event.key === 'ArrowRight' || event.key === 'Enter') {
        if (event.key === 'Enter') event.preventDefault();
        if (isLast) {
          onClose?.();
        } else {
          setStepIndex((curr) => curr + 1);
        }
      } else if (event.key === 'ArrowLeft') {
        setStepIndex((curr) => Math.max(0, curr - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, steps.length, isLast]);

  // Position recalculation
  const updatePosition = useCallback(() => {
    if (!open || !currentStep) return;
    const targetSelector = currentStep.target;
    let targetEl = null;

    if (targetSelector) {
      const selectors = targetSelector.split(',').map((s) => s.trim());
      for (const sel of selectors) {
        const found = document.querySelector(sel);
        if (found) {
          targetEl = found;
          break;
        }
      }
    }

    const tipWidth = Math.min(320, window.innerWidth - 32);
    const measuredHeight = tipRef.current?.offsetHeight || tipHeight;
    const pad = 6;
    const gap = 14;
    const margin = 16;

    if (targetEl) {
      // Bring the target into view instantly, then measure it. Smooth scrolling
      // left the spotlight chasing the page and landing in the wrong place.
      const initialRect = targetEl.getBoundingClientRect();
      if (initialRect.top < 0 || initialRect.bottom > window.innerHeight) {
        targetEl.scrollIntoView({ behavior: 'auto', block: 'center' });
      }

      const rect = targetEl.getBoundingClientRect();
      const sLeft = Math.max(0, rect.left - pad);
      const sTop = Math.max(0, rect.top - pad);
      const sWidth = Math.min(window.innerWidth - sLeft, rect.width + pad * 2);
      const sHeight = Math.min(window.innerHeight - sTop, rect.height + pad * 2);

      setSpotRect({
        left: sLeft,
        top: sTop,
        width: sWidth,
        height: sHeight,
      });

      // Place the card where it will not cover its target: below, above,
      // right, left, then clamped inside the viewport as a last resort.
      const clampTop = (value) => Math.max(margin, Math.min(value, window.innerHeight - measuredHeight - margin));
      const clampLeft = (value) => Math.max(margin, Math.min(value, window.innerWidth - tipWidth - margin));
      let tLeft = clampLeft(rect.left);
      let tTop;

      if (window.innerHeight - rect.bottom >= measuredHeight + gap) {
        tTop = rect.bottom + gap;
      } else if (rect.top >= measuredHeight + gap) {
        tTop = rect.top - measuredHeight - gap;
      } else if (window.innerWidth - rect.right >= tipWidth + gap) {
        tLeft = clampLeft(rect.right + gap);
        tTop = clampTop(rect.top);
      } else if (rect.left >= tipWidth + gap) {
        tLeft = clampLeft(rect.left - tipWidth - gap);
        tTop = clampTop(rect.top);
      } else {
        tTop = clampTop(rect.bottom + gap);
      }

      setTipPos({
        left: Math.round(clampLeft(tLeft)),
        top: Math.round(clampTop(tTop)),
        width: tipWidth,
      });
    } else {
      // Fallback: centered card
      setSpotRect(null);
      setTipPos({
        left: Math.round(Math.max(margin, (window.innerWidth - tipWidth) / 2)),
        top: Math.round(Math.max(margin, (window.innerHeight - measuredHeight) / 2)),
        width: tipWidth,
      });
    }
  }, [open, currentStep, tipHeight]);

  // The copy changes per step, so measure the card after paint. A fixed height
  // estimate could overlap the spotlight on longer steps.
  useLayoutEffect(() => {
    if (!open) return;
    const height = tipRef.current?.offsetHeight;
    if (height && Math.abs(height - tipHeight) > 1) setTipHeight(height);
  }, [open, stepIndex, tourKey, tipHeight]);

  useLayoutEffect(() => {
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    const timer = setTimeout(updatePosition, 100);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      clearTimeout(timer);
    };
  }, [updatePosition]);

  if (!open) return null;

  const handleNext = () => {
    if (isLast) {
      onClose?.();
    } else {
      setStepIndex((curr) => curr + 1);
    }
  };

  const handlePrev = () => {
    setStepIndex((curr) => Math.max(0, curr - 1));
  };

  // Handle Enter before a focused button's native activation. This keeps the
  // final "Got it" press from closing and then reopening the guide on the
  // same keypress, and keeps Next from advancing twice.
  const handleTipKeyDown = (event) => {
    if (event.key !== 'Enter') return;
    const target = event.target;
    const isPrimary = target?.closest?.('.v2-tour-btn.primary');
    if (target?.closest?.('button') && !isPrimary) {
      // Back, Skip, and Close keep their own Enter behavior.
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    handleNext();
  };

  return createPortal(
    <div className="v2-tour-backdrop" onClick={onClose}>
      {spotRect ? (
        <div
          className="v2-tour-spot"
          style={{
            left: `${spotRect.left}px`,
            top: `${spotRect.top}px`,
            width: `${spotRect.width}px`,
            height: `${spotRect.height}px`,
          }}
        />
      ) : (
        <div className="v2-tour-dim" />
      )}

      <div
        ref={tipRef}
        className="v2-tour-tip"
        role="dialog"
        aria-modal="true"
        aria-labelledby="v2-tour-title"
        style={{
          left: `${tipPos.left}px`,
          top: `${tipPos.top}px`,
          width: `${tipPos.width}px`,
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDownCapture={handleTipKeyDown}
      >
        <div className="v2-tour-tip__head">
          <span className="v2-tour-tip__step">
            Step {stepIndex + 1} of {steps.length}
          </span>
          <button
            type="button"
            className="v2-tour-tip__close"
            onClick={onClose}
            aria-label="Close tour"
          >
            <X size={14} />
          </button>
        </div>

        <h4 id="v2-tour-title" className="v2-tour-tip__title">
          {currentStep.title}
        </h4>
        <p className="v2-tour-tip__content">{currentStep.content}</p>

        <div className="v2-tour-tip__foot">
          <span className="v2-tour-tip__pips" aria-hidden="true">
            {steps.map((_, i) => (
              <i key={i} className={i === stepIndex ? 'on' : ''} />
            ))}
          </span>

          <div className="v2-tour-tip__acts">
            {stepIndex > 0 ? (
              <button
                type="button"
                className="v2-tour-btn secondary"
                onClick={handlePrev}
              >
                Back
              </button>
            ) : (
              <button
                type="button"
                className="v2-tour-btn ghost"
                onClick={onClose}
              >
                Skip
              </button>
            )}
            <button
              type="button"
              className="v2-tour-btn primary"
              onClick={handleNext}
            >
              {isLast ? 'Got it' : 'Next'}
            </button>
            <kbd
              className="v2-tour-key"
              title="Press Enter"
              aria-label="Press Enter"
            >
              <CornerDownLeft size={12} strokeWidth={2} aria-hidden="true" />
            </kbd>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
