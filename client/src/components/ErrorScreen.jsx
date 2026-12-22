import React, { useEffect } from 'react';
import '../v2/pages/ErrorPage.css';

/**
 * One error surface for route errors and the outside-router boundary.
 *
 * Keep this component free of router hooks: ErrorBoundary renders it when the
 * router itself may be unavailable. `home` lets the route pass a Link while the
 * boundary passes a plain anchor, without duplicating the content contract.
 */
export default function ErrorScreen({
  code = '',
  label = null,
  title,
  help,
  retryAfter = null,
  onRetry = null,
  home = null,
}) {
  const displayCode = label ?? code;

  useEffect(() => {
    document.title = `${code || 'Error'} — P.R.O.S.E.`;
  }, [code]);

  return (
    <div className={`v2-err${code ? ` v2-err--${code}` : ''}`} role="main">
      {displayCode ? <div className="k">{displayCode}</div> : null}
      <h1>{title}</h1>
      <p>
        {help === 'retry' ? (
          <>
            Try again in <span className="num">{retryAfter}</span> s
          </>
        ) : (
          help
        )}
      </p>
      {home}
      {onRetry ? (
        <button type="button" className="ghost" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}
