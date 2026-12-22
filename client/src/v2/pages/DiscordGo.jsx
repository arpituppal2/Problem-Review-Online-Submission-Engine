import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import { getApiErrorCode, getApiErrorMessage } from '../../lib/apiError.js';
import { safeAuthNext } from '../authNext.js';
import './AuthCard.css';

/*
  Landing page for Discord "Go" buttons. The signed token names the workspace;
  the API rejects an account from another workspace with ORGANIZATION_MISMATCH
  before any problem or discussion page opens.
*/
export default function DiscordGo() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { user, loading, logout } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const returnPath = `${location.pathname}${location.search}`;
  const loginPath = `/login?next=${encodeURIComponent(returnPath)}`;
  const [state, setState] = useState({ phase: loading ? 'checking' : 'idle' });
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    document.title = 'Open Discord link — P.R.O.S.E.';
  }, []);

  useEffect(() => {
    if (loading) return undefined;
    if (!token) {
      setState({ phase: 'invalid' });
      return undefined;
    }
    if (!user || isDemo) {
      setState({ phase: 'redirect' });
      return undefined;
    }

    let cancelled = false;
    setState({ phase: 'checking' });
    api
      .get('/integrations/discord/go', { params: { token }, cache: false })
      .then(({ data }) => {
        if (cancelled) return;
        const path = safeAuthNext(data?.path);
        if (!path) {
          setState({
            phase: 'error',
            code: 'INVALID_DESTINATION',
            message: 'This Discord link points to an invalid page.',
          });
          return;
        }
        setState({ phase: 'ok' });
        navigate(path, { replace: true });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status === 401) {
          setState({ phase: 'redirect' });
          return;
        }
        setState({
          phase: 'error',
          code: getApiErrorCode(err, ''),
          message: getApiErrorMessage(err, 'Could not open this Discord link.'),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [token, user, loading, isDemo, navigate]);

  if (state.phase === 'redirect') {
    return <Navigate to={loginPath} replace />;
  }

  const signOutAndRetry = async () => {
    setSigningOut(true);
    try {
      await logout?.();
    } finally {
      navigate(loginPath, { replace: true });
    }
  };

  const mismatch = state.code === 'ORGANIZATION_MISMATCH';

  return (
    <div className="v2-auth-setup v2-auth-setup--login">
      <div className="v2-auth-card v2-auth-card--login">
        <Link to="/" className="v2-auth-mark-link" aria-label="P.R.O.S.E. homepage">
          <img src="/prose-mark.svg" alt="P.R.O.S.E." className="v2-auth-mark" />
        </Link>

        {state.phase === 'checking' || state.phase === 'idle' ? (
          <>
            <h1>Checking this link…</h1>
            <p className="v2-auth-lede">
              Confirming your organization before opening PROSE.
            </p>
          </>
        ) : null}

        {state.phase === 'invalid' ? (
          <>
            <h1>This link is not valid</h1>
            <p className="v2-auth-lede">
              This Discord link is incomplete or has expired. Use a newer PROSE reminder.
            </p>
            <Link className="btn blue" to="/">
              Go home
            </Link>
          </>
        ) : null}

        {state.phase === 'error' ? (
          <>
            <h1>{mismatch ? 'Organization does not match' : 'Could not open this link'}</h1>
            <div className="v2-auth-err" role="alert">
              {state.message}
            </div>
            {mismatch ? (
              <>
                <p className="v2-auth-lede">
                  Sign out and sign in with the team code for that organization.
                </p>
                <button
                  type="button"
                  className="btn blue"
                  onClick={signOutAndRetry}
                  disabled={signingOut}
                >
                  {signingOut ? 'Signing out…' : 'Sign out'}
                </button>
              </>
            ) : null}
            <Link className="btn secondary" to="/">
              Go home
            </Link>
          </>
        ) : null}

        {state.phase === 'ok' ? (
          <>
            <h1>Opening PROSE…</h1>
            <p className="v2-auth-lede">Taking you to the linked page.</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
