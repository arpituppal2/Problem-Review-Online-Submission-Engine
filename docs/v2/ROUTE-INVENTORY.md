# PROSE V2 — V1 capability inventory

**Inventory version:** `v2-2026-12-21`
**Authority:** `docs/v2/DECISIONS.md` → *2026-11-02 — V1 capability inventory for V2*
**Machine check:** `server/src/__tests__/routeInventory.test.js`
**Scope:** every router mounted by `server/src/index.js` and every route declaration in `server/src/routes/*.js`.

## What this inventory is

As of this version, the server mounts **29 routers** declaring **344 route declarations**, and the desk depends on **12 tracked state machines**. Each route family and each state machine below is classified once:

| Decision | Meaning |
| --- | --- |
| `retained` | V2 keeps the capability and its current contract. |
| `replaced` | V2 keeps the capability, but a named V2 contract supersedes the V1 action. The endpoint may still exist and be called with the new contract. |
| `retired` | V2 intentionally ships no control for the capability. An endpoint may remain temporarily for V1 compatibility, but `client/src/v2` must not call it. |

Family-level decisions are summaries. Where a family is mixed, the **action-level exceptions** below are authoritative. The test fails if a mount, route count, count total, decision reference, evidence path, or exception is stale, and if `client/src/v2` calls a retired or replaced-and-forbidden action.

## Families

| ID | Decision | Module | Mounts | Routes | V2 surface |
| --- | --- | --- | --- | ---: | --- |
| `admin` | retained | `admin.js` | `/api/admin` | 14 | No V2 page; operator/support API |
| `ai` | replaced | `ai.js` | `/api/ai` | 27 | Scout dock and `/scout` share scoped turns, threads, proposals, and notes |
| `auth` | retained | `auth.js` | `/api/auth` | 39 | `/login`, `/signup`, Settings account |
| `billing` | retained | `billing.js` | `/api/billing` | 6 | Settings billing |
| `demo` | retained | `demo.js` | `/api/demo` | 5 | `/demo` and demo-mode desk |
| `discussions` | retained | `discussions.js` | `/api/discussions` | 44 | `/discussions` threads and DMs |
| `events` | retained | `events.js` | `/api/events` | 2 | No V2 page; client telemetry |
| `exams` | retained | `exams.js` | `/api/exams` | 37 | `/exams`, `/exams/:id` |
| `feedback` | replaced | `feedback.js` | `/api/feedback` | 18 | `/review` queue and work states |
| `home` | retained | `home.js` | `/api/home` | 1 | `/home` setup checklist |
| `import` | retained | `import.js` | `/api/import` | 3 | `/import` |
| `integrations` | retained | `integrations.js` | `/api/integrations` | 2 | No V2 page; inbound webhook and `/discord/go` landing |
| `organizations` | retained | `organizations.js` | `/api/organizations` | 9 | Settings workspace |
| `problem` | retained | `problem.js` | `/api/problems`, `/api/problem` | 20 | `/inventory`, `/mine`, `/write`, `/archive`, Fix |
| `problemComments` | retained | `problemComments.js` | `/api/problems/:problemId/comments` | 6 | Problem detail thread |
| `proseOwner` | retained | `proseOwner.js` | `/api/prose-owner` | 27 | Owner desk |
| `publicSupport` | retained | `publicSupport.js` | `/api/public/support` | 1 | Public support intake |
| `registry` | retained | `registry.js` | `/api/registry` | 3 | No V2 page; operator/search API |
| `search` | retained | `search.js` | `/api/search` | 1 | ⌘K search dialog |
| `stats` | retained | `stats.js` | `/api/stats` | 4 | `/home`, `/leaderboard`, `/profile` |
| `stripe` | retained | `stripe.js` | `/` (absolute paths) | 5 | Settings billing actions |
| `subteams` | retained | `subteams.js` | `/api/subteams` | 7 | No V2 page; admin API |
| `support` | retained | `support.js` | `/api/support` | 5 | Support replies |
| `testsolve` | retained | `testsolve.js` | `/api/testsolve` | 8 | Testsolve invite, take and results |
| `texCompile` | retained | `texCompile.js` | `/api` | 4 | Exam editor compile to PDF |
| `tournamentSettings` | retained | `tournamentSettings.js` | `/api/tournament` | 1 | No V2 page; settings API |
| `user` | retained | `user.js` | `/api/user` | 20 | `/inbox`, `/profile`, `/scratchpad`, Settings |
| `views` | retained | `views.js` | `/api/views` | 4 | No V2 page; inventory filter API |
| `workspace` | retained | `workspace.js` | `/api/workspace` | 21 | Settings workspace, members, roles; onboarding invite screen |

