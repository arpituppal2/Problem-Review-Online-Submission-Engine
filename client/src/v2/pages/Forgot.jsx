import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../utils/api.js';
import { getApiErrorMessage } from '../../lib/apiError.js';
import './AuthCard.css';

export default function Forgot() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const joinToken = searchParams.get('join') || '';
  const hasJoinLink = Boolean(joinToken);
  const [teamCode, setTeamCode] = useState(
    () => (hasJoinLink ? '' : searchParams.get('code') || '').toUpperCase()
  );
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Reset password — P.R.O.S.E.';
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!hasJoinLink && !teamCode.trim()) return setError('Team code is required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email.');
    setBusy(true);
    try {
      const response = await api.post('/auth/password-reset/otp/request', {
        email: email.trim(),
        ...(hasJoinLink
          ? { joinToken }
          : { tournamentCode: teamCode.trim().toUpperCase() }),
      });
      if (response.data?.challenge) {
        try {
          sessionStorage.setItem(
            'prose:reset-request',
            JSON.stringify({
              challenge: response.data.challenge,
              email: email.trim(),
              ...(hasJoinLink ? { joinToken } : { tournamentCode: teamCode.trim().toUpperCase() }),
            })
          );
        } catch {}
        navigate('/reset-password', { replace: true });
        return;
      }
      setError(response.data?.message || 'Check your email for reset instructions.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send the reset code.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="v2-auth-setup v2-auth-setup--muted" data-screen="forgot-password">
      <form className="v2-auth-card" onSubmit={submit} noValidate>
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        <h1>Reset password</h1>
        <p className="v2-auth-lede">We’ll email a code to the address on the account.</p>
        {!hasJoinLink ? (
          <>
            <label className="v2-auth-lab" htmlFor="forgot-code">
              Team code
            </label>
            <input
              id="forgot-code"
              className="v2-auth-box mono"
              value={teamCode}
              onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
              autoComplete="organization"
            />
          </>
        ) : null}
        <label className="v2-auth-lab" htmlFor="forgot-email">
          Email
        </label>
        <input
          id="forgot-email"
          className="v2-auth-box"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
        />
        {error ? <div className="v2-auth-err">{error}</div> : null}
        <button type="submit" className="btn blue" disabled={busy}>
          {busy ? 'Sending…' : 'Send code'}
        </button>
        <div className="v2-auth-foot">
          <Link to="/login">Back to sign in</Link>
        </div>
      </form>
    </div>
  );
}
