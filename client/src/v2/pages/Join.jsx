import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { getApiErrorCode, getApiErrorMessage } from '../../lib/apiError.js';
import { defaultHomePath } from '../memberOnboarding.js';
import {
  readSavedTeamCode,
  saveTeamCode,
  hasRememberedTeamCode,
} from '../../utils/teamCodeStorage.js';
import './AuthCard.css';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

const emptyRegistration = {
  firstName: '',
  lastName: '',
  email: '',
  initials: '',
  password: '',
  confirmPassword: '',
};

export default function Join() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    user,
    switchOrg,
    checkAuth,
    register,
    verifyRegistration,
    resendRegistration,
  } = useAuth() || {};
  const inviteToken = searchParams.get('invite') || '';
  const joinToken = searchParams.get('join') || '';

  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');

  const [joinState, setJoinState] = useState({
    loading: Boolean(joinToken),
    name: '',
    error: '',
  });
  const [acceptBusy, setAcceptBusy] = useState(false);
  const [acceptError, setAcceptError] = useState('');
  const autoAccept = useRef(false);
  const [mode, setMode] = useState(searchParams.get('mode') === 'register' ? 'register' : 'choose');
  const [registration, setRegistration] = useState(emptyRegistration);
  const [agree, setAgree] = useState(false);
  const [regError, setRegError] = useState('');
  const [regBusy, setRegBusy] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [otp, setOtp] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [resendNotice, setResendNotice] = useState('');

  const [teamCode, setTeamCode] = useState(
    () => (searchParams.get('code') || readSavedTeamCode() || '').toUpperCase()
  );
  const [rememberTeamCode, setRememberTeamCode] = useState(
    () => hasRememberedTeamCode() || Boolean(readSavedTeamCode())
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = inviteToken || joinToken ? 'Join workspace — P.R.O.S.E.' : 'Join — P.R.O.S.E.';
  }, [inviteToken, joinToken]);

  useEffect(() => {
    if (!joinToken) return undefined;
    let cancelled = false;
    api.get(`/auth/join-link/${encodeURIComponent(joinToken)}`)
      .then(({ data }) => {
        if (cancelled) return;
        setJoinState({
          loading: false,
          name: data?.organization?.name || '',
          error: '',
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setJoinState({
          loading: false,
          name: '',
          error: getApiErrorMessage(err, 'This join link is invalid or has expired.'),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [joinToken]);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setInterval(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn]);

  const acceptJoin = async () => {
    if (!joinToken || acceptBusy) return;
    setAcceptBusy(true);
    setAcceptError('');
    try {
      const { data } = await api.post('/auth/join-link/accept', { token: joinToken });
      if (data?.ok !== true || !data?.organizationId) throw new Error('Join link not acknowledged');
      if (data.status === 'approved') {
        let organization = null;
        try {
          const switched = await switchOrg?.(data.organizationId);
          organization = switched?.user?.organization || null;
        } catch {
          // The server already set the active workspace. A stale client refresh
          // must not turn a successful join into a retry prompt.
          await checkAuth?.(true).catch(() => {});
        }
        navigate(organization ? defaultHomePath(organization) : '/home', { replace: true });
        return;
      }
      await checkAuth?.(true).catch(() => {});
      navigate('/pending', { replace: true });
    } catch (err) {
      const code = getApiErrorCode(err, '');
      const messages = {
        JOIN_LINK_INVALID: 'This join link is invalid or has expired. Ask a director for a new one.',
        JOIN_EMAIL_NOT_ALLOWED:
          'That email address is not approved for this workspace. Sign in with your school email.',
        ACCOUNT_DISABLED: 'Your account is disabled for this workspace.',
      };
      setAcceptError(messages[code] || 'Could not join this workspace. Check the link and try again.');
    } finally {
      setAcceptBusy(false);
    }
  };

  useEffect(() => {
    if (!joinToken || !user || joinState.loading || joinState.error || autoAccept.current) return;
    autoAccept.current = true;
    acceptJoin();
  }, [joinToken, user, joinState.loading, joinState.error]);

  const acceptInvite = async () => {
    if (!inviteToken || inviteBusy) return;
    setInviteBusy(true);
    setInviteError('');
    try {
      const { data } = await api.post('/workspace/invites/accept', { token: inviteToken });
      if (data?.ok !== true || !data?.organizationId) throw new Error('Invitation not acknowledged');
      let switched = null;
      try {
        switched = await switchOrg?.(data.organizationId);
      } catch {
        // The server already accepted the invite and set the active workspace.
        // A failed client refresh must not make the consumed token look retryable.
      }
      navigate(defaultHomePath(switched?.user?.organization), { replace: true });
    } catch (err) {
      const code = err?.response?.data?.error?.code;
      const messages = {
        INVITE_EXPIRED: 'This invitation has expired. Ask a director for a new link.',
        INVITE_ALREADY_USED: 'This invitation was already used. Sign in to the workspace instead.',
        INVITE_REVOKED: 'This invitation was revoked. Ask a director for a new link.',
        INVITE_EMAIL_MISMATCH: 'Sign in with the email address that was invited.',
        ALREADY_A_MEMBER: 'You are already a member of this workspace.',
      };
      setInviteError(messages[code] || 'Could not accept this invitation. Check the link and try again.');
    } finally {
      setInviteBusy(false);
    }
  };

  const updateRegistration = (event) => {
    const { name, value } = event.target;
    setRegistration((prev) => ({ ...prev, [name]: value }));
  };

  const createAccount = async (event) => {
    event.preventDefault();
    setRegError('');
    const firstName = registration.firstName.trim();
    const lastName = registration.lastName.trim();
    const email = registration.email.trim();
    if (!firstName || !lastName) return setRegError('Enter your first and last name.');
    if (!EMAIL_PATTERN.test(email)) return setRegError('Enter a valid email address.');
    if (registration.password.length < 8) return setRegError('Password must be at least 8 characters.');
    if (registration.password !== registration.confirmPassword) {
      return setRegError('Passwords do not match.');
    }
    if (!agree) return setRegError('Agree to the Terms of Use and Privacy Policy to continue.');

    setRegBusy(true);
    try {
      const result = await register({
        firstName,
        lastName,
        email,
        initials:
          registration.initials.trim().toUpperCase() ||
          `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase(),
        password: registration.password,
        confirmPassword: registration.confirmPassword,
        joinToken,
      });
      if (result?.challenge) {
        setChallenge(result.challenge);
        setResendIn(60);
        return;
      }
      await checkAuth?.(true).catch(() => {});
      navigate('/pending', { replace: true });
    } catch (err) {
      if (getApiErrorCode(err, '') === 'ACCOUNT_ALREADY_MEMBER') {
        setRegError('You already have an account in this workspace. Sign in instead.');
      } else {
        setRegError(getApiErrorMessage(err, 'Could not create your account.'));
      }
    } finally {
      setRegBusy(false);
    }
  };

  const verifyEmail = async (event) => {
    event.preventDefault();
    setRegError('');
    if (otp.trim().length !== 6) return setRegError('Enter the 6-digit code from your email.');
    setOtpBusy(true);
    try {
      await verifyRegistration({ challenge, code: otp.trim() });
      await checkAuth?.(true).catch(() => {});
      navigate('/pending', { replace: true });
    } catch (err) {
      setRegError(getApiErrorMessage(err, 'That verification code was not accepted.'));
    } finally {
      setOtpBusy(false);
    }
  };

  const resendVerification = async () => {
    if (!challenge || resendIn > 0 || otpBusy) return;
    setRegError('');
    try {
      await resendRegistration(challenge);
      setResendNotice('A new code has been emailed to you.');
      setResendIn(60);
    } catch (err) {
      setRegError(getApiErrorMessage(err, 'Could not resend the code.'));
    }
  };

  if (inviteToken) {
    return (
      <div className="v2-auth-setup" data-screen="join-invite">
        <div className="v2-auth-card">
          <div className="v2-auth-wordmark">P.R.O.S.E.</div>
          <h1>Workspace invitation</h1>
          <p className="v2-auth-lede">This link adds your account to the workspace that invited you.</p>
          {!user ? (
            <p>
              <Link to={`/login?invite=${encodeURIComponent(inviteToken)}`}>Sign in to accept this invitation</Link>
            </p>
          ) : (
            <button type="button" className="btn blue" onClick={acceptInvite} disabled={inviteBusy}>
              {inviteBusy ? 'Accepting…' : 'Accept invitation'}
            </button>
          )}
          {inviteError ? <div className="v2-auth-err" role="alert">{inviteError}</div> : null}
          <div className="v2-auth-foot"><Link to="/home">Back to Home</Link></div>
        </div>
      </div>
    );
  }

  if (joinToken) {
    if (joinState.loading) {
      return (
        <div className="v2-auth-setup" data-screen="join-link">
          <div className="v2-auth-card">
            <div className="v2-auth-wordmark">P.R.O.S.E.</div>
            <h1>Opening workspace…</h1>
          </div>
        </div>
      );
    }

    if (joinState.error) {
      return (
        <div className="v2-auth-setup" data-screen="join-link">
          <div className="v2-auth-card">
            <div className="v2-auth-wordmark">P.R.O.S.E.</div>
            <h1>Join link unavailable</h1>
            <p className="v2-auth-lede">{joinState.error}</p>
            <Link to="/join" className="btn secondary">Enter a team code instead</Link>
            <div className="v2-auth-foot"><Link to="/login">Back to sign in</Link></div>
          </div>
        </div>
      );
    }

    if (user) {
      return (
        <div className="v2-auth-setup" data-screen="join-link">
          <div className="v2-auth-card">
            <div className="v2-auth-wordmark">P.R.O.S.E.</div>
            <h1>Joining {joinState.name || 'workspace'}…</h1>
            {acceptBusy ? <p className="v2-auth-lede">Setting up your access.</p> : null}
            {acceptError ? <div className="v2-auth-err" role="alert">{acceptError}</div> : null}
            {acceptError ? (
              <div className="v2-auth-foot">
                <Link to={`/login?join=${encodeURIComponent(joinToken)}`}>Back to sign in</Link>
              </div>
            ) : null}
          </div>
        </div>
      );
    }

    if (challenge) {
      return (
        <div className="v2-auth-setup" data-screen="join-link">
          <form className="v2-auth-card" onSubmit={verifyEmail}>
            <div className="v2-auth-wordmark">P.R.O.S.E.</div>
            <h1>Check your email</h1>
            <p className="v2-auth-lede">
              Enter the 6-digit code sent to {registration.email || 'your inbox'}.
            </p>
            <label className="v2-auth-lab" htmlFor="join-otp">Verification code</label>
            <input
              id="join-otp"
              className="v2-auth-box v2-auth-code"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
              autoComplete="one-time-code"
            />
            {resendNotice ? <div className="v2-auth-success">{resendNotice}</div> : null}
            {regError ? <div className="v2-auth-err" role="alert">{regError}</div> : null}
            <button type="submit" className="btn blue" disabled={otpBusy}>
              {otpBusy ? 'Verifying…' : 'Verify and continue'}
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={resendVerification}
              disabled={otpBusy || resendIn > 0}
            >
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
          </form>
        </div>
      );
    }

    if (mode === 'register') {
      return (
        <div className="v2-auth-setup" data-screen="join-link">
          <form className="v2-auth-card" onSubmit={createAccount}>
            <div className="v2-auth-wordmark">P.R.O.S.E.</div>
            <h1>Join {joinState.name || 'workspace'}</h1>
            <div className="v2-auth-inline-row">
              <label className="v2-auth-lab" htmlFor="join-first">
                First name
                <input
                  id="join-first"
                  name="firstName"
                  className="v2-auth-box"
                  value={registration.firstName}
                  onChange={updateRegistration}
                  autoComplete="given-name"
                />
              </label>
              <label className="v2-auth-lab" htmlFor="join-last">
                Last name
                <input
                  id="join-last"
                  name="lastName"
                  className="v2-auth-box"
                  value={registration.lastName}
                  onChange={updateRegistration}
                  autoComplete="family-name"
                />
              </label>
            </div>
            <label className="v2-auth-lab" htmlFor="join-email">Email</label>
            <input
              id="join-email"
              name="email"
              className="v2-auth-box"
              type="email"
              value={registration.email}
              onChange={updateRegistration}
              autoComplete="email"
            />
            <label className="v2-auth-lab" htmlFor="join-initials">Nickname</label>
            <input
              id="join-initials"
              name="initials"
              className="v2-auth-box mono"
              value={registration.initials}
              onChange={updateRegistration}
              maxLength={4}
              autoComplete="off"
            />
            <div className="v2-auth-inline-row">
              <label className="v2-auth-lab" htmlFor="join-password">
                Password
                <input
                  id="join-password"
                  name="password"
                  className="v2-auth-box"
                  type="password"
                  value={registration.password}
                  onChange={updateRegistration}
                  autoComplete="new-password"
                />
              </label>
              <label className="v2-auth-lab" htmlFor="join-confirm">
                Confirm
                <input
                  id="join-confirm"
                  name="confirmPassword"
                  className="v2-auth-box"
                  type="password"
                  value={registration.confirmPassword}
                  onChange={updateRegistration}
                  autoComplete="new-password"
                />
              </label>
            </div>
            <div className="v2-auth-rem">
              <label>
                <input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} />
                I agree to the <Link to="/terms" target="_blank" rel="noreferrer">Terms of Use</Link> and{' '}
                <Link to="/privacy" target="_blank" rel="noreferrer">Privacy Policy</Link>.
              </label>
            </div>
            {regError ? <div className="v2-auth-err" role="alert">{regError}</div> : null}
            <button type="submit" className="btn blue" disabled={regBusy}>
              {regBusy ? 'Creating account…' : 'Create account'}
            </button>
            <div className="v2-auth-foot">
              Already have an account?{' '}
              <Link to={`/login?join=${encodeURIComponent(joinToken)}`}>Sign in</Link>
            </div>
          </form>
        </div>
      );
    }

    return (
      <div className="v2-auth-setup" data-screen="join-link">
        <div className="v2-auth-card">
          <div className="v2-auth-wordmark">P.R.O.S.E.</div>
          <h1>Join {joinState.name || 'workspace'}</h1>
          <Link to={`/login?join=${encodeURIComponent(joinToken)}`} className="btn blue">
            Sign in
          </Link>
          <button type="button" className="btn secondary" onClick={() => setMode('register')}>
            Create an account
          </button>
          <div className="v2-auth-foot">
            <Link to={`/login?join=${encodeURIComponent(joinToken)}`}>Back to sign in</Link>
          </div>
        </div>
      </div>
    );
  }

  const continueJoin = async (event) => {
    event?.preventDefault();
    const cleanCode = teamCode.trim().toUpperCase();
    setError('');
    if (!cleanCode) {
      setError('Team code is required.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.get(`/auth/validate-team-code/${encodeURIComponent(cleanCode)}`);
      if (!res.data?.valid || res.data?.isOwner) {
        setError(res.data?.message || 'This code does not exist.');
        return;
      }
      saveTeamCode(cleanCode, rememberTeamCode);
      navigate('/login', { replace: true, state: { teamCode: cleanCode } });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to validate this team code.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="v2-auth-setup" data-screen="join">
      <form className="v2-auth-card" onSubmit={continueJoin}>
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        <h1>Join a workspace</h1>
        <p className="v2-auth-lede">Enter the team code your director shared.</p>

        <div className="v2-auth-lab">Team code</div>
        <input
          className="v2-auth-box mono"
          value={teamCode}
          onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
          autoComplete="organization"
          aria-label="Team code"
        />

        <div className="v2-auth-rem">
          <label>
            <input
              type="checkbox"
              checked={rememberTeamCode}
              onChange={(event) => setRememberTeamCode(event.target.checked)}
            />
            Remember team code
          </label>
        </div>

        {error ? <div className="v2-auth-err">{error}</div> : null}

        <button type="submit" className="btn blue" disabled={busy}>
          {busy ? 'Please wait…' : 'Continue'}
        </button>

        <div className="v2-auth-foot">
          Already have an account? <Link to="/login">Sign in</Link>
        </div>
      </form>
    </div>
  );
}