## State machines

State rows classify the stored workflow states that gate a V2 surface. `Source` is the schema model or transition table that still owns the values; the machine check verifies that source and its anchor exist.

| ID | Decision | Store | V1 states | V2 states |
| --- | --- | --- | --- | --- |
| `problem-stage` | replaced | `Problem.stage`, `Problem.archiveStatus` | Idea, Needs Review, Endorsed, Resolved, Hall of Fame, Active, Archived | Draft, In review, Needs a fix, Fixed, Ready, Published, Archived |
| `exam-lifecycle` | retained | `Exam.lifecycle` | Draft, Review, Published, Archived | Draft, Review, Published, Archived |
| `testsolve-session` | replaced | `Exam.isLocked`, `Exam.testsolveStatus`, `TestsolveSession.submittedAt` | unlocked, locked, none, active, paused, unsubmitted, submitted | none, active, paused, locked, submitted |
| `review-attempt` | replaced | `ReviewAttempt.status`, `ReviewAttempt.appealedAt` | no recorded attempt, self-graded outcome, submitted feedback | graded, failed, appealed, restored |
| `feedback-resolution` | replaced | `Feedback.resolutionStatus`, `Feedback.resolved` | open, re_review_requested, fixed, closed | open, re_review_requested, fixed, closed |
| `account-deletion` | replaced | `User.accountDeletionStatus`, `accountDeletionScheduledFor` | active, purged | active, pending, purging, purged, restored |
| `membership-status` | retained | `OrganizationMembership.status` | pending, approved | pending, approved |
| `workspace-invite` | replaced | `WorkspaceInvite.acceptedAt`, `revokedAt`, `expiresAt` | team code join, pending approval | pending, accepted, revoked, expired |
| `job-lifecycle` | retained | `Job.status`, `Job.attempts` | queued, running, done, failed | queued, running, done, failed |
| `embedding-index` | retained | `ProblemEmbedding.status` | queued, indexing, indexed, failed | queued, indexing, indexed, failed |
| `billing-subscription` | retained | Organization billing status | trialing, active, frozen, expired, canceled | trialing, active, frozen, expired, canceled |
| `scout-switches` | replaced | `User.preferences.scoutEnabled`, `Organization.settings.scoutQueuedWorkEnabled` | shipped default on, account opt-out | account on (default), account off, queued work off, queued work on |

State notes:

- **Problem stage is a presentation replacement.** The API still stores and accepts `Idea`, `Needs Review`, `Endorsed`, `Resolved` and `Hall of Fame`; V2 renders Draft / In review / Ready / Fixed / Published and treats `archiveStatus` separately. `server/src/lib/v2/stages.js` mirrors the client mapping.
- **Exam lifecycle is retained.** `Draft → Review → Published → Archived` keeps its guarded transitions; publishing freezes assigned problems, and there is no direct Draft → Published path.
- **Test-solve state is replaced at submission.** A session can be unsubmitted or submitted, the exam locked or unlocked, and testsolve `none` / `active` / `paused`; V2 submission requires a live invite, an active locked exam and a matching session version.
- **Review attempt is a new V2 state machine.** The V1 self-graded outcome is replaced by `graded` / `failed`, a one-shot `appealed` marker, and reload restoration; a second attempt is refused.
- **Feedback resolution values are retained** (`open`, `re_review_requested`, `fixed`, `closed`) while the submission contract around them is replaced.
- **Account deletion is replaced.** `active → pending → purging → purged` adds a 14-day recoverable window and a recorded `restored` outcome; owner and last-manager accounts are refused.
- **Workspace invitations replace the bare team-code join.** A manager can create a single-use, seven-day token during the workspace's first 30 days; only its SHA-256 hash is stored. Acceptance is bound to the invited email, claims the token in a transaction and approves the membership. The team code remains available for ordinary joins, while encrypted join links identify a workspace without ever carrying that code.
- **Retained operational state:** membership approval, the background job lifecycle, embedding indexing and billing entitlement keep their V1 values.
- **Scout keeps the default-on, account-opt-out pair.** Scout is on for every member by default; only the member's own account preference turns it off. The former workspace switch, platform-owner switch and role capability were removed. Queued cleanup stays a separate default-off workspace setting.

