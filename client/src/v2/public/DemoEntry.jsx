import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDemo } from '../../utils/DemoContext.jsx';
import './demo-entry.css';

/*
  /demo starts a session instead of describing one.

  The header's Demo link is an action, not a page: a visitor who clicks it wants
  the workspace now. This route swaps a Quiet screen for the desk — no
  marketing chrome, no second landing page to read first.
*/
export default function DemoEntry() {
  const navigate = useNavigate();
  const { enterDemo } = useDemo() || {};
  const [failed, setFailed] = useState(false);
  const startedRef = useRef(false);

  const start = () => {
    setFailed(false);
    if (!enterDemo) {
      navigate('/login', { replace: true });
      return;
    }
    enterDemo()
      .then(() => navigate('/home', { replace: true }))
      .catch(() => setFailed(true));
  };

  useEffect(() => {
    // StrictMode double-invokes effects in development: start one session only.
    if (startedRef.current) return;
    startedRef.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="demo-entry" role="status" aria-live="polite">
      {failed ? (
        <div className="demo-entry__panel">
          <h1>Demo unavailable</h1>
          <p>
            The sample workspace could not start just now. Try again, or sign in to your own desk.
          </p>
          <div className="demo-entry__actions">
            <button type="button" className="demo-entry__primary" onClick={start}>
              Try again
            </button>
            <Link to="/login" className="demo-entry__link">
              Sign in
            </Link>
          </div>
        </div>
      ) : (
        <p className="demo-entry__loading">Starting the demo…</p>
      )}
    </div>
  );
}
