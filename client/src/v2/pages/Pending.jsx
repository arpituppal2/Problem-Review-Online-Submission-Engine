import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../utils/AuthContext.jsx';
import './AuthCard.css';

export default function Pending() {
  const navigate = useNavigate();
  const { user, logout, loading } = useAuth() || {};
  const membershipStatus = user?.membership?.status || '';
  const access = user?.organization?.access;
  const restricted = access?.status === 'paused' || access?.status === 'banned';
  const needsEmailVerification = user?.emailVerified === false;
  const approved =
    Boolean(user) && !needsEmailVerification && (!membershipStatus || membershipStatus === 'approved');
  const organizationName =
    user?.organization?.name || user?.membership?.organization?.name || 'Your team';

  useEffect(() => {
    document.title = 'Waiting for approval — P.R.O.S.E.';
  }, []);

  if (loading) {
    return (
      <div className="v2-auth-pending">
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        <h1>Checking access…</h1>
      </div>
    );
  }

  const title = restricted
    ? access.status === 'paused'
      ? 'Workspace paused'
      : 'Workspace restricted'
    : needsEmailVerification
      ? 'Verify your email'
      : approved
        ? 'You’re approved'
        : 'Waiting for approval';
  const body = restricted
    ? access.message ||
      'P.R.O.S.E has paused access to this workspace. Contact support to request an unlock.'
    : needsEmailVerification
      ? 'Confirm your email address to open the workspace.'
      : approved
        ? `${organizationName} is ready.`
        : `${organizationName} will let you in soon. We’ll email you.`;

  const signOut = async () => {
    try {
      await logout?.();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  return (
    <main className="v2-auth-pending" data-screen="join-pending">
      <div className="v2-auth-wordmark">P.R.O.S.E.</div>
      <h1>{title}</h1>
      <p>{body}</p>
      {restricted ? (
        <div className="v2-auth-pending-actions">
          <Link to="/contact?topic=access" className="v2-auth-pending-link">
            Request an unlock
          </Link>
          <button type="button" onClick={signOut}>Sign out</button>
        </div>
      ) : approved ? (
        <button type="button" onClick={() => navigate('/home')}>
          Open workspace
        </button>
      ) : (
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      )}
    </main>
  );
}
