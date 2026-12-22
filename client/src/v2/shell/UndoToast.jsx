import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import './undo-toast.css';

/*
  One-click undo for AI-applied mutations.

  SCOUT's dispatcher attaches an inverse to every applied action. The drawer
  broadcasts it here, so a reviewer who accepts a formalisation has a short,
  visible window to take it back without hunting through revisions.
*/
const DEFAULT_MS = 9000;

export default function UndoToast() {
  const [entry, setEntry] = useState(null);

  useEffect(() => {
    const onApplied = (event) => {
      const detail = event?.detail || {};
      if (typeof detail.undo !== 'function') return;
      setEntry({
        message: detail.message || 'SCOUT applied a change.',
        undo: detail.undo,
        at: Date.now(),
      });
    };
    window.addEventListener('scout:applied', onApplied);
    return () => window.removeEventListener('scout:applied', onApplied);
  }, []);

  useEffect(() => {
    if (!entry) return undefined;
    const timer = setTimeout(() => setEntry(null), DEFAULT_MS);
    return () => clearTimeout(timer);
  }, [entry]);

  if (!entry) return null;

  return (
    <div className="v2-undo-toast" role="status" aria-live="polite">
      <span>{entry.message}</span>
      <button
        type="button"
        onClick={() => {
          try {
            entry.undo();
          } finally {
            setEntry(null);
          }
        }}
      >
        <Undo2 size={12} strokeWidth={1.8} /> Undo
      </button>
      <button type="button" className="v2-undo-toast__close" aria-label="Dismiss" onClick={() => setEntry(null)}>
        ×
      </button>
    </div>
  );
}
