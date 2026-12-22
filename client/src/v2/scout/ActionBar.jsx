import { useState } from 'react';
import { ArrowUpRight, Check, MessageSquarePlus, X } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import { Textarea } from '@/components/ui/shadcn/textarea';

const DECISION_BUTTONS = {
  memory: 'Remember',
  instructions: 'Use instructions',
  'inventory-filter': 'Apply filter',
  'saved-view': 'Apply filter',
  'source-patch': 'Copy patch',
  tikz: 'Copy figure',
  draft: 'Open in Write',
  'draft-problem': 'Open in Write',
  'problem-edit': 'Approve',
};

export default function ActionBar({ messageId, proposal = null, decisions = {}, action = null, onDecide, onNavigate, busy = false }) {
  const [revising, setRevising] = useState(false);
  const [note, setNote] = useState('');
  const proposalId = proposal ? `${messageId}:0` : null;
  const decisionRecord = proposalId ? decisions[proposalId] : null;
  const decision = decisionRecord?.decision || null;
  const decided = Boolean(decision);
  const isEdit = proposal?.type === 'problem-edit';
  const questionCard = proposal?.type === 'questions';
  const unansweredEdit = Boolean(isEdit && (decision === 'unanswered' || decisionRecord?.implicit === true));
  const navigation = action?.type === 'navigate' && typeof action.path === 'string'
    && action.path.startsWith('/') && !action.path.startsWith('//') && !action.path.includes('\\')
    && ![...action.path].some((ch) => ch.charCodeAt(0) < 32) ? action : null;
  if ((!proposal || unansweredEdit || questionCard) && !navigation) return null;
  const requestChanges = (event) => {
    event.preventDefault();
    const reason = note.trim();
    if (!reason) return;
    onDecide?.({ proposalId, decision: 'request_changes', proposal, reason });
    setRevising(false);
    setNote('');
  };
  return (
    <div className="flex flex-col gap-1.5" data-slot="action-bar">
      <div className="flex flex-wrap items-center gap-1.5">
      {proposal && !unansweredEdit && !questionCard ? (
        <>
          <Button size="sm" className="scout-goto" onClick={() => onDecide?.({ proposalId, decision: 'accept', proposal })} disabled={decided || busy}>
            <Check size={14} aria-hidden />{decision === 'accept' ? (isEdit ? 'Applied' : 'Done') : (DECISION_BUTTONS[proposal.type] || 'Accept')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDecide?.({ proposalId, decision: 'reject', proposal })} disabled={decided || busy}>
            <X size={14} aria-hidden />{decision === 'reject' ? (isEdit ? 'Rejected' : 'Dismissed') : (isEdit ? 'Reject' : 'Dismiss')}
          </Button>
          <Button size="sm" variant="ghost" aria-expanded={revising} onClick={() => setRevising((open) => !open)} disabled={decided || busy}>
            <MessageSquarePlus size={14} aria-hidden />{decision === 'request_changes' ? 'Changes requested' : (isEdit ? 'Ask for Changes' : 'Ask for changes')}
          </Button>
        </>
      ) : null}
      {navigation ? (
        <Button size="sm" variant="secondary" className="scout-goto" onClick={() => onNavigate?.(navigation)}>
          <ArrowUpRight size={14} aria-hidden />{navigation.label || 'Open'}
        </Button>
      ) : null}
      </div>
      {proposal && !unansweredEdit && !questionCard && revising && !decided ? (
        <form className="flex flex-col gap-1.5" onSubmit={requestChanges}>
          <Textarea aria-label="What should Scout change?" value={note} maxLength={500}
            placeholder="Tell Scout what to revise in this proposal…"
            className="min-h-[64px] rounded-md border border-border p-2 text-xs"
            onChange={(event) => setNote(event.target.value)} />
          <div className="flex items-center gap-1.5">
            <Button type="submit" size="sm" disabled={busy || !note.trim()}>Send request</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setRevising(false); setNote(''); }}>Cancel</Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
