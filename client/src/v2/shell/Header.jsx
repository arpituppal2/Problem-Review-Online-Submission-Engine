import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import PageDemoModal from '../components/PageDemoModal.jsx';

/**
 * Page header with breadcrumbs, actions, and interactive (?) page demo guide.
 */
export default function Header({
  title,
  crumbs,
  actions,
  right,
  className = '',
  showDemoButton = true,
  demoGuideKey,
}) {
  const [demoOpen, setDemoOpen] = useState(false);

  return (
    <>
      <header className={`v2-hdr${className ? ` ${className}` : ''}`}>
        {/* Page titles have always been crumb text, which leaves the document
            with no h1 landmark. The title prop supplies a screen-reader heading
            without adding a second visible title beside the crumb. */}
        {title ? <h1 className="v2-sr-only">{title}</h1> : null}
        <div className="v2-crumb">
          {crumbs}
          {showDemoButton ? (
            <button
              type="button"
              className="v2-hdr-demo-btn"
              onClick={() => setDemoOpen(true)}
              aria-label="Interactive guide & tips"
              aria-haspopup="dialog"
              aria-expanded={demoOpen}
              title="Interactive guide & tips (?)"
            >
              <HelpCircle size={14} strokeWidth={2} />
            </button>
          ) : null}
        </div>
        {actions ? <div className="v2-hdr__actions">{actions}</div> : null}
        {right ? <div className="r">{right}</div> : null}
      </header>
      <PageDemoModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        customGuideKey={demoGuideKey}
      />
    </>
  );
}
