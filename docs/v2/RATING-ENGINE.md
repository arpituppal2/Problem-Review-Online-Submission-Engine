# Rating engine — Phase A map

Scope: `server/src/lib/eloEngine.js`, every production caller, the persisted fields they may move, the grading input that feeds an update, and the author/combined-rating derivation.

Status: WP-03 (Phase A step 1) plus the v3 shared-ladder correction. **Problems, solvers and authors all live on the same 800–2800 scale.** The correction policy remains D-07 (PENDING), so no replay/compensation policy is chosen here; the owner reset is the explicit full replay.

Machine check: `server/src/__tests__/ratingContract.test.js` compares this document, `server/src/lib/ratingCallerMap.js`, the real imports, the engine's exported surface, and the live Postgres columns. It fails if a caller, function, field or export drifts.

## Engine surface

| Export | Contract |
|---|---|
| `ELO_TIERS` | Display bands: Grandmaster ≥2400, Master 2200–2399, Candidate Master 1900–2199, Expert 1600–1899, Specialist 1400–1599, Apprentice <1400. |
| `getEloTier(rating)` | Returns the band; non-finite input defaults to 1500 (Specialist). Client display mirrors the bands in `client/src/v2/domain/rating.js`. |
| `difficultyToTargetElo(difficulty, seed = '')` | Anchors `1→800`, `2→950`, `3→1100`, `4→1250`, `5→1450`, `6→1650`, `7→1900`, `8→2150`, `9→2400`, `10→2660`; an optional seed adds a deterministic hash offset of −20…+20. Values below 1 or non-finite return 1600. |
| `calculateInitialProblemElo({ difficulty, latex, authorElo, authorSolveCount })` | See initial formula below. Author Elo is a ±30 point nudge, never a 12%-per-point multiplier. `authorSolveCount` is accepted but **currently unused**. |
| `calculateExpectedProbability(solverElo, problemElo)` | `E = 1 / (1 + 10^((R_problem − R_solver) / 400))`. Missing/non-finite values default to 1500. |
| `calculatePerformanceScore({ verdict, isCorrect })` | `correct → 1.0`, `partial → 0.5`, `wrong → 0.0`; falls back to the boolean `isCorrect`. Hints and time never multiply the score. |
| `getSolverKFactor(solveCount)` | `32` while `< 10` graded solves, then `16`. Negative counts behave as provisional. |
| `getProblemKFactor(attempts)` | `24 / sqrt(max(0, attempts) + 1)`. |
| `calculateEloUpdate({ ... })` | See update formula below. |
| `calculateAuthorElo({ endorsementsCount, reviewCount, averageCreativity, averageQuality, calibratedElo })` | `clamp(1500 + (calibrated − 1500)·(0.2 + 0.7·confidence) + qualitySignal·confidence, 800, 2800)`, where `confidence = evidence / (evidence + 12)`, `evidence = endorsements + reviews`, and `qualitySignal = 18·(creativity − 5) + 10·(quality − 5)`. No evidence returns 1500. Endorsements are evidence weight, not a per-item bonus. |
| `authorEloFromProblems(problems)` | Sums endorsements and non-endorsement reviews, averages creativity/polish over rated problems, and averages calibrated Elo over graded problems before calling `calculateAuthorElo`. Volume only raises confidence in that mean; it cannot add rating by itself. |

## Initial problem rating

```
base      = difficultyToTargetElo(difficulty)          # 800 … 2660
complex    = min(60, latexSymbolHits * 5)
           + 12 if latex.length > 250
           + 16 if latex.length > 500
           + 10 if latex contains where/such that/satisfying/prove that
author    = clamp((authorElo - 1500) * 0.02, -30, +30)
variance  = (hash(latex) % 41) - 20
eloRating = clamp(round(base + complex + author + variance), 800, 2800)
```

`latexSymbolHits` counts 33 advanced operators/commands (`\sum`, `\int`, `\binom`, `\alpha`, `\triangle`, …). Difficulty is clamped to 1–10. The hash makes creation deterministic for the same source; it is not a security primitive. Difficulty 1 starts at 800, so easy items can genuinely sit below 1000. The author term is capped at ±30 to stop the old feedback loop where an author's rating raised every new problem's prior, which then raised the author's rating again.

## Update formula

```
E        = 1 / (1 + 10^((R_problem - R_solver) / 400))
A        = 1.0 | 0.5 | 0.0            (correct | partial | wrong)
deltaS   = K_solver  * (A - E)
deltaP   = K_problem * (E - A)
```

Then:

- **Suspicious evidence:** a `correct` verdict on a problem ≥1900, with `0 < timeSpent < 45` and `hintsUsed = 0`, multiplies both deltas by `0.4`.
- **Per-attempt caps:** solver `±32` while provisional (`solveCount < 10`), otherwise `±24`; problem `±16` regardless of rating gap.
- **Rounding and cap:** each delta is rounded with `Math.round`, then clamped to the per-attempt cap (the cap applies to the rounded value).
- **Bounds:** both new ratings are clamped to the shared `[800, 2800]` ladder. When a bound binds, the applied movement is smaller than the reported `delta` — this is a documented boundary adjustment, not an error.
- **Confidence:** `min(0.99, round((1 - 1/sqrt(attempts + 1)) * 100) / 100)` using the post-attempt count.
- **Hints/time:** only the suspicion rule consults time; hints are not a hidden multiplier. The verdict carries the hint effect.

The engine does not persist anything. It returns `expectedScore`, `actualScore`, `verdict`, `deltaSolver`, `deltaProblem`, `newSolverElo`, `newProblemElo`, `newConfidence`, `nextProblemAttempts`, `suspicious`.

## Grading input

`eloRegrade.gradeReview()` decides whether a stored review is evidence at all:

1. `ratings.scout.verdict (correct | partial | wrong)` when present.
2. Otherwise `normalized answer equality against the answer key`: `trim → lowercase → strip spaces, `$`, LaTeX backslashes → strip braces`.
3. Otherwise `ungraded (no rating movement)`: endorsements/creativity still count, but no rating moves. Multipart problems are ungraded unless a Scout verdict exists.

The live review route (`POST /api/feedback`) stores the verdict inside `Feedback.ratings` and enqueues `elo-recompute`. It deliberately does **not** update `Problem.eloRating` or `User.solverElo` inline: “ELO updates are paused in V1”. The job (`server/src/lib/jobs.js`) later runs `regradeAll` and writes the results.

## AI calibration

The model is primary but anchored: `eloRating = clamp(0.7 · modelEstimate + 0.3 · deterministicPrior, 800, 2800)`. `moveTowardElo` keeps that estimate as a target: the stored rating moves 20% of the gap and at most 10 points per run, so repeated reviews converge without a single review replacing a long-earned rating. The deterministic prior comes from the initial formula above, and the prompt explicitly reserves 2800 for IMO 3–6, allows easy items below 1000, and says author Elo is not evidence of problem difficulty. A model that labels every hard item 2800 therefore lands near the prior instead of at the ceiling.

## Caller map

| Caller | Functions | Role | Persisted fields |
|---|---|---|---|
| `src/routes/problem.js` | `calculateInitialProblemElo` | First rating on problem create. | `Problem.eloRating` |
| `src/lib/eloAppeal.js` | `calculateInitialProblemElo` | Deterministic fallback for an Elo appeal proposal; only an approved proposal writes the rating. | `Problem.eloRating` |
| `src/lib/eloCalibration.js` | `moveTowardElo` | Moves the stored rating one bounded step toward the estimate instead of replacing it. | `Problem.eloRating`, `Problem.eloConfidence`, `Problem.eloAttempts` |
| `src/lib/continuousEloWorker.js` | `moveTowardElo` | Legacy recalibration batch applies the same bounded step. | `Problem.eloRating` |
| `src/routes/demo.js` | `calculateInitialProblemElo` | Legacy demo route entry point; demo rows never enter a real workspace. | `Problem.eloRating` |
| `src/routes/feedback.js` | `calculateEloUpdate` | Calibrates solver and problem ratings when review feedback is formally filed. | `User.solverElo`, `Problem.eloRating` |
| `src/lib/backfillEloEngine.js` | `calculateInitialProblemElo`, `calculateEloUpdate`, `calculateAuthorElo`, `difficultyToTargetElo`, `getEloTier` | Two-pass legacy calibration (AI-shaped problem pass, then person pass). | `Problem.eloRating`, `Problem.eloConfidence`, `Problem.eloAttempts`, `User.solverElo`, `User.authorElo`, `User.combinedElo`, `User.eloHistory` |
| `src/lib/eloRegrade.js` | `calculateInitialProblemElo`, `calculateEloUpdate`, `authorEloFromProblems` | Deterministic replay from creation/review events. | `Problem.eloRating`, `Problem.eloConfidence`, `Problem.eloAttempts`, `Problem.endorsements`, `Problem.solveCount`, `Problem.ratingAverages`, `User.solverElo`, `User.authorElo`, `User.eloHistory` |
| `src/lib/eloReset.js` | `authorEloFromProblems` | Owner full reset: replay from stored evidence, then rate every author from their problems. | `Problem.eloRating`, `Problem.eloConfidence`, `Problem.eloAttempts`, `Problem.endorsements`, `Problem.solveCount`, `Problem.ratingAverages`, `User.solverElo`, `User.authorElo`, `User.eloHistory` |