## Action-level exceptions

### AI: six V1 actions replaced by Scout

`POST /api/ai/analyze-problem`, `/formalize-problem`, `/verify-answer`, `/recalibrate-elo`, `/recommend-problems` and `/chat` are replaced by the single Scout entry point (`POST /api/ai/scout`). They remain server-side for V1 compatibility, but `client/src/v2` must not call them. `GET /api/ai/abuse-status` and `POST /api/ai/scout` are retained.

### Discussions: votes and V1 team chat retired; reactions retained

The V2 `/discussions` page reads threads, comments and DM conversations, posts comments/messages, and keeps reactions on thread posts and replies. It has no vote, presence or team-chat drawer. These actions are retired from V2:

- `POST /posts/:id/vote`, `POST /comments/:id/vote`
- `POST /team-chat/:id/reactions`, `POST /team-chat/comments/:id/reactions`
- `GET /team-chat/stream`, `GET /team-chat`, `POST /team-chat`, `POST /team-chat/:id/comments`
- `PATCH /team-chat/:id`, `PATCH /team-chat/comments/:id`
- `DELETE /team-chat/:id`, `DELETE /team-chat/comments/:id`
- `POST /team-chat/:id/archive`, `POST /team-chat/:id/unarchive`
- `POST /presence`

`POST /posts/:id/reactions` and `POST /comments/:id/reactions` are **retained**: the V2 thread view renders a reaction control and the community suite exercises it.

DM conversations and messages are **retained**: the V2 page calls `/discussions/conversations` and `/discussions/conversations/:id/messages`.

### Account deletion replaced

`DELETE /api/auth/account` no longer erases immediately. It starts a 14-day pending window, disables sign-in and returns an account-bound restore token; `POST /api/auth/account/restore` is the retained recovery action. See *2026-11-02 — Recoverable account deletion (14 days)*.

### Owner-issued account recovery

An owner can issue a one-hour, single-use link with `POST /api/prose-owner/workspaces/:id/account-recovery-link` for an active, approved workspace member. The member verifies their registered email through `POST /api/auth/account-recovery/inspect`, `/request-code` and `/verify-code`, then `/complete` replaces their password and the workspace's shared team code.

### Review submission and visibility replaced

- `POST /api/feedback` now requires a recorded attempt and the `{items, quality}` shape; the V1 free-form submission is replaced.
- `GET /api/problems/:id` and `GET /api/exams/:id/problems/search` pass through the shared blind-review rule; the pre-V2 unredacted shapes are replaced.
- `POST /api/testsolve/session/:sessionId/submit` requires a live invitation, an active locked exam and a matching session version.
- `POST /api/texCompile/compile` returns only a temporary URL and never echoes the caller's source.

## Retained without a V2 page

`admin`, `integrations`, `registry`, `subteams`, `tournamentSettings` and `views` are retained backend/operator or integration capabilities. Having no V2 page is a **surface decision**, not a retirement: their contracts stay authoritative and remain org-scoped and permission-gated.

## Evidence and limits

Each family names its current suite(s) in `server/src/lib/routeInventory.js`. Behavior evidence is live-DB dependent for several families (`problemComments`, `support`, `billing`); those files skip when Postgres is unreachable. The inventory check itself proves the mount, route count and classification independent of a database.

Known evidence gaps, recorded rather than hidden:

- `events` funnel/crash ingestion has no dedicated behavior suite; only the inventory check covers it. This gap is tracked under G17, not claimed as behavior coverage.
- Live request/query behavior and browser/device evidence are outside this inventory and remain unverified.

## Maintenance rule

When a route is added or removed:

1. Update the family's `routes` count (or add a family) in `server/src/lib/routeInventory.js`.
2. Add a decision and, if mixed, an action-level exception with a decision reference.
3. Update this table so the `| \`id\` | decision |` row matches.
4. Update the total in this document.
5. Run `cd server && DATABASE_URL='' DIRECT_URL='' RLS_DATABASE_URL='' ALLOW_NO_DB=1 npx vitest run src/__tests__/routeInventory.test.js`.

The test fails on any mismatch, so a route cannot silently escape classification.
