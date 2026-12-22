/**
 * V2 route inventory.
 *
 * Machine-readable half of docs/v2/ROUTE-INVENTORY.md. The companion test
 * reconciles this manifest with the routers mounted by server/src/index.js and
 * with every `router.<verb>(...)` declaration, so a new or removed route cannot
 * silently escape the V1 retained / replaced / retired classification.
 *
 * Decision vocabulary:
 *   retained — V2 keeps the capability and its current contract.
 *   replaced — V2 keeps the capability, but a named V2 contract supersedes the
 *              V1 action (the endpoint may still exist and be called).
 *   retired  — V2 intentionally ships no control for the capability. An
 *              endpoint may remain temporarily for V1 compatibility, but
 *              client/src/v2 must not call it.
 */

export const ROUTE_INVENTORY_VERSION = 'v2-2026-12-21';

export const DECISION_REFS = {
  amendments: '2026-11-02 — Approved V2 mission amendments',
  workflow: '2026-11-02 — Merge-readiness work batch (workflow and data boundaries)',
  deletion: '2026-11-02 — Recoverable account deletion (14 days)',
  scout: '2026-11-02 — Scout queued-work kill switch',
  review: 'Review attempts, grading and appeals',
  inventory: '2026-11-02 — V1 capability inventory for V2',
  onboarding: '2026-11-02 — New-workspace invitations and setup',
};

const TEAM_CHAT_RETIRED = [
  ['get', '/team-chat/stream'],
  ['get', '/team-chat'],
  ['post', '/team-chat'],
  ['post', '/team-chat/:id/comments'],
  ['patch', '/team-chat/:id'],
  ['patch', '/team-chat/comments/:id'],
  ['delete', '/team-chat/:id'],
  ['delete', '/team-chat/comments/:id'],
  ['post', '/team-chat/:id/archive'],
  ['post', '/team-chat/:id/unarchive'],
].map(([method, path]) => ({
  method,
  path,
  decision: 'retired',
  note:
    'V1-only team chat is not part of the V2 shell. The endpoint stays for V1 compatibility and no client/src/v2 surface calls it.',
  forbiddenInV2: ['/team-chat'],
}));

const REACTION_RETAINED = [
  ['post', '/posts/:id/reactions'],
  ['post', '/comments/:id/reactions'],
].map(([method, path]) => ({
  method,
  path,
  decision: 'retained',
  note:
    'V2 discussions keeps reactions on thread posts and replies; the reaction control is rendered and exercised by the V2 community suite.',
}));

const REACTION_RETIRED = [
  ['post', '/team-chat/:id/reactions'],
  ['post', '/team-chat/comments/:id/reactions'],
].map(([method, path]) => ({
  method,
  path,
  decision: 'retired',
  note:
    'V1 team-chat reactions stay retired with the separate V1 team-chat drawer; no client/src/v2 surface calls them.',
  forbiddenInV2: ['/team-chat'],
}));

const VOTE_RETIRED = [
  ['post', '/posts/:id/vote'],
  ['post', '/comments/:id/vote'],
].map(([method, path]) => ({
  method,
  path,
  decision: 'retired',
  note:
    'The V2 discussions surface has no vote control; up/down votes are retired from the V2 UI.',
  forbiddenInV2: ['/vote'],
}));

