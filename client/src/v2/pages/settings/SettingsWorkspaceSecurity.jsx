import { useEffect, useState } from 'react';
import { Check, Copy, Globe2, KeyRound, Link2, Plus, RefreshCw, Shield, Trash2 } from 'lucide-react';
import api from '../../../utils/api.js';

const normalizeDomain = (value) => String(value || '').trim().replace(/^@/, '').toLowerCase();

export default function SettingsWorkspaceSecurity({
  organization,
  organizationId,
  isDemo = false,
  onSaved,
  onNavigate,
}) {
  const orgId = organization?.id || organizationId;
  const [domains, setDomains] = useState(() => organization?.allowedEmailDomains || []);
  const [teamCode, setTeamCode] = useState(organization?.tournamentCode || organization?.inviteCode || '');
  const [draft, setDraft] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [joinToken, setJoinToken] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setDomains(organization?.allowedEmailDomains || []);
  }, [organization?.id, organization?.allowedEmailDomains]);

  useEffect(() => {
    let active = true;
    setTeamCode(organization?.tournamentCode || organization?.inviteCode || '');
    api.get('/workspace/code')
      .then(({ data }) => {
        if (active && data?.tournamentCode) setTeamCode(data.tournamentCode);
      })
      .catch(() => {
        if (active && (organization?.tournamentCode || organization?.inviteCode)) {
          setTeamCode(organization.tournamentCode || organization.inviteCode);
        }
      });
    return () => { active = false; };
  }, [organization?.id, organization?.tournamentCode, organization?.inviteCode]);

  const saveDomains = async (next) => {
    if (!orgId || busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const { data } = await api.patch(`/organizations/${orgId}/settings`, {
        allowedEmailDomains: next,
      });
      const saved = Array.isArray(data?.allowedEmailDomains) ? data.allowedEmailDomains : next;
      setDomains(saved);
      onSaved?.(data);
      setStatus(saved.length ? 'Approved domains saved.' : 'Approved domains cleared.');
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Could not save the approved domains.');
    } finally {
      setBusy(false);
    }
  };

  const addDomain = async (event) => {
    event.preventDefault();
    const domain = normalizeDomain(draft);
    if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
      setError('Enter a valid email domain, such as university.edu.');
      return;
    }
    if (domains.includes(domain)) {
      setError('That domain is already approved.');
      return;
    }
    setDraft('');
    await saveDomains([...domains, domain]);
  };

  const removeDomain = async (domain) => {
    await saveDomains(domains.filter((entry) => entry !== domain));
  };

  const copy = async (value, key) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(''), 1800);
      return true;
    } catch {
      setCopied('');
      return false;
    }
  };

  const joinUrlFor = (token) =>
    `${window.location.origin}/join?join=${encodeURIComponent(token)}`;

  const copyJoinLink = async () => {
    if (linkBusy) return;
    setLinkBusy(true);
    setError('');
    setStatus('');
    try {
      const token = joinToken || (await api.get('/workspace/join-link')).data?.token;
      if (!token) throw new Error('Join link unavailable');
      setJoinToken(token);
      const copiedOk = await copy(joinUrlFor(token), 'link');
      if (!copiedOk) setError('Could not copy the join link.');
    } catch {
      setError('Could not create a join link.');
    } finally {
      setLinkBusy(false);
    }
  };

  const rotateJoinLink = async () => {
    if (linkBusy) return;
    if (!window.confirm('Create a new join link? The current link will stop working.')) return;
    setLinkBusy(true);
    setError('');
    setStatus('');
    try {
      const { data } = await api.post('/workspace/join-link/rotate');
      if (!data?.token) throw new Error('Join link unavailable');
      setJoinToken(data.token);
      const copiedOk = await copy(joinUrlFor(data.token), 'link');
      setStatus(
        copiedOk
          ? 'A new join link is ready. The old link no longer works.'
          : 'A new join link is ready. The old link no longer works. Copy it again to share.'
      );
    } catch {
      setError('Could not create a new join link.');
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <section className="v2-set-page v2-set-workspace-security">
      <header className="v2-set-page__head">
        <div>
          <h1>Security</h1>
          <p>Control how people join this workspace and which email domains can sign up.</p>
        </div>
      </header>

      {status ? <p className="v2-set-status" role="status">{status}</p> : null}
      {error ? <p className="v2-set-error" role="alert">{error}</p> : null}

      <div className="v2-set-group">
        <h2>Workspace access</h2>
        <div className="v2-set-card">
          <div className="v2-wsec-access">
            <span className="v2-wsec-access__icon" aria-hidden="true">
              <KeyRound size={16} strokeWidth={1.7} />
            </span>
            <div className="v2-wsec-access__copy">
              <b>Team join code</b>
              <span className="v2-set-hint">
                Share this code in person.
              </span>
            </div>
            <div className="v2-wsec-access__actions">
              <code className="v2-wsec-code">{revealed && teamCode ? teamCode : teamCode ? '••••••••••••' : '—'}</code>
              <button
                type="button"
                className="v2-set-btn secondary"
                onClick={() => setRevealed((value) => !value)}
                disabled={!teamCode}
              >
                {revealed ? 'Hide' : 'Reveal'}
              </button>
              <button
                type="button"
                className="v2-set-btn secondary"
                onClick={() => copy(teamCode, 'code')}
                disabled={!revealed || !teamCode}
              >
                {copied === 'code' ? <Check size={13} /> : <Copy size={13} />}
                {copied === 'code' ? 'Copied' : 'Copy code'}
              </button>
            </div>
          </div>
          {!isDemo ? (
            <div className="v2-wsec-access v2-wsec-access--link">
              <span className="v2-wsec-access__icon" aria-hidden="true">
                <Link2 size={16} strokeWidth={1.7} />
              </span>
              <div className="v2-wsec-access__copy">
                <b>Join link</b>
              </div>
              <div className="v2-wsec-access__actions">
                <button
                  type="button"
                  className="v2-set-btn secondary"
                  onClick={copyJoinLink}
                  disabled={linkBusy}
                >
                  {copied === 'link' ? <Check size={13} /> : <Copy size={13} />}
                  {copied === 'link' ? 'Copied' : 'Copy join link'}
                </button>
                <button
                  type="button"
                  className="v2-set-btn secondary"
                  onClick={rotateJoinLink}
                  disabled={linkBusy}
                  title="Revoke the current link and create a new one"
                >
                  <RefreshCw size={13} />
                  New link
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="v2-set-group">
        <h2>Workspace login and restrictions</h2>
        <p className="v2-set-group__hint">
          Anyone with an email address at one of these domains can sign up for this workspace.
        </p>
        <div className="v2-set-card">
          {domains.length ? (
            <div className="v2-wsec-domains">
              {domains.map((domain) => (
                <div className="v2-wsec-domain" key={domain}>
                  <Globe2 size={14} strokeWidth={1.7} aria-hidden="true" />
                  <span>{domain}</span>
                  <button
                    type="button"
                    className="v2-set-iconbtn"
                    onClick={() => removeDomain(domain)}
                    aria-label={`Remove ${domain}`}
                    disabled={busy}
                  >
                    <Trash2 size={13} strokeWidth={1.7} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="v2-set-empty v2-wsec-empty">No approved email domains</p>
          )}
          <form className="v2-wsec-adddomain" onSubmit={addDomain}>
            <input
              className="v2-set-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="university.edu"
              aria-label="Email domain"
              disabled={busy || !orgId}
            />
            <button type="submit" className="v2-set-btn primary" disabled={busy || !orgId}>
              <Plus size={14} strokeWidth={1.8} />
              Add domain
            </button>
          </form>
        </div>
      </div>

      <div className="v2-set-group">
        <h2>Authentication methods</h2>
        <p className="v2-set-group__hint">Every workspace uses the same secure sign-in path.</p>
        <div className="v2-set-card">
          <div className="v2-wsec-method">
            <span className="v2-wsec-method__icon" aria-hidden="true"><Shield size={15} strokeWidth={1.7} /></span>
            <div>
              <b>Email, password and passkeys</b>
              <span>Available to every member. Passkeys can be added from Security &amp; access.</span>
            </div>
            <span className="v2-wsec-enabled">Enabled</span>
          </div>
        </div>
      </div>

      <div className="v2-set-group">
        <h2>Integrations &amp; applications</h2>
        <p className="v2-set-group__hint">Review apps and webhooks connected to this workspace.</p>
        <div className="v2-set-card v2-wsec-integrations">
          <div>
            <b>Workspace integrations</b>
            <span>Discord, webhooks and connected services are managed in one place.</span>
          </div>
          <button type="button" className="v2-set-btn secondary" onClick={() => onNavigate?.('Integrations')}>
            Open integrations
          </button>
        </div>
      </div>
    </section>
  );
}
