import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../utils/AuthContext.jsx';
import { getApiErrorMessage } from '../../lib/apiError.js';
import { defaultHomePath } from '../memberOnboarding.js';
import {
  TRIALS,
  clampSignupTrialPlan,
  preselectTrialFromPlanParam,
  trialById,
} from '../../lib/signupFlow.js';
import './AuthCard.css';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/* Local part, @, domain with at least one dot and a two-letter-or-longer TLD,
   no whitespace or second @. Deliberately stricter than `includes('@')`, which
   let "a@b" reach the server and fail there. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

const makeTeamCode = () => {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
};

const slugify = (value) =>
  String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

export default function Signup({ variant = 'signup' }) {
  const onboarding = variant === 'onboarding';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { createOrganization, verifyCreateOrganization, resendCreateOrganization } = useAuth() || {};

  const [step, setStep] = useState(0);
  const [organizationName, setOrganizationName] = useState(searchParams.get('name') || '');
  const [shortName, setShortName] = useState(searchParams.get('short') || '');
  const [slug, setSlug] = useState(searchParams.get('slug') || '');
  const [slugTouched, setSlugTouched] = useState(Boolean(searchParams.get('slug')));
  const [teamCode, setTeamCode] = useState(() => makeTeamCode());
  const [trialPlan, setTrialPlan] = useState(
    () => preselectTrialFromPlanParam(searchParams.get('plan')) || 'hobbyist'
  );
  const [role, setRole] = useState('Tournament director');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const trial = trialById(trialPlan);

  /* Real-time email check. The wizard used to fail silently on a malformed
     address: the button submitted, the server rejected it, and the member was
     left guessing. Now the field reports its own problem as they type. */
  const emailValid = EMAIL_PATTERN.test(email.trim());
  const emailError =
    step === 1 && email.trim().length > 0 && !emailValid
      ? 'Enter a valid email address, e.g. you@school.edu'
      : '';

  useEffect(() => {
    document.title = onboarding ? 'Create your workspace — P.R.O.S.E.' : 'Create a workspace — P.R.O.S.E.';
  }, [onboarding]);

  useEffect(() => {
    if (!resendIn) return undefined;
    const timer = window.setInterval(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendIn]);

  const setOrgName = (value) => {
    setOrganizationName(value);
    if (!slugTouched) setSlug(slugify(value));
  };

  const nextWorkspace = (event) => {
    event.preventDefault();
    setError('');
    if (!organizationName.trim()) return setError('Organization name is required.');
    if (!shortName.trim()) return setError('Short name is required.');
    if (!/^[a-z0-9-]{2,48}$/.test(slug)) return setError('URL slug must use lowercase letters, numbers, or hyphens.');
    if (teamCode.trim().length < 6) return setError('Team code must be at least 6 characters.');
    setStep(1);
  };

  const createWorkspace = async (event) => {
    event.preventDefault();
    setError('');
    if (!firstName.trim() || !lastName.trim()) return setError('Enter your first and last name.');
    if (!emailValid) return setError('Enter a valid email address, e.g. you@school.edu');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirmPassword) return setError('Passwords do not match.');

    setBusy(true);
    try {
      const result = await createOrganization({
        organizationName: organizationName.trim(),
        shortName: shortName.trim().toUpperCase(),
        slug: slugify(slug),
        tournamentCode: teamCode.trim().toUpperCase(),
        email: email.trim(),
        password,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        initials: `${firstName.trim()[0] || ''}${lastName.trim()[0] || ''}`.toUpperCase(),
        role,
        trialPlan: clampSignupTrialPlan(trialPlan),
        template: 'math',
        topics: [],
        customRoles: [],
      });
      if (result?.token || result?.user) {
        navigate(
          onboarding ? '/onboarding/invite' : defaultHomePath(result?.user?.organization),
          { replace: true }
        );
        return;
      }
      if (result?.challenge) {
        setChallenge(result.challenge);
        setResendIn(60);
        setStep(2);
        return;
      }
      setError('Workspace was created but no session came back. Try signing in.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not create the workspace.'));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event) => {
    event.preventDefault();
    setError('');
    if (code.replace(/\D/g, '').length !== 6) return setError('Enter the 6-digit code from your email.');
    setBusy(true);
    try {
      const result = await verifyCreateOrganization({ challenge, code: code.trim() });
      navigate(
        onboarding ? '/onboarding/invite' : defaultHomePath(result?.user?.organization),
        { replace: true }
      );
    } catch (err) {
      setError(getApiErrorMessage(err, 'That verification code was not accepted.'));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!challenge || resendIn > 0 || busy) return;
    setBusy(true);
    setError('');
    try {
      await resendCreateOrganization(challenge);
      setNotice('A new code is on its way.');
      setResendIn(60);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not resend the code.'));
    } finally {
      setBusy(false);
    }
  };

  const steps = (
    <div className="v2-auth-steps" aria-label={`Step ${step + 1} of 3`}>
      {['Workspace', 'Account', 'Verify'].map((label, index) => (
        <button
          key={label}
          type="button"
          className={index === step ? 'is-current' : index < step ? 'is-done' : ''}
          aria-current={index === step ? 'step' : undefined}
          onClick={() => {
            if (index < step) {
              setError('');
              setStep(index);
            }
          }}
          tabIndex={index < step ? 0 : -1}
        >
          {index + 1} {label}
        </button>
      ))}
    </div>
  );

  return (
    <div
      className={`v2-auth-setup ${onboarding ? 'v2-auth-setup--plain' : 'v2-auth-setup--muted'}`}
      data-screen={onboarding ? 'onboarding-create' : step === 1 ? 'signup-account' : 'signup'}
    >
      <form
        className={`v2-auth-card ${onboarding && step === 0 ? 'v2-auth-card--plain' : ''}`}
        onSubmit={step === 0 ? nextWorkspace : step === 1 ? createWorkspace : verify}
      >
        {onboarding && step === 0 ? (
          <Link className="v2-auth-back v2-only-phone" to="/" aria-label="Back to landing">
            ←
          </Link>
        ) : null}
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        {step > 0 || !onboarding ? steps : null}

        {step === 0 ? (
          <>
            <h1>{onboarding ? 'Create your workspace' : <>What should we call your<br />tournament desk?</>}</h1>
            {!onboarding ? (
              <p className="v2-auth-lede">A name, a short code, and a team code. Thirty seconds.</p>
            ) : null}

            <label className="v2-auth-lab" htmlFor="signup-org">
              {onboarding ? 'Workspace name' : 'Organization name'}
            </label>
            <input
              id="signup-org"
              className="v2-auth-box"
              value={organizationName}
              onChange={(event) => setOrgName(event.target.value)}
              placeholder="Los Angeles Math Tournament"
              autoComplete="organization"
            />

            {onboarding ? (
              <>
                <label className="v2-auth-lab" htmlFor="signup-short">
                  Short code
                </label>
                <input
                  id="signup-short"
                  className="v2-auth-box mono"
                  value={shortName}
                  onChange={(event) => setShortName(event.target.value.toUpperCase())}
                  placeholder="RMT"
                  maxLength={8}
                />
                <div className="v2-auth-help">Used in problem codes, like AU-0014.</div>
                <label className="v2-auth-lab" htmlFor="signup-role">
                  Your role
                </label>
                <select
                  id="signup-role"
                  className="v2-auth-box"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                >
                  <option>Tournament director</option>
                  <option>Head problem writer</option>
                  <option>Coach / school</option>
                  <option>Student club organizer</option>
                </select>
              </>
            ) : (
              <>
                <div className="v2-auth-inline-row">
                  <label className="v2-auth-lab" htmlFor="signup-short">
                    Short name
                    <input
                      id="signup-short"
                      className="v2-auth-box"
                      value={shortName}
                      onChange={(event) => setShortName(event.target.value.toUpperCase())}
                      placeholder="RMT"
                      maxLength={8}
                    />
                  </label>
                  <label className="v2-auth-lab" htmlFor="signup-slug">
                    URL slug
                    <input
                      id="signup-slug"
                      className="v2-auth-box mono"
                      value={slug}
                      onChange={(event) => {
                        setSlugTouched(true);
                        setSlug(slugify(event.target.value));
                      }}
                      placeholder="lamt"
                    />
                  </label>
                </div>
                <label className="v2-auth-lab" htmlFor="signup-code">
                  Team code
                </label>
                <input
                  id="signup-code"
                  className="v2-auth-box mono"
                  value={teamCode}
                  onChange={(event) => setTeamCode(event.target.value.toUpperCase().slice(0, 10))}
                  autoComplete="off"
                />
                <label className="v2-auth-lab" htmlFor="signup-trial">
                  Trial
                </label>
                <select
                  id="signup-trial"
                  className="v2-auth-box"
                  value={trialPlan}
                  onChange={(event) => setTrialPlan(event.target.value)}
                >
                  {TRIALS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name} · {option.days} days
                    </option>
                  ))}
                </select>
              </>
            )}

            {error ? <div className="v2-auth-err">{error}</div> : null}
            <button type="submit" className={`btn ${onboarding ? 'dark' : 'blue'}`} disabled={busy}>
              {onboarding ? 'Create workspace' : 'Continue'}
            </button>
            {onboarding ? (
              <p className="v2-auth-help">Trial: {trial.name} · {trial.days} days</p>
            ) : (
              <div className="v2-auth-foot">
                Have an account? <Link to="/login">Sign in</Link>
              </div>
            )}
          </>
        ) : null}

        {step === 1 ? (
          <>
            <h1>Who runs {organizationName}?</h1>
            <p className="v2-auth-lede">One account opens the desk. You can invite the rest of the team next.</p>
            <div className="v2-auth-inline-row">
              <label className="v2-auth-lab" htmlFor="signup-first">
                First name
                <input
                  id="signup-first"
                  className="v2-auth-box"
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  autoComplete="given-name"
                />
              </label>
              <label className="v2-auth-lab" htmlFor="signup-last">
                Last name
                <input
                  id="signup-last"
                  className="v2-auth-box"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  autoComplete="family-name"
                />
              </label>
            </div>
            <label className="v2-auth-lab" htmlFor="signup-email">
              Email
            </label>
            <input
              id="signup-email"
              className="v2-auth-box"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'signup-email-error' : undefined}
            />
            {emailError ? (
              <div className="v2-auth-err" id="signup-email-error" role="alert">
                {emailError}
              </div>
            ) : null}
            <div className="v2-auth-inline-row">
              <label className="v2-auth-lab" htmlFor="signup-password">
                Password
                <input
                  id="signup-password"
                  className="v2-auth-box"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <label className="v2-auth-lab" htmlFor="signup-confirm">
                Confirm
                <input
                  id="signup-confirm"
                  className="v2-auth-box"
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </label>
            </div>
            {error ? <div className="v2-auth-err">{error}</div> : null}
            <button
              type="submit"
              className="btn blue"
              disabled={busy || !emailValid}
              title={
                emailValid
                  ? undefined
                  : 'Enter a valid email address before launching the workspace.'
              }
            >
              {busy ? 'Launching…' : `Launch ${organizationName.trim() || 'workspace'}`}
            </button>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <h1>Check your email</h1>
            <p className="v2-auth-lede">Enter the 6-digit code sent to {email || 'your inbox'}.</p>
            <label className="v2-auth-lab" htmlFor="signup-code-otp">
              Verification code
            </label>
            <input
              id="signup-code-otp"
              className="v2-auth-box v2-auth-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              autoComplete="one-time-code"
            />
            {notice ? <div className="v2-auth-success">{notice}</div> : null}
            {error ? <div className="v2-auth-err">{error}</div> : null}
            <button type="submit" className="btn blue" disabled={busy}>
              {busy ? 'Verifying…' : 'Verify and open workspace'}
            </button>
            <button type="button" className="btn secondary" onClick={resend} disabled={busy || resendIn > 0}>
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
          </>
        ) : null}
      </form>
    </div>
  );
}