`server/src/lib/jobs.js` does not import the engine directly; it imports `regradeAll` and persists its result. `server/src/lib/continuousEloWorker.js` imports `calibrateProblemWithAi` / `calibratePersonWithAi` from `src/lib/backfillEloEngine.js`. CLI entry points are `server/src/scripts/regradeElo.js` (dry run by default, `--apply` writes) and `server/src/scripts/backfillElo.js` (`--dry-run`, `--demo`, `--org=`). `server/scripts/backfillElo.js` is a separate legacy wrapper.

## Persistence

| Table | Fields | Written by |
|---|---|---|
| `Problem` | `eloRating`, `eloConfidence`, `eloAttempts`, `endorsements`, `solveCount`, `ratingAverages` | Problem creation, `elo-recompute` job, regrade CLI, backfill. |
| `User` | `solverElo`, `authorElo`, `eloHistory` | Full-workspace `elo-recompute` and regrade/backfill. The job skips users who belong to more than one workspace, so a workspace slice cannot clobber a global rating. |
| `Feedback` | `ratings` | Review submission stores creativity/difficulty/quality plus `ratings.scout.verdict`; this is the replay input. |
| `EloAppeal` | `direction`, `reason`, `status`, `baseElo`, `proposedElo`, `confidence`, `explanation`, `decision fields` | An appeal stores the requested direction and 100+ character reason, the generated proposal (including the model's confidence), and the approve/reject decision. The `Problem.eloRating` and `Problem.eloConfidence` writes happen only on approval. |

`combinedElo` is not a column. It is derived as `Math.round((solverElo + authorElo) / 2)` in `backfillEloEngine.js` and in the stats API projections, and snapshotted inside `eloHistory`.

## Replay ordering and determinism

`regradeAll({ problems, feedbacks, users })` sorts problem creations before reviews at the same timestamp (`kind 0` before `kind 1`), then by timestamp and row id. It starts every user at 1500, replays graded feedback in that order, updates author ratings after each creation, and returns:

- `problems`: rating, confidence, attempts, endorsement/solve counters, rating averages.
- `users`: solver/author ratings and the **last 50** history entries.
- `counts`: graded, ungraded, and verdict totals.

Endorsements increment `Problem.endorsements`; non-endorsements increment `solveCount`. Creativity/difficulty/quality averages use the rounded mean of stored numeric ratings. Re-running the same rows produces the same result; `eloRegrade.test.js` asserts input-order independence.

## Known gaps and undecided policy

- **D-07 is PENDING.** This document describes current behaviour; it does not choose historical recomputation versus compensating events.
- There is no persisted algorithm/config version, no append-only rating ledger, no independent oracle, and no 10,000-seeded-history run yet. Those remain Phase A/B work.
- `authorSolveCount` is accepted by `calculateInitialProblemElo` but unused.
- The live review route pauses Elo updates; rating movement therefore comes from the job/backfill/regrade paths, not synchronously from the reviewer’s request.
- `backfillEloEngine` grades historical feedback with `isEndorsement || resolved` (a boolean), while `eloRegrade` prefers the stored Scout verdict or answer key. The two paths are documented as distinct; reconciling them is part of the Phase A characterization work, not this step.
- The v3 author formula no longer applies a target-vs-calibrated penalty. A problem that is harder than the author's prior is evidence about the problem, not a reason to lower the author's reputation; the mean calibrated problem rating already carries that signal.
- Existing stored ratings are not rewritten automatically. The owner **Ratings → reset** action (or `npm --prefix server run elo:regrade -- --apply`) replays the stored evidence through the v3 engine. Until then, stale out-of-range values are clamped to 2800 for display. D-07 still governs whether a full historical replay is the chosen correction policy.

## Verification

```bash
cd server && npx vitest run src/__tests__/ratingContract.test.js
node --env-file=server/.env docs/v2/mission/tools/rating-replay-check.mjs
```

The contract test checks the live database columns through Prisma. The replay tool rebuilds a deterministic fixture and a real-row slice, verifies repeatability and the 800/2800 boundary adjustment, and writes `docs/v2/mission/EVIDENCE/9374b41c/rating-replay.json`.
