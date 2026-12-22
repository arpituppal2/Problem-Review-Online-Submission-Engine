# Approval contract

Status: binding for the revision-bound approval release (Phases 1–3).
Last updated: 2026-11-09.

Approval is a property of an exact problem revision. "The problem is approved" always means
"revision N was approved"; it never means "whatever is currently in the problem row."

## Data

- `Feedback.revisionId` — the revision the reviewer saw. Nullable for legacy rows only.
- `Problem.approvedRevisionId` — the revision that currently carries approval.
- `Problem.approvedFeedbackId` — the endorsement decision that set it.
- Actor, time and rationale live on the `Feedback` row (`userId`, `createdAt`, `feedback`,
  `editedAt`). There is no second approval table.

## Rules

1. **A review binds the revision it saw.** The client sends the `latestRevisionId` it loaded. The
   server rejects an unknown or foreign revision; a null revision is accepted only from a legacy
   client and is stored as null.
2. **Only an endorsement can approve.** Reports (`isEndorsement = false`) never set the pointer.
3. **Only the latest revision can become current.** Endorsing revision 4 while 5 is current records
   a historical endorsement but does not set the pointer. The problem remains unapproved at its
   latest revision.
4. **Two endorsements of the same latest revision:** the most recent endorsement wins the pointer.
   The earlier endorsement remains history.
5. **Editing after approval does not clear history.** The pointer stays on revision 4, so every
   surface can say "v4 approved; v5 is current and unapproved." The existing stage derivation moves
   the problem back to Needs Review on a content edit.
6. **Withdrawal / downgrade falls back.** Removing or changing the endorsement that owns the pointer
   re-derives approval: another endorsement of the latest revision becomes current; if none exists,
   the pointer becomes null. Approval never silently transfers to a different revision.
7. **Rationale may be amended.** The pointer and revision stay fixed; `Feedback.editedAt` marks the
   amendment and the prior wording is preserved in `previousComment`. An exam's content integrity
   depends on the revision, never on the wording of its rationale.
8. **Legacy approval is explicitly untracked.** `approvedRevisionId = null` does not mean "not
   approved"; it means "approved before revision tracking." Exam pinning treats it as a warning and
   requires recorded override or a fresh endorsement of the pinned revision.

## API projection

`GET /problems/:id` returns:

```json
"approval": {
  "revisionId": "...", "version": 4, "isCurrent": false,
  "actor": { "id": "...", "name": "..." },
  "decidedAt": "...", "decision": "endorsed",
  "rationale": "...", "amendedAt": null,
  "legacy": false
}
```

`latestRevisionId` and `latestVersion` are returned alongside it. `isCurrent` is
`approvedRevisionId === latestRevisionId`.

## Exam pinning

- Pinning a revision with `approvedRevisionId === pinnedRevisionId` is allowed.
- Pinning a legacy-approved problem (`approvedRevisionId = null` and stage Endorsed/Hall of Fame)
  requires either a fresh endorsement of the pinned revision or `allowUnapproved: true` with a
  non-empty `overrideReason`. The override writes an `ExamPinException`.
- A pinned revision whose approval was later superseded is still the content used by the paper; the
  manifest reports the approval state at pin time and the current approval separately.
- Readiness evaluates the pinned content, not the latest problem row.
