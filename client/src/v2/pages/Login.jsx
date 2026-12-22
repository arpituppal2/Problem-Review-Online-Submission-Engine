import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { startAuthentication } from '@simplewebauthn/browser';
import { Eye, EyeOff, Fingerprint } from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { getApiErrorCode, getApiErrorMessage } from '../../lib/apiError.js';
import {
  fetchPasskeyLoginOptions,
  isPasskeySupported,
  verifyPasskeyLogin,
  markPasskeyEnrolledOnDevice,
} from '../../utils/passkey.js';
import {
  readSavedTeamCode,
  saveTeamCode,
  hasRememberedTeamCode,
  readSavedEmail,
  saveEmail,
  hasRememberedEmail,
} from '../../utils/teamCodeStorage.js';
import { signedInLandingPath } from '../memberOnboarding.js';
import { safeAuthNext } from '../authNext.js';
import { resetHomeIntro } from '../homeIntro.js';
import { warmAuthenticatedChunks, warmLandingData } from '../authPreload.js';
import './AuthCard.css';
import './Login.css';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { login, verifyRegistration, resendRegistration, consumePasskeySession } = useAuth() || {};
  const inviteToken = searchParams.get('invite') || '';
  const joinToken = searchParams.get('join') || '';
  const hasJoinLink = Boolean(joinToken);
  const nextPath = safeAuthNext(searchParams.get('next'));
  const afterSignIn = inviteToken
    ? `/join?invite=${encodeURIComponent(inviteToken)}`
    : hasJoinLink
      ? `/join?join=${encodeURIComponent(joinToken)}`
      : '/home';
  const landingFor = (signedInUser) =>
    nextPath || (inviteToken || hasJoinLink ? afterSignIn : signedInLandingPath(signedInUser));

  const [teamCode, setTeamCode] = useState(
    () =>
      (hasJoinLink
        ? ''
        : searchParams.get('code') || location.state?.teamCode || readSavedTeamCode() || ''
      ).toUpperCase()
  );
  const [showTeamCode, setShowTeamCode] = useState(false);
  const [email, setEmail] = useState(() => searchParams.get('email') || readSavedEmail() || '');
  const [password, setPassword] = useState('');
  const [rememberTeamCode, setRememberTeamCode] = useState(
    () => hasRememberedTeamCode() || Boolean(readSavedTeamCode())
  );
  const [rememberEmail, setRememberEmail] = useState(() => hasRememberedEmail());
  const [step, setStep] = useState('identify');
  const [error, setError] = useState('');
  const [codeError, setCodeError] = useState('');
  const [busy, setBusy] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);
  const [joinWorkspace, setJoinWorkspace] = useState(null);
  const [joinLoading, setJoinLoading] = useState(hasJoinLink);
  const [challenge, setChallenge] = useState('');
  const [otp, setOtp] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
  const passwordRef = useRef(null);
  const codeRef = useRef(null);
  const passkeyProbeKeyRef = useRef('');

  useEffect(() => {
    document.title = hasJoinLink
      ? 'Join workspace — P.R.O.S.E.'
      : step === 'verify'
        ? 'Verify email — P.R.O.S.E.'
        : 'Sign in — P.R.O.S.E.';
  }, [hasJoinLink, step]);

  useEffect(() => {
    if (!joinToken) return undefined;
    let cancelled = false;
    setJoinLoading(true);
    api.get(`/auth/join-link/${encodeURIComponent(joinToken)}`)
      .then(({ data }) => {
        if (cancelled) return;
        setJoinWorkspace(data?.organization || null);
        setJoinLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setJoinWorkspace(null);
        setJoinLoading(false);
        setError(getApiErrorMessage(err, 'This join link is invalid or has expired.'));
      });
    return () => {
      cancelled = true;
    };
  }, [joinToken]);

  useEffect(() => {
    setShowTeamCode(false);
  }, [step]);

  useEffect(() => {
    if (step === 'unlock') passwordRef.current?.focus();
    else if (step === 'verify') codeRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setInterval(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn]);

  useEffect(() => {
    let cancelled = false;
    if (step !== 'unlock' || hasJoinLink || !isPasskeySupported()) {
      setPasskeyAvailable(false);
      return undefined;
    }
    const probeKey = `${email.trim().toLowerCase()}|${teamCode.trim().toUpperCase()}`;
    /* runPasskey() already probed this identifier on Continue; reuse that
       result instead of sending a second login-options request. */
    if (passkeyProbeKeyRef.current === probeKey) return undefined;
    passkeyProbeKeyRef.current = probeKey;
    fetchPasskeyLoginOptions(email.trim(), teamCode.trim().toUpperCase())
      .then((options) => {
        if (!cancelled) setPasskeyAvailable(Boolean(options));
      })
      .catch(() => {
        if (!cancelled) setPasskeyAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, email, teamCode, hasJoinLink]);

  const continueIdentify = async (event) => {
    event?.preventDefault();
    const cleanCode = teamCode.trim().toUpperCase();
    const cleanEmail = email.trim();
    setError('');
    setCodeError('');
    if (!hasJoinLink && !cleanCode) return setCodeError('Team code is required.');
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      return setError('Please enter a valid email address.');
    }
    if (hasJoinLink && joinLoading) return;
    if (hasJoinLink && !joinWorkspace) {
      return setError('This join link is invalid or has expired.');
    }

    setBusy(true);
    try {
      saveEmail(cleanEmail, rememberEmail);
      if (hasJoinLink) {
        setStep('unlock');
        return;
      }
      saveTeamCode(cleanCode, rememberTeamCode);
      await api.post('/auth/lookup-account', {
        email: cleanEmail,
        tournamentCode: cleanCode,
      });
      setTeamCode(cleanCode);
      /* The account and team code are valid, but the password is not. Warm
         only public chunks here; workspace data starts after login(). */
      warmAuthenticatedChunks();

      /* If this account has an enrolled passkey, ask the browser for it right
         away instead of making the member click a second gate button. The
         password field is revealed underneath whatever the browser does. */
      const handled = await runPasskey(cleanCode, cleanEmail);
      if (handled) return;
      setStep('unlock');
    } catch (err) {
      const code = getApiErrorCode(err, '');
      if (code === 'TEAM_CODE_NOT_FOUND' || code === 'TEAM_CODE_REQUIRED') {
        setCodeError(getApiErrorMessage(err, 'This code does not exist.'));
      } else if (code === 'ACCOUNT_NOT_FOUND') {
        setError('No account found with this email.');
      } else {
        try {
          const response = await api.get(`/auth/validate-team-code/${encodeURIComponent(cleanCode)}`);
          if (response.data?.valid === false) {
            setCodeError(response.data.message || 'This code does not exist.');
          } else {
            warmAuthenticatedChunks();
            setStep('unlock');
          }
        } catch {
          setError(getApiErrorMessage(err, 'Unable to check account details right now.'));
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const submitPassword = async (event) => {
    event?.preventDefault();
    setError('');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      const cleanCode = hasJoinLink ? '' : teamCode.trim().toUpperCase();
      const cleanEmail = email.trim();
      if (!hasJoinLink) saveTeamCode(cleanCode, rememberTeamCode);
      saveEmail(cleanEmail, rememberEmail);
      if (!login) throw new Error('Auth unavailable');
      const session = await login(cleanEmail, password, cleanCode, joinToken || undefined);
      const landing = landingFor(session?.user);
      resetHomeIntro(session?.user?.id);
      /* Token is stored now. Start the destination reads while React switches
         routes; Home/Inventory/Leaderboard can join these same requests. */
      warmLandingData(landing);
      navigate(landing, { replace: true });
    } catch (err) {
      const code = getApiErrorCode(err, '');
      const details = err?.response?.data?.error?.details || {};
      if (code === 'EMAIL_VERIFICATION_REQUIRED' && details.challenge) {
        setChallenge(details.challenge);
        setOtp('');
        setPassword('');
        setResendNotice(
          details.sent
            ? ''
            : details.throttled
              ? 'A verification code was already sent. Check your inbox.'
              : 'Press Resend code to get a new code.'
        );
        setResendIn(
          details.sent || details.throttled
            ? Math.max(Number(details.retryAfterSeconds) || 0, 60)
            : 0
        );
        setError('');
        setStep('verify');
        return;
      }
      setError(getApiErrorMessage(err, 'Invalid email or password.'));
    } finally {
      setBusy(false);
    }
  };

  const verifyLoginEmail = async (event) => {
    event?.preventDefault();
    setError('');
    setResendNotice('');
    const codeValue = otp.replace(/\D/g, '').slice(0, 6);
    if (codeValue.length !== 6) return setError('Enter the 6-digit code from your email.');
    if (!challenge) {
      setStep('unlock');
      return setError('Request a new verification code by signing in again.');
    }
    setBusy(true);
    try {
      if (!verifyRegistration) throw new Error('Auth unavailable');
      const result = await verifyRegistration({ challenge, code: codeValue });
      const landing = landingFor(result?.user);
      resetHomeIntro(result?.user?.id);
      warmLandingData(landing);
      navigate(landing, { replace: true });
    } catch (err) {
      const code = getApiErrorCode(err, '');
      if (code === 'CHALLENGE_EXPIRED') {
        setChallenge('');
        setOtp('');
        setStep('unlock');
        setError('This verification session has expired. Sign in again to get a new code.');
        return;
      }
      setError(getApiErrorMessage(err, 'That verification code was not accepted.'));
    } finally {
      setBusy(false);
    }
  };

  const resendLoginCode = async () => {
    if (!challenge || resendIn > 0 || resendBusy || busy) return;
    setError('');
    setResendNotice('');
    setResendBusy(true);
    try {
      if (!resendRegistration) throw new Error('Auth unavailable');
      const result = await resendRegistration(challenge);
      if (result?.verificationRequired === false) {
        setChallenge('');
        setOtp('');
        setStep('unlock');
        setError('This email is already verified. Sign in again.');
        return;
      }
      setResendNotice('A new code has been emailed to you.');
      setResendIn(60);
    } catch (err) {
      const code = getApiErrorCode(err, '');
      const details = err?.response?.data?.error?.details || {};
      if (code === 'CHALLENGE_EXPIRED') {
        setChallenge('');
        setOtp('');
        setStep('unlock');
        setError('This verification session has expired. Sign in again to get a new code.');
        return;
      }
      if (code === 'VERIFICATION_CODE_ALREADY_SENT' && Number(details.retryAfterSeconds) > 0) {
        setResendIn(Number(details.retryAfterSeconds));
      }
      setError(getApiErrorMessage(err, 'Could not resend the code.'));
    } finally {
      setResendBusy(false);
    }
  };

  /* Runs the WebAuthn challenge. Returns true when a session was established,
     false when no passkey exists or the browser flow was cancelled. */
  const runPasskey = async (cleanCode, cleanEmail) => {
    if (hasJoinLink || !isPasskeySupported()) return false;
    passkeyProbeKeyRef.current = `${cleanEmail.trim().toLowerCase()}|${cleanCode}`;
    warmAuthenticatedChunks();
    setPasskeyBusy(true);
    try {
      const optionsJSON = await fetchPasskeyLoginOptions(cleanEmail, cleanCode);
      if (!optionsJSON) {
        setPasskeyAvailable(false);
        return false;
      }
      setPasskeyAvailable(true);
      const assertion = await startAuthentication({ optionsJSON });
      const session = await verifyPasskeyLogin({
        identifier: cleanEmail,
        tournamentCode: cleanCode,
        assertion,
      });
      markPasskeyEnrolledOnDevice();
      saveTeamCode(cleanCode, rememberTeamCode);
      saveEmail(cleanEmail, rememberEmail);
      if (!consumePasskeySession) throw new Error('Auth unavailable');
      const consumed = await consumePasskeySession(session);
      const landing = landingFor(consumed?.user || session.user);
      resetHomeIntro((consumed?.user || session.user)?.id);
      warmLandingData(landing);
      navigate(landing, { replace: true });
      return true;
    } catch {
      return false;
    } finally {
      setPasskeyBusy(false);
    }
  };

  const signInWithPasskey = async () => {
    setError('');
    const handled = await runPasskey(teamCode.trim().toUpperCase(), email.trim());
    if (!handled) {
      setError('Passkey sign-in was cancelled. Enter your password to continue.');
    }
  };

  const returnToIdentify = () => {
    setError('');
    setCodeError('');
    setPassword('');
    setChallenge('');
    setOtp('');
    setResendIn(0);
    setResendNotice('');
    setStep('identify');
  };

  const heading =
    step === 'verify'
      ? 'Check your email'
      : hasJoinLink
        ? joinWorkspace?.name
          ? `Join ${joinWorkspace.name}`
          : 'Join workspace'
        : 'Sign in to P.R.O.S.E.';
  const lede =
    step === 'verify'
      ? `Enter the 6-digit code sent to ${email.trim() || 'your inbox'}.`
      : hasJoinLink
        ? null
        : step === 'unlock'
          ? 'Enter your password to continue.'
          : 'Enter your team code and email to continue.';
  const primaryLabel = busy
    ? step === 'verify'
      ? 'Verifying…'
      : 'Please wait…'
    : step === 'identify'
      ? 'Continue'
      : step === 'verify'
        ? 'Verify email'
        : 'Sign in';
  const resendLabel = resendBusy
    ? 'Sending…'
    : resendIn > 0
      ? `Resend code in ${resendIn}s`
      : 'Resend code';

  return (
    <div
      className="v2-auth-setup v2-auth-setup--login"
      data-screen={step === 'unlock' ? 'login-passkey' : step === 'verify' ? 'login-verify' : 'login'}
    >
      <Link to="/" className="v2-auth-back">
        <span aria-hidden="true">←</span> Back to homepage
      </Link>
      <form
        className="v2-auth-card v2-auth-card--login v2-auth-card--login-screen"
        onSubmit={step === 'identify' ? continueIdentify : step === 'verify' ? verifyLoginEmail : submitPassword}
        noValidate
      >
        <Link to="/" className="v2-auth-mark-link" aria-label="P.R.O.S.E. homepage">
          <img src="/prose-mark.svg" alt="P.R.O.S.E." className="v2-auth-mark" />
        </Link>
        <h1>{heading}</h1>

        {lede ? <p className="v2-auth-lede">{lede}</p> : null}

        {step !== 'verify' ? (
          <>
            {hasJoinLink ? (
              <>
                <div className="v2-auth-lab">Workspace</div>
                <div className="v2-auth-box v2-auth-join-workspace" aria-live="polite">
                  {joinLoading ? 'Checking link…' : joinWorkspace?.name || 'Join link'}
                </div>
              </>
            ) : (
              <>
                <label className="v2-auth-lab" htmlFor="login-team">
                  Team code
                </label>
                <div className="v2-auth-code-field">
                  <input
                    id="login-team"
                    className="v2-auth-box mono"
                    type={showTeamCode ? 'text' : 'password'}
                    value={teamCode}
                    onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
                    onFocus={() => step === 'unlock' && returnToIdentify()}
                    autoComplete="organization"
                    aria-label="Team code"
                  />
                  <button
                    type="button"
                    className="v2-auth-eye"
                    onClick={() => setShowTeamCode((visible) => !visible)}
                    aria-label={showTeamCode ? 'Hide team code' : 'Show team code'}
                    aria-pressed={showTeamCode}
                    title={showTeamCode ? 'Hide team code' : 'Show team code'}
                  >
                    {showTeamCode ? (
                      <EyeOff size={16} strokeWidth={1.7} aria-hidden="true" />
                    ) : (
                      <Eye size={16} strokeWidth={1.7} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {codeError ? <div className="v2-auth-err">{codeError}</div> : null}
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
              </>
            )}

            <label className="v2-auth-lab" htmlFor="login-email">
              Email
            </label>
            <input
              id="login-email"
              className="v2-auth-box"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              onFocus={() => step === 'unlock' && returnToIdentify()}
              autoComplete="username"
              aria-label="Email"
            />

            <div className="v2-auth-rem">
              <label>
                <input
                  type="checkbox"
                  checked={rememberEmail}
                  onChange={(event) => setRememberEmail(event.target.checked)}
                />
                Remember email
              </label>
            </div>
          </>
        ) : null}

        {step === 'unlock' ? (
          <>
            <div className="v2-auth-split">
              <label className="v2-auth-lab" htmlFor="login-password">
                Password
              </label>
              <Link
                to={
                  hasJoinLink
                    ? `/forgot-password?join=${encodeURIComponent(joinToken)}&email=${encodeURIComponent(email)}`
                    : `/forgot-password?code=${encodeURIComponent(teamCode)}&email=${encodeURIComponent(email)}`
                }
              >
                Forgot password?
              </Link>
            </div>
            <input
              id="login-password"
              ref={passwordRef}
              className="v2-auth-box"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onFocus={() => warmAuthenticatedChunks()}
              autoComplete="current-password"
              aria-label="Password"
            />
          </>
        ) : null}

        {step === 'verify' ? (
          <>
            <label className="v2-auth-lab" htmlFor="login-code">
              Verification code
            </label>
            <input
              id="login-code"
              ref={codeRef}
              className="v2-auth-box v2-auth-code"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
              autoComplete="one-time-code"
              aria-label="Verification code"
            />
            {resendNotice ? (
              <div className="v2-auth-success" role="status">
                {resendNotice}
              </div>
            ) : null}
          </>
        ) : null}

        {error ? (
          <div className="v2-auth-err" role="alert">
            {error}
          </div>
        ) : null}

        <button type="submit" className="btn blue" disabled={busy || passkeyBusy || resendBusy}>
          {primaryLabel}
        </button>

        {step === 'verify' ? (
          <button
            type="button"
            className="btn secondary"
            onClick={resendLoginCode}
            disabled={busy || resendBusy || resendIn > 0}
          >
            {resendLabel}
          </button>
        ) : null}

        {step === 'unlock' && isPasskeySupported() && passkeyAvailable ? (
          <button
            type="button"
            className="v2-auth-passkey-btn"
            onClick={signInWithPasskey}
            disabled={passkeyBusy || busy}
          >
            <Fingerprint size={15} aria-hidden="true" />
            {passkeyBusy ? 'Waiting for passkey…' : 'Sign in with passkey instead'}
          </button>
        ) : null}

        {step !== 'verify' ? (
          <Link to="/demo" className="v2-auth-demo-btn">
            Explore Demo
          </Link>
        ) : null}

        <div className="v2-auth-card-foot">
          {step === 'verify' ? (
            <p className="v2-auth-foot-line">
              Wrong email?{' '}
              <button
                type="button"
                className="v2-auth-inline-link"
                onClick={returnToIdentify}
                disabled={busy || resendBusy}
              >
                Back to sign in
              </button>
            </p>
          ) : hasJoinLink ? (
            <p className="v2-auth-foot-line">
              Need an account?{' '}
              <Link to={`/join?join=${encodeURIComponent(joinToken)}&mode=register`}>Create one</Link>
            </p>
          ) : (
            <>
              <p className="v2-auth-foot-line">
                Don&apos;t have an account? <Link to="/join">Sign up</Link>
              </p>
              <p className="v2-auth-foot-line">
                Need a team code? <Link to="/create-organization">Create an organization</Link>
              </p>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
