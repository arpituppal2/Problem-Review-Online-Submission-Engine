import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../utils/api.js';
import { getApiErrorMessage } from '../../lib/apiError.js';
import './AuthCard.css';

const readRequest = () => {
  try {
    return JSON.parse(sessionStorage.getItem('prose:reset-request') || 'null');
  } catch {
    return null;
  }
};

const clearRequest = () => {
  try {
    sessionStorage.removeItem('prose:reset-request');
  } catch {}
};

export default function Reset() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const isOwnerRecovery = searchParams.get('recovery') === 'owner';
  const challengeParam = searchParams.get('challenge') || '';
  const codeParam = searchParams.get('code') || '';
  const saved = readRequest();
  const [challenge] = useState(challengeParam || saved?.challenge || '');
  const [email, setEmail] = useState(saved?.email || '');
  const [teamCode, setTeamCode] = useState(saved?.tournamentCode || '');
  const [code, setCode] = useState(codeParam);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetSessionToken, setResetSessionToken] = useState('');
  const [initials, setInitials] = useState('');
  const [confirmTeamCode, setConfirmTeamCode] = useState('');
  const [recoveryInfo, setRecoveryInfo] = useState(null);
  const [recoveryCodeSent, setRecoveryCodeSent] = useState(false);
  const [recoverySessionToken, setRecoverySessionToken] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(Boolean(token));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Choose a new password — P.R.O.S.E.';
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    setLoading(true);
    const validation = isOwnerRecovery
      ? api.post('/auth/account-recovery/inspect', { token })
      : api.get('/auth/password-reset/consume', { params: { token } });
    validation
      .then((response) => {
        if (cancelled) return;
        if (isOwnerRecovery) setRecoveryInfo(response.data || null);
        else setResetSessionToken(response.data?.resetSessionToken || '');
      })
      .catch((err) => {
        if (!cancelled) setError(getApiErrorMessage(err, 'This reset link is invalid or expired.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, isOwnerRecovery]);

  const submitCode = async (event) => {
    event.preventDefault();
    setError('');
    if (!challenge) return setError('This reset code has expired. Request a new one.');
    if (code.trim().length !== 6) return setError('Enter the 6-digit code from your email.');
    if (newPassword.length < 8) return setError('New password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('Passwords do not match.');
    setBusy(true);
    try {
      const response = await api.post('/auth/password-reset/otp/verify', {
        challenge,
        code: code.trim(),
        newPassword,
        confirmPassword,
      });
      clearRequest();
      setSuccess(response.data?.message || 'Password reset successfully.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset the password.'));
    } finally {
      setBusy(false);
    }
  };

  const submitLink = async (event) => {
    event.preventDefault();
    setError('');
    if (!resetSessionToken) return setError('This reset link is invalid or expired.');
    if (!teamCode.trim() || !email.trim() || !initials.trim()) {
      return setError('Confirm your team code, email, and initials.');
    }
    if (newPassword.length < 8) return setError('New password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('Passwords do not match.');
    setBusy(true);
    try {
      const response = await api.post('/auth/password-reset/complete', {
        resetSessionToken,
        email: email.trim(),
        initials: initials.trim().toUpperCase(),
        tournamentCode: teamCode.trim().toUpperCase(),
        newPassword,
        confirmPassword,
      });
      setSuccess(response.data?.message || 'Password reset complete.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset the password.'));
    } finally {
      setBusy(false);
    }
  };

  const requestRecoveryCode = async () => {
    setError('');
    setRecoveryNotice('');
    if (!token || !recoveryInfo?.valid) return setError('This recovery link is invalid or expired.');
    setBusy(true);
    try {
      const response = await api.post('/auth/account-recovery/request-code', { token });
      setRecoveryCodeSent(true);
      setRecoveryNotice(response.data?.message || 'A code was sent to the registered email address.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send a recovery code.'));
    } finally {
      setBusy(false);
    }
  };

  const submitRecoveryCode = async (event) => {
    event.preventDefault();
    setError('');
    if (code.trim().length !== 6) return setError('Enter the 6-digit code from your registered email.');
    setBusy(true);
    try {
      const response = await api.post('/auth/account-recovery/verify-code', {
        token,
        code: code.trim(),
      });
      setRecoverySessionToken(response.data?.recoverySessionToken || '');
      setRecoveryNotice(response.data?.message || 'Email verified. Set your new password and team code.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not verify the recovery code.'));
    } finally {
      setBusy(false);
    }
  };

  const completeOwnerRecovery = async (event) => {
    event.preventDefault();
    setError('');
    if (!recoverySessionToken) return setError('Verify your email before continuing.');
    if (newPassword.length < 8) return setError('New password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('Passwords do not match.');
    if (!teamCode.trim() || teamCode.trim().toUpperCase() !== confirmTeamCode.trim().toUpperCase()) {
      return setError('Team codes do not match.');
    }
    setBusy(true);
    try {
      const response = await api.post('/auth/account-recovery/complete', {
        recoverySessionToken,
        newPassword,
        confirmPassword,
        teamCode: teamCode.trim().toUpperCase(),
        confirmTeamCode: confirmTeamCode.trim().toUpperCase(),
      });
      window.dispatchEvent(new Event('prose:session-invalid'));
      setSuccess(response.data?.message || 'Your password and shared team code have been updated.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not complete account recovery.'));
    } finally {
      setBusy(false);
    }
  };

  if (success) {
    return (
      <div className="v2-auth-setup v2-auth-setup--muted" data-screen="reset-password">
        <div className="v2-auth-card v2-auth-done">
          <div className="v2-auth-wordmark">P.R.O.S.E.</div>
          <h1>Password updated</h1>
          <p className="v2-auth-lede">{success}</p>
          <button type="button" className="btn blue" onClick={() => navigate('/login', { replace: true })}>
            Sign in
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="v2-auth-setup v2-auth-setup--muted" data-screen="reset-password">
        <div className="v2-auth-card">
          <div className="v2-auth-wordmark">P.R.O.S.E.</div>
          <h1>Validating reset link…</h1>
        </div>
      </div>
    );
  }

  return (
    <div className="v2-auth-setup v2-auth-setup--muted" data-screen="reset-password">
      <form
        className="v2-auth-card"
        onSubmit={
          isOwnerRecovery
            ? recoverySessionToken
              ? completeOwnerRecovery
              : submitRecoveryCode
            : resetSessionToken
              ? submitLink
              : submitCode
        }
        noValidate
      >
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        <h1>{isOwnerRecovery ? 'Recover your account' : 'Choose a new password'}</h1>
        <p className="v2-auth-lede">
          {isOwnerRecovery
            ? 'Verify your registered email, then choose a new password and team code.'
            : resetSessionToken
              ? 'Confirm the account, then choose a new password.'
              : codeParam ? 'Your reset code is filled in. Choose a new password.' : 'Enter the code from your email.'}
        </p>

        {isOwnerRecovery ? (
          recoveryInfo?.valid ? (
            <>
              <p className="v2-auth-lede">
                {recoveryInfo.workspaceName} · code sent to {recoveryInfo.emailHint}
              </p>
              {recoveryNotice ? <div className="v2-auth-foot">{recoveryNotice}</div> : null}
              {!recoverySessionToken ? (
                recoveryCodeSent ? (
                  <>
                    <label className="v2-auth-lab" htmlFor="recovery-code">
                      6-digit email code
                    </label>
                    <input
                      id="recovery-code"
                      className="v2-auth-box v2-auth-code"
                      inputMode="numeric"
                      maxLength={6}
                      value={code}
                      onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                      autoComplete="one-time-code"
                    />
                    <button type="submit" className="btn blue" disabled={busy}>
                      {busy ? 'Verifying…' : 'Verify email'}
                    </button>
                    <button type="button" className="v2-auth-link" onClick={requestRecoveryCode} disabled={busy}>
                      Request another code
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn blue" onClick={requestRecoveryCode} disabled={busy}>
                    {busy ? 'Sending…' : 'Send verification code'}
                  </button>
                )
              ) : (
                <>
                  <p className="v2-auth-lede">
                    Changing this code affects everyone in the workspace. The owner will not see your new credentials.
                  </p>
                  <label className="v2-auth-lab" htmlFor="recovery-team">
                    New team code
                  </label>
                  <input
                    id="recovery-team"
                    className="v2-auth-box mono"
                    value={teamCode}
                    onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
                    autoComplete="off"
                  />
                  <label className="v2-auth-lab" htmlFor="recovery-team-confirm">
                    Confirm team code
                  </label>
                  <input
                    id="recovery-team-confirm"
                    className="v2-auth-box mono"
                    value={confirmTeamCode}
                    onChange={(event) => setConfirmTeamCode(event.target.value.toUpperCase())}
                    autoComplete="off"
                  />
                  <label className="v2-auth-lab" htmlFor="reset-password">
                    New password
                  </label>
                  <input
                    id="reset-password"
                    className="v2-auth-box"
                    type="password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    autoComplete="new-password"
                  />
                  <label className="v2-auth-lab" htmlFor="reset-confirm">
                    Confirm password
                  </label>
                  <input
                    id="reset-confirm"
                    className="v2-auth-box"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                  />
                  <button type="submit" className="btn blue" disabled={busy}>
                    {busy ? 'Updating…' : 'Update password and team code'}
                  </button>
                </>
              )}
            </>
          ) : null
        ) : (
          <>
            {resetSessionToken ? (
              <>
                <label className="v2-auth-lab" htmlFor="reset-team">
                  Team code
                </label>
                <input
                  id="reset-team"
                  className="v2-auth-box mono"
                  value={teamCode}
                  onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
                />
                <label className="v2-auth-lab" htmlFor="reset-email">
                  Email
                </label>
                <input
                  id="reset-email"
                  className="v2-auth-box"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <label className="v2-auth-lab" htmlFor="reset-initials">
                  Initials
                </label>
                <input
                  id="reset-initials"
                  className="v2-auth-box"
                  value={initials}
                  onChange={(event) => setInitials(event.target.value.toUpperCase().slice(0, 4))}
                />
              </>
            ) : (
              <>
                <label className="v2-auth-lab" htmlFor="reset-code">
                  Code
                </label>
                <input
                  id="reset-code"
                  className="v2-auth-box v2-auth-code"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoComplete="one-time-code"
                />
              </>
            )}
            <label className="v2-auth-lab" htmlFor="reset-password">
              New password
            </label>
            <input
              id="reset-password"
              className="v2-auth-box"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
            />
            <label className="v2-auth-lab" htmlFor="reset-confirm">
              Confirm
            </label>
            <input
              id="reset-confirm"
              className="v2-auth-box"
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
            />
            <button type="submit" className="btn blue" disabled={busy}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </>
        )}

        {error ? <div className="v2-auth-err" role="alert">{error}</div> : null}
        {challenge || resetSessionToken || isOwnerRecovery ? (
          <div className="v2-auth-foot">
            <Link to="/login">Back to sign in</Link>
          </div>
        ) : null}
      </form>
    </div>
  );
}
