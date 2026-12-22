/**
 * Weekly changelog entries for P.R.O.S.E.
 *
 * On every change merged or pushed to main, update this file:
 * - If the current week already has an entry, add/update highlights and summary.
 * - If entering a new week, prepend a new entry.
 */

export const CHANGELOG_TAGS = [
  { id: "all", label: "All Updates" },
  { id: "feature", label: "Features" },
  { id: "integration", label: "Integrations" },
  { id: "improvement", label: "Improvements" },
  { id: "security", label: "Security" },
  { id: "fix", label: "Fixes" },
];

export const CHANGELOG_ENTRIES = [
  {
    week: "December 21 – 27, 2026",
    date: "2026-12-21",
    isLatest: true,
    summary:
      "This week locks down accounts, billing, workspaces, demo mode, and database rules; keeps exam answer keys and source safe; hardens Scout and AI streams; adds signed Discord Go buttons with a workspace match check; adds an opt-in Scout Daily Brief on Home with Generate now, Regenerate, and brief chat; runs two-pass Scout audits of active problems in the background; splits CI into parallel test jobs; removes dead inventory, Scout, and exam code; fixes settings, test-solves, imports, search, inventory, chat, and accessibility; removes false-success checks; marks PROSE as final with staging removed; and prepares a clean AGPL-3.0-licensed public source tree.",
    highlights: [
      {
        title: "Discord Go Buttons Check Your Workspace",
        badge: "Security",
        type: "security",
        description:
          "PROSE Discord alerts now carry a Go button that opens the linked page through a signed workspace check. If the signed-in account belongs to another organization, PROSE shows an Organization does not match error and does not open the page.",
      },
      {
        title: "Scout Daily Brief: Generate Now, Regenerate, and Chat",
        badge: "New Feature",
        type: "feature",
        description:
          "Daily Brief on Home now has a Generate now button when no brief is ready, a Regenerate button at the bottom of a ready brief, and a clear note that generation may take several minutes. Members can also chat with their brief like an assistant: Scout answers from the server-built brief for their active workspace and keeps findings for different problems separate.",
      },
      {
        title: "Scout Checks Problems in the Background",
        badge: "New Feature",
        type: "feature",
        description:
          "For members with Daily Brief and Scout on, Scout reviews active problems in the background at up to five per author per day. A second, independent pass must confirm a concrete error before it appears in the author's private Daily Brief with Explain more, Go to problem, and Dismiss. Findings never show on public, inventory, review, or problem pages and send no notification.",
      },
      {
        title: "Scout Daily Brief Waits on Home",
        badge: "New Feature",
        type: "feature",
        description:
          "Turn on Daily Brief in Settings → Scout and Scout prepares a private brief on Home once every 24 hours from your workspace work, open feedback, missing answers or solutions, test-solves, and drafts. It sends no notification, needs no AI model call, and never changes a problem.",
      },
      {
        title: "Security Fixes for Accounts, Billing, and Workspaces",
        badge: "Security",
        type: "security",
        description:
          "Password resets, workspace roles, billing changes, sign-in checks, demo access, and database rules are locked down. Special workspace permissions now sit in their own section and ask for confirmation before they are granted.",
      },
      {
        title: "Demo Mode Keeps Your Data in Your Browser",
        badge: "Security",
        type: "security",
        description:
          "The public demo no longer reads real owner data or calls real moderation actions. Scout chats stay in your browser for each visitor, compile work stays in memory, and demo answers and owner screens are fixed.",
      },
      {
        title: "Exams Keep Full Answer Keys and Source",
        badge: "Fix",
        type: "fix",
        description:
          "Answer-key and solutions downloads now include real answers and proofs. Shared exam editors no longer overwrite custom source, revisions hide source from viewers, and exam slots save reliably.",
      },
      {
        title: "Scout and AI Streams Stay Safe and Reliable",
        badge: "Fix",
        type: "fix",
        description:
          "AI streams filter text as it arrives, Scout checks lock and budget rules on the server, failed replies close cleanly, and the collision checker drops unrelated formula matches.",
      },
      {
        title: "Settings, Search, Imports, and Mobile Controls Work Again",
        badge: "Improvement",
        type: "improvement",
        description:
          "Workspace settings match the server, test-solve invitations and timing work, imports keep nested TeX and negative answers, search and inventory load fresh data, and chat, TikZ, and focus controls are fixed.",
      },
      {
        title: "Repo Cleanup and Honest Build Checks",
        badge: "Improvement",
        type: "improvement",
        description:
          "Dead exam and demo copies, unused packages, and broken checks are removed. The server build now checks every file, and schema, motion, and docs checks report accurately.",
      },
      {
        title: "CI Tests Run in Parallel Jobs",
        badge: "Improvement",
        type: "improvement",
        description:
          "CI now runs the schema, route, lint, and build checks in one job, the client test suite in its own job with both cores, and the server test suite in two database-backed shards. Each job gets its own runner, so pull requests get test results faster.",
      },
      {
        title: "Dead Code and Duplicate Controls Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "Unused inventory components, old Scout UI helpers, duplicate exam checks, and their tests are removed. Settings now imports one shared set of controls instead of keeping a second copy in the page.",
      },
      {
        title: "PROSE Is Final; Staging Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "PROSE is now in its final form. Only minor fixes and maintenance changes are expected. The staging environment, its QA accounts, and its dedicated test scripts are removed; production and local development are the only environments.",
      },
      {
        title: "Public Source Tree Is Clean",
        badge: "Security",
        type: "security",
        description:
          "Personal email fallbacks and the real production database host are out of the code and tests, and self-references cover the public repository. The LICENSE file now uses the GNU AGPL-3.0, so modified versions and network services must share their source under the same license.",
      },
    ],
  },
  {
    week: "December 14 – 20, 2026",
    date: "2026-12-14",
    isLatest: false,
    summary:
      "Collision Checker no longer uses the vague “Related only” label: it now returns only Exact copy, Near copy, Same core trick with new words or Same technique, different problem, drops weak matches that share only common words or numbers, and recognizes reworded variants from their shared mathematical structure even when a problem's difficulty or tags change; Workspace search now rejects unrelated single common-word matches and ranks rare mathematical terms, equations, topics and technique tags first so related results stay relevant; Scout now runs a competition-mathematics protocol that restates the exact goal, tests small cases, checks every case and boundary, verifies the final answer and names any gap instead of guessing, while live reviews keep it hidden; Fix now places Expand Feedback in the top review status row beside Needs Review and keeps Commit changes in the bottom action bar; The problem preview sheet now centers on phones, including short landscape screens, with equal gutters on all sides; Failed Scout tool rows now show only a short failed status and hide raw input field names and internal error codes; Scout on the Fix page now keeps its problem and live draft context for display-code, dashless, lowercase and historical-alias URLs, query strings and missing page metadata; Scout now also resolves Fix URLs for problem codes whose prefix contains digits, such as 1M-0001 and O1-0003, in lowercase or dashless form; Scout Draft edit proposals now show a difficulty change inline as old → new, such as 3 → 4, instead of separate removed and added lines; Fix review now keeps Scout-applied edits when you click Resolve reports and opens the commit checklist instead of reloading the editor; Scout reads the problem's open reviews on the Fix page and must actually fix each complaint in the proposed fields; Scout now shows a user message's copy and edit buttons when you hover the space to its left, and a stopped message keeps its edit button so you can change it and resend; Discussions removes the unused Slack-style #channel rail and Create Channel dialog, and server tests now cover live Postgres thread creation, replies, auto-archive, reopen and Discord webhook delivery; the full server and client suites pass; Scout's deterministic TeX checks fuel the model audit instead of replacing general critique; the active sidebar item now keeps only its tinted row highlight and accent icon, with the separate 2px accent bar removed; the bottom Scout popup now shows “What are we working on today?” under the Scout Orb before the first message, and the line disappears as soon as you send the first message; the floating Scout dock now stays inside the main app panel when moved, so it no longer covers the sidebar, top frame or bottom status bar; it stops at a taller minimum height and its empty-state layout shrinks the orb and recent list first so the message bar never disappears; hovering the X on a bottom-bar recent chat pill now only shifts the X slightly darker in light mode and lighter in dark mode, with no background box; Scout now audits TeX and solutions strictly, catching malformed LaTeX such as $$$, \\tbar, \\mod vs \\pmod, missing $...$ delimiters, de vs DE case drift, undefined C!! notation and hand-waved casework, and never prints raw tool names such as propose_problem_edit; Stop now leaves your message and partial reply on screen with a quiet “You stopped this response.” note while keeping the composer draft you typed; returning to /scout resumes the last active thread and off-thread replies mark their row with an unread dot in the header recents menu, bottom history and sidebar; workspace_priorities now sources every priority row, repairs mismatched problem citation markers, puts punctuation before Fix CODE links and inline problem pills open ProblemPeek everywhere; Write Problem shows as a quiet eyebrow above the bubble; clicking a recent thread no longer reorders it until you send a message; the floating Scout dock has a visible header drag grip and a bottom-right resize corner; and deferred theme changes apply directly when the tab is hidden; Scout user message action icons now center vertically beside the bubble instead of sitting at its top; chat history rows now put timestamps and the hover actions button in the same right-aligned slot near the edge, with the selected check to their left and no reserved empty strip on the right; bottom-bar recent chat pills now size to their titles up to the existing max width, and hovering a pill fades its title end under the X without changing widths or shifting neighboring pills, Scout or History; Scout chat history rows now keep the time aligned at the right edge with the selected check to its left, and hovering a row swaps the time for the three-dot actions button instead of showing both; Scout user messages now show their problem context as a quiet, clickable code-only eyebrow above the bubble, using the human-readable display code instead of a legacy internal ID and opening the problem preview on click; Problem Activity now lists every review with its reviewer's real name, date, note and ratings, and review surfaces always show the reviewer's name instead of an anonymous label; the bottom-bar History hover is now a 28px squircle, Scout and recent chat hover highlights share the same reduced height, and the History button sits flush with the right gutter edge; the Scout composer's Attach button is now a squircle and its Send button is a true circle in both the bottom popup and the main Scout page; the bottom bar now shows up to three recent Scout chats in oldest-to-newest order, moves a new chat there only after the popup closes, hides Minimize on a blank new chat, lets each pill's X remove it without refilling the row, and raises the dock orb when the recent list scrolls; the blank dock is a little taller so the third recent chat is not cut off; Scout now treats currency amounts such as $15 and $20,000 as literal text and never lets an unclosed $ pair across lines; follow-up: Scout prefers the current owner of a display id over a historical alias, filters PROSE GitHub links from web citations, and splits workspace_overview counts into active, Published/Hall of Fame (publishedCount) and archived buckets using the Inventory and Archive stage rules with plain collision notes; collision checks normalise plain subscripts and years to match LaTeX corpus entries, recall external rows and show every match in the trace; workspace_overview's demo archive count matches the Archive page at 12 and aggregate counts never carry a single problem citation pill; and ideation replies strip internal gate policy wording while the quality scorecard penalises and rejects one-line formula plug-ins such as direct LTE substitution rated as a 1500 Elo problem. Scout inline problem citation pills now open the shared problem preview and duplicate problem codes no longer appear beside them; raw get_problems trace rows show friendly labels; the bottom-bar Scout Thinking Orb uses the accent blue and the dock keeps its open thread across routes; workspace priorities render fix pages as clickable links instead of raw paths; workspace_overview inventory counts match the Inventory table; archive Reason columns get more room; and retried turns keep and show the original attached problem. Scout now keeps negation and preference polarity when saving memory notes, shows readable labels in memory traces and acknowledges saves quietly; demo memory notes can be deleted, edited and cleared; non-mathematical or prompt-injection text gets a clear no-mathematical-problem result instead of a rubric score; the floating Scout dock can be dragged and resized on desktop with its geometry saved; and a revealed demo solution is available to Scout on the problem page. Scout now verifies math step by step and transcribes attached problem or solution images outside a live review instead of refusing as a companion. Corpus, rubric, exam, archive and difficulty guidance load only on matching routes or requests; the collision checker is limited to explicit similarity, originality or ideation asks; self-referential PROSE GitHub URLs are filtered from citations; live review pages still block hints, solving, verification and external search; and the stale austere demo prompt is removed. Scout's composer now has a Stop button that cancels an in-flight reply on the server too and returns your question to the box, Scout's header controls stay usable while Scout is responding, and the Scout tab in the sidebar shows an unread dot when a reply finishes while you are on another page or browser tab. Scout retries and /scout follow-ups now keep the open problem context, workspace problem rows cite inline as source pills, and Scout defaults searches to the active workspace organization. Older saved replies from the malformed problem-idea bug now show a short notice with Retry instead of raw JSON or a stale collision-check row, and migration or validation tasks that mention ideation no longer trigger the problem-idea generator or collision checker. An attached image now leaves the Scout composer as soon as the message is sent, while the pending message keeps the preview; if the send fails, the image returns to the composer. Scout message actions now sit to the left of your message in every open and saved chat instead of below it, and appear only when you hover over the message or focus its buttons. Scout chat width can now be set to Normal, Wider or Widest in Settings → Scout, and both the floating chat and the full Scout page follow the choice. An open Scout chat now shows a New chat icon at the right of its header beside the chat options menu. Scout no longer silently truncates long messages at 4,000 characters: the composer and inline editor keep the full text, show a footer counter when 200 characters or fewer remain (counting negative past the limit), and show a clear limit error while blocking sends or edits over 4,000. Pasted changelogs and release notes no longer trigger the ideation generator or collision checker, malformed ideation JSON no longer appears as a reply, and the demo archive fixture seed was removed so demo collision checks use only workspace problems. Scout inline citation pills are now 20px high so citations on wrapped lines no longer touch. The three-dot menu in Scout's chat history now opens the row actions menu without closing recent chats or opening that chat, and the row menu renders as an opaque card. Scout chat history now reopens in the dock, old chats keep their messages after long model turns, and quality audits render all seven scorecard dimensions with evidence and a human-test-solver caveat. Scout now checks every idea and draft with a Collision Checker across your workspace and all 10,874 seeded contest pairs, runs an isolated Originality Gate that rejects only an Exact copy before regenerating and labels overlaps as Exact copy, Near copy, Same core trick with new words or Related only, and scores drafts in the Problem Audit skill along seven evidence-backed quality dimensions with human-test-solver caveats; all 10,874 archive rows now carry surface and structural embeddings plus abstract cores and key mechanisms. Workspace problems now carry hidden technique tags for formulas and theorems such as Vieta's Formulas, Power of a Point and Lifting the Exponent that Scout can use without exposing them in the public API, and a manifest-driven fetcher can collect official contest problem and solution sets from HTML, PDF, LaTeX or text archives with robots.txt checks and automatic technique tagging. Scout can now search a read-only external problem corpus with hybrid keyword, surface and structural ranking, cite returned contest analogs inline, and follow a compact Contest Formats & Quality Rubric on ideation, Elo calibration and /write or /drafts audit turns. An offline script validates JSON/LaTeX archives and upserts rows by sourceUrl with NVIDIA NIM embeddings. Review surfaces now show reviewer names without exposing contact or effort details, resolved needs-work reports count toward Endorsed when an endorsement exists, and reviewed problems no longer receive stale-review prompts or inflate Inbox totals. The review desk fetches the authorized official solution and answer key after your attempt is saved, repeat reviews follow actual problem revisions, and the owner account-recovery routes are included in the route inventory. Scout now saves dock conversations so you can continue them on a full page without leaving the familiar workspace design, and in the demo workspace Scout answers each message with real work: it opens the closest matching problem, draws a TikZ figure, drafts a problem, proposes a safe TeX patch, and reviews an exam. The Scout button now sits centered in the bottom gutter instead of touching the panel above it. The demo seed now verifies the demo director's email, so the documented demo team code and password sign in to the seeded demo workspace. In the demo, Scout holds a real conversation: open questions go to the same model the live Scout uses, while problem lookups, figures, drafts, patches, filters and exam checks answer from the demo workspace's own rows, and the seeded demo workspace starts with Scout switched on. Scout's dock and page use shadcn/ui components with AI Elements patterns, with no static prompts, skill picker, step narration or rating controls. The title menu creates, renames, copies as Markdown and deletes a chat; a reply or question can be retried or edited in place with confirmation before later messages are replaced; saved summaries reach the model, long chats compact, and Markdown and TeX render with a Copy LaTeX action. The Scout button stays in the bottom gutter on the Scout page without an active tint until hovered, and the Thinking Orb marks Scout across the sidebar, settings and search. Scout now answers from the workspace instead of a fixed script: it looks up problems through tools, opens dashless or aliased codes such as ms0015, searches the inventory, reads summaries and review state, and keeps tool results as untrusted data. Its chat history marks pinned chats and shows when each chat was last used; its empty page shows a quiet title with the Thinking Orb mark and route-aware starters; images can be pasted or dropped into the composer with previews and thumbnails in the sent message; and a proposal can be approved, rejected or sent back with requested changes. The New Chat screen uses the Thinking Orbs idle orb with a clear New chat label and animated starters, chat history rows keep room to breathe with a three-dot menu and right-click actions for every chat, the report form has proper field borders and spacing, and replies support inline numbered citations. You can keep typing a follow-up while Scout is still answering, edit a message inline without a popup, delete the last message turn, ask Scout to switch dark/light/system mode, toggle the sidebar or open live chat, and keep the dock chat while navigating with recent chats and remove buttons in the dock. The Scout page now leads with a larger blinking Thinking Orb and no New chat label, the bottom Scout button carries the orb too, the problem page publishes the problem in view so Scout can answer “this problem” before reload, Scout can run web searches and cite external sources inline, and plain-text drafts are wrapped into proper LaTeX draft proposals. Scout now closes pre-reveal spoiler leaks, routes every turn through the unified tool loop, shows diff-approval cards for problem edits, keeps scoped memory in the demo, and renders currency and display math cleanly. Scout can now propose edits to the current problem while its editor is open, with one-click undo before commit and “Scout helped” recorded in revision history, activity, and stats. On phones, Scout now opens its dock as a full-screen sheet above the keyboard, clears the menu button from the Scout header, stacks the empty state without overlap, and turns the floating orb into a header New chat action on open chats. Leaving full screen on a phone now re-measures the shell so the drawer footer, full-screen button, Scout dock and composer stay above the browser controls instead of falling below the visible screen. The landing hero now starts higher under the header, so the headline and workspace preview sit closer to the top of the page instead of under a large blank gap. The bottom Scout button now opens the separate mini-chat even on the Scout page, without resetting the full-page chat behind it. Scout can now take you straight to a problem's review page, so asking it to review a problem or open its review page opens the review desk for that problem instead of its read-only page. Scout can now turn an idea into a new problem draft card on Write or Drafts, list the notes it remembers, read archived problem details with the archive reason, and keep problem edits as draft proposals for the open editor. Scout now shows each tool call inline between the reply text that explains it, with specific labels, result details and working or failed status; multi-step turns run one tool at a time, Thinking… sits below the live steps, and the timeline survives reload without duplicate web-search links. Scout replies now render fenced TikZ and LaTeX documents as diagrams while keeping the Markdown around them, ask the model for a bare tikzpicture snippet, and show a clear error, the raw source and a retry if a preview stalls or fails instead of leaving a diagram stuck on “Rendering diagram…”. Scout now groups its tool steps into one collapsible chain of thought with check circles, a vertical rail, nested source links and filter chips, with the final reply below the chain. Scout inline citations now appear as compact source pills that open a Hover Card on hover or keyboard focus with the source title, link and snippet. Scout messages now follow the AI Elements Message pattern: the person's turn is a muted bubble aligned to the right with copy, edit and delete actions underneath, the reply has its actions underneath, and fenced code blocks show the language, line numbers, syntax color and a copy button. Scout now shows each tool call as an AI Elements Task built on Trace, with a status icon, present-to-past title, running spinner and shimmer, collapsible nested details and check circles once done. Editing a Scout message now opens in a bubble with the same maximum width as the original message, with a text area that matches the bubble text, re-measures when the layout resizes, and grows to fit the whole message up to a scroll limit. Scout citations that point to workspace problems now open the problem preview popup on click instead of a new tab, while web citations still open in a new tab. Scout now treats problem stage as workflow state, not quality, so Idea, Draft and Needs Review problems stay eligible for recommendations and exam shortlists alongside reviewed problems. Scout now plans exams from the workspace stats first: it totals the slots, checks topic, difficulty and Elo supply, names thin bands and proposes a difficulty ramp for each paper before searching. Exam shortlists use topic, Elo and difficulty filters with paging, read finalist statements, avoid scanning the whole bank and never treat Ready or Endorsed as a gate for a locked paper. The Thinking Orbs on the main Scout page now use the Accent color, so the hero orb, the Scout button orb, and Scout’s waiting and diagram-loading orbs follow your chosen Accent instead of a grey tint. When you ask Scout what needs work, it now lists your own Needs Review problems as fixes with a total count, can page through more, and never tells you to review your own problem; problem searches can also filter to problems you wrote. Settings → Scout now uses card sections for custom instructions and memory, with a clear note count and controls to add, edit, export or clear notes. Scout saves useful facts and preferences from chat automatically without needing “remember this”, and memory notes no longer have a 25-note limit. Focused menus and controls now keep their rounded corners; the global focus outline no longer resets the shape of the New chat menu. When a Scout thread is open in the bottom dock, its thread pill now shows the selected state instead of the Scout button. Scout can now read many problem statements in one call and page through the whole active inventory, and it judges the hardest problem from the statements instead of Elo or difficulty metadata. Scout can now also search the archive and page every archived problem in bulk, including archive reasons, and it carries background context for major math competitions such as AMC 10/12, AIME, HMMT, SMT, BMT, LAMT, JHMT, BrUMO, CUBRMC, CMM, CMIMC and SCMC. Scout now filters demo memory notes to the active workspace, requires workspace_overview before stating topic, stage, or inventory counts, refuses direct-save demands while still showing the edit approval card, keeps inline math pipes inside Markdown table cells, and reads comment and review activity for a problem as untrusted data while honoring review visibility. The ExternalProblem corpus was seeded with 10,874 true problem+solution pairs from official AIME, HMMT, BMT, SMT, JHMT, BrUMO, SCMC, CUBRMC, CMM, CMIMC and LAMT archives; answer-key-only rounds are excluded and the seeding script reports missing years and rounds. Scout inline citations now use secondary Hover Card buttons keyed by source hostname, and the Sources fold after a reply lists title and hostname rows with an outward arrow under a globe, a Used N sources label and a chevron. TikZ snippets now accept pasted \\documentclass, \\usepackage and \\usetikzlibrary preambles and strip them automatically (with a clear message that preambles are managed for you) while keeping \\tikzset definitions above the picture; inserted diagram cards and the Edit Diagram modal now have a Delete diagram button and saving an empty source removes the card; Scout's live Write and Drafts context now includes TikZ diagrams attached with the + button; the Scout composer keeps your unsent draft when you click New Chat; the /scout hero orb now shrinks smoothly into the thinking orb instead of blinking; Draft edit proposal cards now have a Preview / Raw TeX toggle with rendered KaTeX, and Ask for Changes shows only your own change note while the previous fields travel hidden in context; the editor now supports Ctrl+Y and Cmd/Ctrl+Shift+Z redo, header Undo and Redo buttons next to Drafts, and saved-draft History matching problem revision history. Draft edit proposals now show a compact word-level diff with a few words of context and ellipses for a small edit, with a Show full diff toggle; Move to Problem is enabled on every draft and opens the draft in Write Problem instead of Problem Inventory; New problem marks Problem, Answer, Solution and Tags with red asterisks and the disabled Submit for review button explains which fields are missing; and the Difficulty slider is replaced by a resize-safe − / N / 10 / + stepper with an Easy, Medium, Hard or Olympiad badge. The collapsed sidebar now stays open while you use the account menu opened from its footer, instead of retracting behind the menu. The code appearance preview in Settings now keeps line numbers aligned at every font size and weight, including when the preview box does not change size. The Inventory table now keeps its other columns fixed when the sidebar folds or opens, so only the Problem column grows or shrinks; if a custom layout leaves no readable sliver, the widest columns share the squeeze once, and later folds still change only the fluid column. Scout context labels above your messages now open the problem, page or saved draft where you asked the question, and publishing a problem from Write Problem updates those Scout questions to the new problem code. The global search now shows Scout's Thinking Orb beside the Scout commands instead of the old compass icon. One shared `--accent-ring` token drives soft focus rings on the composer, search bar, Write, Review, Drafts, ExamEditor and Testsolve editors, Write notes, Review feedback textareas and Settings inputs, including the Members role select and Permissions filter. The active sidebar item shows a 2px accent bar and accent icon, active thread pills and Write, Preview and Archive tabs carry accent indicators, and utility links, citation hover, split dividers, resize grips and scrollbar hover use the accent. The Exams search field and view controls now stay on the same row as the status tabs when the sidebar is open, and wrap to a second row only when the panel is too narrow. Discussions now opens as a full-width Threads feed with Active and Archived tabs, tag and search filters, linked problem display codes that open ProblemPeek, and an Opening Post card above nested replies with visible Reply actions and a clean composer. A dedicated Direct Messages tab holds the two-pane conversation list and chat stream, including group conversations. Inactive threads auto-archive after 7 days by default, with a 3, 7 or 14 day workspace setting in Integrations, and a new reply reopens an archived thread. The Discord webhook now posts only when a new thread is created or an archived thread is reopened. The Scout composer Send button now stays a true circle at every window width: tablet and phone touch-target rules no longer stretch it into an oval, and the Attach button keeps the same square target. The 100-case Scout verification matrix now passes its review-lock, collision, audit, math-parsing, memory, citation and dark-contrast checks: review-locked prompts refuse hints, method comparisons, external searches and quality scores, audit the statement wording and LaTeX, collision checks flag reskinned and workspace clones, natural circular-table wording counts as mathematical, malformed TeX and hand-waved casework are flagged, and dark-mode diff green tokens keep readable contrast; Inventory problem statements now stay vertically centered beside the other columns in tablet touch layouts, with the ellipsis preserved. Scout now enforces the workspace and account switches on signals, thread edits, deletes and feedback, and password sign-in probes passkeys once with a clean 200 no-op instead of two 401s; the contest archive corpus now holds all 10,874 contest problems with embeddings in production and staging, and demo Scout can search it too. CI now runs the client and server test suites side by side on the two-core runner, so the gate finishes faster; docs-only pushes skip both workflows and feature-branch security checks no longer run twice. The sign-in screen now masks the team code by default and shows it with an eye button when needed. Scout is now on by default for every member, and only the member's own Settings → Scout switch can turn it off; the workspace, platform-owner and role switches are gone. Scout now returns creation dates with problem results and can sort newest first, so it finds and opens your most recent problem instead of asking for the code. Scout proposal decisions and reply feedback now save again: the missing database update policy for Scout messages is added. Draft edit proposal cards now survive a reload and open the right editor when approved; sending a new message after a proposal greys the old card as Unanswered and keeps its fields in Scout's context for follow-up edits. Scout now follows editor-specific LaTeX and draft-edit rules on /write, /drafts and the Fix editor: it adds $...$ and $$...$$ delimiters, replaces broken commands like \\tbar with standard LaTeX, fixes sloppy text, checks the math and keeps the problem unchanged while proposing safe draft edits; Scout can now ask up to five multiple-choice questions in one turn, each with 2 to 6 options and an Other text answer, and sends the selected answers back as the next chat message.",
    highlights: [
      {
        title: 'Collision Checker Drops Vague “Related only” Label',
        badge: 'Fix',
        type: 'fix',
        description:
          "Collision Checker no longer uses the vague “Related only” label. It now returns only real overlaps — Exact copy, Near copy, Same core trick with new words, and Same technique, different problem — and drops unrelated problems that share only common words or numbers. A reworded variant such as a changed-number raffle ticket problem is now labeled Same core trick with new words instead of Related only. The match also holds when the similar problem's difficulty and tags are changed, because shared structure decides the label.",
      },
      {
        title: 'Scout Search Ranks Related Problems Better',
        badge: 'Fix',
        type: 'fix',
        description:
          "Workspace search now ignores unrelated problems that share only a common word such as “number”. It ranks rare mathematical terms, equations, topics and technique tags first, so a query returns real matches or no results.",
      },
      {
        title: 'Scout Gets Competition-Math Rigor',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now runs a competition-mathematics protocol on every non-review turn. It restates the exact goal and constraints, tests small cases, chooses a proof method, checks every case and boundary, rejects extraneous solutions, verifies the final answer in the original problem and names any gap instead of guessing. The protocol is hidden during live reviews.",
      },
      {
        title: 'Scout Asks Multiple-Choice Questions',
        badge: 'New Feature',
        type: 'feature',
        description:
          "Scout can now ask up to five short multiple-choice questions in one reply. Each question has 2 to 6 options plus an Other text answer, and sending the answers continues the chat with them attached. The card shows your answers read-only after a reload.",
      },
      {
        title: 'Scout Cleans Up TeX in the Editor',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now follows explicit LaTeX and draft-edit rules on /write, /drafts and the Fix editor. When asked to clean up the TeX, it adds $...$ and $$...$$ delimiters, replaces broken commands such as \\tbar with standard LaTeX like \\overline and \\pmod, fixes sloppy text, defines missing notation such as n!!, checks the math and keeps the problem's givens and answer unchanged. It tries to propose a safe draft edit and asks a short question instead of forcing a change that would alter the problem.",
      },
      {
        title: 'Problem Preview Centers on Phones',
        badge: 'Fix',
        type: 'fix',
        description:
          "The problem preview sheet now centers on phones, including short landscape screens, with equal gutters on all sides. The scrim padding no longer pushes the sheet to the right and down, and the phone height follows the visible browser area.",
      },
      {
        title: 'Scout Resolves Codes With Digits',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout on the Fix page now resolves display codes whose prefix contains digits, such as 1M-0001 and O1-0003, in lowercase, dashless and query-string URLs, so the edit proposal card opens. Problem page lookup by code uses the same variants.",
      },
      {
        title: 'Fix Expand Feedback Moves to Status Row',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The Fix page now places Expand Feedback in the top review status row beside Needs Review. Commit changes stays in the bottom action bar, so the feedback button is easier to find before editing.",
      },
      {
        title: 'Scout Hides Raw Failed Tool Details',
        badge: 'Fix',
        type: 'fix',
        description:
          "Failed Scout tool rows no longer show raw input field names or internal error codes such as EDIT_UNAVAILABLE. A failed draft edit now appears as one short failed row, edit rows list only the editable fields instead of reference or rationale, and plain-English failure reasons still expand when available.",
      },
      {
        title: 'Scout Fix Page Keeps Problem Context',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout on the Fix page now resolves display codes, dashless or lowercase codes, old aliases and URLs with query strings, and restores the editor from the live draft when the page is omitted. Edit proposals and pending-card detection use the same editor check, and no longer fail with “open the editor first” on the Fix page.",
      },
      {
        title: 'Scout Difficulty Diff Shows Old → New',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Draft edit proposals now show a difficulty change inline as old → new, such as 3 → 4, instead of separate removed and added lines.",
      },
      {
        title: 'Fix Keeps Scout Edits and Review Context',
        badge: 'Fix',
        type: 'fix',
        description:
          "Clicking Resolve reports on the Fix page now opens the Commit changes checklist without reloading the editor, so Scout-applied edits stay in the form until you commit. Scout also reads the problem's open reviews on the Fix page and must make the proposed statement, answer or solution actually fix every complaint, not just mention them in the summary.",
      },
      {
        title: 'Scout Hover Actions and Stopped Message Edits',
        badge: 'Fix',
        type: 'fix',
        description:
          "Hovering the space to the left of a Scout message now shows its copy and edit buttons. When you stop a reply, your message keeps the edit button so you can change the text and resend it.",
      },
      {
        title: 'Scout Marks Old Edit Cards Unanswered',
        badge: 'Fix',
        type: 'fix',
        description:
          "Sending a new message after a Scout draft edit proposal now greys the old card as Unanswered. The card stays in the chat and Scout keeps its proposed fields in context so it can suggest a revised edit when you ask for changes or say you do not like it.",
      },
      {
        title: 'Scout Edit Cards Stay and Apply',
        badge: 'Fix',
        type: 'fix',
        description:
          "Draft edit proposals now keep their diff card after a reload. Approve opens the editor and applies the edit when needed. A new message after a proposal closes the old card so Scout can revise it.",
      },
      {
        title: 'Scout Proposal Decisions Save Again',
        badge: 'Fix',
        type: 'fix',
        description:
          "Pressing Approve, Reject or Ask for Changes on a Scout card now records the choice instead of showing “Could not record that decision.” Thumbs up and down on replies save too.",
      },
      {
        title: 'Scout Opens Your Most Recent Problem',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout problem results now include creation dates and can sort newest first. Ask Scout to open your most recent problem and it finds the latest one and offers the Go-to button instead of asking for the code.",
      },
      {
        title: 'Scout On by Default for Every Member',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now starts on for every member and only the member can turn it off in Settings → Scout. The workspace and platform-owner switches are gone, and no role can block Scout.",
      },
      {
        title: 'Team Code Hidden by Default on Sign-In',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The team code field on the sign-in screen now masks the code by default. Press the eye button in the field to show it while you check it.",
      },
      {
        title: 'Faster CI Gate and Fewer Duplicate Runs',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The CI gate now runs the client and server test suites side by side on the two-core runner instead of one after the other. Security checks no longer run twice on feature branches, and docs-only changes skip CI and security runs.",
      },
      {
        title: 'Scout Archive Search, Scout-Off Gates and Clean Sign-In',
        badge: 'New Feature',
        type: 'feature',
        description:
          "Scout now searches a read-only archive of 10,874 contest problems with embeddings in production and staging, including the public demo. Scout also honors the Scout-off switch on workspace suggestions, thread edits, deletes and feedback, and password sign-in probes passkeys once with a clean 200 no-op instead of two 401 errors.",
      },
      {
        title: 'Inventory Problem Statements Center in Tablet Mode',
        badge: 'Fix',
        type: 'fix',
        description:
          "Problem statements in the Inventory table now sit vertically centered with the Stage, Author, Code, Elo and Tags columns on tablets and touch layouts. Long and math-heavy statements still end with an ellipsis.",
      },
      {
        title: 'Discussions Cleanup and Green Test Suite',
        badge: 'Fix',
        type: 'fix',
        description:
          "The dead Slack-style #channel rail and Create Channel dialog are gone from Discussions. Server integration tests now exercise real thread routes for creation, replies, 7-day auto-archive, reopen and Discord webhook delivery, while Scout's deterministic TeX checks feed into the model audit rather than short-circuiting novel critique.",
      },
      {
        title: 'Active Sidebar Row Keeps Only Its Highlight',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The active sidebar item no longer draws a separate 2px accent bar on its left edge. The tinted row fill and accent icon alone mark the current page.",
      },
      {
        title: 'Scout Verification Matrix Hardening',
        badge: 'Fix',
        type: 'fix',
        description:
          "Review-locked Scout prompts now refuse hints, method comparisons, similarity searches and quality scores deterministically and audit the statement's wording and LaTeX without hints. Collision checks catch reskinned and workspace clones, natural circular-table wording counts as mathematical, malformed TeX and hand-waved casework are flagged, and dark-mode diff green tokens keep readable contrast.",
      },
      {
        title: 'Scout Popup Greets You Before the First Message',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The bottom Scout popup now shows “What are we working on today?” under the Scout Orb before the first message. The line disappears as soon as the first message is sent, so the empty popup no longer looks bare.",
      },
      {
        title: 'Scout Send Button Stays a Circle',
        badge: 'Fix',
        type: 'fix',
        description:
          "The Scout composer Send button now stays a true circle at every window width. Tablet and phone touch-target rules no longer stretch its height into an oval, and the Attach button keeps the same square target.",
      },
      {
        title: 'Discussions Becomes Threads and Direct Messages',
        badge: 'Feature',
        type: 'feature',
        description:
          "Discussions now uses a full-width Threads feed with Active and Archived tabs, tag and search filters, canonical problem chips and a Reddit-style Opening Post with nested replies. A dedicated two-pane Direct Messages tab holds one-to-one and group chats. Threads auto-archive after 7 days of inactivity by default (3, 7 or 14 days in Settings), replying reopens an archived thread, and the Discord webhook fires only for new threads and reopened threads.",
      },
      {
        title: 'Exams Search Stays Beside the Tabs',
        badge: 'Fix',
        type: 'fix',
        description:
          "The Search exams field and view controls now stay on the same row as the Current, All and Published tabs when the sidebar is open. The tab row no longer shrinks or wraps inside itself; the toolbar wraps to a second row only when the panel is too narrow for one row, while phones keep the stacked search row.",
      },
      {
        title: 'Accent Marks Actions, Focus and Active States',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The accent colour now marks every Scout orb, including the dock header and active thinking row, and fills the composer Send button only when there is text to send. Soft accent rings driven by one shared `--accent-ring` token mark focus on the composer, search bar, Write, Review, Drafts, ExamEditor and Testsolve editors, Write notes, Review feedback textareas and Settings inputs, including the Members role select and Permissions filter; the active sidebar item shows an accent icon on its tinted row, active thread pills and Write, Preview and Archive tabs carry accent indicators, and utility links, citation hover, split dividers, resize grips and scrollbar hover use the accent. Submit for review, Go to problem and modal primary buttons share the accent fill, and diff cards, status badges and topic tags keep their semantic colours.",
      },
      {
        title: 'Search Bar Uses the Scout Thinking Orb',
        badge: 'Fix',
        type: 'fix',
        description:
          "The Scout conversations and Open Scout commands in the global search now show Scout's Thinking Orb mark instead of the old compass icon, matching the sidebar and bottom Scout button.",
      },
      {
        title: 'Scout Context Links Go Back and Follow Published Problems',
        badge: 'Fix',
        type: 'fix',
        description:
          "The small context label above a Scout question is now clickable even when it says Write Problem, and it opens the problem, page or saved draft where you asked the question instead of a preview. When you publish a problem from Write Problem, Scout questions from that draft update to the new problem code and link back to the published problem.",
      },
      {
        title: 'Inventory Columns Stay Put When Sidebar Folds',
        badge: 'Fix',
        type: 'fix',
        description:
          "Folding or opening the sidebar in Problem Inventory now changes only the Problem statement column width. The remaining columns keep their chosen widths and the visible column set stays the same, instead of every column shrinking or stretching and Date reappearing. When a custom layout leaves no readable width for Problem, the widest columns share the squeeze once, and later folds still change only the fluid column.",
      },
      {
        title: 'Code Preview Line Numbers Track Font Size',
        badge: 'Fix',
        type: 'fix',
        description:
          "Changing the code font size or weight in Settings → Appearance now remeasures every mounted editor, so line numbers stay aligned with the code at every size instead of keeping the old row spacing.",
      },
      {
        title: 'Sidebar Peek Stays Open Over Account Menu',
        badge: 'Fix',
        type: 'fix',
        description:
          "A collapsed sidebar opened by hover now stays open while you use the account menu in its footer. Moving the pointer into the Docs, Settings, theme or Sign out menu no longer counts as leaving the sidebar.",
      },
      {
        title: 'Drafts and Write Problem QA Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Small Draft edit proposals now show a compact word-level diff with ellipses and a Show full diff toggle. Move to Problem works on any draft and opens it in Write Problem instead of Problem Inventory. New problem marks required fields with red asterisks and its disabled Submit for review button lists missing fields. The Difficulty slider is replaced by a resize-safe stepper with a tier badge.",
      },
      {
        title: 'TikZ, Editor and Scout QA Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Pasted TikZ preambles are stripped with a clear message, \\tikzset definitions above the picture are kept, + attached diagrams now reach Scout on Write and Drafts, and inserted diagrams can be deleted from the card or the edit modal. New Chat keeps your composer draft, the hero orb shrinks smoothly into the thinking orb, Draft edit proposals have a rendered Preview toggle, Ask for Changes shows only your note, and the editor gains Ctrl+Y redo, header Undo/Redo buttons and Draft History.",
      },
      {
        title: 'Scout Dock Bounds and Minimum Size',
        badge: 'Fix',
        type: 'fix',
        description:
          "The floating Scout dock now stays inside the main app panel when moved, so it no longer covers the sidebar or bottom bar. It also stops at a taller minimum size and its empty-state layout shrinks the orb and recent list first, so the message bar never disappears.",
      },
      {
        title: 'Recent Chat X Hover Is a Quiet Color Shift',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Hovering the dismiss X on a recent chat pill now only shifts the X slightly darker in light mode and lighter in dark mode, with no oversized background box.",
      },
      {
        title: 'Scout Audit, Stop, Citations and Dock QA Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Problem Audit now catches malformed LaTeX ($$$, \\tbar, \\mod vs \\pmod, missing $...$ delimiters, de vs DE), undefined C!! notation and hand-waved casework, and never prints raw tool names such as propose_problem_edit. Stop keeps your message and partial reply with a quiet stopped note and leaves your composer draft alone. Returning to /scout resumes your last thread, off-thread replies show unread dots in the header recents menu and bottom history, workspace priorities source every row, repair mismatched problem citations and open ProblemPeek, Write Problem is a quiet eyebrow, recents reorder only when a message is sent, and the dock has a visible drag grip and resize corner.",
      },
      {
        title: 'Scout Message Action Icons Centered',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Copy, edit and delete icons on Scout user messages now sit centered vertically beside the bubble instead of at the top, so they line up with both single-line and multi-line messages.",
      },
      {
        title: 'Scout History Row Right Slot Alignment',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Chat history rows now place timestamps and the hover actions button in the same right-aligned slot near the edge, removing the empty strip on the right. The selected check stays to the left, and hovering swaps time for dots without shifting the row.",
      },
      {
        title: 'Scout Recent Chat Pills Size to Content',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Bottom-bar recent chat pills now shrink to fit each title up to the existing max width instead of every pill taking the full width. Hovering a pill shows its X and fades the title end in place, so neighboring pills, Scout and History never move.",
      },
      {
        title: 'Scout History Row Time and Hover Dots',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Chat history rows now show the selected check to the left of the time so timestamps stay aligned across every row. Hovering a row replaces its time with the three-dot actions button in the same slot, removing the extra gap and visual clutter.",
      },
      {
        title: 'Scout User Context Eyebrow',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Problem context on Scout user messages is now a quiet 11px eyebrow above the bubble with a small file icon and just the display code, such as DR-0005. The bubble stays pure message text, the context is never shown as a legacy internal ID, and clicking the code opens the problem preview.",
      },
      {
        title: 'Reviews in Activity and Real Reviewer Names',
        badge: 'Fix',
        type: 'fix',
        description:
          "Problem Activity now shows every review with the reviewer's name, date, note and ratings instead of leaving reviews out. Review cards, the Reviews rail and the fix desk always show the reviewer's real name and never an anonymous label.",
      },
      {
        title: 'Scout Bottom Bar Squircle Hover and Right Alignment',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The History button in the bottom bar now has a 28px squircle hover instead of a tall rectangle, and the hover highlight on Scout and recent chat pills uses the same reduced height. The History button also sits flush with the right gutter edge.",
      },
      {
        title: 'Scout Composer Squircle and Circle Buttons',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The Attach (+) and Send (arrow) buttons in the Scout composer now have crisp square targets: Attach is a squircle instead of a rounded rectangle, and Send is a true circle instead of an oval. The same shapes apply to the bottom popup and the main Scout page.",
      },
      {
        title: 'Scout Bottom Bar Recent Chats and Dock Scroll',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The bottom bar now shows up to three recent Scout chats in oldest-to-newest order before the Scout and History buttons. Clicking a recent chat opens it and adds it to the bottom row, a pill's X removes it without bringing in a replacement, and a new chat appears in the row only after the popup closes. The blank dock is a little taller so the third recent chat is not cut off, scrolling down raises the orb and expands the recent list, Minimize moves the open chat into the bottom row, and Minimize is hidden on a blank new chat where Close does the same job.",
      },
      {
        title: 'Scout Math, Collision and Citation QA Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Currency amounts like $15 and $20,000 stay literal, inline $ math no longer desyncs across prose or lines, and trailing dollar signs are removed. Collision checks normalise plain subscripts and years (a0/an/an-1/a3/year) to match LaTeX corpus entries, search the external corpus with the normalised statement, and keep all five matches visible in the trace instead of splitting matches into Used sources. Demo workspace_overview reports 12 archived problems like the Archive page, aggregate counts never get a single problem citation pill such as CP-0005, and ideation replies strip internal gate policy wording while the quality scorecard penalises one-line formula plug-ins such as direct v_7(3^n + 4^n) LTE substitution rated as 1500 Elo.",
      },
      {
        title: 'Scout Citation, Dock and Retry QA Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout inline problem citation pills now open the shared problem preview sheet, and a bare problem code next to its own pill is removed so codes never repeat. Tool traces show friendly labels such as Read 3 problems and Reading active inventory... instead of raw get_problems, the bottom-bar Scout orb uses the accent blue, and an open dock keeps its thread when you change pages. workspace_priorities renders fix pages as clickable Fix CODE links instead of raw paths, workspace_overview inventory counts match the Inventory table, Archive gives the Reason column more room, and retried turns keep and display the problem attached to the original question.",
      },
      {
        title: 'Scout Memory, Scorecard and Dock Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout keeps negation and preference polarity when saving memory notes, shows readable labels in memory traces and acknowledges saves without repeating them. Demo memory notes can now be deleted, edited and cleared. Non-mathematical or prompt-injection text gets a clear no-mathematical-problem result instead of a rubric score and skips the collision checker. The floating Scout dock can be dragged from its header and resized from its edges or corners on desktop, with its geometry saved in localStorage. A revealed demo solution is now available to Scout on the problem page.",
      },
      {
        title: 'Scout Prompt and Trigger Cleanup',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now checks math step by step and transcribes attached problem or solution images outside a live review instead of declining as a companion. Corpus, rubric, exam, archive and difficulty guidance load only on matching routes or requests, the collision checker is limited to explicit similarity, originality or ideation asks, placeholder PROSE GitHub links no longer render as contest citations, and live review pages still block hints, solving, verification and external search.",
      },
      {
        title: 'Scout Stop Button and Unread Dot',
        badge: 'Feature',
        type: 'feature',
        description:
          "A Stop button in the Scout composer cancels a reply partway through and puts your question back in the box. Header controls stay enabled while Scout responds, and the Scout tab in the sidebar shows an unread dot when a reply finishes while you are away.",
      },
      {
        title: 'Scout Broken Idea Reply Cleanup',
        badge: 'Fix',
        type: 'fix',
        description:
          "Older saved replies from the malformed Scout problem-idea bug no longer show raw JSON, broken math formatting or a collision-check row. They now show a short notice with Retry, and migration or validation tasks that mention ideation no longer trigger the problem-idea generator or collision checker.",
      },
      {
        title: 'Scout Message Action Placement Fix',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout's copy, edit and delete buttons now get their left-of-bubble placement directly from Scout's message styles, so the buttons stay to the left of your message instead of falling below it even in older cached pages or reopened chats. They stay hidden until you hover over the message or focus a button with the keyboard, and remain visible on touch screens.",
      },
      {
        title: 'Scout Chat Width Setting',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Settings → Scout now has a Scout chat width control with Normal, Wider and Widest options. Normal keeps the current width, and the wider choices apply to both the floating Scout chat and the full Scout page.",
      },
      {
        title: 'Scout Message Actions on Hover',
        badge: 'Polish',
        type: 'improvement',
        description:
          "Scout copy, edit and delete buttons for your messages now stay to the left of the message bubble in every open and saved chat instead of below it. They stay hidden until you hover over the message bubble or its buttons, or focus a button with the keyboard, and remain visible on touch screens.",
      },
      {
        title: 'Scout Attachment Clears on Send',
        badge: 'Fix',
        type: 'fix',
        description:
          "An attached image now leaves the Scout composer as soon as the message is sent, while the pending message keeps the preview. If the send fails, the image returns to the composer.",
      },
      {
        title: 'Scout Message Limit, Counter and Demo Archive Removal',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout no longer truncates long messages at 4,000 characters. The composer and edit fields keep the full text, show a footer counter when 200 characters or fewer remain, count below zero past 4,000, and show a clear limit error while blocking sends or edits over the limit. Pasted changelogs and release notes no longer trigger the ideation generator or collision checker, malformed ideation JSON no longer appears as a reply, and the demo archive seed was removed so demo collision checks use only workspace problems.",
      },
      {
        title: 'Scout Thread Context, Workspace Citations and Default Workspace',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout turns now save a small, sanitized page context snapshot on the user message, so retrying or editing a question after opening the chat on /scout restores the original problem, contest and draft statement; older threads recover the problem id when their recorded turn saved one. workspace_overview returns citable source rows in the same order as its problems, stored traces keep every returned source so citations past five resolve after reload, and inline citations use the reference pill button with a rounded hover card. Scout also receives the active workspace name and defaults workspace searches to the current organization instead of assuming LAMT.",
      },
      {
        title: 'Scout Inline Citations and Sources Rebuild',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout inline citations now use a secondary xs Button trigger keyed by source hostname instead of a tiny custom pill, with a compact Hover Card that shows the source title and a link to the source plus a screen-reader new-tab note. Sources after a reply now collapse under a globe icon, a Used N sources label and a chevron; opening shows title | hostname rows with an outward arrow beside a thin vertical guide line, without a boxed card, dividers or snippets.",
      },
      {
        title: 'Scout Chat Motion and Collision Checker Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "The middle composer on a new Scout chat now animates down to the bottom while the large hero orb flies into the small thinking orb, and the bottom Scout popup opens with a floating orb in its center that animates into the thinking row when a message is sent. Collision replies now use plain labels — Exact copy, Near copy, Same core trick with new words and Related only — and stop exposing internal codes, seeded-pair counts or matching mechanics. The Idea check now treats the archive as a collision checker that flags and permits overlaps whenever the problem is not the exact same question, rejects only an Exact copy, keeps stating what is new, and suggests AoPS or a web search for high-risk ideas; the scorecard and audit guidance use the same plain labels and Evan Chen, Vincent Trang, ZDM and Sam Vandervelde quality guidance.",
      },
      {
        title: 'Scout Chat History, Dock and Scorecard Fixes',
        badge: 'Fix',
        type: 'fix',
        description:
          "Saved Scout chats now reopen in place from the bottom history and active pill without leaving the page, the active thread pill stays in sync, and empty saved chats show an explicit no-messages notice instead of falling back to the start view. Long Scout turns now persist messages reliably because the default RLS transaction timeout is 10 minutes. Quality audits now render the bounded seven-dimension scorecard with scores, quoted statement/solution evidence and the human-test-solver caveat in the tool trace on live and reloaded threads.",
      },
      {
        title: 'Scout Collision Checker, Originality Gate and Problem Audit',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout's find_similar_problems is a Collision Checker that extracts setup, givens, goal and solution mechanism, searches both your workspace (active, archived and drafts) and the local contest archive by statement and structure, and labels matches as Exact copy, Near copy, Same core trick with new words or Related only with contest, year, round, number and sourceUrl. Ideation runs a separate Originality Gate: the generator never sees external solutions, only an Exact copy is rejected and regenerated, Near copy and Same core trick matches are flagged and permitted when it is not the exact same question, and survivors state what is new and cite closest surviving analogs via source_url. On /write and /drafts, the new Problem Audit skill calls score_problem_quality to score clarity, novelty, surprise, solution_quality, approachability, difficulty_fit and contest_balance with statement and solution evidence, and labels difficulty and gettable quality as estimates needing human test-solvers. All P0 REVIEW_LOCK blockers and hiddenTags stripping remain in place.",
      },
      {
        title: 'All AIME and Contest Archive Problems Seeded',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The ExternalProblem corpus now holds 10,874 true problem+solution pairs from official public archives: every AIME exam plus HMMT, BMT, SMT, JHMT, BrUMO, SCMC, CUBRMC, CMM, CMIMC and LAMT since inception. Each row keeps its official source link, year, round and problem slot, with deterministic technique tags and Elo anchors; answer-key-only rounds are excluded and the archive seeding script records every missing year or round.",
      },
      {
        title: 'Hidden Technique Tags and Contest Archive Fetching',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Workspace problems now carry internal hiddenTags for formulas and theorems such as Vieta's Formulas, Power of a Point and Lifting the Exponent. Scout uses them in search and problem reads without showing them in the public problem API. A manifest-driven fetcher checks robots.txt, parses official HTML, PDF, LaTeX and text problem and solution sets, and writes archives for ingestion; a backfill script tags existing workspace problems.",
      },
      {
        title: 'Scout Searches an External Problem Corpus',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout can call search_external_problems to find contest analogs with hybrid keyword, surface and structural ranking, cite returned sourceUrl rows inline with hover cards, and use a compact Contest Formats & Quality Rubric on ideation, Elo calibration and /write or /drafts audit turns. Before pitching a new problem idea, Scout checks the corpus and names the closest analog even when it is only a partial match. The offline ingestion script validates JSON or LaTeX archives and upserts rows by sourceUrl with NVIDIA NIM embeddings.",
      },
      {
        title: 'Scout Fixes Counts, Direct Saves, Tables and Comments',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout now filters demo memory notes to the active workspace, calls workspace_overview before stating topic, stage, or inventory counts with exact main Inventory totals, refuses direct-save demands while still emitting the edit approval card, keeps math pipes such as |x| intact inside Markdown table cells, and reads comment and review activity through get_problem as untrusted data, showing reviews only to the author, a submitted reviewer, or a member who can read reviews.",
      },
      {
        title: 'Scout Reads the Archive and Knows Math Competitions',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout can now search the archive and page every archived problem in bulk with get_problems scope \"archived\" or \"all\", including archive reasons. It also knows the main math competitions such as AMC 10/12, AIME, HMMT, SMT, BMT, LAMT, JHMT, BrUMO, CUBRMC, CMM, CMIMC and SCMC, and uses web search for current rules and dates.",
      },
      {
        title: 'Scout Reads the Whole Inventory in Bulk',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout can now read up to 20 problem statements in one call with get_problems, page through every active problem, and use up to 32 tool steps. It can batch independent reads instead of stopping after 8 calls. When you ask for the hardest problem, it reads the statements and judges the mathematics instead of ranking by Elo or difficulty metadata.",
      },
      {
        title: 'Open Dock Thread Pill Shows Selection',
        badge: 'Fix',
        type: 'fix',
        description:
          "When you open a Scout thread in the bottom dock, the thread pill now shows the selected state instead of the Scout button. The Scout button stays selected only when the dock is on a new chat.",
      },
      {
        title: 'Focused Menus Keep Rounded Corners',
        badge: 'Fix',
        type: 'fix',
        description:
          "The New chat menu and other rounded controls no longer turn into sharp rectangles when they receive keyboard focus. The global focus outline now leaves each control's own corner radius in place.",
      },
      {
        title: 'Scout Settings and Memory Rebuilt',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Settings → Scout now uses the same card layout as the rest of Settings: a master Scout switch, a custom instructions card with a large text area and character count, and a Memory card with a note count, a clear on/off switch, and controls to add, edit, export or clear notes. Scout saves useful facts and preferences from chat automatically without needing “remember this”, and memory notes no longer have a 25-note limit; every saved note reaches the prompt.",
      },
      {
        title: 'Scout Lists Your Own Problems That Need Work',
        badge: 'Fix',
        type: 'fix',
        description:
          "When you ask Scout what needs work, it now separates your own Needs Review problems from problems waiting for your review. It gives the total count and codes for your own fixes, links each one to its fix page, and never tells you to review your own problem. If you have more than 12, Scout says more exist and pages through them. Problem searches can also filter to problems you wrote.",
      },
      {
        title: 'Scout Thinking Orbs Follow Your Accent',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The Thinking Orbs on the main Scout page now use your chosen Accent color instead of a grey tint. The empty-page hero orb, the Scout button orb, the Thinking… indicator while Scout works, and the diagram-rendering orb all follow the Accent from Settings → Appearance in light, dark and custom themes.",
      },
      {
        title: 'Scout Plans Exams From the Stats First',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now answers exam-planning questions from the workspace stats first: it totals the slots, checks topic, difficulty and Elo supply, names thin bands and proposes a difficulty ramp for each paper before searching. Exam shortlists use topic, Elo and difficulty filters with paging, read finalist statements, avoid scanning the whole bank and never treat Ready or Endorsed as a gate for a locked paper.",
      },
      {
        title: 'Scout Recommends Problems from Every Stage',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout now treats stage as workflow state, not a quality score. Recommendations and exam shortlists consider Idea, Draft and Needs Review problems with reviewed ones, and Scout reads each statement before judging fit instead of skipping unreviewed problems.",
      },
      {
        title: 'Problem Citations Open the Preview Popup',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout citations that point to workspace problems now open the problem preview popup on click instead of a new tab. Web citations still open in a new tab and announce it for screen readers.",
      },
      {
        title: 'Scout Edit Box Matches the Message Bubble',
        badge: 'Fix',
        type: 'fix',
        description:
          "Editing a Scout message now opens in a bubble with the same maximum width as the message you are changing. The text area matches the message text, grows to show the whole message as you type, re-measures when the layout resizes, and scrolls only very long drafts.",
      },
      {
        title: 'Scout Steps Render as Tasks',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout tool calls now render as AI Elements Tasks built on Trace: each row has a status icon and a title in the present tense while running and the past tense when done. Running rows stay open with a spinner and shimmering title, completed rows show a check circle and close, and clicking a row reveals its nested rail of source links, chips, details and result counts while the final reply stays below.",
      },
      {
        title: 'Scout Messages Match AI Elements',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout turns now use the AI Elements Message pattern. The person's message sits in a muted right-aligned bubble with quiet actions underneath, reply actions sit below the reply, and code blocks show the language, line numbers and a copy button.",
      },
      {
        title: 'Scout Citations Open in Hover Cards',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout inline citations now sit in the sentence as compact source buttons. Hover over or focus one to see a Hover Card with the source title, link and snippet, while external links open in a new tab and keep a clear screen-reader note.",
      },
      {
        title: 'Scout Shows a Grouped Chain of Thought',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now groups its tool steps into one collapsible chain titled “Researched in N steps”, with a vertical rail, check circles, nested source links, file chips and per-step chevrons. The final reply stays below the chain, and a failed or working step shows its own status.",
      },
      {
        title: 'Scout Renders TikZ and Markdown Reliably',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout replies now replace a fenced LaTeX or TikZ block with the rendered diagram and keep the Markdown around it, so raw backticks and document wrappers no longer leak into the reply. Scout asks for a bare tikzpicture snippet, and a failed or stalled preview shows the error, the source code and a Try again button instead of sitting on “Rendering diagram…”.",
      },
      {
        title: 'Scout Replies Between Tool Calls',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now shows each tool call inline in the order it happened, with reply text between the steps, specific labels, details and working or failed status. Multi-step requests run one tool at a time so Scout can comment after each result, Thinking… sits below the live steps, and the timeline stays on the saved reply after reload. Web-search links appear once in Sources instead of being repeated under the tool call.",
      },
      {
        title: 'Scout Drafts New Problems and Lists Saved Notes',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout can now turn an idea into a new problem draft from Write or Drafts, shown as a draft card you choose to open in Write. Scout can also list the notes it remembers, read archived problem details with the archive reason, and keep every problem edit as a draft change you approve in the open editor.",
      },
      {
        title: 'Scout Opens a Problem Review Page',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout can now take you straight to a problem's review page instead of only its read-only problem page. Ask Scout to review a problem, or accept an offer to open it for review, and its button opens that problem on the review desk where you can submit your work.",
      },
      {
        title: 'Scout Mini-Chat Opens on the Scout Page',
        badge: 'Fix',
        type: 'fix',
        description:
          "The bottom Scout button now opens the separate mini-chat on every page, including the Scout page, without resetting the full Scout chat behind it. Each open starts a fresh mini-chat, and a minimized mini-chat resumes from its active-thread pill.",
      },
      {
        title: 'Landing Hero Sits Higher',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The landing page hero now starts closer to the header, so the headline, subtitle and workspace preview sit higher on the page and the large blank band above the headline is gone.",
      },
      {
        title: 'Phone Layout Recovers After Full Screen',
        badge: 'Fix',
        type: 'fix',
        description:
          "Leaving full screen on a phone no longer leaves the bottom of the workspace hidden under the browser controls. The shell now measures the visible viewport, so the drawer footer, full-screen button, Scout dock, and composer stay on screen after full-screen transitions.",
      },
      {
        title: 'Scout Is Clean on Phones',
        badge: 'Fix',
        type: 'fix',
        description:
          "On phones, the Scout dock opens as a full-screen sheet above the keyboard, the Scout page header clears the menu button, and the empty state stacks a 200px orb, composer, and readable suggestions without overlaps. The floating Scout button hides when it has no job and becomes a New chat action in the header on an open chat.",
      },
      {
        title: 'Scout Edits the Open Problem with Undo and History',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "While the problem editor is open, Scout proposes field-level edits to the current problem as a diff card, applies approved changes locally, and offers one-click Undo before commit. Read-only problem pages refuse the edit tool and point to Edit Problem, and commits made with Scout record “Scout helped” in revision history, activity, and stats.",
      },
      {
        title: 'Scout Spoiler Gates and Unified Tool Loop',
        badge: 'Security',
        type: 'security',
        description:
          "Review pages never request or stream model reasoning, problem endpoints withhold answers and solutions until the explicit split reveal, and get_exam enforces exam access inside the tool. Deterministic regex routing no longer intercepts prompts: every live and demo turn runs the unified eight-step model tool loop, with graceful final synthesis at the step cap.",
      },
      {
        title: 'Scout Edit Approvals, Memory and Rendering',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout proposes problem edits as field-diff cards with Approve, Reject and Ask for Changes on /write and /drafts, saves and deletes scoped memory notes in the demo, shares the exact leaderboard scoring used by the board, reports UI actions as applied, resolves fuzzy IDs like dr-5 to DR-0005, and renders currency values and display math environments correctly.",
      },
      {
        title: 'Scout Streams and Guides',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout's pending ThinkingDots are twice as big and centred, and its TikZ prompt now asks for a single tikzpicture with no package wrappers; Scout now opens with a smaller static (non-blinking) ambient Thinking Orb behind the vertically centred composer and live workspace signal rows instead of generic starters, streams replies with a simple tool-call trace (no thinking text), renders compiled TikZ diagrams inline in both problem pages and Scout replies (including problem-code navigation replies with the full statement), and generates every requested diagram through the model with no seeded figures or default triangle, and applies UI actions like theme changes or the sidebar toggle as their tool calls happen; every turn runs Deep reasoning, the sidebar and bottom Scout marks stay still, the phone bottom bar is just the quiet 44px circular Scout orb, the account chip shows only your name with no rating anywhere, the idle Scout orb is 1.5× larger and fades out above an opaque grey composer, signal rows are compact and conversations start at the top, the hero orb animates at the full 60Hz refresh, the composer sits vertically centred on desktop and phone, while desktop matches Linear with a shorter 168px active-thread pill whose × overlays the fading end of the AI-generated chat name only on hover (recent-dock rows put their time at the far right and swap it for × on hover), the Scout toggle (which starts a fresh New chat on the Scout page and from the bottom bar) and a Linear-style day-grouped Chat history popover rendered above everything (plain rows, only the current chat subtly highlighted), with the bottom pill kept in sync with opened, cleared and new chats on the full Scout page and browser Back/Forward, and every sidebar icon now sits on the same 24px column with an 8px gap to its label (Live Chat included, in the nav's 500 weight) while the resize hint stays inside the panel's rounded top and bottom edges, while Scout's web search now returns relevant DuckDuckGo results with decoded links, entities and hostname source labels, and its tool-call trace shows each search query with linked top results and a +N more row like Perplexity, Scout's tool trace counts each call once as plain grouped rows below the ThinkingDots, Scout now uses the model's 16,384-token output ceiling and compacts around 200K tokens inside its 260K context window, the bottom Scout button focuses the composer on the Scout page, and the demo workspace keeps Scout conversations and notes across code updates; the server scopes each answer/solution reveal to the account and workspace and returns only the fold you opened, even to authors. The active problem's TikZ diagram is compiled to a PNG for the vision model in both the live and demo workspaces. Scout stops cutting off answers at a short token cap, points problem-view edits to Edit Problem, and lets authors and managers read the visible solution and answer in context. Draft metadata renders its LaTeX, the composer and draft card have stronger contrast, and Scout has workspace-priorities and similar-problem tools with companion guidance instead of taking over the member's work. Compound requests chain theme, lookup and navigation in one turn, GFM tables render as tables, TikZ statements travel with the problem context, and explicit preferences persist as user-global memories across workspaces. The sidebar Scout entry and its Settings and Customize-sidebar rows now use the Thinking Orb instead of the compass. Draft creation is limited to the editor, and the Write page buffer travels inside an explicit untrusted-draft block so Scout audits the literal text instead of ignoring it. The idle Thinking Orb now blinks only while its Scout sidebar item or bottom button is selected; everywhere else it rests in the non-blinking idle look. Scout receives a problem's solution or answer only after that fold's Reveal request is recorded by the server, even for authors and managers, and opening Answer never carries the solution. Every Scout chat turn now enters the model's tool loop instead of a regex router, so navigation, theme, sidebar and live-chat requests become real tool calls, and compound requests run their tools in order before Scout reports back. Scout can read the workspace name, tournament list, exam slots and their problem codes, the archive, the leaderboard with your own rank, and your inbox, and the demo workspace answers who you are and which workspace you are in. Reasoning streams separately from the answer, the Thinking Orbs move through reasoning, searching and using states while tools run, and Markdown tables keep their cells and scroll correctly instead of breaking apart.",
      },
      {
        title: 'Scout Knows the Page and Searches the Web',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout's new chat now shows a larger blinking Thinking Orb with no New chat label, and the bottom Scout button carries the orb too. The problem page supplies the visible problem as context, Scout can search the web for competition papers and cite sources inline, and plain-text drafts become proper draft proposals with the statement, answer and solution fields. Scout replies now stream token by token in live and demo chats, the composer and artifact cards have stronger contrast, draft metadata renders its LaTeX, the problem view points edits to Edit Problem, and authors can ask about the visible solution and answer.",
      },
      {
        title: 'Scout Edits Inline and Toggles UI',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout messages now edit in place instead of a popup, with a Delete last message control; the composer stays typable while Scout answers; asking for dark mode, light mode, system theme, sidebar toggle or live chat performs the UI action; and the dock keeps its conversation while you navigate and lists recent chats with remove buttons when empty.",
      },
      {
        title: 'Scout History and New Chat',
        badge: 'Polish',
        type: 'improvement',
        description:
          "New Chat now shows a Thinking Orb, a clear New chat label, a quiet title and animated route-aware starters (the context pill appears only when a real problem, inventory, exam or editor is in view). Every chat history row has a hover three-dot menu and a right-click menu for Rename, Copy, Pin, Archive and Delete; the report form has bordered fields and even spacing; replies render inline [1] citations from their sources.",
      },
      {
        title: 'Scout Looks Things Up',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout now calls read-only workspace tools before answering: it searches problems, opens codes even when typed without a dash (ms0015 finds MS-0015 or the matching row), lists the inventory, reads review state and finds pages. Open questions and capability questions go to the model instead of fixed replies, tool results stay inside untrusted-data tags, and the demo uses the same loop over its own rows.",
      },
      {
        title: 'Scout Stays in the Bottom Bar',
        badge: 'Polish',
        type: 'improvement',
        description:
          "The Scout button now stays in the bottom gutter on the Scout page too, without an active tint when you are already there (it highlights on hover), and every Scout entry point — sidebar, settings and search — uses the same compass icon as the bottom button.",
      },
      {
        title: 'Scout Chat Matches Linear',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout's chat is now a quiet, centered conversation: one composer on an empty page, a title menu to create, rename, copy as Markdown or delete a chat, and a bottom composer in the dock. Static prompts, the skills picker, step narration, thumbs and replay are gone. Retry and edit replace the affected turn only after the new reply succeeds, with confirmation before later messages are removed; saved summaries and compaction now reach the model, and Markdown and LaTeX render in replies with a separate Copy LaTeX action.",
      },
      {
        title: 'Scout Rebuilt on shadcn/ui',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout's dock and page are rebuilt on shadcn/ui components and AI Elements patterns, replacing bespoke CSS and old controls with the shared theme's surfaces and accessible components.",
      },
      {
        title: 'Scout Works in the Demo',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Scout in the demo now holds a real conversation: open questions go to the same model the live Scout uses, while problem lookups, figures, drafts, patches, filters and exam checks still answer from the demo workspace's own rows. The seeded demo workspace also starts with Scout switched on.",
      },
      {
        title: 'Sign In to the Seeded Demo Workspace',
        badge: 'Fix',
        type: 'fix',
        description:
          "Seeding the demo workspace now marks the demo director's email as verified. The documented team code, email and password sign straight in instead of stopping at an email-verification step that a local demo has no mailbox to complete.",
      },
      {
        title: 'Scout Pill Centers in the Bottom Gutter',
        badge: 'Polish',
        type: 'fix',
        description:
          "The Scout button in the bottom gutter is now centered between the panel's bottom edge and the bottom of the window, with equal space above and below. It no longer touches or overlaps the panel's bottom corner on laptop and tablet sizes; the phone's floating pill keeps its inset.",
      },
      {
        title: 'Scout Does the Work in the Demo',
        badge: 'Fix',
        type: 'fix',
        description:
          "In the demo workspace, Scout answers every message instead of repeating one line. A request like \"take me to a geometry problem around 1200 ELO\" opens the closest matching problem, and asking for a diagram, a draft, a source fix, a filter or an exam review produces that card and its copy or open action. Follow-up messages always get their own reply, and a proposal decision and thumbs up or down are recorded on the reply.",
      },
      {
        title: 'Continue Scout Conversations',
        badge: 'New Feature',
        type: 'feature',
        description: 'Ask from the contextual dock or open the same chat on the Scout page. Find past conversations and manage the notes and instructions you choose to share with Scout.',
      },
      {
        title: 'Reviewers Are Identifiable, and Statuses Stay Current',
        badge: 'Fix',
        type: 'fix',
        description:
          "Review lists identify reviewers by name while withholding contact and effort details. A resolved needs-work review no longer blocks a problem with one endorsement from displaying Endorsed, and stale-review prompts are excluded for reviewed problems in both Inbox rows and aggregate counts.",
      },
      {
        title: 'Review Keys Load After an Attempt',
        badge: 'Fix',
        type: 'fix',
        description:
          "After your work is saved, the review desk reloads the authorized problem details so the official solution and answer key appear without a manual reload. Review eligibility and duplicate checks now follow revision IDs, allowing a new review only after the problem content changes.",
      },
      {
        title: 'Route Inventory Includes Account Recovery',
        badge: 'Fix',
        type: 'fix',
        description:
          "The inventory manifest and documentation now account for the owner-issued recovery link and all four authentication recovery endpoints, updating the total from 346 to 351 declarations.",
      },
      {
        title: 'Scout Count, Alias and Policy Follow-ups',
        badge: 'Fix',
        type: 'fix',
        description:
          "Scout now prefers the current owner of a problem display id over a row that keeps it as a historical alias, and removes PROSE GitHub links from web citations. workspace_overview matches Inventory and Archive stage rules: active work, an explicit publishedCount for Published/Hall of Fame rows, and the Archive count are separate, and duplicate topic tags count each problem once. Collision notes now use plain wording instead of internal gate rules.",
      },
    ],
  },
  {
    week: "December 7 – 13, 2026",
    date: "2026-12-13",
    isLatest: false,
    summary:
      "Owners can issue one-hour recovery links to active, approved members. Members verify their registered email before setting a new password and shared workspace team code; previous sessions and passkeys are revoked. Owner-panel routes also stay mounted through global server-recovery events, and the API allows the owner desk's custom header through CORS preflight.",
    highlights: [
      {
        title: 'Owner-Issued Account Recovery',
        badge: 'Feature',
        type: 'feature',
        description:
          "Owners can issue a single-use recovery link for an active, approved workspace member. After verifying their registered email, members set a new password and shared team code; the link expires after one hour and existing sessions and passkeys are revoked.",
      },
      {
        title: 'Owner Panel Stays Mounted During Recovery',
        badge: 'Fix',
        type: 'fix',
        description:
          "A global cold-start event used to replace the owner panel, and the warm event remounted it and restarted failing reads. Owner-panel routes now keep their local recovery UI mounted through both events.",
      },
      {
        title: 'Owner Desk Requests Pass CORS Preflight',
        badge: 'Fix',
        type: 'fix',
        description:
          "The API's CORS allowlist now permits the x-prose-owner header sent by the owner desk, so browser preflight no longer blocks requests when the client and API have different origins.",
      },
    ],
  },
  {
    week: "November 23 – 29, 2026",
    date: "2026-11-29",
    isLatest: false,
    summary:
      "The accent is blue in every appearance — links, focus rings, primary buttons, calls to action, avatars and the editor's search highlights — and the problem editor's find and replace finally opens: the search extension was missing, so Ctrl/Cmd+F did nothing, and its panel now carries readable labels, real buttons and a blue focus ring. On phones the Dashboard now uses the full screen: the 52px left gutter that mirrored the navigation control is gone, the greeting shares the queue column's edge instead of being indented 32px further, and the queue tabs scroll to the screen edge. The phone drawer is now as dense as the desktop rail — 32px rows and tighter group gaps instead of 48px — and leaves the edge with the desktop sheet's curved corner. Every page title now reads at one size, since the shared header crumb, the Drafts head, Inbox and the Exams head each used to set their own. The Inventory tag column now shows its overflow count even when the cell has no measured width, instead of silently rendering every tag. Problem Elo can no longer be overridden by hand: the pencil now opens an appeal with a direction, 100+ characters of reasoning, and a model-generated proposal — including its own confidence — that must be approved or rejected. Hovering the collapsed sidebar now dims the page behind the rail, on the rail's own fold timing, and the sheet tucks a little under the header instead of landing on the title's splitter. Live Chat's composer is now a single line that grows with the message, with the attach and send controls beside the text instead of on a row beneath it. The Stage column now uses the same chip as tags — a tinted, outlined label with its own colour per stage — so Draft, Ready and Published no longer read as the same green dot. Archived problems no longer offer Review or Testsolve, in the header or in the inventory preview sheet, and keep their archive reason and History. Hovering or focusing a reaction now names the people behind it. The Exams toolbar now uses the Dashboard filter's circular controls, and its Display menu no longer clips the Reset row. Page guides now show the Enter key beside Next; Enter advances exactly one step and closes the guide on the last step. Search keeps each type in one group: current-page matches sort first and carry a 'This page' badge instead of splitting into an 'On this page' section, and the Topic filter fits its label. The workspace panel's left edge is now a true hairline instead of a 4px shadow band. The Dashboard now uses the panel's full width with a 16px page inset instead of floating between 44px white gutters, and the title shares that same left edge; when the rail folds, the column keeps that same 16px inset on both edges and rides the panel's slide instead of snapping sideways, and on phones it still moves clear of the navigation control. Billing in Settings now runs on Stripe: the page reads your live plan and usage, starts Checkout for plan changes, and opens the Customer Portal for cards, receipts, and cancellation; all four paid tiers are wired to their live Stripe prices. The Points breakdown no longer draws a curved rule under every row; the pills, counts and selected wash carry the list on their own. The channel that owns the open Discussions thread now stays visibly selected in the rail, so you can tell where you are without tabbing; the highlight uses a themed surface wash instead of an invisible white fallback. The attach plus in the Discussions composer now sits on the same visual line as the preview, emoji and send controls instead of dropping to the bottom edge. The emoji button in the Discussions composer now opens its full picker above the message box; the composer had been clipping the menu to a thin sliver. The Discussions tag filter now opens into the thread rail from its left-edge button, so every tag label stays visible instead of the menu sliding under the workspace sidebar. A problem ID in a Discussions thread title is now a real preview chip, just like the one in the message body, instead of printing the raw @[I-0011] token; people and exam mentions in a title link through, and topics stay chips. Hovering the first message in a Discussions channel or DM no longer clips the top of its action bar: the reading pane reserves room for the floating toolbar, which still shows the manager, author or reader actions that role is allowed. The dashboard now carries History as its own section: your own work and notifications from the last 30 days, newest first, with the same rows as the rest of the desk. The History item in the account menu, its floating panel and the old /home?view=history view are gone. The exam builder's problem picker filters the bank instead of counting it: choose one or more tags (matching any or all), a difficulty band, or only endorsed problems, and combine them with the search. The sidebar has one fold control again: the opened rail no longer carries its own collapse button inside the brand row, so a collapsed rail and its hover sheet show a single icon in the header. The breadcrumb above an open notification is now a plain label: clicking it no longer clears the reading pane or takes you anywhere. Notification details are quieter and more consistent: the coloured dot beside a problem's status is gone, and Elo rating is a normal label-and-value row like Status and Endorsements instead of its own oversized box. The settings rail names the workspace again at the top, and its Back to workspace link now sits above the search instead of beneath it, so the first control is the way out. Profiles now state a member's background once — in the hero card — instead of repeating it in a separate Background card under the Points breakdown. Settings → Profile now opens straight onto the profile card: the duplicate name, role, workspace and email band above it is gone, so the page no longer repeats the same details twice. Member profiles now show a teammate's review history instead of calling it private, and opening your own row from the leaderboard keeps your Reviews tab and edit controls. The Points breakdown rows have room for their pills and a properly inset selected wash, and the per-item weight reads as +6 / -2 / +0.5 instead of ×+6. The LaTeX command menu now uses the height available and scrolls the whole catalogue, with a visible scrollbar and PageDown support, instead of clipping after about eight rows. The problem rail is quieter: the stage strip and its second review button are gone, Testsolve appears once, and Archive/Restore now lives in the ⋯ menu. A problem's history now starts with the version it was created as, so the original statement and key are visible and restorable, and the Fix editor can no longer erase an answer and solution it was not allowed to show — the server rejects a blind write to them. Every review now stays on the problem page, including resolved notes and endorsements, with its status, reviewer and scores; blind review explains when the thread is withheld instead of leaving the page blank. Editing a review opens a contained card with the note first and the optional scores below it, and the Endorse bar no longer touches the note box. Workspace managers and members granted content.editAny can read the review thread the page already offers them, while the answer and solution stay blind. Wheel and trackpad scrolling now passes through the landing page's embedded demo preview instead of stopping when the pointer crosses it. Sidebar section headings now carry the same 6px radius as their rows, so the keyboard focus ring curves instead of drawing a square. The hover sidebar now opens as a sheet below the header with rounded right corners and a flush, square left edge, instead of running from the very top. The exam file tree now uses darker file names and icons, a cleaner selected row without a left-edge accent tab, and more space between files. The generated exam LaTeX template now puts a complete PROSE token reference in its preamble: custom labels such as 1.a, 6.b.A, Definition 1, Example and Proof, points, label hiding, and version pinning, plus image and TikZ guidance. The exam editor tour now walks through those tokens and the media workflow. The exam History workspace now sits in a rounded 10px frame with the shell's sidebar control hidden, and its three top actions use the login screen's full-pill button shape: two quiet compare buttons and one accent Restore. A PDF pane beside the diff compiles the selected version with the paper's current placed problems, with a labelled fallback to the current draft when an older source cannot be rendered. The document diff now compares the selected snapshot against either the current draft or the immediately previous version, shows real old and new line numbers, and has Previous/Next change controls that scroll to and highlight each added or removed line. Saves are grouped into edit sessions by author within 15 minutes, while every individual version stays selectable. Restore now asks for confirmation, blocks repeated clicks, pauses autosave, restores the complete selected snapshot instead of silently landing on the version before it, and returns to the exam editor after the server confirms it. Two-finger trackpad zoom over the PDF now zooms the paper instead of the whole browser page, and the point under your fingers stays put while the pages re-scale. The PDF preview now reads as one continuous document: every page is stacked in a single scroll instead of replacing the page before it, the counter follows the page under the toolbar as you scroll, Fit width and Fit height are explicit labeled controls, and the stage behind the paper is charcoal instead of light grey. The exam builder's main download button is now a menu: download every page, choose a range like 1-2, or type 4-2 to reverse the order. Non-master .tex files can be deleted from the file tree with an explicit confirmation, and the saved file set remembers the removal. The expanded sidebar has its collapse control back. The source/PDF splitter keeps its hairline on hover and uses a small normal-weight hint instead of the large native tooltip, and the file bar no longer repeats an internal label such as “Exam paper” beside exam.tex. The collapsed builder's sidebar toggle now sits 4px further right, matching its top inset against the panel edge. Drafts now let the owner choose Can view or Can edit for each person they share with; an editor can change a shared scratchpad, while shared problem drafts stay view-only. The share dialog's empty checkbox is 18px again instead of stretching into a full-width bar. Every topic tag now uses the same coloured 20px chip: one radius, one padding, one type scale and the workspace's tag palette, whether it appears in Inventory, Inbox, a problem preview, Review, Drafts, Exams, Profile, Search or a tag editor. Dark mode keeps each tag's colour family instead of dropping every tag to grey. Reset and the 30 contrast position now render the same appearance: resetting saves the derived default palette instead of silently switching to a different token set, so the color fields, input fills and text stay put when the slider moves from 29 back to 30. The workspace panel now keeps one flat main-area color from top to bottom, so the main content no longer fades into the grey sidebar and the rounded wraparound stays visible. The workspace-wide Search now runs commands as well as finding work: jump to any tab, collapse or open the sidebar, open chat, history and shortcuts, switch themes, change contrast, and save the current Write draft from the same palette. Settings now keeps only that one search; the duplicate Search settings field and its filtering are gone. The landing hero is now the signed-in desk at full size: the 244px rail, 10px grey wraparound, rounded white panel and real row spacing sit under the headline on the same left edge, and the next section crops the desk's lower edge like a poster instead of ending it as a floating card. Every rotating audience phrase starts on that edge and the taller carousel slot keeps the outgoing line out of the crop. The public header's Create a workspace button now uses the same full pill radius as the closing pair instead of a 7px rectangle. The footer mark now shares the wordmark's line, its description wraps without a lone trailing word, the copyright sits on the link columns' last line instead of a separate band, and footer links reset the body scroller so the next page opens at the top. The documentation search field no longer carries a ⌘K shortcut badge, and documentation paragraphs and lists now fill the content column instead of stopping at a 38em measure. The account chip now ends with a chevrons icon under the fullscreen control instead of a handmade two-line caret beneath the mark. The sidebar now sits on a darker cool rail under a white panel, the active row and search are distinct controls, Home's five queue bands each carry their own semantic tint in light and dark, and problem statements outweigh their IDs, authors, ELOs and ages. Queue headers now keep their counts tight and vertically centered beside the title. The Inbox review bar now joins the page header on wide split views, so its breadcrumb and Mark done / Open Problem actions line up with the Inbox title, and both actions share one corner and height. The macOS two-finger Back/Forward swipe works again: the workspace now blocks only vertical overscroll, leaving the horizontal gesture to the browser. Shared drafts now offer Request access so a reader can ask the owner for more without leaving the page. Permissions no longer leaves a stray shield icon below its permission card; the footer appears only when there is a save status to show. The Members role filter's arrow now sits a consistent 9px inside the pill instead of riding the native select edge. Members now carries a pencil in every active row: clicking it, or any part of a row outside another control, opens the member's details with their role and team memberships ready to change. Get Help now opens a proper two-action support card for the workspace guide and contact support instead of a bare heading and text links. Settings now uses one main-page-width column and card layout across every section, so Inbox, Notifications and the rest no longer sit in a small floating form. The page-tour question mark is gone from Settings. The account chip's avatar now carries a small up caret that folds into an X while its menu is open, so the footer's upward menu reads as openable. Live Chat's Global, This page and DMs & groups switch now uses the workspace's filled tab pills instead of a curved accent underline. Live Chat now opens with a one-line message field instead of reserving three empty lines; it grows only as the message does. The Archive now shows when each problem was archived, and every column heading sorts the table: click once for ascending, again for descending, and a third time to return to newest first. Exams now carry a lead team instead of a single lead: the properties panel, Edit details dialog and New exam form all take several people, and a table or board row shows the first lead plus the rest of the team. Drafts now share one file at a time: a Share action on each owned draft picks named workspace members, the recipient sees it under a Shared with me section that only appears when something has been shared, and the shared copy is view-only. Exams now expose their access model in the header and properties panel, so a paper can stay private to its author, open to named people and subteams, or open to the whole workspace, with the choice saved on the exam. The workspace document is now fixed and clipped while the shell is mounted, matching Linear, so a trackpad gesture can no longer rubber-band the entire page; the page and panel scrollers still scroll normally. Every editor split now borrows the sidebar's quiet 28px row hover instead of painting a full-height blue slab, and the main rail edge finally shows the resize cursor. Drafts now has a real draggable divider between raw LaTeX and the preview, with the split remembered between visits. Discussions now gives an open thread a real fourth column instead of squeezing it under the rail, so the side panel keeps a readable width and its composer stops wrapping one letter per line. Messages gained Discord-speed actions: a full-row hover, a floating quick bar with delayed tooltips, reply with an author-mention toggle, Copy Text with a toast, inline editing from the Up arrow, Escape to unwind, and Shift-click to delete without a prompt. Reactions open a searchable picker grouped into work, hype and watch sets; Shift-click keeps it open for batch reactions. Pins now persist on the message record, so a pinned message survives a reload and reaches the channel popover for everyone. Consecutive messages from one author within five minutes collapse under a single avatar and timestamp. Pending sends are dimmed with a pulse instead of a static sending label, and attached images preview in the composer before dispatch. The Inbox now reads like a proper workspace issue: the selected notification opens under an Inbox › review › problem breadcrumb, its review and statement sit in the main reading column, and stage, Elo, endorsements, exam, tags, sender and receipt time move to a full-height metadata rail on the right. Open Problem is the Type B action at the top right, with Mark done beside it. Tag chips are clean labels now — “Algebra,” never “· Algebra.” Moving an image between sections now points the way it travels: ↓ Solution from the problem, ↑ Problem from the solution. Inventory columns now resize from the boundary you grab: Elo, Tags and Date grow from their left edge, the Problem column gives up the width, and every fixed column holds its chosen size instead of shrinking when Tags grows. The Tags column now shows every whole tag chip that fits, then rolls only the rest into +n. Every tag now carries a color: a newly created tag picks one automatically, gray holdouts such as Logic and Probability join the palette, and Settings → Tags gives Directors six swatches per tag with Inventory updating as soon as the choice is saved. Inventory's page header keeps the shared hairline rule again, so its toolbar reads as a separate surface instead of floating under a borderless title. The demo bank no longer ships the same 2/3/5 divisibility question twice: the published JK-0002 slot is now a square-of-a-prime divisor count, so the Inventory has two distinct problems instead of one with a changed upper bound. The New message teammate search now follows the active theme: its people list is white with dark names in light mode and charcoal with light names in dark mode, instead of a dark fallback panel behind dark type. Selected people stay on one horizontal rail instead of wrapping to a second row, so the First message composer keeps the same height and position no matter how many teammates you add. Problem mentions in Discussions now open the shared preview sheet used by Inventory and Archive, with Elo in the metadata instead of a separate inspector and its keyboard-shortcut bar. Button labels are regular weight everywhere now, with one shared Type A corner for text actions, a full-radius Type B reserved for the login screen's large calls to action, and quieter C1/C2 icon treatments. Settings keeps the sidebar footer, so your profile and account menu stay anchored at the bottom of the settings rail instead of disappearing. Workspace General is now just the workspace setup: the Member onboarding panel (welcome message, announcements and default home view) and the Tags & Macros panel (macro registry) are gone, including their now-unused styles. Settings switches now read as switches on every pointer: the Ready-stage policy controls keep a 32 × 18 pill track with a 14px knob inside their full 44px touch target, instead of stretching into yellow squares on tablets. The workspace panel is back to production's edge: the old 1px border around the gutter is gone and the original contact, lower-edge and bottom-cast shadow stack is restored. The rail and gutter now share one flat cool-grey surface, while the dashboard carries its own vertical wash from near-white under the header to the rail's grey at the bottom; the panel edge remains shadow-led, with one 1px left boundary that stays visible over the rail. The Appearance contrast slider now moves the sidebar and gutter instead of only hardening borders: low values blend the rail toward the canvas, 30 keeps the picked colors exact, and high values push the rail away for a stronger frame. The panel's left edge is back as a true line while it settles above the rail, and its bottom-left shadow now wraps the corner instead of being clipped at the sidebar. Theme changes now cross-fade the whole shell on one clock: rail, gutter and panel leave together, and the theme control moves inside the same snapshot. Resize gutters in Write and Fix now use the same grab cue as Review: a visible hairline, a soft accent wash on hover or drag, a 2px line while moving, and double-click reset; Notes no longer draws a native textarea grip beside the column divider. Review diagrams now follow the dark surface instead of glowing as white rectangles: raster previews invert to dark ink-on-graphite with their colours preserved, while light and reading keep paper white. The Inbox guide now opens a real notification and explains the unread toggle, every filter, the detail actions and the resizable split. New accounts receive a one-time “Welcome to PROSE” message in the workspace they create or join. Review now remembers where you left it: skip through the queue, leave for another tab, and coming back reopens the same problem instead of the oldest one. Each full pass through the queue also draws a new order, so the problems you skipped do not return in the same sequence. The landing page now leads with its product preview: the extra hero buttons and changelog pill are gone, the desk frame runs 800px tall, is cut by the fold, and carries a soft pool of light and a layered shadow. The hero now follows Linear's vertical rhythm, with the headline starting below a full band of space rather than against the header. On narrow screens the previews keep their full rail instead of turning it into a phone drawer, so the sidebar stays inside the frame, and the rail is one flat wash instead of a shaded gradient. Its Archive, Leaderboard and Discussions rail destinations now open as real workspace views instead of sign-in notices. The post-hero no longer frames Write, Review and Compile as full app views: each pulls only its own surface out of the desk, drops the rail and outer frame, and fades into the page. The app sidebar now follows Linear's flush shape: a flat cool rail with a square edge, no card shadow or dimmed hover scrim, and a plain outline pane toggle in the collapsed header. The landing now sits on Linear's near-black canvas end to end: light type, graphite specimen and weekly cards, and a dark live workspace preview; Docs and Pricing keep their light reading surfaces. The light workspace now gives the rail, dashboard and gutter three distinct surfaces and a 1px frame edge, with a smaller borderless sidebar control; the panel's shadow is unchanged. The landing now keeps its controls in one right-aligned header group and renders the workspace as one rounded, seam-free product window that scales instead of clipping. It closes on one open, eleven-word statement with two actions and a compact dark footer of real product, company and legal links. Archive rows now typeset their stored math instead of replacing every formula with an ellipsis. The Archive's help is now a page-specific walkthrough of its views, filters, columns and restore path, its redundant search field is gone, and the universal search lifts matching results from the current page into an “On this page” group first. The marketing homepage now uses the product's light palette, with left-aligned hero and section headings instead of centered type on a dark canvas. Settings → Tags now also accepts a custom hex for any tag, saved beside the presets and applied everywhere the tag appears, and it can create new tags without leaving Settings: type a name, get a color automatically, then save the whole catalog. Every problem row in Inventory now opens the preview sheet on a single click, including the code and statement links, and double-click no longer jumps straight to the problem page. The same preview now carries a recent version history, every comment and reply, and every review note with any optional scores it has, plus its resolution state and author reply; answers and worked solutions stay out of the sheet. Deleting an exam source or media file now explains that it leaves the current draft and print while earlier versions remain in History, where the file can be restored. Warning triangles in the exam LaTeX editor are now yellow, and a percent sign that begins a comment line no longer raises a lint warning; inline and escaped percent signs are still checked. Choosing a problem in the exam builder now opens a mini Inventory with the same stage, code, statement, Elo, tag, author and date columns; published and Hall of Fame problems are removed, and the shared preview sheet replaces Review problem with Add to Exam. Preview actions on Inventory and in the picker now use the login screen's full-pill shape. The Edit action on a review in your profile now opens the review desk with only that problem and the editor already open; a visible Saved or Unsaved changes state sits above the page, and leaving before Save changes warns that the edits have not been submitted. A problem’s Elo now carries a manual adjustment on its detail page: authors and content managers can open the value, enter a rating from 800 to 2,800, and see the saved number confirmed without touching the rest of the problem. Editing in Discussions is now reserved for the message's author: managers no longer see Edit on other people's posts, replies, live-chat messages or DMs, though they keep Delete for moderation, and the API enforces the same split. A message's reaction tray now picks the side of the smiley with room: it opens below near the top of a thread and above near the bottom, shifts left at the column edge, and no longer hides its search field behind the message list's clip edge. Reviews stay yours to amend after the author resolves a problem: Edit remains on the profile row, the review desk opens and saves the amendment, and the API no longer calls a resolved review final. A problem preview opened from your profile now recognizes the review's `reviewer` identity, names you instead of “Someone”, and offers your filed review rather than Review problem; the row also labels Open as the status “Review open” with an Edit hint. A preview of a problem you wrote no longer offers Testsolve; History and Go to problem remain. The problem page now hides Testsolve from its author entirely, and a problem you already reviewed offers View review on the page, rail and preview; it opens your filed review with Edit available. The review editor now lets you switch a filed review between Endorse and Needs work, and saves the new verdict with the note and scores. The problem-record guide now spotlights the Reviews rail as Review Issues, so open requests and resolved history are part of the walkthrough. The Reviews rail now shows each reviewer's submitted answer, whether it was correct, their work, and the scores they gave, with optional scores averaged across reviewers in a Review scores card. Mark done in Inbox now asks before moving a message, keeps it in a visible Done shelf, and offers Undo with a View Done link; nothing is deleted. Test-solve Results now reads as a review cockpit: a four-metric run summary, taller rows with solved pips and score meters, and a paper-style inspector with named grades, flags and readable response cards. Answer keys and answer previews now render bare LaTeX as real math instead of printing commands such as \\sqrt and \\pi. Manage access on an exam now opens the same standard dialog used across the workspace, with the usual backdrop, title, close control and action row. A booklet whose first compile runs past the engine's time limit — usually a fresh server still fetching TeX packages — now keeps the PDF it produced instead of deleting it and reporting a warning as the failure. The screen shown when the app cannot reach the server now offers its Try again and Back to homepage actions in the login screen's full-pill pair instead of the uppercase marketing buttons. The landing now walks one problem from draft to exam in the real desk and shows its three surface previews one at a time in a carousel, and the consent banner follows the light public palette. Pages keep scrolling after a trackpad or browser zoom, on the landing and across the workspace, the desk specimen's inventory preview now lines up its six columns, its section goes straight from heading to tabs, draft sharing now gives every teammate one clear access menu, problem codes sit on the same line as the rest of the Inventory row, and the demo workspace now reads like a working season: 38 active problems across every stage, six exam packets, a fuller draft shelf, and enough discussion and inbox activity to feel lived in. Exam papers now hold the problem version they were built with: editing the bank leaves the printed paper untouched, the pin manifest lists pinned and latest versions, and a changed slot offers a one-click update back to the current version. The Fix editor has a visible Commit changes action and a short commit dialog, withdrawing your review now removes it instead of failing, and the exam problem picker no longer clips long tag labels. Problem usage counts include every exam, including papers built from the newer slot model. The account footer shows the member’s combined Elo again instead of a blank label. Review notes now show only what the reviewer wrote: the internal To do and Endorse item markers no longer appear in the saved note, the edit box or your profile. The duplicate /problems and /browse list is gone: Inventory is the workspace's only problem collection, and it is unchanged. Choosing Needs work now says why Submit is still off: the note field counts the characters a clear sentence still needs. Seeded demo reviews now solve the problem they name: EF-0001, JK-0001, EF-0002 and EF-0003 no longer quote a neighbour’s answer, and the admin counters read the same seed. Demo review threads now read like written reviews: each note is specific to its problem, uses plain maths instead of raw LaTeX, and carries its own score card, and the demo account has a real profile line. The marketing landing now holds together on a phone: the header keeps its wordmark, Sign in and one primary action on a single line at 375px, and the hero preview shows the dashboard full width — fading where the queue continues — instead of a squeezed desktop rail beside a dashboard cut off mid-sentence. Every workspace screen now fits a real phone: at 320, 375 and 390px the Dashboard, Exams, an exam, Inventory, a problem and the SCOUT dock all report no horizontal scroll and no control past the screen edge. The exam header folds its standalone Share control into the ⋯ menu (which already carries Share exam) so the breadcrumb keeps its room, the problem breadcrumb drops the author step and stays on one line, the SCOUT dock lifts by the height the phone keyboard covers and its composer no longer zooms the page on focus, and a reply scrolls into view as soon as it arrives. The hero audience phrase now fades in place instead of sliding, so the outgoing noun can never paint over the headline. The owner desk now survives a failing read instead of flipping between its skeleton and the server-starting screen: the app stands down only when a public read fails too, the panel says what failed with Retry and Sign out beside it, and the waiting screen — and the phone header — both offer a labelled Sign out. The landing walkthrough's page marker is three dots again instead of one stretched line, with the current surface shown by a slightly larger accent dot. The owner desk now answers in three queries per workspace list instead of three per workspace, bounds every read at fifteen seconds, keeps partial results, retries once by itself and paints its last good answer instead of a blank panel — and an owner account can finally enrol a passkey.",
    highlights: [
      {
        title: 'One Blue Accent, and a Find Bar That Works',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The yellow accent is gone: links, focus rings, primary buttons, calls to action, avatars and the editor's search highlights now share one blue across the light, dark and reading appearances, and every pair it touches clears WCAG AA — the white initials that sat on a gold avatar measured 1.7:1 and now read 11.8:1. Find and replace in the problem editor also works for the first time: Ctrl/Cmd+F had no panel to open because the search extension was never installed, so it now opens a themed bar with visible labels, real buttons and a blue focus ring instead of grey type under a yellow match wash.",
      },
      {
        title: 'The Owner Desk Waits for No Single Read',
        badge: 'Fix',
        type: 'fix',
        description:
          "One slow owner read used to hold the whole desk on its skeleton, and each retry made the origin slower until the app showed its server-starting screen. The workspace list now costs three queries instead of three per workspace, every desk read is bounded at 15 seconds, the panel keeps whatever did arrive and retries once on its own, and the last good answer is painted instantly instead of a blank panel. Owner accounts can also enrol a passkey.",
      },
      {
        title: 'Page Dots, Not Lines',
        badge: 'Fix',
        type: 'fix',
        description:
          "The landing walkthrough's page marker drew the current surface as a stretched line instead of a dot. Every mark is now a dot of the same shape — the current one one step larger, in the accent — and each is pinned in both axes so a touch viewport can never stretch it into a bar.",
      },
      {
        title: 'The Owner Panel Cannot Trap You',
        badge: 'Fix',
        type: 'fix',
        description:
          "A single gateway error on the owner desk used to swap the whole app for the server-starting screen, then swap back, forever — and the waiting screen had no way out but a Reload that landed on the same panel. The app now only stands down when a public read also fails, the panel names the failure and offers Retry and Sign out, the waiting screen gains Sign out, and phones label the desk's sign-out control instead of showing a bare shield.",
      },
      {
        title: 'Every App Screen Fits a Phone',
        badge: 'Fix',
        type: 'fix',
        description:
          "The exam and problem headers no longer squeeze their breadcrumb, the SCOUT dock lifts above the on-screen keyboard, and a new reply scrolls into view instead of landing below the fold. Measured at 320, 375 and 390px wide in a headless browser, not just the desktop preview frame, and the dock's Apply/Dismiss pair now meets the 44px touch target on a phone.",
      },
      {
        title: 'The Landing Holds Together on a Phone',
        badge: 'Fix',
        type: 'fix',
        description:
          "The hero preview was a 139%-wide desktop still: a squeezed rail beside a dashboard cut off mid-sentence. On phones it is now the product on a phone — one full-width pane that fades where the queue continues — and the header keeps its wordmark, Sign in and one primary action on one line at 375px.",
      },
      {
        title: 'An Integrity Sweep for the Owner Desk',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The owner desk can now read every problem and revision on the platform in one pass and list the shapes that mean a key was replaced: the same answer and solution on two different statements, a revision that changed only the key, a solution emptied by an edit, and problems with no history. It is read-only and never returns solution text. On a phone each record stacks as a labelled list instead of a table that has to be dragged sideways.",
      },
      {
        title: 'Tag Counts Survive a Hidden Column',
        badge: 'Fix',
        type: 'fix',
        description:
          "The Inventory tag cell measures how many chips fit and shows the rest as +N. In a column with no laid-out width it measured zero, concluded every tag fit, and showed no count at all; it now falls back to one chip plus the count.",
      },
      {
        title: 'One Title Size Across Pages',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Archive, Leaderboard and Inventory took their title from the shared header crumb, Drafts inherited the body size, Inbox bumped the crumb to 19px and Exams set 16px on phones — so five pages showed four different title sizes. All of them now read a single page-title token.",
      },
      {
        title: 'A Denser Phone Drawer',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The phone drawer ran every destination at 48px and left 16px between groups, so ten links and three group labels filled a small phone's screen before the account row. Rows now use 32px and groups sit 10px apart — the same rhythm as the desktop rail — and the drawer leaves the edge with the desktop sheet's curved corner.",
      },
      {
        title: 'Dashboard Fills the Phone Screen',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "On a phone the Dashboard reserved a 52px left gutter for the navigation control and then indented the greeting another 32px on top of it, so every queue row lost width it never used. The queues now start at the normal page inset, the greeting shares that edge, and the tab row scrolls to the screen edge.",
      },
      {
        title: 'Appeal Confidence Comes From the Model',
        badge: 'Fix',
        type: 'fix',
        description:
          "Approving an Elo appeal used to write a fixed 85% confidence, a leftover from the old manual override. The same Nemotron call that proposes the new rating now also returns its own confidence, which is shown before you approve and saved with the change; the offline fallback bases its confidence on how much statement and review evidence exists.",
      },
      {
        title: 'Elo Overrides Become Checked Appeals',
        badge: 'Feature',
        type: 'feature',
        description:
          "The pencil beside a problem's Elo no longer rewrites the number. It opens an appeal: say whether the rating should be higher, lower, or whether you are unsure, write at least 100 characters of evidence, and a model proposes a new Elo with a one-line reason. Nothing is saved until you approve the proposal; rejecting it leaves the rating untouched.",
      },
      {
        title: 'Elo Stops Snapping on Review',
        badge: 'Fix',
        type: 'fix',
        description:
          "A review filed its ±10 result and then queued a recalibration that rebuilt the problem's rating from the statement, so one thread could drop a long-calibrated problem by 200 points. Recalibration now walks the stored rating toward its estimate 10 points at a time, and the attempt count no longer doubles every time the estimate runs.",
      },
      {
        title: 'Demo Reviews Read Like People',
        badge: 'Fix',
        type: 'fix',
        description:
          "Every seeded thread used the same two sentences — “Solved as X. The key checks out.” and “Clean statement, complete key…” — and each problem opened with the same 6/7/5 score card. Each of the 64 reviews is now written for the problem it sits on, uses π and √ instead of raw LaTeX, and the score cards vary by problem. The demo account also has a real profile line instead of “Demo account for workspace walkthroughs.”",
      },
      {
        title: 'Demo Reviews Match Their Keys',
        badge: 'Fix',
        type: 'fix',
        description:
          "Several demo reviews still quoted the answer of a neighbouring problem — EF-0001's thread claimed 22 against a key of 6√3−3π, and two others were off the same way. Every seeded review now solves the problem it is attached to, and the demo's admin counters read the same seed instead of a stale hand-written tally.",
      },
      {
        title: 'The Review Desk Says Why Submit Is Off',
        badge: 'Fix',
        type: 'fix',
        description:
          "Choosing Needs work used to dim Submit with no explanation, so a short note looked like a broken button. The note field now counts the characters a clear sentence still needs, and Submit explains itself instead of sitting there grey.",
      },
      {
        title: 'The Sidebar Peek Dims the Page',
        badge: 'Polish',
        type: 'polish',
        description:
          "Hovering the collapsed sidebar now sets the page behind it back under a proper wash, fading in and out with the rail's own slide, so the hover sheet reads as a layer over your work instead of a second panel beside it. The sheet also tucks a little under the header instead of stopping dead on the title's splitter, and casts a soft shadow so it lifts off the page rather than sitting flat on it.",
      },
      {
        title: 'Live Chat Composer Is One Growing Line',
        badge: 'Polish',
        type: 'polish',
        description:
          "The Live Chat box now starts as a single line with the attach and send controls beside the text, and grows as you type, up to five lines. The drag handle that resized the box by hand is gone.",
      },
      {
        title: 'Stages Read Like Tags',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The Stage column now wears the tag chip: a tinted, outlined label with its own colour per stage — blue for Draft, amber for In review, red for Needs a fix, teal for Resolved, indigo for Ready and green for Published. The bare dots that made three stages look identical are gone.",
      },
      {
        title: 'Review Notes Lose Their Item Markers',
        badge: 'Fix',
        type: 'fix',
        description:
          "A review's To do and Endorse items were being stored with their internal markers attached, so notes opened with “[To do]” or “[Endorse]” in the text. The verdict now lives only in the review's state, and the note, its editor and your profile show just the words you wrote.",
      },
      {
        title: 'No Review Action on Archived Problems',
        badge: 'Fix',
        type: 'fix',
        description:
          "Archived problems no longer offer Review or Testsolve — neither in the problem header nor in the inventory preview sheet. The archive reason, History and Go to problem stay where they were.",
      },
      {
        title: 'Dashboard Gutters Match Through the Fold',
        badge: 'Polish',
        type: 'polish',
        description:
          "The Dashboard's left and right gutters are now the same 16px. Folding the sidebar used to snap the column 28px sideways before the panel caught up; it now rides the panel's slide, so there is no jump.",
      },
      {
        title: 'Manage Access, Standard Dialog',
        badge: 'Polish',
        type: 'polish',
        description:
          "Manage access on an exam now opens the workspace's standard dialog instead of a one-off exam modal, so the backdrop, title, close control and footer actions match the rest of PROSE.",
      },
      {
        title: 'Answer Keys Render Bare LaTeX',
        badge: 'Fix',
        type: 'fix',
        description:
          "Answer keys and answer previews now typeset bare LaTeX like 6\\sqrt3-3\\pi instead of showing the source commands. Plain-language answers such as “No solution” remain readable text.",
      },
      {
        title: 'Test-solve Results, Rebuilt',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "Results now opens with solve rate, flags and attempt totals, then lists problems with two-line previews, solved pips and score meters. The inspector puts the paper in a reading card and labels every response Correct, Partial or Incorrect with its answer, time and issue count.",
      },
      {
        title: 'Done Shelf and Undo in Inbox',
        badge: 'Fix',
        type: 'fix',
        description:
          "Mark done now explains that the message moves to Done instead of disappearing, asks for confirmation, and keeps a visible Done shelf with a count. A toast offers Undo and View Done so a misclick is recoverable.",
      },
      {
        title: 'See Reviewer Attempts and Score Averages',
        badge: 'Improvement',
        type: 'improvement',
        description:
          "The problem record now shows each reviewer's submitted answer, a Correct or Incorrect badge, their work, and every optional score they gave. The Review scores card averages creativity, polish, and perceived difficulty across the reviews that actually rated them.",
      },
      {
        title: "Guide Spotlights Review Issues",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Problem Record guide now includes Review Issues. It spotlights the Reviews rail and explains how open requests and resolved history sit together, instead of skipping from Properties straight to Activity.",
      },
      {
        title: "Switch a Review's Verdict",
        badge: "Fix",
        type: "fix",
        description:
          "Editing a filed review now includes the verdict itself: switch between Endorse and Needs work, then save it with the note and scores. The saved review shows its current verdict, and the demo persists the change both ways.",
      },
      {
        title: "View Review, Never Testsolve on Your Own",
        badge: "Fix",
        type: "fix",
        description:
          "The problem page now hides Testsolve from its author entirely; JL-0002 shows only Edit and the overflow menu. On someone else's problem you have reviewed, the page, rail and preview offer View review, which opens your filed review with Edit available.",
      },
      {
        title: "No Testsolve on Your Own Problem",
        badge: "Fix",
        type: "fix",
        description:
          "The preview for a problem you wrote no longer offers Testsolve. It keeps History and Go to problem, so an author is never sent through the reviewer desk on their own work.",
      },
      {
        title: "Edit Reviews After Resolution",
        badge: "Fix",
        type: "fix",
        description:
          "Your review keeps its Edit action after the author resolves the problem. The review desk opens the editor and saves note and score changes, and the server no longer rejects an amendment just because the review is resolved.",
      },
      {
        title: "Your Review in the Preview",
        badge: "Fix",
        type: "fix",
        description:
          "A problem preview opened from your profile now recognizes your own review, shows your name, and offers Edit your review instead of Review problem. The review state is labelled Review open as a status, with an Edit hint.",
      },
      {
        title: "Reaction Picker Stays in View",
        badge: "Fix",
        type: "fix",
        description:
          "The message reaction tray now opens below the smiley when the thread has no room above and shifts left at the edge, so its search field and first emoji group are no longer cut off by the message list.",
      },
      {
        title: "Edit Only Your Own Messages",
        badge: "Permissions",
        type: "security",
        description:
          "Edit now appears only on messages you wrote. Prose managers keep Delete for moderation, but no longer see Edit on someone else's post, reply, live-chat message, or DM; the API rejects those edits too.",
      },
      {
        title: "See Who Reacted",
        badge: "Improvement",
        type: "improvement",
        description:
          "Hovering or focusing a reaction pill now names the people behind it, resolved from the workspace member directory. Long lists collapse to two names plus the remaining count.",
      },
      {
        title: "Round Exam Controls",
        badge: "Polish",
        type: "improvement",
        description:
          "Exam view and display controls now use the Dashboard filter's 30px circle, border, and edge shadow. The Display menu also paints past the table so its Reset row is no longer clipped.",
      },
      {
        title: "Enter Hint on Guides",
        badge: "Polish",
        type: "improvement",
        description:
          "Page guides now show a return-key cap beside Next and Got it, so the keyboard shortcut is visible. Enter advances exactly one step, including when the button has focus, and closes the guide on the final step.",
      },
      {
        title: "Search Results Stay Together",
        badge: "Improvement",
        type: "improvement",
        description:
          "Current-page matches now stay in their normal Problems, Exams or People group, sorted first and marked 'This page', instead of forming a separate 'On this page' section. Archived results remain visible with their stage.",
      },
      {
        title: "Cleaner Command Palette",
        badge: "Polish",
        type: "improvement",
        description:
          "The Topic filter now hugs its label and expands only as you type, and the footer's command and group counts are gone. The palette ends cleanly under the results.",
      },
      {
        title: "Thinner Panel Edge",
        badge: "Fix",
        type: "fix",
        description:
          "The workspace panel's left edge is now a true hairline instead of a 4px shadow band, so the sidebar boundary no longer reads as a thick border. The panel keeps its depth with a right and bottom cast.",
      },
      {
        title: "Dashboard Fills the Panel",
        badge: "Improvement",
        type: "improvement",
        description:
          "The queue column now runs to a 16px page inset instead of sitting between 44px white gutters, and the Dashboard title shares that same left edge. The edge holds when the rail folds and on phones, where both clear the navigation control.",
      },
      {
        title: "Billing Runs on Stripe",
        badge: "Billing",
        type: "integration",
        description:
          "Settings now shows the live plan, status, renewal date, and usage from your workspace, starts Stripe Checkout when you choose a plan, and opens the Customer Portal for cards, receipts, and cancellation. The four paid tiers are wired to their live Stripe products and prices.",
      },
      {
        title: "Manual Elo Adjustment",
        badge: "Improvement",
        type: "feature",
        description:
          "The Elo value on a problem now shows an edit control for its author and content managers. The adjustment dialog validates 800–2,800, saves through the existing Elo route, and confirms the new rating in place.",
      },
      {
        title: "Review Edits Open Focused",
        badge: "Profile",
        type: "improvement",
        description:
          "Edit on a review in your profile now opens the review desk with just that problem and the editor ready. A visible Saved / Unsaved changes state and a leave warning make it clear that nothing is submitted until Save changes.",
      },
      {
        title: "Points Breakdown Drops Its Rules",
        badge: "Polish",
        type: "improvement",
        description:
          "The Points breakdown no longer draws a curved separator under every row. The pills, counts and selected wash carry the list on their own.",
      },
      {
        title: "Current Channel Stays Highlighted",
        badge: "Fix",
        type: "fix",
        description:
          "Opening a thread now keeps its channel selected in the Discussions rail, with a visible surface wash in both themes, so you can tell where you are without tabbing through the list.",
      },
      {
        title: "Composer Attach Button Lines Up",
        badge: "Fix",
        type: "fix",
        description:
          "The attach plus in the Discussions composer now sits on the same visual line as the preview, emoji and send controls instead of dropping to the bottom edge.",
      },
      {
        title: "Emoji Picker Opens From the Composer",
        badge: "Fix",
        type: "fix",
        description:
          "The emoji button in the Discussions composer now opens its full searchable picker above the message box, instead of the composer clipping it to a thin sliver.",
      },
      {
        title: "Tag Filter Menu Stays Visible",
        badge: "Fix",
        type: "fix",
        description:
          "The Discussions tag filter now opens into the thread rail from its left-edge button, so every tag label stays visible instead of the menu sliding under the workspace sidebar.",
      },
      {
        title: "Thread Titles Preview Problems",
        badge: "Fix",
        type: "fix",
        description:
          "A problem mentioned in a thread title now renders as the same clickable preview chip as one in a message, instead of raw @[I-0011] text. People and exams in a title link through, and topics stay chips.",
      },
      {
        title: "First Message Actions Stay Whole",
        badge: "Fix",
        type: "fix",
        description:
          "Hovering the first message in a Discussions channel or DM no longer cuts off the top of its action bar. The toolbar still offers only the actions the viewer's role allows, from manager moderation to an author's own edit and delete.",
      },
      {
        title: "History Moves to the Dashboard",
        badge: "Improvement",
        type: "improvement",
        description:
          "A History section now sits on the dashboard and lists your own work and notifications from the last 30 days, newest first. The account-menu History item, its floating panel and the old /home?view=history view are gone.",
      },
      {
        title: "Exam Picker Filters the Bank",
        badge: "Exams",
        type: "feature",
        description:
          "The problem picker no longer just reports how many rows it has. Tags opens a multi-select with Any/All matching, a difficulty select narrows to 1–3, 4–6, 7–8 or 9–10, and Endorsed shows only problems with an endorsement. Filters combine with the search and clear when the picker closes.",
      },
      {
        title: "One Sidebar Fold Control",
        badge: "Polish",
        type: "improvement",
        description:
          "The opened sidebar no longer carries a second collapse button beside the workspace name. The single header control owns folding, so a collapsed rail and its hover sheet show one icon instead of two.",
      },
      {
        title: "Inbox Breadcrumb Is Just a Label",
        badge: "Fix",
        type: "fix",
        description:
          "The breadcrumb above an open notification is no longer clickable. Clicking it leaves the notification exactly where it is instead of clearing the reading pane or navigating away.",
      },
      {
        title: "Inbox: Elo Row Matches the Rail",
        badge: "Polish",
        type: "improvement",
        description:
          "The notification rail no longer puts a coloured dot beside the problem's status. Elo rating now reads as a normal label-and-value row alongside Status, Endorsements and Received, instead of a large value in its own box.",
      },
      {
        title: "Settings: Workspace Name and Back First",
        badge: "Polish",
        type: "improvement",
        description:
          "The settings rail shows the workspace name at the top again, and Back to workspace comes before the search instead of under it. The rail says where you are and keeps the way out as its first control.",
      },
      {
        title: "Profiles State Background Once",
        badge: "Polish",
        type: "improvement",
        description:
          "The separate Background card under the Points breakdown is gone. A member's background already sits in the profile hero card, so the page no longer repeats the same paragraph twice.",
      },
      {
        title: "Settings → Profile Starts at the Card",
        badge: "Polish",
        type: "improvement",
        description:
          "The duplicate name, role, workspace and email block above the first profile card is gone. Settings → Profile now opens directly on the same card you see on your profile, with Edit profile and the stats in one place.",
      },
      {
        title: "LaTeX Command Menu Scrolls the Whole Catalogue",
        badge: "Fix",
        type: "fix",
        description:
          "The command autocomplete now uses the height available instead of stopping after about eight rows. It shows a scrollbar and reaches every command with the wheel, a trackpad, PageDown or the arrow keys, even on a short editor.",
      },
      {
        title: "Profiles: Review History Is Public",
        badge: "Improvement",
        type: "improvement",
        description:
          "A member profile now lists the problems they reviewed with the verdict and date instead of “Review history is private.” Opening your own row from the leaderboard recognises your profile, so your reviews, Activity tab and edit controls are there. Review notes and scores stay behind blind review on the problem itself.",
      },
      {
        title: "Points Breakdown: Roomier Rows, Clear Points",
        badge: "Polish",
        type: "improvement",
        description:
          "The Points breakdown rows have space around their pills and the selected row's wash is inset instead of touching the label. Each weight reads as +6, -2 or +0.5 rather than the confusing ×+6, with the per-item meaning on its tooltip.",
      },
      {
        title: "Problem Rail: One Testsolve, Archive in the Menu",
        badge: "Polish",
        type: "improvement",
        description:
          "The rail no longer repeats the problem state strip and its second review button. Testsolve appears once in the top bar, and Archive or Restore is now a labelled item in the ⋯ menu instead of a lone icon under the tags.",
      },
      {
        title: "History Starts With the Original Problem",
        badge: "Fix",
        type: "fix",
        description:
          "Creating a problem now records its first version, and the History panel marks it as the initial one. Restoring that version puts back the statement and key exactly as they were written, instead of history beginning at the first later edit.",
      },
      {
        title: "Fix Editor Can't Erase a Hidden Answer",
        badge: "Fix",
        type: "fix",
        description:
          "Blind review hides the answer and solution from an editor who has not reviewed the problem. The Fix desk now labels those boxes as hidden and leaves them out of a commit, and the API refuses a blind write to them, so fixing a statement can never blank the key.",
      },
      {
        title: "Problem Page: Every Review Stays",
        badge: "Fix",
        type: "fix",
        description:
          "The Reviews section on a problem now lists resolved notes and endorsements too, with each reviewer's status, date, scores and full text, instead of showing only the first two open notes.",
      },
      {
        title: "Blind Review: Say Why Reviews Are Hidden",
        badge: "Clarity",
        type: "improvement",
        description:
          "When another member's review is withheld until you file your own, the problem page now says so and offers Start review instead of leaving the thread looking empty.",
      },
      {
        title: "Review Edit: Note First, Scores Below",
        badge: "Fix",
        type: "fix",
        description:
          "Editing a review opens a contained editor card with the note box first and the optional Creativity, Polish and Perceived difficulty sliders below it. The Endorse bar is gone while editing, and a resolved review shows its final state instead of an Edit button that the server would refuse.",
      },
      {
        title: "Managers Can Read the Review Thread",
        badge: "Fix",
        type: "fix",
        description:
          "Workspace managers and members with content.editAny can now read a problem's reviews from its page, matching the editor access they already had. The answer and solution stay behind blind review.",
      },
      {
        title: "Exam Picker: Mini Inventory & Pill Actions",
        badge: "New Feature",
        type: "feature",
        description:
          "The exam problem picker now mirrors Inventory, with published and Hall of Fame rows removed. Selecting a row opens the familiar preview with Add to Exam instead of Review problem, and preview actions use the login pill shape.",
      },
      {
        title: "LaTeX Editor: Yellow Warnings, Quiet Comments",
        badge: "Fix",
        type: "fix",
        description:
          "Warning triangles now use the workspace yellow. A percent sign that begins a full-line comment no longer shows a lint warning, while inline bare percents are still flagged.",
      },
      {
        title: "Delete: Earlier Versions Restore the File",
        badge: "Clarity",
        type: "improvement",
        description:
          "File-delete confirmations now say that the file leaves the current draft and print, while earlier versions remain in History and can restore it.",
      },
      {
        title: "Landing Demo: Page Scroll Passes Through",
        badge: "Fix",
        type: "fix",
        description:
          "The demo preview no longer swallows vertical wheel gestures; scrolling over it moves the landing page like anywhere else.",
      },
      {
        title: "Sidebar: Rounded Section Focus Ring",
        badge: "Polish",
        type: "fix",
        description:
          "Tabbing to a sidebar section heading now draws a rounded focus ring that matches its row instead of a square browser rectangle.",
      },
      {
        title: "Hover Sidebar: Linear Sheet Shape",
        badge: "Polish",
        type: "fix",
        description:
          "The hover sidebar now begins below the header, rounds only its right corners, and stays flush against the window's left edge instead of reading as a full-height panel.",
      },
      {
        title: "Exam File Tree: Darker Labels & Spacing",
        badge: "Polish",
        type: "fix",
        description:
          "File names and icons are darker, the selected row no longer carries an accent tab on its left edge, and every file in the tree has breathing room.",
      },
      {
        title: "Exam Source: Token Reference & Media Help",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every generated exam now opens with a complete preamble reference for problem labels, points, version pinning, images and TikZ. The editor tour explains the same token grammar, and uploaded images compile without adding graphicx by hand.",
      },
      {
        title: "Preview: History, Comments & Reviews",
        badge: "New",
        type: "feature",
        description:
          "The problem preview now shows recent versions, all comments and replies, and every review note with optional scores, resolution state and author reply. Answers and worked solutions are never rendered in the sheet.",
      },
      {
        title: "Inventory: Every Click Previews",
        badge: "Fix",
        type: "fix",
        description:
          "Clicking a problem's code or statement now opens the preview sheet instead of the full problem page, and double-click no longer navigates away. The explicit Go to problem action inside the preview is still there.",
      },
      {
        title: "History: Preview the Paper",
        badge: "New Feature",
        type: "feature",
        description:
          "Every version now has a PDF pane beside its diff, compiled from that version's source with the paper's placed problems. If an older source cannot render, the pane says so and shows the current draft PDF instead.",
      },
      {
        title: "History: Restore Returns to the Editor",
        badge: "Fix",
        type: "fix",
        description:
          "Restore now asks first, blocks repeat clicks, pauses autosave, restores the complete selected version instead of the one before it, and returns to the exam editor when the server confirms.",
      },
      {
        title: "History: Edit Sessions & Change Jumps",
        badge: "Improvement",
        type: "improvement",
        description:
          "Saves group into author sessions within 15 minutes, the diff shows old and new line numbers, and Previous/Next change scrolls to and highlights each edited line.",
      },
      {
        title: "PDF Preview: Pinch Zooms the Paper",
        badge: "Fix",
        type: "fix",
        description:
          "Pinching with two fingers over the PDF now changes the document zoom instead of the browser's page zoom, including a ctrl/meta-wheel fallback. Ordinary two-finger scrolling still scrolls the paper.",
      },
      {
        title: "PDF Preview: Every Page, Fit Controls",
        badge: "Fix",
        type: "fix",
        description:
          "The PDF pane now stacks every page in one continuous scroll, follows the page under the toolbar as you move, and labels Fit width and Fit height as explicit controls. The stage behind the paper is charcoal instead of light grey.",
      },
      {
        title: "Exam Builder: Download Any Pages",
        badge: "New Feature",
        type: "feature",
        description:
          "The download button now opens options. Download the whole paper, pick a range like 1-2, or type pages in a different order such as 4-2 to produce a reordered PDF.",
      },
      {
        title: "Exam Builder: Delete Source Files",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every non-master .tex file now has a delete control in the file tree, with a confirmation before the file is removed from the saved project.",
      },
      {
        title: "Sidebar: Collapse Control Returns",
        badge: "Fix",
        type: "fix",
        description:
          "The expanded sidebar shows its pane control again, so the rail can be folded without remembering the keyboard shortcut.",
      },
      {
        title: "Exam Builder: Quieter Splitter & File Bar",
        badge: "Polish",
        type: "improvement",
        description:
          "The source/PDF divider no longer thickens on hover and its needle-like hint replaces the large native tooltip. The file bar also stops repeating internal labels such as “Exam paper” beside the filename.",
      },
      {
        title: "Builder: Sidebar Toggle Nudge",
        badge: "Polish",
        type: "improvement",
        description:
          "The collapsed exam builder's sidebar toggle sits 4px further right, even with its top inset, so it no longer hugs the panel's left edge.",
      },
      {
        title: "Drafts: View or Edit Per Person",
        badge: "Feature",
        type: "feature",
        description:
          "Sharing a draft now asks what each person may do: Can view keeps the read-only copy, while Can edit gives them the scratchpad editor with autosave, tags and the live preview. Problem drafts remain view-only when shared.",
      },
      {
        title: "Drafts: Ask the Owner for Access",
        badge: "Improvement",
        type: "improvement",
        description:
          "A draft shared with you now has a Request access action beside its view-only badge. It sends the owner an in-app request so you can ask for more access without hunting for their profile.",
      },
      {
        title: "Trackpad: Back/Forward Swipe Returns",
        badge: "Fix",
        type: "fix",
        description:
          "Two-finger horizontal swipes navigate Back and Forward again on macOS. Vertical panes still keep their own boundaries, but the workspace no longer takes the horizontal overscroll that the browser turns into a history gesture.",
      },
      {
        title: "Inbox: Aligned Review Bar, Matched Actions",
        badge: "Polish",
        type: "improvement",
        description:
          "On wide split views the Inbox breadcrumb and Mark done / Open Problem actions now sit on the page header line with the Inbox title, and both actions share one corner and height instead of mixing a rectangle with a pill.",
      },
      {
        title: "Queue Headers: Tight Count Spacing",
        badge: "Polish",
        type: "improvement",
        description:
          "Queue titles and their counts now sit as one centered unit with a 4px gap, instead of a 7px baseline gap that left the number floating low.",
      },
      {
        title: "Dashboard: Surface Ladder & Queue Bands",
        badge: "Polish",
        type: "improvement",
        description:
          "The sidebar now sits on a darker cool rail under a white panel, with a tinted active row and a white search control. Home's five queue bands each carry their own semantic tint in light and dark, and problem statements outweigh the IDs, authors, ELOs and ages.",
      },
      {
        title: "Account Chip: Chevrons at Row End",
        badge: "Polish",
        type: "improvement",
        description:
          "The account chip's menu indicator is now a regular chevrons icon at the row's trailing edge, directly under the fullscreen control, instead of a handmade two-line caret below the logo.",
      },
      {
        title: "Docs: Text Fills the Column",
        badge: "Polish",
        type: "improvement",
        description:
          "Paragraphs and lists on documentation pages now use the full content column; the 38em reading cap that left half the page empty is gone, including on the About cards and pillars.",
      },
      {
        title: "Docs Search: No Shortcut Badge",
        badge: "Polish",
        type: "improvement",
        description:
          "The documentation search field now shows only its icon and placeholder; the ⌘K shortcut badge and its unused styling are gone.",
      },
      {
        title: "Footer: Aligned Brand, Scroll Reset",
        badge: "Fix",
        type: "fix",
        description:
          "The footer mark now sits on the wordmark's line, the description wraps without a lone trailing word, and the copyright sits on the columns' last line instead of a separate band. Footer links also reset the body scroller, so opening a page from the footer starts it at the top.",
      },
      {
        title: "Header CTA: Pill Shape",
        badge: "Polish",
        type: "improvement",
        description:
          "The public header's Create a workspace action now uses the same full pill radius as the closing Create a workspace / Open demo pair, so the primary button no longer breaks the rounded-button language.",
      },
      {
        title: "Landing: Real Desk, Poster Crop",
        badge: "Fix",
        type: "fix",
        description:
          "The homepage preview is now the signed-in desk at full size: 244px rail, 10px grey wraparound, rounded white panel and the real row spacing, anchored to the headline and every section below. The next section crops the desk's lower edge like a poster instead of ending it as a floating card, and each rotating phrase is left-aligned and clipped cleanly.",
      },
      {
        title: "Tags: Problem Counts",
        badge: "New Feature",
        type: "feature",
        description:
          "Every row in Settings → Tags now shows how many active problems use that tag. The count comes from a workspace-wide aggregate, so unused tags read 0 and long catalogs stay accurate.",
      },
      {
        title: "Tags: Add From Settings",
        badge: "New Feature",
        type: "feature",
        description:
          "Settings → Tags can now create a tag directly. Enter a name, pick or accept its automatic color, and Save tags writes the name and color to the workspace catalog together. Each tag row now also shows how many active problems use it, counted across the whole problem bank rather than the loaded page.",
      },
      {
        title: "Tag Colors: Custom Hex",
        badge: "New Feature",
        type: "feature",
        description:
          "Settings → Tags now accepts any custom hex beside the six presets. The chosen color is saved with the tag and used everywhere, with the label ink adjusted automatically to stay readable.",
      },
      {
        title: "Landing: Light and Left-Aligned",
        badge: "Fix",
        type: "fix",
        description:
          "The public homepage now uses the same light palette as the product instead of a private dark theme, and its hero and section headings are left-aligned instead of centered.",
      },
      {
        title: "Tags: One Colour, One Shape",
        badge: "Fix",
        type: "fix",
        description:
          "Every topic tag now uses the same coloured 20px chip — same radius, padding and type — and the workspace tag palette follows it through Inventory, Inbox, problem previews, Review, Drafts, Exams, Profile and Search. Dark mode keeps the colour family instead of turning every tag grey.",
      },
      {
        title: "Appearance: 30 and Reset Match",
        badge: "Fix",
        type: "fix",
        description:
          "Reset now saves the same default palette the contrast slider uses at 30. Resetting and moving 29 → 30 no longer changes the field fills, text tone or borders; the stored palette is identical at both points.",
      },
      {
        title: "Shell: Flat Main Surface",
        badge: "Fix",
        type: "fix",
        description:
          "Main content now stays one flat main-area color all the way down. The previous vertical wash turned the panel grey toward the bottom and blended it into the sidebar, hiding the rounded wraparound.",
      },
      {
        title: "Search: Commands in the Palette",
        badge: "New Feature",
        type: "feature",
        description:
          "The global Search now runs commands: jump to any workspace page, collapse or open the sidebar, open chat, history and keyboard shortcuts, switch themes, raise or lower contrast, open Appearance, and save the current Write draft.",
      },
      {
        title: "Settings: One Searchbar",
        badge: "Fix",
        type: "fix",
        description:
          "Settings now keeps only the workspace-wide Search above Back to workspace. The duplicate Search settings field and its filtering are gone, so every section stays listed.",
      },
      {
        title: "Landing: Hero Cutoff Fixed",
        badge: "Fix",
        type: "fix",
        description:
          "The desk preview now scales to the room left below the hero, so its complete rounded frame is visible instead of running past the fold. The next audience phrase also stays fully hidden under the headline.",
      },
      {
        title: "Permissions: Stray Icon Removed",
        badge: "Fix",
        type: "fix",
        description:
          "The lone shield below the Permissions list is gone. The footer now appears only when there is a save status to show, so the page ends at the permission card.",
      },
      {
        title: "Members: Filter Arrow Spacing",
        badge: "Fix",
        type: "fix",
        description:
          "The All role filter's down arrow now sits a consistent 9px inside the right edge, mirroring the filter's left text inset instead of riding the native select edge.",
      },
      {
        title: "Members: Row Edit",
        badge: "Feature",
        type: "feature",
        description:
          "Every active member row now carries a pencil. Clicking the pencil or anywhere in the row outside another control opens a member details dialog with their profile, role and team memberships ready to change.",
      },
      {
        title: "Get Help: Support Card",
        badge: "Improvement",
        type: "improvement",
        description:
          "Get Help now shows the workspace guide and contact support as two clear action rows in the shared settings card, instead of raw headings and text links on an empty page.",
      },
      {
        title: "Settings: One Main-Page Frame",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every Settings section now shares the main-page-width column. Inbox and Notifications use the same card layout instead of a small centred form, and the page-tour question mark is gone from Settings.",
      },
      {
        title: "Account Menu: Opens Upward",
        badge: "Improvement",
        type: "improvement",
        description:
          "A small up caret now sits beneath the account avatar. Opening the chip folds it into an X; clicking the X or anywhere outside unfolds it back into the caret.",
      },
      {
        title: "Live Chat: Standard Filled Tabs",
        badge: "Fix",
        type: "fix",
        description:
          "The Global, This page and DMs & groups switch now uses the same filled 28px tab pills as Profile, Exams and Leaderboard. The curved accent underline is gone.",
      },
      {
        title: "Live Chat: One-Line Composer",
        badge: "Fix",
        type: "fix",
        description:
          "The Live Chat message field now rests at one line plus padding instead of reserving three empty lines. It grows with a multi-line message up to 140px, then scrolls, and shrinks back when cleared.",
      },
      {
        title: "Archive: Dates and Any-Column Sorting",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every Archive row now shows when it was archived. Click Code, Title, Reason, Author or the Archived date to sort, click again to reverse, and click a third time to return to newest first. The separate ordering control is gone.",
      },
      {
        title: "Exams: A Team of Leads",
        badge: "Feature",
        type: "feature",
        description:
          "A paper can now have a lead team, not one. Pick the working team from the Leads property, the Edit details dialog or the New exam form; lists show the first lead with a +N count and every selected name stays visible in the popover.",
      },
      {
        title: "Drafts: Share One File, Not Your Whole Pad",
        badge: "Feature",
        type: "feature",
        description:
          "Each draft you own now has a Share action. Pick named teammates, and the draft appears for them in a Shared with me section that stays out of the way until someone shares something. The shared copy is read-only, and the owner can reopen Share at any time to change who sees it.",
      },
      {
        title: "Exams: A Paper for Named Eyes Only",
        badge: "Feature",
        type: "feature",
        description:
          "Share in the exam header and Manage access in the properties panel now open the same access dialog. Keep a paper private to you, share it with named people and subteams, or open it to the workspace; the hero pill and properties reflect the saved choice.",
      },
      {
        title: "Splitters: Sidebar-Quiet Hovers",
        badge: "Fix",
        type: "fix",
        description:
          "Write, Drafts and Review now show the same neutral 28px row hover as the sidebar at the pointer, not a full-height accent slab. The divider stays a hairline until you drag, and the main rail edge now changes to the resize cursor.",
      },
      {
        title: "Drafts: A Divider You Can Actually Grab",
        badge: "Fix",
        type: "fix",
        description:
          "The line between raw LaTeX and the preview is now a real resize handle. Drag it to trade width between the two panes, use the arrow keys for a precise nudge, or double-click to return to 50/50; the chosen split is remembered.",
      },
      {
        title: "Shell: A Page That Cannot Bounce",
        badge: "Fix",
        type: "fix",
        description:
          "The workspace document is fixed and clipped while the shell is mounted, the same root lock Linear uses. A trackpad gesture at the end of a page stops at that page's boundary instead of moving the whole window; public marketing and auth pages keep their normal document scroll.",
      },
      {
        title: "Discussions: A Thread Panel That Stays Put",
        badge: "Fix",
        type: "fix",
        description:
          "An open thread now owns a real fourth column in the Discussions grid. It keeps a 360–420px readable width beside the conversation, its composer stays one line high, and on narrow screens it becomes a full-height overlay instead of collapsing under the rail.",
      },
      {
        title: "Discussions: Message Actions at Discord Speed",
        badge: "Feature",
        type: "feature",
        description:
          "Hovering a message reveals a floating quick bar with delayed tooltips. Reply carries the quoted author with an @ mention toggle, Copy Text confirms with a toast, Up edits your latest message, Escape unwinds, and Shift-click deletes without a prompt. Pin toggles a persisted message flag, and Edit and Delete stay limited to the author or a moderator.",
      },
      {
        title: "Discussions: Searchable Reactions, Cleaner Runs",
        badge: "Feature",
        type: "feature",
        description:
          "The reaction picker is searchable and grouped into common, work, hype and watch sets. Shift-click adds several reactions without closing it. Consecutive messages from one author within five minutes share one avatar, name and timestamp; image attachments preview in the composer before send.",
      },
      {
        title: "Discussions: The Shared Problem Preview",
        badge: "Fix",
        type: "fix",
        description:
          "A problem mention now opens the same preview sheet as Inventory and Archive. The custom inspector, its keyboard-shortcut bar and its duplicate review column are gone; stage, Elo, tags, the statement and the familiar footer actions remain.",
      },
      {
        title: "Discussions: A Composer That Holds Still",
        badge: "Fix",
        type: "fix",
        description:
          "Selected people now stay in one horizontally scrolling strip inside the People field. Adding another teammate no longer wraps the field to a new row or pushes the First message composer down the page.",
      },
      {
        title: "Discussions: People Search in Every Theme",
        badge: "Fix",
        type: "fix",
        description:
          "The New message teammate list now takes the active theme's panel and text colours, so names stay readable in light and dark mode. The Add member popover uses the same surface.",
      },
      {
        title: "Demo: Two Problems, Not One",
        badge: "Fix",
        type: "fix",
        description:
          "JK-0002 is now a square-of-a-prime divisor count rather than the same 2/3/5 inclusion–exclusion prompt as DR-0001 with a different upper bound. The published slot keeps its ID, author and stage.",
      },
      {
        title: "Inventory: Header Rule Restored",
        badge: "Fix",
        type: "fix",
        description:
          "Inventory keeps the same hairline under its title as Write and the rest of the workspace, so the toolbar sits below a clear separator instead of floating against a borderless header.",
      },
      {
        title: "Tags: A Color for Every Tag",
        badge: "Feature",
        type: "feature",
        description:
          "New tags now get a color automatically, so Logic and Probability are no longer gray fallbacks. Directors can change any tag's color in Settings → Tags, and Inventory reflects the choice as soon as it is saved.",
      },
      {
        title: "Inventory: Tags Fill the Column",
        badge: "Fix",
        type: "fix",
        description:
          "Widening Tags now reveals whole chips until the next one would overflow. Geometry +1 expands to Geometry, Combinatorics when there is room, and the remainder only becomes +n after the column is actually full.",
      },
      {
        title: "Inventory: Resize Follows the Boundary",
        badge: "Fix",
        type: "fix",
        description:
          "Dragging the boundary left of Tags now makes Tags bigger: the handle follows the pointer, Elo shifts left at its existing width, and Problem gives up the space. Elo and Date resize from their left edge the same way, and the table no longer shrinks every fixed column a little while Problem still has room to absorb the drag.",
      },
      {
        title: "Write: Arrows Point the Way",
        badge: "Fix",
        type: "fix",
        description:
          "An image's section move now reads ↓ Solution when it will drop into the solution below, and ↑ Problem when it will rise back into the problem above. The sideways arrows are gone.",
      },
      {
        title: "Inbox: Clean Tag Chips",
        badge: "Fix",
        type: "fix",
        description:
          "Problem tags in the Inbox metadata rail are complete labels again. The old metadata separator no longer slips inside the first chip, so it reads “Algebra” instead of “· Algebra.”",
      },
      {
        title: "Inbox: A Proper Review Surface",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Inbox now opens a review like a workspace issue: an Inbox › review › problem breadcrumb, the review and statement in the main reading column, and a full-height right rail for stage, Elo, endorsements, exam, tags, sender and receipt time. Open Problem is the Type B action in the top-right corner.",
      },
      {
        title: "Buttons: One Non-Bold Language",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every button label is regular weight. Text actions share the compact Type A corner, the full-radius Type B edge is reserved for the login screen's large calls to action, and icon-only controls follow the C1 circle and C2 quiet-square treatments. The Dashboard filter is now a C1 circle.",
      },
      {
        title: "Settings: Profile Stays Put",
        badge: "Improvement",
        type: "improvement",
        description:
          "Opening Settings no longer hides the account footer. Your profile, account menu, Live Chat and fullscreen control stay at the bottom of the settings rail, just as they do across the workspace.",
      },
      {
        title: "Settings: Two Panels Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "Workspace General no longer carries the Member onboarding or Tags & Macros panels. The welcome, announcement, default-home and macro-registry controls are gone from Settings, while existing saved values and macro compilation are unchanged.",
      },
      {
        title: "Settings: A Real Switch",
        badge: "Fix",
        type: "fix",
        description:
          "On touch and tablet layouts, the Ready-stage policy controls no longer stretch into yellow squares. The visible switch stays a centred 32 × 18 pill track with a 14px knob, while the button keeps its full 44px hit area.",
      },
      {
        title: "Resize: One Grab Cue",
        badge: "Fix",
        type: "fix",
        description:
          "Write and Fix now use the same resize language as Review: a visible hairline, a soft accent wash on hover or drag, a 2px line while moving, and double-click to reset. The Notes field no longer draws a native textarea grip beside the column divider.",
      },
      {
        title: "Review: Diagrams in Dark Mode",
        badge: "Fix",
        type: "fix",
        description:
          "TikZ and Asymptote previews no longer punch a white rectangle into the dark review surface. Their raster is inverted and hue-restored to sit on the graphite panel, while light and reading keep the original paper-white diagram.",
      },
      {
        title: "Theme: One-Speed Light and Dark",
        badge: "Fix",
        type: "fix",
        description:
          "Light and Dark now cross-fade as one viewport instead of racing separate CSS timers. The rail, gutter and panel leave together, and the selected theme control moves with the same snapshot.",
      },
      {
        title: "Shell: Edge Restored Above the Rail",
        badge: "Fix",
        type: "fix",
        description:
          "The panel's left boundary and bottom-left cast now paint over the rail instead of being hidden underneath it. The edge line is continuous around the rounded corner, and folding the rail still keeps the travelling rail above the panel.",
      },
      {
        title: "Appearance: Contrast Moves the Rail",
        badge: "Improvement",
        type: "improvement",
        description:
          "Contrast now changes the sidebar and gutter surface, not just borders. Low values blend the rail toward the canvas, 30 keeps your picked colors exact, and high values push the rail away for a visibly stronger frame.",
      },
      {
        title: "Shell: One Surface, Softer Canvas",
        badge: "Fix",
        type: "fix",
        description:
          "The rail and gutter are one flat cool-grey surface again, and the dashboard carries its own vertical wash from near-white under the header to the rail's grey at the bottom. The two no longer meet as unrelated fills, and the sidebar always paints its own surface.",
      },
      {
        title: "Shell: Bottom Shadow Restored",
        badge: "Fix",
        type: "fix",
        description:
          "The panel no longer draws a hard 1px border into the gutter. Its original shadow stack is back: a faint ring, a 1px contact, a tighter lower edge and the soft bottom cast, so the panel sits on the canvas instead of looking outlined.",
      },
      {
        title: "Inbox: Guided Walkthrough",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Inbox guide now opens a real notification instead of only spotlighting the list. It explains unread-only, the type/read-state/sender/problem/stage/time filters, the detail pane's actions, and the draggable split.",
      },
      {
        title: "New Accounts: Welcome Note",
        badge: "Feature",
        type: "feature",
        description:
          "Creating an account now leaves one “Welcome to PROSE” message in the Inbox for the workspace. It is written once per user and workspace, so retries and repeat provisioning calls do not stack copies.",
      },
      {
        title: "Search: This Page First",
        badge: "Improvement",
        type: "improvement",
        description:
          "The universal search now finds results from the page you are on before the rest of the workspace. Matching archive rows rise into an “On this page” group, with their originals removed so nothing appears twice and the result count stays true.",
      },
      {
        title: "Archive: Contextual Help",
        badge: "Fix",
        type: "fix",
        description:
          "The Archive's (?) now explains its Library, Published and Archived views, its reason/year filters, column resizing, decision trail and restore action instead of starting the generic navigation tour. The page-level search field is gone, and the guide sends people to universal search.",
      },
      {
        title: "Archive: Typeset Titles",
        badge: "Fix",
        type: "fix",
        description:
          "Archived problem titles now render their stored LaTeX with KaTeX instead of replacing every formula with an ellipsis. Titles stay on one line and still truncate at the column edge; plain titles and the Hall of Fame use the same path.",
      },
      {
        title: "Landing: Eleven-Word Close",
        badge: "Polish",
        type: "improvement",
        description:
          "The landing now ends on a single open statement and two actions — Create a workspace and Open demo — with no paragraph or card. The footer is a compact dark index of real PROSE links across Product, Company and Legal.",
      },
      {
        title: "Landing: One Window, Aligned Nav",
        badge: "Polish",
        type: "improvement",
        description:
          "The public header now groups Pricing and About with Demo, Sign in and Create a workspace on the right, like Linear. The hero preview is one rounded product window: its inner panel border, radius and gutter are gone, and the still scales instead of running its dashboard columns under the frame edge.",
      },
      {
        title: "Shell: Gutter and Rail Contrast",
        badge: "Polish",
        type: "improvement",
        description:
          "The light workspace now separates its three surfaces: a neutral gutter, a cool off-white rail, and a white dashboard, with a 1px panel edge. The sidebar control is a 16px outline glyph in a 24px transparent hit area; tablet keeps its touch target without the bordered tile. The panel shadow is unchanged.",
      },
      {
        title: "Landing: Linear Night Canvas",
        badge: "Polish",
        type: "improvement",
        description:
          "The landing now uses Linear's near-black canvas end to end: light type, graphite specimen and weekly cards, and a dark live workspace preview with the app's own gold accents. The hero, feature surfaces, closing panel and footer all follow the same night palette, while Docs and Pricing keep their light reading surfaces.",
      },
      {
        title: "Sidebar: Flush Rail",
        badge: "Polish",
        type: "improvement",
        description:
          "The expanded app rail and its hover peek are one flat cool surface: square right edge, no rail border, shadow or dimmed scrim. The collapsed toggle is a plain outline pane with no hover tile, and the phone drawer uses the same surface and icon.",
      },
      {
        title: "Review: Picks Up Where You Left Off",
        badge: "Fix",
        type: "fix",
        description:
          "Leaving Review for another tab and coming back now reopens the problem you were on, not the oldest problem in the queue. The place is kept per reviewer and survives a reload.",
      },
      {
        title: "Review: A New Order Each Pass",
        badge: "Improvement",
        type: "improvement",
        description:
          "When a pass reaches its last problem, the next pass starts in a newly shuffled order instead of walking the same circle, so skipped problems do not come back in the same sequence. Your filters and oldest-first pool still decide what can appear.",
      },
      {
        title: "Marketing: Cleaner Hero",
        badge: "Polish",
        type: "improvement",
        description:
          "The changelog pill is gone from the top of the landing hero, so the headline leads the page.",
      },
      {
        title: "Marketing: One Hero Decision",
        badge: "Polish",
        type: "improvement",
        description:
          "The landing hero no longer repeats Create a workspace and Open live demo above the product preview; both stay in the top bar. Its line now reads: Write problems, review solutions, and compile exams in one desk.",
      },
      {
        title: "Marketing: Taller Product Frame",
        badge: "Polish",
        type: "improvement",
        description:
          "The landing preview runs 800px tall, so the whole workspace rail fits without an inner scroll and the frame is cut by the fold like a product shot. A soft pool of light and a layered shadow sit behind it.",
      },
      {
        title: "Marketing: Explore Every Surface",
        badge: "Polish",
        type: "improvement",
        description:
          "Archive, Leaderboard and Discussions in the landing preview now open as the real workspace views: archived papers, the team standings, and a round-planning thread. The sign-in notice and its invented subtitle are gone, and the fixed frame never opens a nested scroller.",
      },
      {
        title: "Marketing: Pulled Surfaces",
        badge: "Polish",
        type: "improvement",
        description:
          "The post-hero no longer puts each feature in a full app window. Write, Review and Compile each pull only their own surface out of the desk, with no rail or outer frame, and fade into the page. They remain built-in, inert elements linking into the demo.",
      },
      {
        title: "Marketing: Hero Rhythm",
        badge: "Polish",
        type: "improvement",
        description:
          "The hero now starts at Linear's vertical point: the headline sits well below the header, the subtitle follows, and the desk starts around mid-page instead of against the top. The preview still runs 800px tall and is cut by the fold.",
      },
      {
        title: "Marketing: Sidebar at Every Width",
        badge: "Polish",
        type: "improvement",
        description:
          "Below 600px the app previews keep their full rail instead of turning it into a phone drawer, so the sidebar stays inside the frame at every width. As on Linear's still, the panel is cropped at the frame edge.",
      },
      {
        title: "A Slow Compile Keeps Its PDF",
        badge: "Fix",
        type: "fix",
        description:
          "When a booklet's first compile runs past the engine's time limit — usually a fresh server still fetching TeX packages — the finished PDF is now kept and served instead of being deleted and reported as a warning. Pressing Compile again is instant.",
      },
      {
        title: "Server-Down Screen: The Login Button Pair",
        badge: "Polish",
        type: "improvement",
        description:
          "When the app cannot reach the P.R.O.S.E. server, its Try again and Back to homepage actions now wear the login screen's full-pill style — an accent-filled primary and a quiet bordered secondary — instead of the uppercase marketing buttons.",
      },
      {
        title: "Landing: One Problem, Four Stages",
        badge: "Improvement",
        type: "improvement",
        description:
          "The stage section now follows a single problem — AU-0014 — through Draft, Problem, Review and Exam in the real desk, instead of abstract skeleton panels. Write, Review and Compile now rotate one at a time with just their names, and the consent banner stays on the light public palette.",
      },
      {
        title: "Zoomed Pages Scroll Again",
        badge: "Fix",
        type: "fix",
        description:
          "After a trackpad zoom, the landing and the workspace became impossible to scroll: the page now scrolls as a normal document, and a Chrome bug that swallowed wheel input inside nested scrollers is no longer triggered.",
      },
      {
        title: "Landing: The Inventory Preview Lines Up",
        badge: "Fix",
        type: "fix",
        description:
          "The Problem stage in “Every stage, in the desk.” was stacking every field in one tall column; it now lines up Stage, Author, Code, Problem, Elo and Tags like the real Inventory table.",
      },
      {
        title: "Landing: Straight to the Stages",
        badge: "Polish",
        type: "improvement",
        description:
          "The “Every stage, in the desk.” section now goes straight from its heading to the four stage tabs; the explanatory line above them was removed.",
      },
      {
        title: "Draft Sharing: One Access Menu",
        badge: "Improvement",
        type: "improvement",
        description:
          "Every teammate in the Share draft dialog now has one always-visible No access / Can view / Can edit menu. You no longer have to tick an unlabeled checkbox before the access choice appears.",
      },
      {
        title: "Inventory: Codes Sit on the Line",
        badge: "Fix",
        type: "fix",
        description:
          "At tablet or zoomed widths, links get a taller tap target; the problem ID link grew but kept its text at the top, so codes rode high. The ID now centers in its target and lines up with the author and Elo.",
      },
      {
        title: "Demo: A Working Season, Not a Sample",
        badge: "Demo",
        type: "feature",
        description:
          "The guided demo now opens onto 38 active problems across every stage, six exam packets in draft and published states, eight draft files, fifteen discussion threads and a fourteen-item inbox. New entries carry matching reviews, dates and problem IDs, so the inventory, review queue, exam list, discussions and notifications all tell the same story.",
      },
      {
        title: "Exam Papers Hold Their Pinned Version",
        badge: "Improvement",
        type: "improvement",
        description:
          "Editing a problem no longer changes a paper that already uses it. The exam keeps the statement it pinned, the Pinned versions panel shows pinned versus latest, and a drifted slot offers a one-click update when you are ready. The same holds for draft and published papers.",
      },
      {
        title: "Fix Review: A Visible Commit",
        badge: "Fix",
        type: "fix",
        description:
          "The Fix editor now shows Commit changes beside Expand Feedback instead of hiding the commit flow behind the feedback dialog. The commit form is sized to its short message field rather than stretching to a full chat panel.",
      },
      {
        title: "Withdraw a Review for Real",
        badge: "Fix",
        type: "fix",
        description:
          "Withdrawing your review now removes it from the problem and My Reviews and returns you to a clean review form, instead of leaving the review in place with an error toast. Problem usage counts also include papers built from the newer slot model, so the number matches the exam list.",
      },
      {
        title: "Exam Picker Tags Stay Whole",
        badge: "Polish",
        type: "polish",
        description:
          "At narrower widths, the exam problem picker no longer cuts a long tag such as Combinatorics down to a few letters to make room for its +1 count; the chip keeps its full label.",
      },
      {
        title: "Demo Review Matches Its Problem",
        badge: "Polish",
        type: "improvement",
        description:
          "The demo reviewer's filed note on EF-0001 now discusses the inscribed hexagon it is attached to, instead of an octagon from another problem, so View review, Edit and the edited stamp all read as one review.",
      },
      {
        title: "Account Footer Shows Your Rating",
        badge: "Fix",
        type: "fix",
        description:
          "The account footer now reads the member’s combined Elo instead of a permanently blank label, so it matches the rating shown on their profile.",
      },
      {
        title: "One Problem List",
        badge: "Fix",
        type: "fix",
        description:
          "The duplicate Browse Problems collection is gone: /problems and /browse no longer open a second problem list. Problem Inventory is the one collection, unchanged, and each problem keeps its own /problem/:id page.",
      },
    ],
  },
  {
    week: "November 16 – 22, 2026",
    date: "2026-11-22",
    summary:
      "Discussions now gets out of the way of writing: the @ menu paints above the composer instead of being clipped or dropped below the page, attachments and actions stay aligned as a draft grows, and long messages expand instead of hiding their last lines. Thread options now includes Delete thread with an explicit confirmation, and workspaces now start with just #pw-general and #general — no Discord-style channel categories, and untouched legacy defaults are retired from existing teams. Trackpad gestures now stop at the pane under the pointer: the workspace no longer pans sideways, rubber-bands, or triggers a browser history swipe. The workspace panel now casts only a bottom-edge shadow in the light and reading themes and none in dark, so the gutter stays clean above and beside it. Rail tabs now hold the current page until the destination's code and primary data are ready, then switch in one frame with no skeleton flash. Dark mode now carries a faint printed grain across the gutter, rail and panel so near-black surfaces read like Linear instead of flat bands, without touching type or controls. Create Channel is now one Discord-style modal: name a Text channel, turn on Private Channel to pick members, or choose Announcement when the Manage discussion boards permission is on. It carries no channel-type or privacy descriptions. Private channels are now real member-only spaces in Discussions: name one, choose the people, and it appears under Private channels with a lock and member count; only those members can open it. The duplicate search field is gone from the Discussions rail, and global search now finds your own DMs and private channels by name without ever returning someone else's conversations. The channel header now uses a thread-list icon with labelled, instant hover tips for channel threads, pinned messages and thread options. The Discussions rail no longer has a collapse button: it resizes continuously as you drag, and the heavy black hover bar is gone. The duplicate Channels + is gone, leaving the toolbar + as the one place to start a discussion, direct message or private channel. Discussions and Channels now have their own headings, so member discussions are not presented as admin-created workspace channels. Choosing a channel or pressing Escape now leaves the new-discussion composer, whose fields are labelled discussion rather than thread. Every discussion now appears as its own # channel in a Discussions category at the top of the conversation rail, with its reply count, instead of a separate list below the workspace channels. The page no longer grows past the viewport, so the search bar and the Discussions category stay in view without scrolling. The Drafts page header now uses the same bar height, title size and weight, and New draft action styling as Dashboard and Write Problem instead of its own larger, heavier scale. The Drafts menu on Write Problem sits in the header's top-right corner and opens downward, leaving Add to Drafts and Submit alone in the bottom action bar. A cold page load no longer flashes a Loading… label in a corner: the words are screen-reader only, a small spinner waits 300ms before appearing in the middle of the viewport, and fast loads show nothing. The sidebar's resize hint now stops at the workspace panel's top and bottom edges instead of running into the frame padding or status bar. Exams now start private, and the author can share them with named people or subteams, switch to staff-only or workspace visibility, set view, comment, edit, or manage roles, and revoke access. Managers who are not on a private exam's committee cannot find it, open it by id, search for it, or see it in dashboard counts. Exam readiness is now labelled Paper slots and Stage so the slot count is not mistaken for a review stage. Test-solve Results is now a two-pane problem reader: choosing a row or using Previous/Next changes the inspector, the split resizes by mouse or keyboard, rows render wrapped LaTeX instead of ellipses, and the inspector shows the full statement with photos or diagrams. Score totals replace the invented average grade, issue tags are named instead of a bare Flags count, and Preview paper opens the read-only paper with no password or saved attempt. Test-solve invitations now check every five minutes in a visible tab instead of every minute in every tab, and moving between pages no longer refetches them, removing the largest source of background server requests. The Skip to content control now keeps its rounded corners when keyboard focus reveals it instead of inheriting the shell's square radius. Inbox notifications now sit on visible hairlines between consecutive rows inside each day group, so the list no longer reads as a stack of floating timestamps. The sidebar's fold and unfold now finish in 319ms, 85% of the previous 375ms beat, and its hover peek now dims the page behind the rail so the navigation has focus. Live Chat's header no longer carries a redundant fullscreen control, and its drag handle now uses the same 2x3 vertical dot grip as the dashboard. The expanded rail now runs full height from the viewport edge instead of starting on the panel's top line, carries a soft edge shadow and rounded right corners, and its toggle's left pane fills as the peek opens. Every help guide now spotlights live page components instead of dead selectors: Write Problem is a nine-step authoring walkthrough, the exam builder walks its six real surfaces, and the other workspaces carry four to six steps instead of a fixed three-step card with no anchor. Demo Test-solve opens a sample problem immediately, with no password gate and no real attempt consumed. In Write Problem, the preview's Problem and Solution cards now start on exactly the same line as their editor boxes, removing the four-pixel offset caused by mismatched label heights. Recompile now uses a white icon on its blue split button, spins that icon while compiling, and fades the preview through a brief Compiling PDF state before the new page appears. The exam builder now has an Overleaf-style File tree: every .tex and .sty lives in the left rail, and PNG, JPEG or PDF assets can be uploaded beside them, previewed, inserted with \\includegraphics and compiled with the source. Document & exam settings no longer includes the Packet & print controls; existing print settings are left untouched for authors who design their own packet. When the exam builder shows only the editor or only the PDF, a pill switch now takes the pane to the other view without opening the Layout menu. The exam builder's PDF pane now uses its own Overleaf-style toolbar with page navigation, zoom and fit controls, a light-dark PDF switch and download, replacing Chrome's built-in PDF bar. Compiled builder PDFs no longer print an implicit page number at the bottom, including for existing documents whose source does not mention one. Dragging the exam builder's source/preview divider now follows the pointer continuously in both directions, even across the PDF pane. The exam builder now adds and renames document tabs inside the app, names compiled PDFs from the exam and sheet title, and can typeset answer and solution entries automatically from the paper's problem IDs. Exam source and deliverable files now autosave, with a revision check that catches a concurrent edit, and Live Chat now has Global, This page and DMs & groups scopes. Marketing, Pricing and Docs now force a light appearance regardless of the saved dashboard theme; the landing's closing panel is a flat white surface with no ambient purple or gradient, and the dashboard preview's Exams band no longer uses a purple tint. The weekly update section no longer puts a Continuous Velocity pill above its heading or Improvement and Polish category chips beside each release note, leaving the headline, titles and copy to carry it. The homepage hero now pairs its light display typography with a faithful, light recreation of the PROSE shell and Dashboard instead of a fabricated workflow window: the fake title bar and hint are gone, the demo identity is generic, and only the rail is interactive while the rest of the preview keeps its hover states. Review's Submit work action now matches Write Problem's quiet bottom-right text action instead of a raised, bold button under a rule; drafts now open a type picker for a loose scratchpad or a structured problem draft, waits for the first save before navigating so the new file cannot disappear on the route remount, and paints the whole page in the panel surface so the space below the last card no longer changes tone; demo inventory ratings are now individually seeded around each problem's difficulty instead of every 6/10 item reading exactly 1,911, so the bank shows 23 distinct Elo values; the shared (?) page-tour control now has a 32px desktop and 44px touch hit target without changing its visual footprint, and reports its open state to assistive technology, so the tour is reliably reachable across Header pages and Exams; the Exams header now centers its help icon on the title's vertical axis instead of aligning the two by baseline, so the question mark no longer sits off-center beside the wordmark; drafts now use the full editor height so the rendered preview runs to the bottom of the window, and Back to Drafts leaves the editor immediately instead of waiting on an in-flight autosave; the sign-in page has its quiet top-left Back to homepage link back, so leaving the flow no longer depends on noticing the logo or using browser history; the collapsed-sidebar control in tablet modes now uses the header's panel, line and text tokens instead of a hard-coded near-black tile with a white fallback border, so it stays part of the light, dark and reading surfaces; inbox notification details now put the time beside the title, collapse the problem code, stage, Elo and tags into one chip row, drop the redundant Inbox breadcrumb, and render the linked problem's statement instead of leaving the reading pane as a title above one generated sentence; the sign-in page now uses a borderless, centered Linear-style column with pill fields and actions, a single primary button and a quiet footer, replacing the raised card, OR divider and large demo button; the collapsed-sidebar toggle now waits for the rail's 375ms fold before fading into the header, so it no longer flashes over the departing workspace name; dashboard queue statements now use the flexible column at tablet and phone widths instead of being squeezed into the code slot, removing the blank gap before a row's age; dark mode's panel border is visible again instead of a near-black ring disappearing into the canvas; the sign-in page's demo button now just says Explore Demo, without the unrequested parenthetical; the Exams breadcrumb now sits on the same baseline as the exam name instead of floating above it in tablet touch layout; dashboard queue rows and section headers now have 4px gaps, so each row's hover target and each divider stand on their own; the sidebar resize hint is a short, thin, pointer-centred line again instead of a full-height 2px bar; the sidebar and surrounding gutter share the original continuous blue-grey wash again instead of a separate flat sidebar fill; the Review Problem divider now moves continuously with a clear hover/drag highlight; review filters use Elo ranges with Simple and Advanced modes plus searchable tag dropdowns, with no chip clouds or status captions; renamed the review desk to Review Problems so it no longer implies testsolving; TikZ previews now wait long enough for a cold compile, explain timeouts separately from TikZ errors, and expose the raw source; removed the unexplained endorsement star from profile submissions, centered the profile stage tags and spaced the profile cards; removed the hairline under the Current / All / Published exam filters; removed the unrequested Workspace Admin sidebar link; automatic recovery from stale page bundles after a rebuild or deploy; dynamic author link underline sizing matching text glyph width; removed duplicate top-corner fullscreen button; added photo sizing, alignment, and placement controls in Write desk with unconstrained preview heights; high-contrast full-height split lines across all desks; and single-circle (?) header button with authentic V1 spotlight page tour; page and list entrance animations are removed everywhere, so reopening Inbox, Inventory, Archive or a leaderboard paints immediately, and Inbox and Inventory now reuse the five-minute GET cache so switching between them no longer refetches notifications or the problem bank; the collapsed hover peek now runs flush from the top of the window to the bottom, with the workspace name clearing the fold control, and the resize divider no longer paints the native arrow-pill cursor; the Write Problem editor no longer shows an example statement as placeholder copy, so an empty Problem field is actually empty; keyboard focus in the sidebar now stays inside the row as a neutral inset ring instead of painting the global blue halo around the selected tab. The landing hero now rotates its audience phrase on a fixed-height vertical track so the headline cannot spill to a third line, with the public header sharing the hero's 1200px frame; the preview's Inbox and Inventory now reuse the app's real list, reading pane and table layouts instead of generic queues, and the supporting page counts are gone. Sign in from a public page now leaves any restored demo session first, so it opens the real sign-in form instead of forwarding back into the demo; the same guard covers signup and workspace creation. The Write Answer preview now keeps the 38px height of its raw input instead of inheriting the 140px Problem/Solution card minimum, restoring the field-to-preview rhythm. The white stop dots on difficulty and rating sliders are half their previous size. Settings navigation rows now sit symmetrically inside the rail, so a selected row curves on both sides instead of clipping its right edge. Changing contrast through its default value of 30 no longer throws away the saved custom palette, so the gutter and every surface no longer flash as the slider crosses it. Code appearance now offers GitHub Auto and Linear Auto, which follow the interface's light or dark mode, uses the official Linear, GitHub and Solarized palettes, and drops its explanatory subtitle. The dark workspace now uses a neutral charcoal hierarchy with quiet gray section bands and thin per-queue color markers instead of near-black green surfaces and full-width muddy tints. The Inbox detail now gives the notification a 24px headline and 15px body, turns problem facts into one quiet line with only tags in a chip, and softens the type icons, so a short message no longer reads as tiny text on an empty sheet. The Dashboard queue headers no longer carry thin colored edge tabs; every section band is one neutral surface. Exam test-solve lists now show P.R.O.S.E. Manager instead of the raw Prose_manager role key. Test-solve invitations now appear as a task in the Dashboard's Exams queue and as an Inbox TODO, alongside a compact invitation prompt with an X and Don't show again. The invite dialog now sets the exam password and ends with a single-line confirmation. The exam builder no longer auto-compiles after edits; PDF generation runs only from Recompile, ⌘Enter, or a download, and repeated compile triggers are ignored while one request is running.",
    highlights: [
      {
        title: "Discussions: Composer Fits",
        badge: "Fix",
        type: "fix",
        description:
          "The @ menu now paints above the composer, in the main pane and in a side thread. Attach and action icons share the composer's baseline, the draft field uses the full row, and long messages grow up to 240px instead of clipping their last lines.",
      },
      {
        title: "Discussions: Delete Thread",
        badge: "Feature",
        type: "feature",
        description:
          "Thread options now includes Delete thread for the author and for managers. A dialog names the thread and warns that every reply goes with it, so a thread cannot disappear on a single click.",
      },
      {
        title: "Discussions: Two Channels by Default",
        badge: "Improvement",
        type: "improvement",
        description:
          "Workspaces now show #pw-general and #general only. The Discord-style category tree and the extra round, test, tech and media channels are gone, the channel list is a plain two-row list, and empty legacy channels are retired from teams that already had them.",
      },
      {
        title: "Shell: Trackpad Containment",
        badge: "Polish",
        type: "improvement",
        description:
          "Two-finger gestures now move only the pane under the pointer and stop at its edge. A diagonal gesture can no longer pan the page sideways, bounce the workspace, or trigger an accidental back/forward swipe.",
      },
      {
        title: "Workspace: Bottom-Only Shadow",
        badge: "Polish",
        type: "improvement",
        description:
          "The workspace panel now casts a soft shadow only under its bottom edge in the light and reading themes, leaving the gutter clean above and beside it. Dark mode casts no panel shadow at all, matching Linear's near-black workspace.",
      },
      {
        title: "Navigation: Ready Before Switch",
        badge: "Improvement",
        type: "improvement",
        description:
          "Clicking a rail tab now keeps the page you are on until the destination's code and primary data have loaded, then swaps in one frame. Skeleton loaders no longer flash on the way in, and a slow request falls back to the destination after a short cap.",
      },
      {
        title: "Dark Mode: Surface Grain",
        badge: "Polish",
        type: "improvement",
        description:
          "Dark mode's near-black gutter, rail and panel now carry a faint printed grain instead of flat bands, matching Linear's textured surfaces. It sits behind type and controls and never alters contrast.",
      },
      {
        title: "Discussions: Create Channel",
        badge: "Feature",
        type: "feature",
        description:
          "The rail + now opens one Create Channel modal: name a Text channel, toggle Private Channel to choose its members, or select Announcement when Manage discussion boards is enabled. Announcement channels are read-only for everyone else. The modal carries no channel-type or privacy descriptions.",
      },
      {
        title: "Discussions: Private Channels",
        badge: "Feature",
        type: "feature",
        description:
          "Create a private channel from the rail, choose exactly who can see it, and it appears under Private channels with a lock and member count. The server keeps the channel and its messages scoped to those members, and global search returns only conversations you belong to.",
      },
      {
        title: "Discussions: Clear Header Tools",
        badge: "Improvement",
        type: "improvement",
        description:
          "The threads control now uses a thread-list icon instead of a chat bubble, and Channel threads, Pinned messages and Thread options all have instant hover labels. The duplicate Discussions search field is gone.",
      },
      {
        title: "Discussions: Continuous Rail",
        badge: "Fix",
        type: "fix",
        description:
          "The conversation-list collapse button is gone from Discussions. Drag the divider to resize the rail continuously, with no full-height black hover bar.",
      },
      {
        title: "Discussions: One Clear Create Path",
        badge: "Fix",
        type: "fix",
        description:
          "The duplicate Channels + is gone: the toolbar + is the one place to start a discussion, direct message or private channel. Discussions and Channels now have separate headings, so member discussions no longer read as admin-created workspace channels. Choosing any channel or pressing Escape leaves the composer, and its fields now say discussion instead of thread.",
      },
      {
        title: "Discussions: Channels First",
        badge: "Improvement",
        type: "improvement",
        description:
          "Each discussion is now its own # channel in a Discussions category at the top of the rail, with its reply count. The page no longer scrolls away from its toolbar, so the list is visible immediately.",
      },
      {
        title: "Drafts Header: Standard Scale",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Drafts page header now shares Dashboard and Write Problem's title size, weight, bar height and action styling, so the header no longer changes scale between pages.",
      },
      {
        title: "Drafts: Header Corner",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Drafts menu on Write Problem now sits in the header's top-right corner and opens downward, while Add to Drafts and Submit stay in the bottom action bar.",
      },
      {
        title: "Cold Load: Centered Spinner",
        badge: "Fix",
        type: "fix",
        description:
          "The brief Loading… text in the corner is gone. A page that loads quickly now shows no loading state at all; only a load past 300ms gets a small spinner in the middle of the viewport.",
      },
      {
        title: "Sidebar Hint: Framed Ends",
        badge: "Fix",
        type: "fix",
        description:
          "The resize hint now stops where the workspace panel does at the top and bottom. Its faded ends no longer run past the panel's rounded corners into the frame padding or status bar.",
      },
      {
        title: "Private Exams by Default",
        badge: "Feature",
        type: "feature",
        description:
          "A new exam is visible only to its author until they share it. The author can add named people, a whole subteam, or switch the paper to staff-only or workspace visibility.",
      },
      {
        title: "Exam Access: View, Comment, Edit, Manage",
        badge: "Security",
        type: "security",
        description:
          "Each person or subteam gets an explicit role. View-only readers cannot edit the paper, comment, invite test-solvers, or change sharing; managers who are not on a private committee cannot open it even by URL.",
      },
      {
        title: "Stage vs. Slots Placed",
        badge: "Improvement",
        type: "improvement",
        description:
          "The ambiguous Readiness metric is now Paper slots, with an exact placed/total count. Stage is the author-controlled lifecycle, so the two are no longer confused.",
      },
      {
        title: "Test-solve Results: Problem Reader",
        badge: "Fix",
        type: "fix",
        description:
          "Selecting a problem, or using Previous and Next, now updates the inspector, which renders the full statement including photos and diagrams. The list no longer ellipsizes LaTeX, the split drags or resizes from the keyboard, and score totals replace the average grade.",
      },
      {
        title: "Test-solve Preview: Read-Only Paper",
        badge: "Feature",
        type: "feature",
        description:
          "Preview paper opens the placed problems one at a time, exactly as solvers will see them, with no password form and no attempt started or saved.",
      },
      {
        title: "Invitations: 5-Minute Refresh",
        badge: "Improvement",
        type: "improvement",
        description:
          "The test-solve invitation check now runs every five minutes only while the tab is visible, refreshes on focus or tab return, and no longer fires on every route change. Hidden tabs make no request.",
      },
      {
        title: "Skip Link: Rounded Focus",
        badge: "Fix",
        type: "fix",
        description:
          "Tabbing to Skip to content now reveals a rounded 6px control and focus ring. The global focus rule had been replacing its shape with the square shell radius.",
      },
      {
        title: "Inbox: Visible Row Rules",
        badge: "Fix",
        type: "fix",
        description:
          "Consecutive notifications now sit on a full-width hairline in the list's rule colour. Each day's first row keeps its header separation, so the times and unread dots read as part of a list instead of floating in white space.",
      },
      {
        title: "Live Chat: Simpler Header",
        badge: "Improvement",
        type: "improvement",
        description:
          "The redundant fullscreen control is gone; the popup can already be resized, and close stays beside the title. The drag handle now uses the dashboard's 2×3 vertical dot grip instead of the horizontal 3×2 grid.",
      },
      {
        title: "Sidebar: Full-Height Rail",
        badge: "Improvement",
        type: "improvement",
        description:
          "The expanded sidebar now runs from the top edge to the bottom of the window instead of starting on the panel's top line. Its right edge carries a soft shadow and the collapse icon fills its left pane as the peek opens.",
      },
      {
        title: "Sidebar Peek: Dimmed Page",
        badge: "Improvement",
        type: "improvement",
        description:
          "Hovering the collapsed rail now fades a soft scrim over the dashboard, matching Linear. The rail stays undimmed above it, the scrim fades with the 319ms fold, and clicking the dimmed page closes the peek.",
      },
      {
        title: "Sidebar: 85% Faster Fold",
        badge: "Improvement",
        type: "improvement",
        description:
          "Collapsing and expanding the sidebar now takes 319ms instead of 375ms. The rail, labels, page edge, header clearance and status bar stay on one synchronized beat.",
      },
      {
        title: "Page Guides: Real Steps & Spotlights",
        badge: "Fix",
        type: "fix",
        description:
          "Every in-app tour now anchors to a surface that actually exists. Write Problem has a nine-step walkthrough, the exam builder has six, and the other desks have four to six, with missing targets filtered out instead of parking the card in the wrong spot.",
      },
      {
        title: "Demo Test-solve: Sample Problem",
        badge: "Fix",
        type: "fix",
        description:
          "The demo no longer opens on a password form. Test-solve immediately presents a worked sample problem without starting a real session or consuming one of the demo paper's slots.",
      },
      {
        title: "Write: Problem Preview Aligned",
        badge: "Fix",
        type: "fix",
        description:
          "The preview Problem card no longer sits four pixels below the editor. Its label now uses the same 32px height as the field header with the insert button, so both framed boxes share one top line.",
      },
      {
        title: "Builder: Recompile Feedback",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Recompile icon now matches the blue button, spins while the build runs, and the PDF pane dims through a visible Compiling PDF state before fading the new page in.",
      },
      {
        title: "Builder: Overleaf File Tree",
        badge: "New Feature",
        type: "feature",
        description:
          "The source pane now opens with a file tree instead of a tab strip. Upload PNG, JPEG or PDF assets beside your LaTeX files, preview them, insert an includegraphics reference, and compile or export the whole project together.",
      },
      {
        title: "Settings: Packet & Print Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "Document settings now focuses on the round, sections, answer sheets and assets. The layout, font, logo, header and page-metadata controls are gone, and the shorter dialog fits without scrolling at a normal desktop height.",
      },
      {
        title: "Builder: One-Click Pane Switch",
        badge: "Improvement",
        type: "improvement",
        description:
          "Editor-only mode now carries Switch to PDF in its tab strip, and PDF-only mode puts Switch to editor in the PDF bar, matching the two-pane workflow without opening Layout.",
      },
      {
        title: "PDF Preview: Custom Overleaf Bar",
        badge: "Improvement",
        type: "improvement",
        description:
          "The browser's PDF toolbar is gone. PROSE now renders compiled documents itself with an app-owned bar for page navigation, zoom, fit-width, light-dark PDF viewing and download.",
      },
      {
        title: "Builder PDFs: No Page Number Footer",
        badge: "Fix",
        type: "fix",
        description:
          "The implicit article page number is now suppressed during compilation, so Solutions Manuals, rubrics and custom documents stop printing a lone number at the bottom without editing their visible source. Fancy-layout headers are kept.",
      },
      {
        title: "Builder: Divider Drags Both Ways",
        badge: "Fix",
        type: "fix",
        description:
          "The source/preview divider now tracks the pointer continuously in both directions, even when the pointer crosses the PDF iframe. It persists fractional widths instead of jumping in whole-percentage steps.",
      },
      {
        title: "Exam Builder: Tabs, Titles & PDFs",
        badge: "Improvement",
        type: "improvement",
        description:
          "The + button now opens an in-app Add a document tab dialog, and double-clicking any tab renames its title and file name without leaving the builder. Renamed exam tabs still compile, and PDFs carry the visible exam or sheet title instead of a hash.",
      },
      {
        title: "Answer & Solution Sheets Fill Themselves",
        badge: "New Feature",
        type: "feature",
        description:
          "New \\answer{ID} and \\solution{ID} commands print the problem, then a bold Answer or Solution with the answer boxed. Adding problems now fills missing entries in the answer and solution sheets, with coverage counts and a manual fill action in settings.",
      },
      {
        title: "Builder Autosave & Chat Scopes",
        badge: "Improvement",
        type: "improvement",
        description:
          "Exam source and deliverable files now save automatically, with a Saved/Saving status and a revision check that catches a second editor instead of overwriting them. Live Chat now has Global, This page and DMs & groups scopes.",
      },
      {
        title: "Exam Builder: Manual Compile Only",
        badge: "Fix",
        type: "fix",
        description:
          "Removed the hidden Auto compile toggle and its debounced compile-on-edit loop. The builder compiles only from Recompile, ⌘Enter, or a download, and a second trigger can no longer cancel the request already running.",
      },
      {
        title: "Test-solves: Tasks, Not a Pitch",
        badge: "Improvement",
        type: "improvement",
        description:
          "Test-solve invitations now appear as a Dashboard task and an Inbox TODO, with a compact prompt that can be dismissed for the session or silenced with Don't show again. The invite dialog now sets the exam password and confirms with one line.",
      },
      {
        title: "Roles: Written Names, Not Keys",
        badge: "Fix",
        type: "fix",
        description:
          "Exam test-solve lists now show P.R.O.S.E. Manager instead of the raw role key, Prose_manager. Role names are written labels, not database values.",
      },
      {
        title: "Dashboard: Neutral Section Bands",
        badge: "Fix",
        type: "fix",
        description:
          "Removed the thin colored edge tabs from Dashboard queue headers. Every section band now uses the same neutral surface, with no per-queue color.",
      },
      {
        title: "Inbox: A Reading Pane, Not a Form",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Inbox detail now leads with a 24px headline and 15px body, turns problem facts into one quiet metadata line, and uses soft-tinted notification icons. Short notifications read as content instead of small controls on an empty pane.",
      },
      {
        title: "Dark Mode: Neutral Charcoal",
        badge: "Fix",
        type: "fix",
        description:
          "The dark workspace now uses a neutral charcoal hierarchy instead of a green-black canvas and muddy section tints. Queue colors stay as thin section markers, so the Dashboard reads as one calm surface.",
      },
      {
        title: "Code Appearance: Auto and True Palettes",
        badge: "Fix",
        type: "fix",
        description:
          "GitHub Auto and Linear Auto now follow the interface's light or dark mode. The named palettes use the official Linear, GitHub and Solarized colors, and the explanatory sentence above them is gone.",
      },
      {
        title: "Appearance: No Palette Jump at 30",
        badge: "Fix",
        type: "fix",
        description:
          "Changing contrast through the default value of 30 no longer throws away the saved custom palette. The gutter and every surface stay on one continuous token set instead of flashing as the slider crosses the default.",
      },
      {
        title: "Settings: Symmetric Nav Rows",
        badge: "Fix",
        type: "fix",
        description:
          "The selected Settings row no longer overflows the rail by 8px. Its fill now stops with equal side insets, so both corners curve and the label no longer pulls against the panel edge.",
      },
      {
        title: "Sliders: Smaller Stop Dots",
        badge: "Polish",
        type: "improvement",
        description:
          "The white difficulty and rating stop markers are now half their previous size, so they read as quiet ticks on the rail instead of competing with the thumb.",
      },
      {
        title: "Write: Answer Preview Matches Its Input",
        badge: "Fix",
        type: "fix",
        description:
          "The Answer preview now stays at the same 38px height as the raw Answer field. It was inheriting the taller Problem/Solution card minimum, so it looked like a large empty box and pushed the Solution preview out of alignment.",
      },
      {
        title: "Sign-In: Demo No Longer Hijacks Login",
        badge: "Fix",
        type: "fix",
        description:
          "Opening Sign in with a demo session still restored now exits the demo first and shows the real sign-in form, instead of forwarding straight back into the sample workspace. Signup and workspace creation follow the same rule.",
      },
      {
        title: "Landing: Word Carousel, No Reflow",
        badge: "Fix",
        type: "fix",
        description:
          "The hero audience phrase now moves on a fixed-height vertical track, one whole phrase at a time, so the headline stays on two lines instead of spilling into a third.",
      },
      {
        title: "Landing: Real Inbox & Inventory",
        badge: "Fix",
        type: "fix",
        description:
          "The preview now uses the app's own Inbox list, reading pane, Inventory table, stage dots and tags instead of generic queues, with the page-count and supporting copy removed.",
      },
      {
        title: "Public Header: Centered Actions",
        badge: "Improvement",
        type: "improvement",
        description:
          "The public header now shares the 1200px content frame, so the brand, navigation, Demo, Sign in and Create a workspace actions line up with the hero instead of the viewport edge.",
      },
      {
        title: "Public Pages: Light Only, No Glow",
        badge: "Fix",
        type: "fix",
        description:
          "Every public page now forces the light token set, including Pricing and Docs. The landing's closing panel drops its purple ambient spotlight and gradient for a flat white card, and the dashboard preview no longer carries a purple Exams tint.",
      },
      {
        title: "Landing: Cleaner Weekly Updates",
        badge: "Fix",
        type: "fix",
        description:
          "The weekly update section no longer puts a Continuous Velocity pill above its heading or Improvement and Polish chips beside each release note. The headline, release titles and copy now carry the section on their own.",
      },
      {
        title: "Landing: Faithful Dashboard Preview",
        badge: "Fix",
        type: "fix",
        description:
          "The homepage hero now shows the actual light PROSE shell and Dashboard instead of a fabricated workflow window. The fake title bar, status pill and hint row are gone, the demo identity is generic, and only the rail navigates while the rest of the workspace keeps its hover treatment.",
      },
      {
        title: "Sidebar: Neutral Keyboard Focus",
        badge: "Fix",
        type: "fix",
        description:
          "Keyboard focus on a sidebar item no longer draws the global blue halo outside the selected fill. The rail uses a quiet neutral inset ring at every width, so the current page and the focused row read as one control.",
      },
      {
        title: "Write: No Example Problem Tip",
        badge: "Fix",
        type: "fix",
        description:
          "The empty Problem editor in Write no longer shows a sample statement that could be mistaken for saved content. Solution and Notes keep their guidance placeholders.",
      },
      {
        title: "Sidebar: Flush Peek, No Resize Cursor",
        badge: "Fix",
        type: "fix",
        description:
          "The collapsed hover peek now runs from the very top of the window to the bottom, with the workspace name clearing the fixed fold control. The native column-resize cursor — the white pill with left and right arrows — is no longer painted on the divider; the strip still drags and takes keyboard resize.",
      },
      {
        title: "Pages: No Repeat Entrance Animation, Cached Inbox",
        badge: "Fix",
        type: "fix",
        description:
          "Page and list entrance motion is gone, so reopening Inbox, the problem bank, Archive or a leaderboard paints its rows immediately. Inbox and Inventory reads also reuse the five-minute GET cache, so switching between them stops refetching notifications and the problem bank.",
      },
      {
        title: "Review: Quiet Submit Work Action",
        badge: "Polish",
        type: "improvement",
        description:
          "Submit work now matches Write Problem's compact text action — normal 500 weight, 12px label, no raised fill, border, shadow, or divider band.",
      },
      {
        title: "Drafts: Pick Scratchpad or Problem",
        badge: "Fix",
        type: "fix",
        description:
          "New draft now asks whether to start a LaTeX scratchpad or a structured problem draft, saves it before opening the editor, and fills the page below the cards with the same panel surface.",
      },
      {
        title: "Demo Bank: Distinct Elo Ratings",
        badge: "Fix",
        type: "fix",
        description:
          "Demo problems now carry individually seeded ratings near their difficulty band instead of cloning the same formula value, so the inventory no longer shows a wall of 1,911s.",
      },
      {
        title: "Page Tour: Larger Help Target",
        badge: "Fix",
        type: "fix",
        description:
          "The (?) control keeps its small glyph but now has a 32px desktop and 44px touch click surface, plus open-state semantics, so near-misses no longer miss the page tour.",
      },
      {
        title: "Exams Header: Centered Help Icon",
        badge: "Fix",
        type: "fix",
        description:
          "The Exams title and its help control now share one vertical center instead of being baseline-aligned, so the question mark no longer reads lower than the heading.",
      },
      {
        title: "Drafts: Full-Height Preview & Live Back",
        badge: "Fix",
        type: "fix",
        description:
          "The draft editor now stretches to the panel bottom, so the preview does not stop halfway down, and Back to Drafts responds immediately even while an autosave is still in flight.",
      },
      {
        title: "Sign-In: Back to Homepage Restored",
        badge: "Fix",
        type: "fix",
        description:
          "The sign-in page keeps a quiet top-left Back to homepage link outside the form, so leaving the flow is visible again instead of relying on the logo or browser history.",
      },
      {
        title: "Tablet Sidebar Toggle: No More Dark Tile",
        badge: "Fix",
        type: "fix",
        description:
          "The collapsed-sidebar control in tablet modes now draws its surface, border and icon from the active theme instead of a near-black fallback, so it no longer looks pasted onto the light Inbox header.",
      },
      {
        title: "Inbox: Compact Detail With Problem Preview",
        badge: "Improvement",
        type: "improvement",
        description:
          "Notification details put the time beside the title, keep every problem chip and tag in one row, drop the redundant breadcrumb, and show the linked problem's statement so the inbox reads like the problem rather than a stack of labels.",
      },
      {
        title: "Sign-In: Linear-Style Quiet Column",
        badge: "Improvement",
        type: "improvement",
        description:
          "The sign-in page is now a borderless, centered column with pill fields and actions, one primary button and a quiet footer instead of a raised card with an OR divider and a second large demo button.",
      },
      {
        title: "Sidebar Toggle: No More Flash",
        badge: "Fix",
        type: "fix",
        description:
          "The collapsed-sidebar icon now waits for the rail to finish folding and then fades in at the header, instead of appearing immediately over the sliding workspace name.",
      },
      {
        title: "Dashboard Rows: Statement Uses the Width",
        badge: "Fix",
        type: "fix",
        description:
          "Queue statements now take the flexible column at tablet and phone widths instead of being confined beside the code, removing the wide blank gap before each row's age.",
      },
      {
        title: "Dark Mode: Panel Border Restored",
        badge: "Fix",
        type: "fix",
        description:
          "The panel outline and sidebar/content boundary now use a brighter dark edge, so they no longer disappear into the near-black surfaces.",
      },
      {
        title: "Sign-In Demo Button: Plain Label",
        badge: "Fix",
        type: "fix",
        description:
          "The demo entry point on the sign-in page now simply reads Explore Demo, with the unrequested parenthetical removed.",
      },
      {
        title: "Exams Breadcrumb: Aligned With Title",
        badge: "Fix",
        type: "fix",
        description:
          "The Exams link now centers its text inside the tablet touch target, so it sits on the same baseline as the exam name instead of floating above it.",
      },
      {
        title: "Dashboard Rows: Room to Breathe",
        badge: "Fix",
        type: "fix",
        description:
          "Queue rows and their section bands now sit 4px apart, so hovering a row no longer runs into the next row or the divider above it.",
      },
      {
        title: "Sidebar Resize: Short, Thin Hint",
        badge: "Fix",
        type: "fix",
        description:
          "The sidebar grab cue is a 40%-tall, one-pixel fading segment that follows the pointer instead of a hard 2px line running the full height of the workspace.",
      },
      {
        title: "Sidebar & Gutter: Restored Blue-Grey Wash",
        badge: "Fix",
        type: "fix",
        description:
          "The sidebar and the frame around the workspace share one continuous blue-grey wash again, restoring the original layered light-theme colorway instead of a flat, separate sidebar fill.",
      },
      {
        title: "Review Split: Smooth Drag & Visible Hover",
        badge: "Fix",
        type: "fix",
        description:
          "The Review Problem divider now follows the pointer continuously instead of jumping in whole-percent steps, and its full grab strip highlights on hover and while dragging.",
      },
      {
        title: "Filters: Elo Range & Searchable Tag Dropdowns",
        badge: "Improvement",
        type: "improvement",
        description:
          "Review filters now offer Simple (Easier / About your level / Harder) and Advanced Elo modes with your position marked on the rail, while include and never-show tags live in searchable multi-select dropdowns instead of chip clouds.",
      },
      {
        title: "Review Desk Renamed to Review Problems",
        badge: "Fix",
        type: "fix",
        description:
          "The review page, its sidebar link and its browser title now say Review Problems. Testsolving remains its own separate exam feature.",
      },
      {
        title: "TikZ Preview: Honest Errors & Source Access",
        badge: "Fix",
        type: "fix",
        description:
          "Diagram previews no longer fail at 45 seconds while the server is still compiling; timeouts are distinguished from real TikZ errors, and the raw snippet is available under View TikZ source.",
      },
      {
        title: "Profile Row Cleanup: Star Removed, Tags Centered, Card Spacing",
        badge: "Fix",
        type: "fix",
        description:
          "Submission rows no longer show the unexplained ★ count, stage tags are evenly padded around their text, and the profile hero has breathing room above the cards below.",
      },
      {
        title: "Removed Exam Status Tab Underline",
        badge: "Fix",
        type: "fix",
        description:
          "The Current / All / Published filters no longer draw a hairline under the row; the editor's deliverable tab strip keeps its own border.",
      },
      {
        title: "Removed Unrequested Workspace Admin Sidebar Link",
        badge: "Fix",
        type: "fix",
        description:
          "The Workspace Admin entry no longer appears in the main sidebar. Workspace settings stay one click away under the account menu.",
      },
      {
        title: "Automatic Recovery From Stale Page Bundles",
        badge: "Fix",
        type: "fix",
        description:
          "Opening an exam or any other page after a rebuild or deploy now reloads once to load the current bundle instead of stopping on an Internal server error screen; the Retry button also fetches the current build.",
      },
      {
        title: "Dynamic Author Link Underline Sizing",
        badge: "Polish",
        type: "improvement",
        description:
          "Author profile link hover underlines now use typographic text-decoration with 3px offset, dynamically matching the exact width of the author's name without spilling into column alignment whitespace.",
      },
      {
        title: "Clean Header Navigation: Removed Duplicate Fullscreen Button",
        badge: "Fix",
        type: "fix",
        description:
          "Removed the redundant top-corner fullscreen icon from the page header, keeping page headers focused on breadcrumbs and primary actions while preserving the standard bottom rail toggle.",
      },
      {
        title: "Write Desk Photo Controls & Preview Resizing",
        badge: "Improvement",
        type: "improvement",
        description:
          "Photo attachments in the Write desk now support instant size presets (25%, 50%, 75%, 100%), alignment (Left, Center, Right), top/bottom placement, and clear problem/solution destination moves without scroll cropping.",
      },
      {
        title: "High-Contrast Full-Height Split & Resize Highlight Lines Globally",
        badge: "Improvement",
        type: "improvement",
        description:
          "Standardized split pane and resize highlight lines across the sidebar, Write Desk, Inbox, Review, Exams, and Discussions to full height with 2px high-contrast ink line tokens, eliminating washed-out hairlines and truncated radial fading.",
      },
      {
        title: "Clean Single-Circle (?) Button & Interactive Page Tour",
        badge: "Improvement",
        type: "improvement",
        description:
          "Removed the redundant outer circle from the header (?) help button, leaving only the clean internal glyph circle. Replaced static dialog popups with an authentic V1 interactive spotlight tour that highlights elements on the active page step by step.",
      },
      {
        title: "Dashboard Queue Alignment for Empty States & Show More Actions",
        badge: "Polish",
        type: "improvement",
        description:
          "Empty state messages ('nothing') and 'Show more' button text across all dashboard queues now align flush at 12px with the row content, removing staggered 29px and 16px indentations.",
      },
      {
        title: "Full-Height Sidebar Flyout & Zero-Latency Icon Hover",
        badge: "Linear Parity",
        type: "improvement",
        description:
          "The collapsed hover peek now extends flush all the way to the bottom of the viewport with a clean 1px hairline border and white background. Hovering directly over the toggle icon opens instantly with zero latency, while edge gutter hovering retains smooth hover intent.",
      },
      {
        title: "Direct Problem Navigation from Inventory Statements",
        badge: "Improvement",
        type: "improvement",
        description:
          "Problem statements and codes in both list and card views now act as direct navigation links to the problem page, eliminating friction when opening problems from the inventory desk (#57).",
      },
      {
        title: "Fixed Review Desk Scrolling & Binary Verdict Grading",
        badge: "Polish",
        type: "improvement",
        description:
          "The review problem page now keeps its header and submit controls pinned on desktop while problem and work panes scroll independently without nested scrollbars. Grading provides clean binary Correct and Incorrect options with arithmetic checking handled automatically (#62, #63).",
      },
      {
        title: "Dashboard Review Queue Deduplication",
        badge: "Fix",
        type: "fix",
        description:
          "Problems that have received reviews or testsolve attempts from any team member are immediately excluded from other members' unreviewed queues on the dashboard (#58).",
      },
      {
        title: "Standard Dashboard Top Bar & Linear Parity Action Header",
        badge: "Linear Parity",
        type: "improvement",
        description:
          "Added the standard top bar header to the Dashboard with the 'Dashboard' title on the left and '+ New Problem' on the right, neatly positioning the uncollapse sidebar toggle and allowing queue content to flow edge-to-edge underneath without wasted space.",
      },
      {
        title: "Instant Inventory Search with Debounced URL Syncing",
        badge: "Performance",
        type: "improvement",
        description:
          "Inventory search now filters results with instant local keystroke reactivity and cleanly debounces URL query updates, eliminating clunky URL thrashing on every character typed (#67).",
      },
      {
        title: "Visible Review Ratings & Community Rubric Scores",
        badge: "Improvement",
        type: "improvement",
        description:
          "Review rubric ratings (creativity, polish, and perceived difficulty) are now prominently displayed in problem activity feeds, review sidebars, and a community rubric summary card (#66).",
      },
      {
        title: "Accurate Author Fix Attribution & Status Badges",
        badge: "Fix",
        type: "fix",
        description:
          "Corrected timeline activity labels so resolving review notes correctly credits problem authors rather than misattributing fixes to original reviewers (#65).",
      },
      {
        title: "Re-review Eligibility on Modified Problem Revisions",
        badge: "Improvement",
        type: "improvement",
        description:
          "Reviewers can now re-review problems after the statement or solution has been updated by the author, ensuring timely verification of fixes (#64).",
      },
      {
        title: "Quiet Sidebar Navigation Without Redundant Hover Tooltips",
        badge: "Polish",
        type: "improvement",
        description:
          "Removed redundant browser tooltips on expanded sidebar navigation items, keeping tooltips strictly for icon-only collapsed views.",
      },
      {
        title: "Clean Sidebar Resize Boundary Without Floating Widgets",
        badge: "Polish",
        type: "improvement",
        description:
          "Removed the artificial floating resize pill and arrow glyphs (◄ | ►) on the sidebar border; sidebar resizing operates cleanly via native cursor feedback and quiet hairline alignment.",
      },
      {
        title: "Invisible Idle Scrollbars & Clean Sidebar Rail",
        badge: "Polish",
        type: "improvement",
        description:
          "Eliminated persistent scrollbars across the app: the sidebar navigation completely hides scrollbar tracks (matching Linear), while application panels keep scrollbar thumbs transparent when idle, softly fading in only upon hover.",
      },
      {
        title: "Unslopped Marketing Hero & Editorial Craft",
        badge: "Polish",
        type: "improvement",
        description:
          "Applied Damir Sokolovsky's unslop design pass across the marketing landing hero: removed generic radial gradient backlights, template background grids, and sparkle pill badges in favor of quiet editorial hairlines, crisp off-white typography, and authentic application chrome.",
      },
      {
        title: "Linear Parity Sidebar Navigation & Hover Card Peek",
        badge: "Improvement",
        type: "improvement",
        description:
          "The sidebar toggle now uses Linear's native rounded-rectangle pane icon integrated directly into the header bar without floating boxes; the hover peek card floats below the header row without overlap; and the expanded sidebar header has no extraneous collapse icons.",
      },
      {
        title: "Clean Binary Review Grading & Auto Arithmetic Evaluation",
        badge: "Improvement",
        type: "improvement",
        description:
          "Simplified human review scoring to binary Correct/Incorrect while delegating calculation error distance checking to the AI grader, and restored smooth full-container scrolling on the review verdict pane.",
      },
      {
        title: "Direct Inventory Problem Navigation & Private Member Elo",
        badge: "Improvement",
        type: "improvement",
        description:
          "Problem codes in Problem Inventory now navigate directly to the full problem record, and individual member profile Elo ratings are now kept private for internal calibration.",
      },
      {
        title: "Cockpit Review Queue Deduplication",
        badge: "Fix",
        type: "fix",
        description:
          "Reviewed problems and testsolved attempts are now properly excluded from team review queues across all workspace dashboards once reviewed.",
      },
      {
        title: "PROSE Split Recompile Engine & Multi-File Deliverables",
        badge: "New Feature",
        type: "feature",
        description:
          "The Exam Editor now features a native PROSE split recompile button with auto-compile debounce, speed/draft options, error counter line-jump badges, quick PDF download, dark mode PDF inverted luminance preview, and multi-file deliverable tabs (exam, cover, solutions, rubric) styled entirely with PROSE brand tokens.",
      },
      {
        title: "Instant Discussions Hydration & Discord Parity",
        badge: "Improvement",
        type: "improvement",
        description:
          "Discussions channels, direct messages, and member rosters now synchronously pre-hydrate from local cache for 0ms load times, with Discord-style single-line author/role/timestamp headers, optimistic reaction toggles, circular attachment buttons, and full-width composers.",
      },
      {
        title: "Exam Workspace Settings & Version History Viewer",
        badge: "New Feature",
        type: "feature",
        description:
          "Added a full 5-tab workspace Settings modal dialog (Editor, Spelling, Compiler, Appearance, Project notifications) and a full-screen version history diff viewer with instant packet rollback.",
      },
      {
        title: "LaTeX Comment Protection & Accurate Compiler Diagnostics",
        badge: "Fix",
        type: "fix",
        description:
          "Commented % \\problem{...} tokens are now safely ignored by both parser and editor widgets, missing problem IDs show an inline 'Not in bank' error badge, and compiler line numbers map directly back to original author source lines.",
      },
      {
        title: "Overleaf Layout Options Menu & Shortcuts",
        badge: "New Feature",
        type: "feature",
        description:
          "The Exam Editor now features an Overleaf-style Layout dropdown supporting Split view (⌃⌘↓), Editor only (⌃⌘←), PDF only (⌃⌘→), Open PDF in separate tab (⌃⌘↑), and Focus mode (⌘⇧M).",
      },
      {
        title: "Discord Context Menu & Full-Width Composer",
        badge: "Improvement",
        type: "improvement",
        description:
          "Added floating message context menus with quick reactions (💎 ❤️ 🔥 💀), reply, thread creation, pin, copy, and inline editing/deletion for authors and directors, alongside full-width input expansion and circular attachment buttons.",
      },
      {
        title: "KaTeX Math Rendering in Review Answer Keys",
        badge: "Fix",
        type: "fix",
        description:
          "Problem review answer keys and author notes now render with KaTeX math formatting, correctly displaying radical expressions, fractions, and mathematical notation.",
      },
      {
        title: "Dedicated Codeblock Header in Authoring Guide",
        badge: "Polish",
        type: "improvement",
        description:
          "Code snippets in the problem authoring guide now feature a dedicated header bar with language badge and copy button, eliminating overlapping button text.",
      },
      {
        title: "Dedicated Sidebar Workspace Admin Navigation",
        badge: "Improvement",
        type: "improvement",
        description:
          "Tournament Directors and Managers now have a direct 'Workspace Admin' link in the main navigation sidebar.",
      },
      {
        title: "Instant Group DM Member Selection & Dropdown Combobox",
        badge: "Improvement",
        type: "improvement",
        description:
          "Replaced static checkbox lists with a fast, keyboard-navigable dropdown combobox for selecting teammates in Group DMs and new conversations, updating selections instantaneously in local state with zero network lag, and added an 'Add teammate' action directly in active group headers.",
      },
      {
        title: "Linear-Parity Sidebar Refinements & Tactile Resize Pill",
        badge: "Polish",
        type: "improvement",
        description:
          "Overhauled the navigation rail to match Linear: flat #f7f8f9 background without divider lines or gradients, 16px section spacing, unified 28px row height with 16px monochrome line icons and 13px text, flush full-height hover peek without scrim dimming, and an interactive ◄|► cursor resize pill.",
      },
      {
        title: "5-Mode Responsive Engine & Tablet Navigation",
        badge: "Improvement",
        type: "improvement",
        description:
          "Added five explicit device modes (laptop, tablet horizontal, tablet vertical, phone horizontal, and phone vertical) with calibrated touch targets, proper sidebar toggle icons replacing the old chevrons, and header collapse controls.",
      },
      {
        title: "Interactive Demo Guides & Problem Token Help",
        badge: "New Feature",
        type: "feature",
        description:
          "Added a small (?) guide button beside page titles providing interactive walkthroughs, copyable \\problem{} token examples for exam assembly, and clear starter comments in LaTeX templates.",
      },
      {
        title: "Default 'Current' Filter on Exams Desk",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Exams page now defaults to 'Current' (active drafts and reviews), preventing completed competition exams from cluttering the working list.",
      },
      {
        title: "Mobile Exam Editor & Responsive Tab Switching",
        badge: "Improvement",
        type: "improvement",
        description:
          "The exam builder now adapts cleanly to phone and narrow viewports with responsive Source and Preview tabs, automatic pane focus when inserting or editing problem tokens, and single-column layout.",
      },
      {
        title: "Contest Tabular & Preamble Math Sanitization",
        badge: "Fix",
        type: "fix",
        description:
          "KaTeX rendering now strips preamble commands like arraystretch and tabcolsep and normalizes custom tabular column specs, preventing red error blocks when previewing contest problem tables.",
      },
      {
        title: "Mobile PDF Document Presentation",
        badge: "Improvement",
        type: "improvement",
        description:
          "Android and mobile devices now display a native action card for compiled exam PDFs with one-tap full-screen viewing and download, replacing broken browser iframe fallbacks.",
      },
      {
        title: "First-Time Workspace Onboarding Guide",
        badge: "New Feature",
        type: "feature",
        description:
          "Empty workspaces now welcome new organizers with a quick-start guide linking directly to the sample tournament demo, LaTeX scratchpad, and exam builder.",
      },
      {
        title: "Mobile Demo Access",
        badge: "Improvement",
        type: "improvement",
        description:
          "The demo workspace is now prominently accessible in the mobile navigation bar and on the login page, allowing new visitors to test PROSE without requiring credentials.",
      },
      {
        title: "Discord-Style Discussions Workspace",
        badge: "New Feature",
        type: "feature",
        description:
          "Conversations now run in dedicated channels and DMs with a compact elastic composer, inline Markdown + KaTeX math rendering, quoted reply snippets with smooth scroll jumps, message-anchored side threads, and full-screen image lightbox preview.",
      },
      {
        title: "Private & Problem-Relative Elo Ratings",
        badge: "Security",
        type: "security",
        description:
          "User Elo ratings are removed from public leaderboards and profiles, visible only to yourself and tournament managers. Rating adjustments are strictly calibrated relative to problem difficulty with bounded ceilings.",
      },
      {
        title: "AI-Assisted Grading & Arithmetic Slip Detection",
        badge: "Improvement",
        type: "improvement",
        description:
          "Review grading now identifies minor arithmetic slips, sign errors, and calculation slips separately from incorrect approaches, awarding partial credit when reasoning is sound and discarding unsubmitted test attempts on skip.",
      },
      {
        title: "Hardened GitHub OAuth Identity Linking",
        badge: "Security",
        type: "security",
        description:
          "GitHub OAuth identity linking now validates email verification status and requires OTP confirmation before binding to existing password accounts.",
      },
      {
        title: "LaTeX Bold and Italics Shortcuts",
        badge: "New Feature",
        type: "feature",
        description:
          "Pressing ⌘B / Ctrl+B or ⌘I / Ctrl+I in any LaTeX editor now inserts \\textbf{} or \\textit{} with the cursor between braces, or wraps highlighted text into formatting macros.",
      },
      {
        title: "Sidebar Shortcut Ignores Active Editors",
        badge: "Fix",
        type: "fix",
        description:
          "Pressing ⌘B inside an active editor or input now formats text rather than toggling the workspace sidebar.",
      },
      {
        title: "Toggle Formatting with Selection",
        badge: "Improvement",
        type: "improvement",
        description:
          "Pressing ⌘B or ⌘I on already formatted text unwraps the macro cleanly, allowing quick formatting toggles without manually editing braces.",
      },
    ],
  },
  {
    week: "November 9 – 15, 2026",
    date: "2026-11-15",
    isLatest: false,
    summary:
      "Stale-review reminders now go only to known solvers instead of every workspace member, and never to a problem's own author or someone who already reviewed it. Review submissions now save for contributors instead of failing with a 500, while another member's identity and another workspace remain blocked. Every exam save is now a restorable version with line-by-line diffs and one-click restore. The exam builder problem picker now searches the whole bank with stage labels, and the PDF pane renders a same-origin copy of the compiled paper. Problem Inventory now mounts with a stable hook order, and Exam Properties lets members update priority, lead and target date. Rendered TikZ diagrams stand frameless with corner collapse, and difficulty and review scales draw smooth rails. The complete V2 rebuild of the workspace, shipped as one release.",

    highlights: [
      {
        title: "Exam Content Stays Behind Its Permissions",
        badge: "Security",
        type: "security",
        description:
          "Exam edit, add-problem, restore and test-solve result replies no longer return another builder's answers or solutions. The LaTeX compiler now rejects runtime-built and encoded file-read commands, and legacy slot content is scrubbed for viewers who cannot see the original problem.",
      },
      {
        title: "Discussions Mention Everything",
        badge: "Fix",
        type: "fix",
        description:
          "The @ menu in every discussion composer now lists people, topics, exam projects and problems together, and its popover escapes the composer instead of being clipped. Selecting a person opens their profile, an exam opens the paper, and a topic becomes a tag chip.",
      },
      {
        title: "Files and Replies You Can Edit",
        badge: "Fix",
        type: "fix",
        description:
          "New threads, replies and direct messages accept a PNG, JPEG, WebP, GIF or PDF up to 5 MB. Your own messages keep edit and delete controls right after posting, and editing can replace or remove the attached file.",
      },
      {
        title: "Math Wears the Text Colour",
        badge: "Fix",
        type: "fix",
        description:
          "Rendered LaTeX now uses the problem's text colour instead of the theme accent: black on light paper and light on dark paper. Buttons, links and status accents keep their existing colour.",
      },
      {
        title: "Edits Retire the Old Endorsement",
        badge: "Fix",
        type: "fix",
        description:
          "A content edit now returns an endorsed problem to Needs a fix until someone endorses the new version. The problem page also drops the empty Approval card and the placement action that belongs to exam publishing, and the reveal warning no longer claims seeing the answer will colour a review.",
      },
      {
        title: "A Closed History Graph Stays Closed",
        badge: "Fix",
        type: "fix",
        description:
          "Problem Inventory's History graph now starts closed and remembers when you hide it, so moving to another page and coming back no longer brings it back.",
      },
      {
        title: "Problem Previews Open the Right Page",
        badge: "Fix",
        type: "fix",
        description:
          "“Go to problem” now opens the full page with the display code the preview already loaded instead of swapping to the internal record id, which could land on the 500 surface.",
      },
      {
        title: "Math Stays Math in Every Row",
        badge: "Fix",
        type: "fix",
        description:
          "Profile submissions and the home queues render the stored TeX instead of showing commands or flattened text. Both \\(...\\) and \\[...\\] now typeset correctly, and a long formula is no longer cut off at the old 140-character boundary.",
      },
      {
        title: "A Profile That Doesn't Flash the Last Person",
        badge: "Fix",
        type: "fix",
        description:
          "Opening another member's profile now clears the previous name, rating and work before the new request finishes. Page changes remount from a clean state, so an old 3,165 cannot sit on screen before the real 1,603.",
      },
      {
        title: "Review Reminders Target Reviewers",
        badge: "Fix",
        type: "fix",
        description:
          "Stale-review reminders no longer go to every workspace member or to the problem's own author. They go only to approved members who have solved or reviewed problems before, and never to someone who already reviewed that problem; the first sweep waits six hours after boot instead of firing immediately, and the old broadcast reminders are archived out of the active inbox.",
      },
      {
        title: "Review Submissions Record Again",
        badge: "Fix",
        type: "fix",
        description:
          "Submitting work now records a contributor's review attempt instead of returning “Failed to record the attempt.” The policy still refuses another member's identity and another workspace's attempt.",
      },
      {
        title: "Test-Solve Runs in the Demo",
        badge: "Fix",
        type: "fix",
        description:
          "Starting, resuming and submitting a demo test-solve now returns a real session and its six problems instead of an unsupported-action error, and the invite action returns the seeded password.",
      },
      {
        title: "Archive Read Works in the Demo",
        badge: "Fix",
        type: "fix",
        description:
          "Archive read in the demo inbox now moves every read notification to the archive instead of returning an unsupported-action error.",
      },
      {
        title: "Search Opens the Problem",
        badge: "Fix",
        type: "fix",
        description:
          "Choosing a problem in the ⌘K palette now opens its problem page instead of the legacy fix editor that the old /mine alias pointed at.",
      },
      {
        title: "Demo Import Finishes",
        badge: "Fix",
        type: "fix",
        description:
          "The demo import preview now carries its parsed rows into commit, so Import creates drafts instead of returning a misleading empty-file error.",
      },
      {
        title: "One Theme Transition at a Time",
        badge: "Fix",
        type: "fix",
        description:
          "Choosing Light or Dark applies the theme once, eliminating the skipped ViewTransition error that appeared when a second swap started before the first finished.",
      },
      {
        title: "No More Empty Flashes",
        badge: "Fix",
        type: "fix",
        description:
          "Leaderboard, Home, Inventory, Inbox, Archive and Profile show their skeleton or loaded rows while the first read is in flight, instead of briefly claiming there is no data.",
      },
      {
        title: "Route Reads Stay Warm",
        badge: "Improvement",
        type: "improvement",
        description:
          "Stable table and dashboard reads now survive route changes for five minutes and can repaint from an encrypted on-device snapshot after a reload, while notifications, chat, search and every edit stay fresh.",
      },
      {
        title: "Leaner Signed-In Requests",
        badge: "Improvement",
        type: "improvement",
        description:
          "Presence writes inside the five-minute window are skipped, Home and the cockpit reuse the membership already loaded for the request, linked sign-ins skip the extra provider lookup, and a fresh document sends one logout instead of two.",
      },
      {
        title: "The Pipeline Head Stands Alone",
        badge: "Improvement",
        type: "improvement",
        description:
          "The landing page\u2019s pipeline section drops its \u201cFour stages, one record.\u201d subtitle, leaving the heading to carry the section.",
      },
      {
        title: "The Headline Keeps Moving",
        badge: "Improvement",
        type: "improvement",
        description:
          "The homepage hero cycles the noun after \u201cfor math\u201d in the accent colour \u2014 competitions, olympiads, tournaments \u2014 instead of holding one static phrase.",
      },
      {
        title: "The Homepage Desk Works",
        badge: "Improvement",
        type: "improvement",
        description:
          "The homepage preview is now a working desk: the rail switches panes, the statement is typeset by the real renderer, the review sliders move, and another problem opens.",
      },
      {
        title: "History Without Spoilers",
        badge: "Improvement",
        type: "improvement",
        description:
          "The problem preview sheet now shows its saved versions with a line-by-line statement diff, and answer or solution changes stay hidden.",
      },
      {
        title: "Queues Load in Place",
        badge: "Improvement",
        type: "improvement",
        description:
          "The home desk shows each queue loading with its own placeholder rows instead of four generic cards, and no queue claims a zero count or an empty state before the data arrives.",
      },
      {
        title: "Queue Statements End Cleanly",
        badge: "Fix",
        type: "fix",
        description:
          "A statement too long for its row now ends in an ellipsis; KaTeX block wrappers were being clipped mid-word instead of abbreviated.",
      },
      {
        title: "Previews Open on Click",
        badge: "Improvement",
        type: "improvement",
        description:
          "The problem preview sheet opens immediately with a loading line while the statement arrives, instead of waiting for the request and leaving the click feeling dead.",
      },
      {
        title: "Author Names Open Profiles",
        badge: "Improvement",
        type: "improvement",
        description:
          "The author on a home queue row is now a link to that person's profile, while clicking anywhere else on the row still opens the problem.",
      },
      {
        title: "Your Elo Agrees With Itself",
        badge: "Fix",
        type: "fix",
        description:
          "The account footer derives your Elo from the solver and author ratings the session carries, so it shows 1,518 instead of 0 ELO while your profile showed the real number.",
      },
      {
        title: "Level Is a Range, Not Three Buttons",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Review level filter is now a two-thumb range over the difficulty scale with your own level marked on the rail, replacing the Below / My level / Above segments.",
      },
      {
        title: "Published Exams Can Move Again",
        badge: "Fix",
        type: "fix",
        description:
          "A published exam now offers Send back to review and Return to draft, the two transitions the server already allowed but the status menu never showed.",
      },
      {
        title: "Searchable Exam Lead",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Lead picker on an exam searches the roster as you type instead of scrolling a wall of every teammate, and the menu is capped to the viewport.",
      },
      {
        title: "Reads Survive a Reload",
        badge: "Improvement",
        type: "improvement",
        description:
          "A reload no longer starts from nothing: the last few seconds of list responses are kept on the device, encrypted, and painted immediately while the live copy refreshes behind them.",
      },
      {
        title: "Own Messages Keep Their Controls",
        badge: "Fix",
        type: "fix",
        description:
          "Your own messages now show their edit and delete controls at rest instead of only on hover, and a header menu closes when you click anywhere else or press Escape.",
      },
      {
        title: "Archived Threads Open",
        badge: "Fix",
        type: "fix",
        description:
          "An archived thread is readable again: clicking its row opens it in the reading pane with its replies, instead of only offering Restore.",
      },
      {
        title: "List Toggle Sits With the Thread",
        badge: "Polish",
        type: "improvement",
        description:
          "The conversation-list toggle now sits at the head of the thread or DM, beside the name it belongs to, and folding the list is a slide instead of a snap.",
      },
      {
        title: "One Searchable People Picker",
        badge: "Improvement",
        type: "improvement",
        description:
          "The new-message composer is one searchable people picker: type to narrow the roster, tick as many teammates as you need, and see each pick as a chip. More than one recipient starts a group, and the first message box now fills the column.",
      },
      {
        title: "Inbox Filters Stay Local",
        badge: "Improvement",
        type: "improvement",
        description:
          "Unread only, notification type and Show archived now narrow the inbox page already loaded instead of rebuilding the query, so reading your inbox no longer costs a request per filter click.",
      },
      {
        title: "Review Placeholders Wear the Desk",
        badge: "Fix",
        type: "fix",
        description:
          "The Review page now loads with a placeholder shaped like its desk — meta line, four controls, statement pane and rail — instead of two stray bars floating over an empty page.",
      },
      {
        title: "Inventory Placeholders Wear the Table",
        badge: "Fix",
        type: "fix",
        description:
          "The inventory now loads its placeholder rows inside the table, directly under the column header and on the same grid, instead of a generic list floating above the card.",
      },
      {
        title: "Review Codes Open Their Problem",
        badge: "Fix",
        type: "fix",
        description:
          "The code beside each review in your profile is now a link to the problem it is about, so AT-0003 opens the problem instead of sitting there as text.",
      },
      {
        title: "Submissions Show Elo, Not Difficulty",
        badge: "Improvement",
        type: "improvement",
        description:
          "A member's submissions now list each problem's Elo rating in place of its 1–10 difficulty, and a colleague's profile payload now carries that rating so every profile shows it.",
      },
      {
        title: "No Self-Serve Account Deletion",
        badge: "Security",
        type: "security",
        description:
          "Account settings no longer offers Delete account. Removing a member stays an admin action with its seven-day waiting window, and a self-serve button would bypass both.",
      },
      {
        title: "A Search Field With Room to Breathe",
        badge: "Improvement",
        type: "improvement",
        description:
          "Account settings now uses the wide column, and the submissions search keeps a real width beside the filters instead of collapsing to its magnifier. The identity line is inert, so a stray drag cannot leave a selection band across it.",
      },
      {
        title: "The Code Sample Wears the Same Chrome",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Code appearance sample now carries the same shaded line-number rail, hairline frame and 8px radius as the Write and Exam fields, so the size, weight and theme it previews are the ones you will type into.",
      },
      {
        title: "Contrast That Bites at 100",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Contrast slider now ramps its borders on a curve: 30 stays quiet, 70 carries the weight 100 used to, and 100 draws near-black hairlines and a much darker panel edge instead of a slightly deeper grey.",
      },
      {
        title: "The Leaderboard Says It's Loading",
        badge: "Fix",
        type: "fix",
        description:
          "The leaderboard no longer prints \"No leaderboard data yet\" while its fetch is still in flight: it says it is loading, then shows the board or the empty message once the answer is actually in.",
      },
      {
        title: "A Loading Line That Holds the Middle",
        badge: "Fix",
        type: "fix",
        description:
          "The review desk's \"Loading review problems\" line now sits centred in the space the problem is about to fill, instead of hanging at the top-left corner of the page like half-rendered text.",
      },
      {
        title: "A Rail Wide Enough for the Name",
        badge: "Fix",
        type: "fix",
        description:
          "The sidebar can now reach 300px on a wide window, so a long workspace name reads in full instead of ending in an ellipsis. Narrow windows keep the 244px reading ceiling that protects the review desk.",
      },
      {
        title: "A Selection Without the Stripe",
        badge: "Fix",
        type: "fix",
        description:
          "The chosen filter in a profile's Points breakdown is marked by the soft wash and its weight alone now: the accent stripe on the leading edge and the accent-outlined pill are gone, so a selected row no longer reads as a tab stuck to its side.",
      },
      {
        title: "No Dead Tab on a Profile",
        badge: "Fix",
        type: "fix",
        description:
          "A teammate's profile no longer shows a Work tab above the panels: with only one tab it could not take you anywhere, so the strip is gone there and stays on your own profile where all three tabs switch.",
      },
      {
        title: "Ratings You Can Skip",
        badge: "Improvement",
        type: "improvement",
        description:
          "The review scores are optional: an untouched slider now reads “Unsure”, a verdict can be filed without scoring creativity, polish or difficulty, and only the scores a reviewer sets are recorded.",
      },
      {
        title: "Elo Joins Bank Stats",
        badge: "Improvement",
        type: "improvement",
        description:
          "Bank stats now breaks the bank down by Elo, in 200-point bands from under 1200 to 2400 and up, so the rating spread is visible next to topics, difficulty and stage.",
      },
      {
        title: "Inventory Rows Stay Text",
        badge: "Fix",
        type: "fix",
        description:
          "Problem Inventory no longer pulls diagrams into its rows or its preview sheet: a statement with a figure reads as text there, and the figure still renders on the problem itself.",
      },
      {
        title: "Inventory Remembers Your View",
        badge: "Fix",
        type: "fix",
        description:
          "Problem Inventory now opens the way you left it: hiding the History graph or sorting a column survives a reload, alongside the column choices, widths and order it already kept.",
      },
      {
        title: "Profiles That Add Up",
        badge: "Fix",
        type: "fix",
        description:
          "A member's profile now counts the work and the reviews they actually have, so the item count, the points breakdown and the review total agree with the lists beneath them, and a teammate's review history reads as private rather than empty.",
      },
      {
        title: "Queue Reorder Picks Up the Whole Row",
        badge: "Polish",
        type: "improvement",
        description:
          "Grabbing a queue's six-dot grip now lifts the whole line as the drag preview instead of a column of dots, so it is obvious which row is moving.",
      },
      {
        title: "Larger Exam History Button",
        badge: "Polish",
        type: "improvement",
        description:
          "The exam builder's History button now draws its clock at the same size and weight as the overflow menu beside it, so the control reads as a button rather than a speck in empty space.",
      },
      {
        title: "Instant Compile Errors",
        badge: "Fix",
        type: "fix",
        description:
          "A doomed compile now stops as soon as the compiler reports an unrecoverable error instead of waiting out the timeout, and its findings land on the source itself: a red dot in the gutter for a fatal error, an amber triangle for a recoverable one, each with the message on hover. A paper that still compiled keeps its PDF and lists its warnings above it.",
      },
      {
        title: "Compile Errors in the Preview",
        badge: "Fix",
        type: "fix",
        description:
          "A failed compile now replaces the PDF pane with the compiler report — no PDF, each reported line with its message, a click-through to that line, and the raw logs — instead of leaving the last good paper on screen and a one-line strip under the editor.",
      },
      {
        title: "Exam Version History",
        badge: "New Feature",
        type: "feature",
        description:
          "The builder now records every saved version of an exam — each compile saves the source too — and opens a history dialog grouped by day with the source diffed line by line, its author and time, and a one-click restore.",
      },
      {
        title: "Neutral Tags in Dark Mode",
        badge: "Fix",
        type: "fix",
        description:
          "Inventory tags now keep their words in neutral type in dark mode, and the status dots and history legend share one non-yellow palette, so the gold accent no longer bleeds into labels or status colours.",
      },
      {
        title: "Smarter Problem Picker",
        badge: "Improvement",
        type: "improvement",
        description:
          "The exam builder's picker now searches the whole bank with the ⌘K ranking, lists each problem by Elo and stage, previews a selection with the same sheet the rest of the app uses, and accepts \\problem* to place a problem without a printed number.",
      },
      {
        title: "Flush, Reliable PDF Preview",
        badge: "Fix",
        type: "fix",
        description:
          "Compiled exams now render from a same-origin copy of the PDF, so the preview no longer shows the browser's dead-frame page, and the page fills the pane edge to edge.",
      },
      {
        title: "Stable Inventory Mount",
        badge: "Fix",
        type: "fix",
        description:
          "Problem Inventory now keeps React state in a stable order on every mount, so saved column layouts and filters no longer risk resetting between visits.",
      },
      {
        title: "Member-Editable Exam Properties",
        badge: "Fix",
        type: "fix",
        description:
          "Any workspace member can now set an exam's priority, lead and target date from Properties. Status, details and deletion remain manager-only.",
      },
      {
        title: "Visible Slider Stops",
        badge: "Fix",
        type: "fix",
        description:
          "Difficulty and review rails now show every stop, including the 10/10 endpoint, with larger theme-aware dots. The 1/10 and 10/10 dots sit fully inside the rail instead of being clipped.",
      },
      {
        title: "Steady Slider Values",
        badge: "Fix",
        type: "fix",
        description:
          "The Difficulty and review rails no longer shift when the value reaches 10 / 10, and every stop dot now keeps the same size and contrast on both the filled and unfilled halves.",
      },
      {
        title: "Flowing Write Metadata",
        badge: "Improvement",
        type: "improvement",
        description:
          "On tablet and phone, Notes, Difficulty and Tags now follow the editor in one natural page scroll instead of sitting in a pinned footer that squeezed the Problem, Answer and Solution fields.",
      },
      {
        title: "Standalone Diagram Previews",
        badge: "Improvement",
        type: "improvement",
        description:
          "Rendered TikZ diagrams now sit frameless in the preview, with no caption or tinted placeholder box, and every diagram has a corner control to hide or show it.",
      },
      {
        title: "Smooth Dotted Sliders",
        badge: "Improvement",
        type: "improvement",
        description:
          "Difficulty and review scales now use one smooth rounded rail with a dot at each value stop, a clean circular thumb and theme-aware marks instead of segmented stripes.",
      },
      {
        title: "Separate Diagram Blocks",
        badge: "Improvement",
        type: "improvement",
        description:
          "TikZ diagrams added with + stay out of the Problem and Solution source. Saved drafts reopen with clean prose, each diagram listed under its field and drawn as its own figure in the preview.",
      },
      {
        title: "Compact Editor Boxes",
        badge: "Improvement",
        type: "improvement",
        description:
          "Problem and Solution now open at five lines of text (140px) and can be dragged down to three lines (96px) or up to 560px. The preview cards follow.",
      },
      {
        title: "Aligned Scale Notches",
        badge: "Fix",
        type: "fix",
        description:
          "The stepped notches on the Difficulty and review evidence bars now sit on the rail's actual value stops, so the thumb lands on a dash at every setting, and the dashes are thicker.",
      },
      {
        title: "Resizable Editor Boxes",
        badge: "Fix",
        type: "fix",
        description:
          "Problem and Solution boxes no longer grow on their own. Each keeps the height you set with the tab on its bottom edge, between 180 and 560px, and the preview cards follow.",
      },
      {
        title: "Notched Scales",
        badge: "Improvement",
        type: "improvement",
        description:
          "Difficulty and the three review evidence bars now show stepped notches, so each 1–10 value reads as a discrete choice instead of a continuous track.",
      },
      {
        title: "Archive Reasons Fit",
        badge: "Fix",
        type: "fix",
        description:
          "Archive reasons now use the spare width before the restore button instead of ending in an ellipsis. Title and Reason share that width, while Restore stays a compact icon column.",
      },
      {
        title: "Review Comments Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "The graded-answer card no longer prints an automatic comment beneath your answer. The Correct/Incorrect grade and the solution stay exactly where they were.",
      },
      {
        title: "Direct Messages, Named",
        badge: "Improvement",
        type: "improvement",
        description:
          "Discussions now labels the direct-message pane, lists conversations directly beneath it, and adds a + to start a new message. The bare mini-collapse control is gone.",
      },
      {
        title: "Profile Owns My Work",
        badge: "Improvement",
        type: "improvement",
        description:
          "My Problems and My Reviews have left the sidebar. Both lists stay in your profile's Work and Reviews tabs.",
      },
      {
        title: "Demo Keys Visible",
        badge: "Fix",
        type: "fix",
        description:
          "Every demo problem now opens with its recorded answer and solution, even when you did not author it, so the sandbox no longer looks incomplete or blocks a submission.",
      },
      {
        title: "Review Submit Breathing Room",
        badge: "Polish",
        type: "improvement",
        description:
          "Review's Submit work action now has matching breathing room beneath it, so the button no longer sits flush against the panel edge.",
      },
      {
        title: "Composers, Standardized",
        badge: "Improvement",
        type: "improvement",
        description:
          "Exam comments, problem comments, discussions, DMs and live chat now share one composer: 13px input text, a right-aligned send action, and a resize grip on the bottom-right of the whole box.",
      },
      {
        title: "Readiness Facts Inline",
        badge: "Polish",
        type: "improvement",
        description:
          "Placed, Test-solve and Target date now sit beside the Readiness heading, with the percentage at the far right and the progress bar underneath.",
      },
      {
        title: "Exams in Project View",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Exams index now works like a project tracker: a denser table with Updated, lead avatars and configurable columns, plus List and Board views. Status scopes sit quietly in the toolbar.",
      },
      {
        title: "Exam Overview Tidied",
        badge: "Improvement",
        type: "improvement",
        description:
          "Exam problem rows no longer expand TikZ diagrams or images, Activity sits clear of the Problems card and shows each contributor, and the Properties rail has 1.5× more room.",
      },
      {
        title: "Editors Fit Their Lines",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Problem and Solution editors now start at a single line and grow or shrink with their text. Their preview cards follow the same height, and the old fixed resize handles are gone.",
      },
      {
        title: "Version History Holds",
        badge: "Fix",
        type: "fix",
        description:
          "Version history now opens safely even when a revision diff payload is missing, and the demo returns a revision's saved changes instead of an empty response that crashed the problem page.",
      },
      {
        title: "Inbox Breathing Room",
        badge: "Polish",
        type: "improvement",
        description:
          "Inbox notifications now sit further from both edges, and every timestamp and unread dot ends on the same trailing line, whether the notification is read or unread.",
      },
      {
        title: "Chart Tooltip Steps Aside",
        badge: "Polish",
        type: "improvement",
        description:
          "The history chart's hover card now opens above the chart when there is room and below it otherwise, keeping the stacked area lines visible while you read the counts.",
      },
      {
        title: "Inventory Fills Its Width",
        badge: "Improvement",
        type: "improvement",
        description:
          "The Problem column now takes up the inventory's spare width and absorbs the rail fold, so Stage, Author and Code move with the left edge while Elo, Tags and Date stay anchored on the right.",
      },
      {
        title: "Archive Actions Pinned",
        badge: "Polish",
        type: "improvement",
        description:
          "The archive table's restore button now sits against the card's right edge, even after the Title column has been resized, instead of floating in from the border.",
      },
      {
        title: "Builder Menu Dismisses",
        badge: "Polish",
        type: "improvement",
        description:
          "The builder's overflow menu now closes when you click anywhere outside it or press Escape, and it rises in over 150ms instead of appearing flat.",
      },
      {
        title: "Compiled PDFs Are Reused",
        badge: "Improvement",
        type: "improvement",
        description:
          "Reopening an exam now shows the PDF it already rendered instead of compiling the identical source again. Unchanged papers are served from the stored compile, keyed by their content.",
      },
      {
        title: "Outline Rail Removed",
        badge: "Improvement",
        type: "improvement",
        description:
          "The builder's 220px outline rail duplicated the source it sat beside. It is gone, along with its Show/Hide menu item, and the source and preview now take the full content width.",
      },
      {
        title: "Recompile Matches the Header",
        badge: "Polish",
        type: "improvement",
        description:
          "The builder's Recompile action now uses the same quiet hairline chip as New exam -- 27px, 11.5px label, 6px radius -- instead of a filled dark button.",
      },
      {
        title: "Numbered Problem Tokens",
        badge: "New Feature",
        type: "feature",
        description:
          "\\problem{ID@v3}{P14} now prints P14 in bold -- or 1, A, 1.2, 2 [14], anything you need -- while a bare \\problem{ID} still counts P[1], P[2]. Consecutive problems start their own paragraphs instead of running together, and a token whose problem has moved on shows a warning triangle beside Edit and Delete.",
      },
      {
        title: "A Quieter Recompile",
        badge: "Polish",
        type: "improvement",
        description:
          "The builder's Recompile button is now a compact 30px header action with 12px text and no shortcut chip crowding the label; the keyboard shortcut still works.",
      },
      {
        title: "Exam Actions Are Two",
        badge: "Improvement",
        type: "improvement",
        description:
          "The exam kebab now holds only Edit details and Delete exam -- the copy commands are gone -- and both follow the manage permission.",
      },
      {
        title: "Outline Rows Preview",
        badge: "Fix",
        type: "fix",
        description:
          "In the builder, the outline's P1-P6 rows open the problem preview sheet in place instead of navigating through a builder query param; the redundant back link above them is gone.",
      },
      {
        title: "PDF Preview, Clean",
        badge: "Improvement",
        type: "improvement",
        description:
          "The compiled PDF fills its pane with the viewer's own controls -- the app's extra bar, zoom readout and page-thumbnail rail are removed.",
      },
      {
        title: "Exam Hero Stops Repeating",
        badge: "Improvement",
        type: "improvement",
        description:
          "The exam title no longer repeats the placed count, lead and target date that the Properties rail and Readiness panel already state.",
      },
      {
        title: "Every Set, With Elo",
        badge: "Fix",
        type: "fix",
        description:
          "An exam's problem list now prints each problem's Elo instead of its 1-10 difficulty, and a paper with several sets of three lists every set under its own heading with continuous numbering -- previously only the first set was read.",
      },
      {
        title: "Exam Page Loses Its Filler",
        badge: "Improvement",
        type: "improvement",
        description:
          "Nine restatements are gone from the exam page -- the hero description, the readiness and panel subtitles, the Open slots cell, the send shortcut hint and the Properties subtitle -- leaving headings, numbers and the work itself.",
      },
      {
        title: "Actions Menus Line Up",
        badge: "Fix",
        type: "fix",
        description:
          "Menu items are one row again: icon, label, and a right-aligned value such as the exam ID, with real separators and a red destructive action. Every icon menu in the app shares the fix.",
      },
      {
        title: "Exam Properties Stay Read-Only",
        badge: "Fix",
        type: "fix",
        description:
          "Priority, Lead and Target date on an exam now follow the same manage permission as Status, so someone who is not the lead cannot open the date picker or post a change the server would reject -- and the rail says plainly whether you can edit.",
      },
      {
        title: "Exam Slots Read and Open",
        badge: "Fix",
        type: "fix",
        description:
          "A paper's problem list on the exam page now renders each statement's mathematics instead of flattened text, and every slot is a link: clicking one opens the same problem preview sheet as Inventory, with Go to problem.",
      },
      {
        title: "Filters Show What's Selected",
        badge: "Improvement",
        type: "improvement",
        description:
          "A points-breakdown row you click now reads as selected -- tinted, accent-marked, with a lifted pill -- and every active search, stage or difficulty filter is named as a removable chip above the list instead of silently reshaping it.",
      },
      {
        title: "Edit Your Own Profile",
        badge: "New Feature",
        type: "feature",
        description:
          "Your profile's Edit button now opens an editor for your first and last name, author code, background and photo, saved in place instead of pointing at workspace settings.",
      },
      {
        title: "The V2 Push",
        badge: "New Feature",
        type: "feature",
        description:
          "Every desk, page and phone surface has been rebuilt as one workspace: dashboard and queues, review, fix and write, exams, inventory, profiles, leaderboards, search, inbox, discussions, settings and the phone shell now share one surface, one tab language and one set of controls.",
      },
      {
        title: "Sidebar Stops at Its Reading Width",
        badge: "Fix",
        type: "fix",
        description:
          "The workspace rail now stops at 244px instead of widening into the Review desk, so dragging the separator no longer squeezes the page into overflow.",
      },
      {
        title: "Quieter Editor Active Line",
        badge: "Polish",
        type: "improvement",
        description:
          "The editor's active-row wash is much lighter in every theme, and the line-number rail is left alone so the number no longer sits in a darker block.",
      },
      {
        title: "Tag Suggestions Open Upward",
        badge: "Fix",
        type: "fix",
        description:
          "The tag menu in the Write and Fix metadata rows now opens above the field instead of running through the bottom of the desk.",
      },
      {
        title: "Preview Fields Get Frames",
        badge: "Polish",
        type: "improvement",
        description:
          "Problem, Answer and Solution previews now use the same bordered panel surface as the fields they mirror, without adding another frame around the whole preview.",
      },
      {
        title: "Review Grades Without the Extra Box",
        badge: "Improvement",
        type: "improvement",
        description:
          "The review desk now uses the automatic answer grade, shows your work and answer in two equal cards, and lets you switch to Correct or Incorrect when the automatic choice is wrong.",
      },
      {
        title: "Evidence Ratings Become Sliders",
        badge: "Improvement",
        type: "improvement",
        description:
          "Creativity, Polish and perceived difficulty now use draggable 1–10 bars; the endpoint wording lives in a circled help tip instead of taking up every row.",
      },
      {
        title: "Rating Intro Removed",
        badge: "Polish",
        type: "improvement",
        description:
          "The Evidence heading and its helper line are gone, so the rating bars sit directly under your verdict buttons without repeating what the sliders already say.",
      },
      {
        title: "Ratings Out of 10, Notes Below",
        badge: "Improvement",
        type: "improvement",
        description:
          "Creativity, Polish and perceived difficulty now run 0–10 to match the rest of the product, and the note for the author takes its own full line under the bars instead of sharing a row with them.",
      },
      {
        title: "Drafts Hold Still When the Rail Folds",
        badge: "Fix",
        type: "fix",
        description:
          "Collapsing the sidebar no longer re-flows the drafts mid-slide: the page takes its settled width up front, so cards keep their columns while the panel edge travels.",
      },
      {
        title: "Answers Open After a Warning",
        badge: "Improvement",
        type: "improvement",
        description:
          "A problem you have not reviewed no longer locks its answer and solution. The page warns you once, then opens them if you choose, because not every test creator has been through every problem.",
      },
      {
        title: "Demo Problems Sit on the Real Elo Scale",
        badge: "Fix",
        type: "fix",
        description:
          "Every demo problem now carries the Elo its difficulty implies across the 800–2800 scale, so a 6/10 reads around 1,900 instead of 1,245.",
      },
      {
        title: "Problem ID Sits on the Baseline",
        badge: "Polish",
        type: "improvement",
        description:
          "The breadcrumb now aligns its links, separators and the current problem ID on one text baseline instead of centring their line boxes, so the bolder ID no longer rides a hair high.",
      },
      {
        title: "Leaderboard Sorting Cycles Back",
        badge: "Fix",
        type: "fix",
        description:
          "A column header now runs ascending, descending, then back to the default rank order, so the leaderboard's own order is one click away instead of unreachable.",
      },
      {
        title: "Discussions Filter Fits in a Button",
        badge: "Improvement",
        type: "improvement",
        description:
          "The conversation rail trades its board tabs and tag chips for one Filter button that shows how many filters are on and opens a menu to pick a board or tag.",
      },
      {
        title: "Threads Fill the Reading Pane",
        badge: "Polish",
        type: "improvement",
        description:
          "Messages and the reply composer now run to the edge of the reading column instead of stopping at 760px, so there is no dead strip beside the editor on wide screens.",
      },
      {
        title: "Tag Filter Moves Beside Compose",
        badge: "Polish",
        type: "improvement",
        description:
          "The discussions filter is now an icon button next to the compose action and lists tags only; long tags truncate with an ellipsis instead of overflowing the menu.",
      },
      {
        title: "Threads and DMs Split Evenly",
        badge: "Improvement",
        type: "improvement",
        description:
          "The conversation rail gives threads and direct messages half the height each, with a divider you can drag (or arrow) to rebalance them; the split is remembered.",
      },
      {
        title: "Start a Direct Message",
        badge: "New Feature",
        type: "feature",
        description:
          "The plus menu now offers Direct message: search your teammates, pick one person, write the first message, and the thread opens as a 1:1 conversation.",
      },
      {
        title: "Problem Mentions Open a Preview",
        badge: "New Feature",
        type: "feature",
        description:
          "An @[I-0011] mention is now a chip: click it to read the statement, answer and reviews in the inventory inspector without leaving the thread, then open the record or jump to review.",
      },
      {
        title: "Fold the Conversation List",
        badge: "Improvement",
        type: "improvement",
        description:
          "A panel button in the Discussions header hides the conversation rail so the thread gets the whole window; the choice is remembered next time.",
      },
      {
        title: "Find Archived Threads",
        badge: "Improvement",
        type: "improvement",
        description:
          "Archived discussions are no longer unreachable: an Archived section at the foot of the list shows them with their last activity and a Restore action.",
      },
      {
        title: "Reactions Are Back on Messages",
        badge: "Fix",
        type: "fix",
        description:
          "Thread messages carry a reaction row again — click an existing reaction to toggle it, or the smiley for 👍 ❤️ ✅ 💡 🔥 ❓.",
      },
      {
        title: "Type @ for People, Problems and More",
        badge: "New Feature",
        type: "feature",
        description:
          "Titles and message boxes now open a suggestion list when you type @: teammates, problems, exams and topics, insertable with the keyboard. A plain @ stays plain text.",
      },
      {
        title: "Top Three Get Medal Colours",
        badge: "Polish",
        type: "improvement",
        description:
          "The leaderboard's first, second and third places now carry gold, silver and bronze tints on both the table rows and the mobile podium cards.",
      },
      {
        title: "Problem IDs Preview Anywhere",
        badge: "Improvement",
        type: "improvement",
        description:
          "Clicking a problem ID on any page now opens the same preview sheet as Inventory — statement, metadata, Review, and Go to problem — instead of jumping straight to the record.",
      },
      {
        title: "Rating Help Stays Inside the Desk",
        badge: "Fix",
        type: "fix",
        description:
          "The rating help tips now open inside the evidence row, so the first words are no longer clipped by the edge of the review pane.",
      },
      {
        title: "Tablet Review Scrolls Inside",
        badge: "Fix",
        type: "fix",
        description:
          "On tablet widths the review card now owns its vertical scroll, so the sidebar and page header stay in place while the problem and verdict move.",
      },
    ],
  },
  {
    week: "October 19 – 25, 2026",
    date: "2026-10-25",
    isLatest: false,
    summary:
      "Private Cloud Scratchpad, 1-Field Quick Idea Dump, Discord Webhooks, Overleaf-style Exam Editor, Stale Review Alerts, and Search Upgrades.",
    highlights: [
      {
        title: "Private Cloud Scratchpad",
        badge: "New Feature",
        type: "feature",
        description:
          "A distraction-free, continuous LaTeX document synced to your account. Write problem ideas freely without forms or metadata, preview them side-by-side with live KaTeX rendering, and promote any draft to the problem bank with a single click.",
      },
      {
        title: '1-Field "Quick Idea Dump"',
        badge: "New Feature",
        type: "feature",
        description:
          "New fast-capture mode on the Write page. Type a problem statement and hit ⌘+Enter to save immediately into your team's bank as an Idea without being forced to provide solutions, tags, or answer keys upfront.",
      },
      {
        title: "Discord Webhook Broadcasts",
        badge: "Integration",
        type: "integration",
        description:
          "Connect your team's Discord channels directly to PROSE. Automatically broadcast new problem drafts, completed testsolve reviews, and reminder alerts with rich embeds and 1-click navigation.",
      },
      {
        title: "Overleaf-Parity Exam Editor",
        badge: "Redesign",
        type: "improvement",
        description:
          "Streamlined exam workspace with a prominent header, Layout switcher (Side-by-Side Split, Editor Only, PDF Preview Only), and a slide-over Document Settings drawer for margins, geometry, and preamble options.",
      },
      {
        title: "Stale Review Automated Sweep & Inbox Prompts",
        badge: "Automation",
        type: "feature",
        description:
          "Automated daily sweep and inbox alerts for active problems sitting without reviews for more than 7 days, complete with difficulty, tags, and a direct testsolve call-to-action.",
      },
      {
        title: "Problem Inventory Archive Workflow",
        badge: "Enhancement",
        type: "improvement",
        description:
          "Replaced destructive deletion with reasoned archiving (Retired, Used in Exam, Duplicate, etc.) preserving tournament lineage and editorial history.",
      },
      {
        title: "Search Engine & Matching Overhaul",
        badge: "Improvement",
        type: "improvement",
        description:
          "Support for alphanumeric problem IDs (#PR-123, PR123, 123) bypassing stage filters when searching directly, plus author name/initials matching and LaTeX macro normalization.",
      },
      {
        title: "Distraction-Free Solve Timer",
        badge: "Polish",
        type: "improvement",
        description:
          "Removed pause and manual edit controls from the review solve timer to provide a genuine, natural testsolving experience.",
      },
      {
        title: "TikZ Commutative Diagram Font Artifact Fix",
        badge: "Fix",
        type: "fix",
        description:
          "Fixed NFSS font definition loading in TikZ previews so AMS arrow symbols and commutative diagrams compile cleanly without leaking internal font filenames.",
      },
    ],
  },
  {
    week: "October 12 – 18, 2026",
    date: "2026-10-18",
    summary:
      "Database schema reconciliation, feedback draft autosave, session persistence, and CI reliability.",
    highlights: [
      {
        title: "Database Schema & Deployment Stability",
        badge: "Infrastructure",
        type: "improvement",
        description:
          "Reconciled Prisma models, streamlined migrations, and hardened PgBouncer connection pooling under heavy query loads.",
      },
      {
        title: "Feedback Draft Autosave & Recovery",
        badge: "Improvement",
        type: "improvement",
        description:
          "Unsubmitted review feedback and testsolve timer states are saved continuously to prevent data loss across page refreshes.",
      },
      {
        title: "Theme & Session Persistence",
        badge: "Polish",
        type: "improvement",
        description:
          "Automatic system theme synchronization with OS preference, smooth light/dark switching, and robust token refresh lifetimes.",
      },
      {
        title: "CI Test Suite Branding Synchronization",
        badge: "Fix",
        type: "fix",
        description:
          "Updated browser test fixtures, passkey mock handlers, and headings to align with canonical P.R.O.S.E. seal branding.",
      },
    ],
  },
  {
    week: "October 5 – 11, 2026",
    date: "2026-10-11",
    summary:
      "Security hardening, Passkey (WebAuthn) support, unified sign-in, and onboarding tours.",
    highlights: [
      {
        title: "Four-Layer Security Model Hardening",
        badge: "Security",
        type: "security",
        description:
          "Enforced PostgreSQL Row-Level Security (RLS) on problem routes, sandbox-isolated LaTeX compilation, and path traversal defenses.",
      },
      {
        title: "Passkeys & Fast Authentication",
        badge: "Security",
        type: "security",
        description:
          "Biometric and hardware passkey authentication via WebAuthn, paired with a unified single-field sign-in flow and team-code discovery.",
      },
      {
        title: "Guided Onboarding Tour",
        badge: "Onboarding",
        type: "feature",
        description:
          "Interactive product walkthrough introducing problem authoring, review queues, and tournament booklet compilation.",
      },
      {
        title: "Author Notes & Inline LaTeX Polish",
        badge: "Improvement",
        type: "improvement",
        description:
          "Author notes visibility in problem detail, compact inline LaTeX preview rows, and instant editor launch on feedback resolution.",
      },
    ],
  },
  {
    week: "September 28 – October 4, 2026",
    date: "2026-10-04",
    summary:
      "Tournament booklet compiler, testsolve timers, and multi-user problem review queues.",
    highlights: [
      {
        title: "Tournament Booklet Compiler",
        badge: "New Feature",
        type: "feature",
        description:
          "One-click compilation of competition papers, solutions packets, and answer keys with customizable exam headers and page layouts.",
      },
      {
        title: "Blind Testsolving Timers",
        badge: "New Feature",
        type: "feature",
        description:
          "Integrated countdown solve timers with hidden answers and solutions to measure difficulty empirically before tournament publication.",
      },
      {
        title: "Multi-Stage Review Queues",
        badge: "Improvement",
        type: "improvement",
        description:
          "Problem review lifecycle moving seamlessly across Idea, Needs Review, Resolved, and Endorsed stages with real-time comments.",
      },
    ],
  },
  {
    week: "February 2026",
    date: "2026-02-22",
    summary:
      "Public launch of P.R.O.S.E. v1.0: the operating desk opens to outside tournament organizations.",
    highlights: [
      {
        title: "P.R.O.S.E. v1.0 — Public Launch",
        badge: "Major Release",
        type: "feature",
        description:
          "Opened the platform to external tournament organizations after four months of internal alpha, with workspace provisioning, role-based access control, and encrypted problem storage.",
      },
      {
        title: "Tournament Booklets in One Pass",
        badge: "New Feature",
        type: "feature",
        description:
          "Exam assembly, answer keys, and full solution packets compiled from a single problem bank instead of hand-merged documents.",
      },
    ],
  },
  {
    week: "October 2025",
    date: "2025-10-31",
    summary:
      "Internal alpha begins: the first working authoring, blind review, and compilation pipeline for the founding team.",
    highlights: [
      {
        title: "Internal Alpha Begins",
        badge: "Milestone",
        type: "feature",
        description:
          "The first end-to-end pipeline — write, review blind, assemble, compile — ran on a single team's competition cycle and has been under continuous development on this repository ever since.",
      },
    ],
  },
];
