import { latestUnansweredEditProposalFromMessages, openEditProposalFromMessages } from './scoutContext.js';
import { decisionForSupersedingEdit } from './scoutPageCapability.js';

const proposalContext = (proposal) => ({
  fields: proposal.fields,
  before: proposal.before || {},
  ...(proposal.rationale ? { rationale: proposal.rationale } : {}),
  ...(proposal.target ? { target: proposal.target } : {}),
});

const revisionContext = (proposal, reason) => ({
  requestedChanges: reason || 'Please revise the proposed edit.',
  previousFields: proposal.fields,
  ...(Object.keys(proposal.before || {}).length ? { previousBefore: proposal.before } : {}),
  ...(proposal.rationale ? { rationale: proposal.rationale } : {}),
});

/**
 * Keep a Draft edit proposal readable to Scout after the member sends a new
 * message instead of answering the card.
 *
 * The old card is marked `unanswered` (not rejected or accepted) so it stays in
 * the chat and in context. Its proposed fields, original values and rationale
 * travel as `unansweredEditProposal`; an explicit change or negative follow-up
 * also supplies the hidden `editRevision` so Scout can suggest a revised edit.
 */
export async function prepareEditProposalContext({
  db = null,
  messages = [],
  message = '',
  context = {},
  suppliedRevision = false,
} = {}) {
  const base = context && typeof context === 'object' && !Array.isArray(context) ? { ...context } : {};
  const reason = String(message || '').trim().slice(0, 500);
  const open = openEditProposalFromMessages(messages);
  if (open) {
    if (typeof db?.scoutMessage?.findFirst === 'function' && typeof db.scoutMessage.update === 'function') {
      const row = await db.scoutMessage.findFirst({
        where: { id: open.messageId },
        select: { id: true, actions: true },
      });
      if (row) {
        const actions = row.actions && typeof row.actions === 'object' && !Array.isArray(row.actions)
          ? row.actions
          : {};
        if (!actions[open.proposalId]) {
          const nextActions = {
            ...actions,
            [open.proposalId]: {
              decision: 'unanswered',
              at: new Date().toISOString(),
              implicit: true,
            },
          };
          if (typeof db.scoutMessage.updateMany === 'function') {
            // Optimistic guard: only mark the proposal if its stored actions
            // still match the snapshot we read. A concurrent Accept/Reject wins.
            await db.scoutMessage.updateMany({
              where: { id: open.messageId, actions: { equals: actions } },
              data: { actions: nextActions },
            });
          } else {
            await db.scoutMessage.update({
              where: { id: open.messageId },
              data: { actions: nextActions },
            });
          }
        }
      }
    }
    const nextContext = { ...base, unansweredEditProposal: proposalContext(open) };
    if (decisionForSupersedingEdit(message) === 'request_changes') {
      nextContext.editRevision = revisionContext(open, reason);
    } else {
      delete nextContext.editRevision;
    }
    return { proposal: open, marked: true, context: nextContext };
  }

  const previous = latestUnansweredEditProposalFromMessages(messages);
  if (!previous) return null;
  const nextContext = { ...base, unansweredEditProposal: proposalContext(previous) };
  if (!suppliedRevision) {
    delete nextContext.editRevision;
    if (decisionForSupersedingEdit(message) === 'request_changes') {
      nextContext.editRevision = revisionContext(previous, reason);
    }
  }
  return { proposal: previous, marked: false, context: nextContext };
}

export default { prepareEditProposalContext };