export const ROUTE_INVENTORY = [
  {
    id: 'admin',
    module: 'admin.js',
    mounts: ['/api/admin'],
    routes: 14,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability:
      'Workspace administration: member roster and detail, role/status edits, password reset links, activity feed, guest content, rating backfill and system health.',
    v2Surface: 'No V2 page; operator/support API.',
    evidence: [
      'src/__tests__/adminMutation.test.js',
      'src/__tests__/adminMemberDetail.test.js',
    ],
    notes:
      'Retained unchanged. Administration is not a V2 design surface, so the V1 contract remains authoritative.',
  },
  {
    id: 'ai',
    module: 'ai.js',
    mounts: ['/api/ai'],
    routes: 27,
    decision: 'replaced',
    decisionRef: DECISION_REFS.amendments,
    capability:
      'AI assistance: Scout, abuse status and the legacy one-shot critique, formalization, verification, rating and recommendation calls.',
    v2Surface: 'Scout dock and /scout page share scoped turns, threads, proposals and personal notes.',
    evidence: [
      'src/__tests__/aiSecurityAndRateLimit.test.js',
      'src/__tests__/scout-context-route.test.js',
      'src/__tests__/scoutSkills.test.js',
    ],
    notes:
      'The V2 desk calls only /ai/scout and /ai/abuse-status. The six V1 per-task endpoints are superseded by the Scout skill/proposal flow and have no V2 caller.',
    exceptions: [
      {
        method: 'get',
        path: '/abuse-status',
        decision: 'retained',
        note: 'Scout surfaces use this to reflect the current AI rate-limit state.',
      },
      {
        method: 'post',
        path: '/scout',
        decision: 'retained',
        note: 'The single V2 AI entry point; skill selection happens server-side.',
      },
      {
        method: 'post',
        path: '/analyze-problem',
        decision: 'replaced',
        note: 'Superseded by the V2 Scout proposal flow; no client/src/v2 caller.',
        forbiddenInV2: ['/ai/analyze'],
      },
      {
        method: 'post',
        path: '/formalize-problem',
        decision: 'replaced',
        note: 'Superseded by the V2 Scout proposal flow; no client/src/v2 caller.',
        forbiddenInV2: ['/ai/formalize'],
      },
      {
        method: 'post',
        path: '/verify-answer',
        decision: 'replaced',
        note: 'Superseded by deterministic review grading and Scout proposals; no V2 caller.',
        forbiddenInV2: ['/ai/verify'],
      },
      {
        method: 'post',
        path: '/recalibrate-elo',
        decision: 'replaced',
        note: 'Superseded by the deterministic rating replay job; no client/src/v2 caller.',
        forbiddenInV2: ['/ai/recalibrate'],
      },
      {
        method: 'post',
        path: '/recommend-problems',
        decision: 'replaced',
        note: 'Superseded by the V2 Scout proposal flow; no client/src/v2 caller.',
        forbiddenInV2: ['/ai/recommend'],
      },
      {
        method: 'post',
        path: '/chat',
        decision: 'replaced',
        note: 'The V1 palette chat is replaced by the Scout dock; no client/src/v2 caller.',
        forbiddenInV2: ['/ai/chat'],
      },
    ],
  },
  {
    id: 'auth',
    module: 'auth.js',
    mounts: ['/api/auth'],
    routes: 39,
    decision: 'retained',
    decisionRef: DECISION_REFS.deletion,
    capability:
      'Registration, team-code and encrypted join-link onboarding, sign-in, passkeys, OTP, password reset and owner-issued account recovery, sessions, profile and active workspace, and account deletion.',
    v2Surface: '/login, /signup, Settings account section.',
    evidence: [
      'src/__tests__/auth.test.js',
      'src/__tests__/sessionRecovery.test.js',
      'src/__tests__/accountSelfDeletion.test.js',
      'src/__tests__/joinLinks.test.js',
    ],
    notes:
      'Retained. Account deletion changed from immediate erasure to a 14-day tombstone plus restore; encrypted join links resolve a workspace and accept membership without carrying the team code.',
    exceptions: [
      {
        method: 'delete',
        path: '/account',
        decision: 'replaced',
        note:
          'Now starts the recoverable 14-day deletion window and revokes sessions instead of erasing data immediately.',
      },
    ],
  },
  {
    id: 'billing',
    module: 'billing.js',
    mounts: ['/api/billing'],
    routes: 6,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability:
      'Plan entitlements, upgrade checkout, card trial, plan catalog, cancellation and customer portal handoff.',
    v2Surface: 'Settings billing section (Manage billing).',
    evidence: ['src/__tests__/billing.test.js', 'src/__tests__/billingLifecycle.test.js'],
    notes:
      'Retained. Billing authorization and Stripe test-mode evidence are tracked separately under G12.',
  },
  {
    id: 'demo',
    module: 'demo.js',
    mounts: ['/api/demo'],
    routes: 5,
    decision: 'retained',
    decisionRef: DECISION_REFS.workflow,
    capability:
      'Disposable demo session creation and the in-memory demo proxy used by the public demo.',
    v2Surface: '/demo splash, then the demo-mode desk.',
    evidence: [
      'src/__tests__/demo-surfaces.test.js',
      'src/__tests__/demo-journey.test.js',
    ],
    notes:
      'Retained. Demo fixtures remain demo-only; this family is the boundary that keeps them out of real workspaces.',
  },
  {
    id: 'discussions',
    module: 'discussions.js',
    mounts: ['/api/discussions'],
    routes: 44,
    decision: 'retained',
    decisionRef: DECISION_REFS.amendments,
    capability:
      'Team discussion threads, comments and attachments, boards, direct conversations and messages, and the V1-only team-chat stream with presence, votes and reactions.',
    v2Surface: '/discussions with thread list, thread view and DM view.',
    evidence: [
      'src/__tests__/discussionsFeed.test.js',
      'src/__tests__/globalChatDrawerAndPresence.test.js',
      'src/__tests__/teamChat.test.js',
    ],
    notes:
      'Threads, reactions and DMs are retained and used by the V2 page. Votes and the separate V1 team-chat drawer are intentionally retired from the V2 UI; their endpoints remain only for V1 compatibility.',
    exceptions: [
      ...VOTE_RETIRED,
      ...REACTION_RETAINED,
      ...REACTION_RETIRED,
      ...TEAM_CHAT_RETIRED,
      {
        method: 'post',
        path: '/presence',
        decision: 'retired',
        note:
          'Presence belongs to the retired V1 team-chat drawer; the V2 discussions page does not publish presence.',
        forbiddenInV2: ['/discussions/presence'],
      },
    ],
  },
  {
    id: 'events',
    module: 'events.js',
    mounts: ['/api/events'],
    routes: 2,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability:
      'Write-only first-party funnel telemetry and client crash reports used by onboarding and ErrorBoundary.',
    v2Surface: 'No V2 page; client telemetry calls only.',
    evidence: ['src/__tests__/routeInventory.test.js'],
    notes:
      'Retained. There is no dedicated behavior suite for funnel ingestion; the inventory check is the current evidence, and the behavior-test gap is recorded under G17 rather than claimed as covered.',
  },
  {
    id: 'exams',
    module: 'exams.js',
    mounts: ['/api/exams'],
    routes: 37,
    decision: 'retained',
    decisionRef: DECISION_REFS.review,
    capability:
      'Exam assembly, slots and ordering, lifecycle, publication, locking, revisions, shortlists, comments, front-page and the add-problems search.',
    v2Surface: '/exams list and /exams/:id editor.',
    evidence: [
      'src/__tests__/exams.test.js',
      'src/__tests__/exam-redaction-routes.test.js',
      'src/__tests__/exam-source-compile.test.js',
    ],
    notes:
      'Retained. Visibility is replaced by the shared blind-review rule, and exam source/PDF data is author-only.',
    exceptions: [
      {
        method: 'get',
        path: '/:id/problems/search',
        decision: 'replaced',
        note:
          'Results now pass through the shared redaction rule instead of returning raw candidate rows.',
      },
    ],
  },
  {
    id: 'feedback',
    module: 'feedback.js',
    mounts: ['/api/feedback'],
    routes: 18,
    decision: 'replaced',
    decisionRef: DECISION_REFS.review,
    capability:
      'Review queue, review submission, replies, resolution and the review-attempt, grade and appeal flow.',
    v2Surface: '/review queue and review work states.',
    evidence: [
      'src/__tests__/review-attempts.test.js',
      'src/__tests__/feedback-blind-queue.test.js',
      'src/__tests__/review-surfaces.test.js',
    ],
    notes:
      'The V1 feedback form is replaced by a recorded attempt plus a `{items, quality}` submission; replies, resolution and queue reads stay. Existing V1 feedback rows are not rewritten.',
    exceptions: [
      {
        method: 'post',
        path: '/',
        decision: 'replaced',
        note:
          'V2 requires a recorded attempt and accepts the structured `{items, quality}` shape, deriving the stored text and ratings server-side.',
      },
    ],
  },
  {
    id: 'home',
    module: 'home.js',
    mounts: ['/api/home'],
    routes: 1,
    decision: 'retained',
    decisionRef: DECISION_REFS.onboarding,
    capability:
      'Server-computed new-workspace setup checklist for the Home surface, including manager eligibility and the persisted setupHidden preference.',
    v2Surface: '/home setup checklist',
    evidence: ['src/__tests__/homeSetup.test.js'],
    notes:
      'The checklist reads workspace/membership/invite state; it is not a client-only fixture. The hide preference is stored through PATCH /api/user/preferences.',
  },
  {
    id: 'import',
    module: 'import.js',
    mounts: ['/api/import'],
    routes: 3,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'CSV import preview and commit, org-scoped and admin-gated.',
    v2Surface: '/import.',
    evidence: ['src/__tests__/import.test.js', 'src/__tests__/csvImport.test.js'],
    notes: 'Retained.',
  },
  {
    id: 'integrations',
    module: 'integrations.js',
    mounts: ['/api/integrations'],
    routes: 2,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Inbound Discord draft ingestion and signed Discord Go link resolution.',
    v2Surface: 'No V2 page; inbound integration webhook and /discord/go link landing.',
    evidence: [
      'src/__tests__/integrationsAndDelight.test.js',
      'src/__tests__/discord.test.js',
      'src/__tests__/discordGoRoute.test.js',
    ],
    notes: 'Retained as an integration endpoint; no V2 page is required. Discord Go links verify approved workspace membership before opening their target.',
  },
  {
    id: 'organizations',
    module: 'organizations.js',
    mounts: ['/api/organizations'],
    routes: 9,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability:
      'Current workspace, ownership transfer, storage usage, settings, Discord test, theme and problem-id policy.',
    v2Surface: 'Settings workspace section.',
    evidence: ['src/__tests__/org-routes.test.js', 'src/__tests__/org-isolation.test.js'],
    notes: 'Retained.',
  },
  {
    id: 'problem',
    module: 'problem.js',
    mounts: ['/api/problems', '/api/problem'],
    routes: 20,
    decision: 'retained',
    decisionRef: DECISION_REFS.workflow,
    capability:
      'Problem create/list/detail/edit, archive and unarchive, transfer, revisions, presence, manual rating and hall of fame.',
    v2Surface: '/inventory, /mine, /write, /archive, problem detail and Fix.',
    evidence: [
      'src/__tests__/problem-blind-detail.test.js',
      'src/__tests__/api.test.js',
      'src/__tests__/v2Capabilities.test.js',
    ],
    notes:
      'Retained. Detail visibility is replaced by the shared blind-review rule; the list never returns solutions.',
    exceptions: [
      {
        method: 'get',
        path: '/:id',
        decision: 'replaced',
        note:
          'Drops the answer, solution, private author notes and the feedback thread for anyone who has not submitted a review.',
      },
    ],
  },
  {
    id: 'problemComments',
    module: 'problemComments.js',
    mounts: ['/api/problems/:problemId/comments'],
    routes: 6,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Threaded problem comments and likes.',
    v2Surface: 'Problem detail discussion thread.',
    evidence: ['src/__tests__/org-routes.test.js'],
    notes:
      'Retained. The behavior suite is live-DB gated and skips without Postgres; the inventory check still verifies the mount and route set.',
  },
  {
    id: 'proseOwner',
    module: 'proseOwner.js',
    mounts: ['/api/prose-owner'],
    routes: 27,
    decision: 'retained',
    decisionRef: DECISION_REFS.scout,
    capability:
      'Platform-owner desk: workspaces, pause and soft-ban access, managers, messages, member account-recovery links, audit and AI audit, pricing and plans, account purge, deletion windows, owner code and maintenance.',
    v2Surface: 'Owner desk.',
    evidence: [
      'src/__tests__/ownerAudit.test.js',
      'src/__tests__/ownerScoutSwitch.test.js',
      'src/__tests__/workspaceAccessControl.test.js',
    ],
    notes:
      'Retained. The owner workspace Scout switch was removed; Scout is on by default for every member and only the member can turn it off.',
  },
  {
    id: 'publicSupport',
    module: 'publicSupport.js',
    mounts: ['/api/public/support'],
    routes: 1,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Unauthenticated support ticket intake.',
    v2Surface: 'Public error/contact surfaces.',
    evidence: ['src/__tests__/support-flow.test.js'],
    notes: 'Retained.',
  },
  {
    id: 'registry',
    module: 'registry.js',
    mounts: ['/api/registry'],
    routes: 3,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Similarity lookup, index status and index rebuild.',
    v2Surface: 'No V2 page; operator/search API.',
    evidence: ['src/__tests__/registry.test.js', 'src/__tests__/demo-cockpit-registry.test.js'],
    notes: 'Retained as an org-isolated backend capability.',
  },
  {
    id: 'search',
    module: 'search.js',
    mounts: ['/api/search'],
    routes: 1,
    decision: 'retained',
    decisionRef: DECISION_REFS.review,
    capability: 'Global org-scoped content search across problems, exams and topics.',
    v2Surface: '⌘K search dialog.',
    evidence: [
      'src/__tests__/search-redaction-route.test.js',
      'src/__tests__/searchOrgScope.test.js',
    ],
    notes: 'Retained with the shared blind-review redaction applied to rows.',
  },
  {
    id: 'stats',
    module: 'stats.js',
    mounts: ['/api/stats'],
    routes: 4,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Cockpit counts, leaderboard, public profile stats and author dashboard.',
    v2Surface: '/home, /leaderboard, /profile.',
    evidence: ['src/__tests__/cockpit.test.js', 'src/__tests__/leaderboard.test.js'],
    notes: 'Retained.',
  },
  {
    id: 'stripe',
    module: 'stripe.js',
    mounts: ['/'],
    routes: 5,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability:
      'Public and authenticated Stripe checkout, portal, status and the signature-verified webhook.',
    v2Surface: 'Settings billing actions; no V2 checkout page.',
    evidence: ['src/__tests__/stripe.test.js', 'src/__tests__/public-checkout.test.js'],
    notes:
      'Retained at the root mount because the router declares absolute /api paths. Webhook recovery evidence is tracked under G12.',
  },
  {
    id: 'subteams',
    module: 'subteams.js',
    mounts: ['/api/subteams'],
    routes: 7,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Subteam create/edit/delete and membership management.',
    v2Surface: 'No V2 page; admin API.',
    evidence: ['src/__tests__/subteams.test.js'],
    notes: 'Retained as an admin-gated backend capability.',
  },
  {
    id: 'support',
    module: 'support.js',
    mounts: ['/api/support'],
    routes: 5,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Authenticated support tickets, replies, status changes and inbound email.',
    v2Surface: 'Public error/contact surfaces and support replies.',
    evidence: ['src/__tests__/support-flow.test.js'],
    notes: 'Retained.',
  },
  {
    id: 'testsolve',
    module: 'testsolve.js',
    mounts: ['/api/testsolve'],
    routes: 8,
    decision: 'retained',
    decisionRef: DECISION_REFS.workflow,
    capability:
      'Available tests, session start and resume, submission, results, test deletion and abandoned-session deletion.',
    v2Surface: '/exams testsolve invitation, taking and results.',
    evidence: ['src/__tests__/testsolve-submit-transaction.test.js'],
    notes:
      'Retained. Submission is replaced by a server-validated transaction requiring a live invitation, lock and session version.',
    exceptions: [
      {
        method: 'post',
        path: '/session/:sessionId/submit',
        decision: 'replaced',
        note:
          'Requires the same workspace, a current invite, an active locked exam and a matching session version; concurrent submits return 409.',
      },
    ],
  },
  {
    id: 'texCompile',
    module: 'texCompile.js',
    mounts: ['/api'],
    routes: 4,
    decision: 'retained',
    decisionRef: DECISION_REFS.review,
    capability: 'LaTeX-to-PDF compilation, temporary PDF reads and TikZ preview.',
    v2Surface: 'Exam editor compile-to-PDF.',
    evidence: [
      'src/__tests__/texCompile.test.js',
      'src/__tests__/exam-source-compile.test.js',
    ],
    notes:
      'Retained. Compile returns only a temporary URL and never echoes the caller source; PDF reads remain temporary-ID based.',
    exceptions: [
      {
        method: 'post',
        path: '/compile',
        decision: 'replaced',
        note:
          'The response is reduced to a temporary URL with no echoed exam source; server-side exam payloads are not accepted.',
      },
    ],
  },
  {
    id: 'tournamentSettings',
    module: 'tournamentSettings.js',
    mounts: ['/api/tournament'],
    routes: 1,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Workspace tournament settings and public tournament code toggle.',
    v2Surface: 'No V2 page; settings API.',
    evidence: [
      'src/__tests__/tournamentCodes.test.js',
      'src/__tests__/ownerTournamentCode.test.js',
    ],
    notes: 'Retained.',
  },
  {
    id: 'user',
    module: 'user.js',
    mounts: ['/api/user'],
    routes: 20,
    decision: 'retained',
    decisionRef: DECISION_REFS.scout,
    capability:
      'Notifications, profile and photo, private draft files, preferences (including Scout), Scout finding dismissal, Daily Brief regeneration, password/email changes and public user cards.',
    v2Surface: '/inbox, /profile, /drafts, Settings.',
    evidence: [
      'src/__tests__/preferencesAndSubtasks.test.js',
      'src/__tests__/accountSelfDeletion.test.js',
    ],
    notes:
      'Retained. `preferences.scoutEnabled` is the account-level Scout switch resolved into the single `scoutEnabled` flag.',
  },
  {
    id: 'views',
    module: 'views.js',
    mounts: ['/api/views'],
    routes: 4,
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    capability: 'Saved personal/shared filter views over workspace content.',
    v2Surface: 'No V2 page; inventory filter API.',
    evidence: ['src/__tests__/savedViews.test.js'],
    notes: 'Retained as an org-scoped backend capability.',
  },
  {
    id: 'workspace',
    module: 'workspace.js',
    mounts: ['/api/workspace'],
    routes: 21,
    decision: 'retained',
    decisionRef: DECISION_REFS.onboarding,
    capability:
      'Workspace management, role policy, join code and encrypted join links, managers, roster/members, new-workspace token invitations and workspace deletion approval.',
    v2Surface: 'Settings workspace, members and roles; onboarding invite screen.',
    evidence: [
      'src/__tests__/org-routes.test.js',
      'src/__tests__/managementPolicy-drift.test.js',
      'src/__tests__/workspaceInvites.test.js',
      'src/__tests__/joinLinks.test.js',
    ],
    notes:
      'Retained. New-workspace email invitations are single-use, hashed at rest, expire after seven days and are available only during the first 30 days. Join links are encrypted, expire after 30 days and can be revoked by rotating the link version. Owner/last-manager safeguards from the account-deletion decision apply to membership changes.',
  },
];

