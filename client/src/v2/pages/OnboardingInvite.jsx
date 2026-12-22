import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import './AuthCard.css';

const readDraft = (key) => {
  if (!key) return null;
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
};

const parseEmails = (value) => [
  ...new Set(
    String(value || '')
      .split(/[\s,;]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  ),
];

const STATUS_COPY = {
  invited: 'Invite created.',
  already_invited: 'Already invited; the link was refreshed.',
  already_member: 'Already a member.',
  no_account: 'No account yet; share the team code so they can join.',
  invalid_email: 'Not a valid email address.',
};

export default function OnboardingInvite() {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const draftKey = user?.id ? `prose:onboarding-invite:${user.id}` : null;
  const [initialDraft] = useState(() => readDraft(draftKey));
  const [emails, setEmails] = useState(() => (typeof initialDraft?.emails === 'string' ? initialDraft.emails : ''));
  const [role, setRole] = useState(() => (typeof initialDraft?.role === 'string' ? initialDraft.role : 'contributor'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [results, setResults] = useState([]);
  const [existing, setExisting] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isDemo) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    api.get('/workspace/invites')
      .then(({ data }) => {
        if (!cancelled) setExisting(Array.isArray(data?.invites) ? data.invites : []);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't load existing invitations. You can still create new links.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [isDemo]);

  useEffect(() => {
    if (!draftKey || isDemo) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ emails, role }));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [draftKey, emails, role, isDemo]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const parsed = parseEmails(emails);
    setError('');
    setResults([]);
    if (!parsed.length) {
      setError('Add at least one email address.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post('/workspace/invites', { emails: parsed, role });
      if (!Array.isArray(data?.results)) throw new Error('Invite acknowledgement missing');
      setResults(data.results);
      setExisting((current) => [
        ...data.results
          .filter((result) => result.status === 'invited' || result.status === 'already_invited')
          .map((result) => ({ id: result.inviteId, email: result.email, role, status: 'pending' })),
        ...current,
      ]);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't create the invitations. Your emails are still here; try again."
      );
    } finally {
      setBusy(false);
    }
  };

  if (isDemo) {
    return (
      <div className="v2-auth-setup v2-auth-setup--muted">
        <div className="v2-auth-card">
          <div className="v2-auth-wordmark">P.R.O.S.E.</div>
          <h1>Invite your team</h1>
          <p className="v2-auth-lede">Team invitations are disabled in the demo.</p>
          <Link className="v2-auth-foot" to="/home">Back to Home</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="v2-auth-setup v2-auth-setup--muted" data-screen="onboarding-invite">
      <form className="v2-auth-card" onSubmit={submit}>
        <div className="v2-auth-wordmark">P.R.O.S.E.</div>
        <h1>Invite your team</h1>
        <p className="v2-auth-lede">
          Add the people who already have a PROSE account. We create a single-use link for each person; no email is sent during onboarding.
        </p>

        <label className="v2-auth-lab" htmlFor="invite-emails">Invite emails</label>
        <textarea
          id="invite-emails"
          className="v2-auth-box"
          aria-label="Invite emails"
          value={emails}
          onChange={(event) => setEmails(event.target.value)}
          placeholder="writer@example.com, reviewer@example.com"
          rows={4}
        />

        <label className="v2-auth-lab" htmlFor="invite-role">Invite role</label>
        <select
          id="invite-role"
          className="v2-auth-box"
          aria-label="Invite role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
        >
          <option value="contributor">Contributor</option>
          <option value="newbie">Newbie</option>
          <option value="admin">Admin</option>
        </select>

        {storageError ? <div className="v2-auth-err" role="alert">This tab cannot save your invite draft. Your input stays here until you leave.</div> : null}
        {error ? <div className="v2-auth-err" role="alert">{error}</div> : null}

        <button type="submit" className="btn blue" disabled={busy}>
          {busy ? 'Creating links…' : 'Create invite links'}
        </button>
        <Link className="v2-auth-foot" to="/home">Skip for now</Link>
      </form>

      {results.length ? (
        <section className="v2-auth-card" aria-label="Created invitations">
          <h2>Invitation links</h2>
          <p className="v2-auth-lede">Copy each link and send it directly.</p>
          <ul>
            {results.map((result) => (
              <li key={`${result.email}-${result.status}`}>
                <b>{result.email}</b> — {STATUS_COPY[result.status] || result.status}
                {result.acceptPath ? <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{result.acceptPath}</code> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {existing.length ? (
        <section className="v2-auth-card" aria-label="Existing invitations">
          <h2>Existing invitations</h2>
          <ul>
            {existing.map((invite) => (
              <li key={invite.id || `${invite.email}-${invite.status}`}>
                {invite.email} — {invite.status}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {loading ? <p className="v2-auth-help" role="status">Checking existing invitations…</p> : null}
      <button type="button" className="v2-auth-foot" onClick={() => navigate('/home')}>Go to Home</button>
    </div>
  );
}
