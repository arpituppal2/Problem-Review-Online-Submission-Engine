import { useState } from 'react';
import api from '../../utils/api.js';
import { Button } from '@/components/ui/shadcn/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { scoutError } from './useScoutChat.js';

export default function ScoutReport({ turnId, onClose, onReported }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/ai/scout/reports', { turnId, ...(reason ? { reason } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      onReported(turnId);
    } catch (err) {
      if (err?.response?.data?.error?.code === 'SCOUT_REPORT_DUPLICATE') onReported(turnId);
      else setError(scoutError(err, 'Could not send report.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="gap-4 p-5">
        <DialogHeader className="gap-1.5 pr-9">
          <DialogTitle className="text-[15px]">Report this reply</DialogTitle>
          <DialogDescription>Share this turn with the workspace owner.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <label className="grid gap-1.5 text-[13px] font-medium text-foreground">Reason (optional)
            <select className="h-9 w-full rounded-lg border border-border bg-background px-3 text-[13px] font-normal text-foreground outline-none focus-visible:border-accent" value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">Choose a reason</option><option value="incorrect">Incorrect or unsafe advice</option>
              <option value="unsafe">Broke the rules</option><option value="off-topic">Off topic</option><option value="other">Other</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-[13px] font-medium text-foreground">What went wrong? (optional)
            <Textarea className="min-h-[104px] rounded-lg border border-border bg-background p-3 text-[13px] font-normal" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
          </label>
          {error ? <p role="alert" className="text-xs text-bad">{error}</p> : null}
          <DialogFooter className="gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" size="sm" data-scout="report-submit" disabled={busy}>Send report</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