/**
 * State machines that gate a V2 workflow. `source` + `anchor` prove the store
 * or transition table still exists; `evidence` names the suite that exercises
 * the state behavior. Display-only operational statuses (for example a support
 * ticket's queue label) are not workflow gates and are not listed here.
 */
export const STATE_INVENTORY = [
  {
    id: 'problem-stage',
    store: 'Problem.stage + Problem.archiveStatus',
    source: 'prisma/schema.prisma',
    anchor: 'archiveStatus',
    decision: 'replaced',
    decisionRef: DECISION_REFS.workflow,
    v1States: ['Idea', 'Needs Review', 'Endorsed', 'Resolved', 'Hall of Fame', 'Active', 'Archived'],
    v2States: ['Draft', 'In review', 'Needs a fix', 'Fixed', 'Ready', 'Published', 'Archived'],
    v2Behavior:
      'Stored values are unchanged; V2 renders its own labels and keeps archive separate from stage.',
    evidence: ['src/__tests__/v2Stages.test.js', 'src/__tests__/v2Capabilities.test.js'],
    notes:
      'The V1 six-stage machine is replaced at the presentation layer only; API clients still send stored values.',
  },
  {
    id: 'exam-lifecycle',
    store: 'Exam.lifecycle',
    source: 'src/routes/exams.js',
    anchor: 'LIFECYCLE_TRANSITIONS',
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    v1States: ['Draft', 'Review', 'Published', 'Archived'],
    v2States: ['Draft', 'Review', 'Published', 'Archived'],
    v2Behavior:
      'The same guarded transitions apply: submit for review, approve, reject, unpublish, return to review, archive and unarchive.',
    evidence: ['src/__tests__/exams.test.js'],
    notes:
      'Publishing freezes assigned problems; no direct Draft to Published path exists.',
  },
  {
    id: 'testsolve-session',
    store: 'Exam.isLocked + Exam.testsolveStatus + TestsolveSession.submittedAt',
    source: 'prisma/schema.prisma',
    anchor: 'testsolveStatus',
    decision: 'replaced',
    decisionRef: DECISION_REFS.workflow,
    v1States: ['unlocked', 'locked', 'none', 'active', 'paused', 'unsubmitted', 'submitted'],
    v2States: ['none', 'active', 'paused', 'locked', 'submitted'],
    v2Behavior:
      'Submission requires the same workspace, a current invite, an active locked exam and a matching session version; reaching zero submits once.',
    evidence: ['src/__tests__/testsolve-submit-transaction.test.js'],
    notes:
      'A saved draft stores only the session id and entered work; resume revalidates the server state before returning problem text.',
  },
  {
    id: 'review-attempt',
    store: 'ReviewAttempt.status + ReviewAttempt.appealedAt',
    source: 'prisma/schema.prisma',
    anchor: 'appealedAt',
    decision: 'replaced',
    decisionRef: DECISION_REFS.review,
    v1States: ['no recorded attempt', 'self-graded outcome', 'submitted feedback'],
    v2States: ['graded', 'failed', 'appealed', 'restored'],
    v2Behavior:
      'One attempt per reviewer per problem, recorded before the solution is revealed; a second submission is refused and an appeal is one-shot.',
    evidence: ['src/__tests__/review-attempts.test.js', 'src/__tests__/review-grading.test.js'],
    notes:
      'The V1 self-graded outcome is replaced by the deterministic grade/failed state plus an explicit appeal marker.',
  },
  {
    id: 'feedback-resolution',
    store: 'Feedback.resolutionStatus + Feedback.resolved',
    source: 'src/routes/feedback.js',
    anchor: 'resolutionStatus',
    decision: 'replaced',
    decisionRef: DECISION_REFS.review,
    v1States: ['open', 're_review_requested', 'fixed', 'closed'],
    v2States: ['open', 're_review_requested', 'fixed', 'closed'],
    v2Behavior:
      'The stored resolution values are retained, but a V2 submission now requires a recorded attempt and the structured items/quality shape.',
    evidence: ['src/__tests__/feedbackWork.test.js', 'src/__tests__/review-attempts.test.js'],
    notes:
      'Replies and resolution remain author/manager actions; blind-review visibility still applies.',
  },
  {
    id: 'account-deletion',
    store: 'User.accountDeletionStatus + accountDeletionScheduledFor',
    source: 'prisma/schema.prisma',
    anchor: 'accountDeletionStatus',
    decision: 'replaced',
    decisionRef: DECISION_REFS.deletion,
    v1States: ['active', 'purged'],
    v2States: ['active', 'pending', 'purging', 'purged', 'restored'],
    v2Behavior:
      'Deletion requests enter a 14-day pending window with sessions revoked; restore is account-bound and deadline-bound; purge is explicit and idempotent.',
    evidence: [
      'src/__tests__/accountDeletionLifecycle.test.js',
      'src/__tests__/accountSelfDeletion.test.js',
    ],
    notes:
      'Owner and last-manager accounts are refused at request and purge; incomplete registrations remain pending until verified.',
  },
  {
    id: 'membership-status',
    store: 'OrganizationMembership.status',
    source: 'prisma/schema.prisma',
    anchor: 'OrganizationMembership',
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    v1States: ['pending', 'approved'],
    v2States: ['pending', 'approved'],
    v2Behavior:
      'Only approved memberships reach workspace routes; pending accounts cannot resolve an app session.',
    evidence: ['src/__tests__/org-routes.test.js', 'src/__tests__/adminMemberDetail.test.js'],
    notes:
      'Removing a member deletes the membership row; there is no separate removed state.',
  },
  {
    id: 'workspace-invite',
    store: 'WorkspaceInvite.acceptedAt + revokedAt + expiresAt',
    source: 'prisma/schema.prisma',
    anchor: 'WorkspaceInvite',
    decision: 'replaced',
    decisionRef: DECISION_REFS.onboarding,
    v1States: ['team code join', 'pending approval'],
    v2States: ['pending', 'accepted', 'revoked', 'expired'],
    v2Behavior:
      'A new-workspace invite is a single-use hashed token; acceptance is email-bound, claims the invite in a transaction and approves the membership.',
    evidence: ['src/__tests__/workspaceInvites.test.js'],
  },
  {
    id: 'job-lifecycle',
    store: 'Job.status + Job.attempts',
    source: 'prisma/schema.prisma',
    anchor: 'model Job',
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    v1States: ['queued', 'running', 'done', 'failed'],
    v2States: ['queued', 'running', 'done', 'failed'],
    v2Behavior:
      'Failures re-queue with exponential backoff for up to five attempts, then stay failed; worker health reports queue depth.',
    evidence: ['src/__tests__/jobHandlers.test.js'],
    notes:
      'Scout cleanup additionally rechecks the queued-work setting at execution time before running.',
  },
  {
    id: 'embedding-index',
    store: 'ProblemEmbedding.status',
    source: 'prisma/schema.prisma',
    anchor: 'model ProblemEmbedding',
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    v1States: ['queued', 'indexing', 'indexed', 'failed'],
    v2States: ['queued', 'indexing', 'indexed', 'failed'],
    v2Behavior: 'The same index lifecycle backs registry similarity lookups.',
    evidence: ['src/__tests__/registry.test.js'],
    notes: 'Retained operator capability with no V2 page.',
  },
  {
    id: 'billing-subscription',
    store: 'Organization billing status',
    source: 'src/lib/billing.js',
    anchor: "status: 'frozen'",
    decision: 'retained',
    decisionRef: DECISION_REFS.inventory,
    v1States: ['trialing', 'active', 'frozen', 'expired', 'canceled'],
    v2States: ['trialing', 'active', 'frozen', 'expired', 'canceled'],
    v2Behavior:
      'The same entitlement states gate workspace access and plan expiry messaging.',
    evidence: ['src/__tests__/billingLifecycle.test.js', 'src/__tests__/billing.test.js'],
    notes:
      'Stripe test-mode and webhook recovery evidence is tracked under G12, not claimed here.',
  },
  {
    id: 'scout-switches',
    store: 'User.preferences.scoutEnabled + Organization.settings.scoutQueuedWorkEnabled',
    source: 'src/routes/user.js',
    anchor: 'updatedPrefs.scoutEnabled',
    decision: 'replaced',
    decisionRef: DECISION_REFS.amendments,
    v1States: ['shipped default on', 'account opt-out'],
    v2States: ['account on (default)', 'account off', 'queued work off', 'queued work on'],
    v2Behavior:
      'Scout is on by default for every member; only the member’s own account preference turns it off. Queued cleanup stays a separate default-off setting.',
    evidence: ['src/__tests__/ownerScoutSwitch.test.js', 'src/__tests__/scoutSkills.test.js'],
    notes:
      'The workspace and owner Scout switches were removed. Queued cleanup is off unless scoutQueuedWorkEnabled is true, and the worker rechecks it before running.',
  },
];
