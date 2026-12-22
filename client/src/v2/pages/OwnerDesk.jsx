import React, { Fragment, useEffect, useMemo, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  Gauge,
  HelpCircle,
  LifeBuoy,
  RefreshCcw,
  ScanSearch,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  UserCog,
  UserMinus,
  Users,
  Wrench,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useOptionalDemo } from '../../utils/DemoContext.jsx';
import { getApiErrorMessage } from '../../lib/apiError.js';
import { DEFAULT_PRICING_CONFIG, normalizePricingConfig } from '../../utils/pricing.js';
import { SkeletonTable } from '../ui/Skeleton.jsx';
import './OwnerDesk.css';

const NAV = [
  ['workspaces', 'Workspaces', ShieldCheck],
  ['users', 'Users', Users],
  ['maintenance', 'Maintenance', Wrench],
  ['ratings', 'Ratings', Gauge],
  ['support', 'Support', LifeBuoy],
  ['abuse', 'Abuse', ShieldAlert],
  ['audit', 'Audit', Activity],
  ['integrity', 'Integrity', ScanSearch],
];

const fmtDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtDateTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const dateInputValue = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

const planLabel = (workspace, tiers) => {
  const planId = workspace?.billing?.planId || 'free';
  const tier = (tiers || []).find((entry) => entry.id === planId);
  if (tier?.name) return tier.name;
  return planId === 'free' ? 'Sandbox' : planId.charAt(0).toUpperCase() + planId.slice(1);
};

const accessLabel = (workspace) => {
  const status = workspace?.access?.status || 'active';
  if (status === 'paused') return 'Paused';
  if (status === 'banned') return 'Soft banned';
  return 'Active';
};

const isDeleting = (workspace) =>
  workspace?.deletionStatus === 'pending_deletion' || workspace?.deletionStatus === 'delete_requested';

const DEFAULT_ACCESS_MESSAGE =
  'This workspace is paused by P.R.O.S.E. Contact support to request an unlock.';
const DEFAULT_BAN_MESSAGE =
  'This workspace has been restricted by P.R.O.S.E. Contact support to request an unlock.';

function WorkspaceDrawer({
  workspace,
  tiers,
  busy,
  onSaveBilling,
  onSaveAccess,
  onMessage,
  onAddManager,
  onRemoveManager,
  onCreateRecoveryLink,
  onDelete,
  onCancelDeletion,
  onClose,
}) {
  const billing = workspace.billing || {};
  const [planId, setPlanId] = useState(billing.planId || 'free');
  const [billingStatus, setBillingStatus] = useState(billing.status || 'active');
  const [expiresAt, setExpiresAt] = useState(dateInputValue(billing.expiresAt));
  const [complimentary, setComplimentary] = useState(billing.complimentary === true);
  const [accessStatus, setAccessStatus] = useState(workspace.access?.status || 'active');
  const [accessMessage, setAccessMessage] = useState(workspace.access?.message || '');
  const [accessReason, setAccessReason] = useState(workspace.access?.reason || '');
  const [managerEmail, setManagerEmail] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryLink, setRecoveryLink] = useState('');
  const [recoveryCopied, setRecoveryCopied] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');

  useEffect(() => {
    const nextBilling = workspace.billing || {};
    setPlanId(nextBilling.planId || 'free');
    setBillingStatus(nextBilling.status || 'active');
    setExpiresAt(dateInputValue(nextBilling.expiresAt));
    setComplimentary(nextBilling.complimentary === true);
    setAccessStatus(workspace.access?.status || 'active');
    setAccessMessage(workspace.access?.message || '');
    setAccessReason(workspace.access?.reason || '');
  }, [
    workspace.id,
    workspace.updatedAt,
    workspace.billing,
    workspace.access?.status,
    workspace.access?.message,
    workspace.access?.reason,
  ]);

  const saveBilling = () =>
    onSaveBilling(workspace.id, {
      planId,
      status: billingStatus,
      cycle: billing.cycle || 'monthly',
      expiresAt: expiresAt || null,
      complimentary,
      overrideStripeGuard: true,
    });

  const saveAccess = () => {
    if (
      accessStatus !== 'active' &&
      !window.confirm(
        accessStatus === 'paused'
          ? `Pause ${workspace.name}? Members will lose workspace access until you resume it.`
          : `Soft-ban ${workspace.name}? Members will be blocked and shown your unlock message.`
      )
    ) {
      return;
    }
    const fallback =
      accessStatus === 'paused'
        ? DEFAULT_ACCESS_MESSAGE
        : accessStatus === 'banned'
          ? DEFAULT_BAN_MESSAGE
          : '';
    onSaveAccess(workspace.id, {
      status: accessStatus,
      message: accessMessage.trim() || fallback,
      reason: accessReason.trim(),
    });
  };

  const addManager = () => {
    if (!managerEmail.trim()) return;
    onAddManager(workspace.id, managerEmail.trim());
    setManagerEmail('');
  };

  const issueRecoveryLink = async () => {
    if (!recoveryEmail.trim() || recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const result = await onCreateRecoveryLink?.(workspace.id, recoveryEmail.trim());
      if (result?.resetUrl) {
        setRecoveryLink(result.resetUrl);
        setRecoveryCopied('');
        setRecoveryEmail('');
      }
    } finally {
      setRecoveryBusy(false);
    }
  };

  const copyRecoveryLink = async () => {
    try {
      await navigator.clipboard.writeText(recoveryLink);
      setRecoveryCopied('copied');
    } catch {
      setRecoveryCopied('failed');
    }
  };

  const deleting = isDeleting(workspace);

  return (
    <div className="v2-owner-drawer" aria-label={`Manage ${workspace.name}`}>
      <div className="v2-owner-drawer-head">
        <div>
          <strong>{workspace.name}</strong>
          <span>
            /{workspace.slug} · {workspace.memberCount || 0} members · {workspace.problemCount || 0} problems
          </span>
        </div>
        <button type="button" className="v2-owner-ghost" onClick={onClose}>
          Close
        </button>
      </div>

      {deleting ? (
        <div className="v2-owner-drawer-alert">
          This workspace is in its deletion grace period. It is hidden from members and can be restored until{' '}
          {fmtDateTime(workspace.deletionReversibleUntil)}.
        </div>
      ) : null}

      <div className="v2-owner-drawer-grid">
        <section className="v2-owner-control">
          <h3>Plan grant</h3>
          <p>Set a paid tier manually for a grant, sponsorship, or billing repair.</p>
          <label>
            Plan
            <select value={planId} onChange={(event) => setPlanId(event.target.value)}>
              {(tiers.length ? tiers : DEFAULT_PRICING_CONFIG.tiers).map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.name}
                </option>
              ))}
            </select>
          </label>
          <div className="v2-owner-control-row">
            <label>
              Billing status
              <select value={billingStatus} onChange={(event) => setBillingStatus(event.target.value)}>
                <option value="active">Active</option>
                <option value="trialing">Trialing</option>
                <option value="past_due">Past due</option>
                <option value="canceled">Canceled</option>
              </select>
            </label>
            <label>
              Access ends
              <input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: '6px', margin: '4px 0 8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="v2-owner-ghost"
              style={{ fontSize: '11px', padding: '3px 8px' }}
              onClick={() => {
                const d = new Date();
                d.setDate(d.getDate() + 30);
                setExpiresAt(d.toISOString().slice(0, 10));
                setComplimentary(true);
                setBillingStatus('active');
              }}
            >
              +30d Promo
            </button>
            <button
              type="button"
              className="v2-owner-ghost"
              style={{ fontSize: '11px', padding: '3px 8px' }}
              onClick={() => {
                const d = new Date();
                d.setFullYear(d.getFullYear() + 1);
                setExpiresAt(d.toISOString().slice(0, 10));
                setComplimentary(true);
                setBillingStatus('active');
              }}
            >
              +1yr Promo
            </button>
            <button
              type="button"
              className="v2-owner-ghost"
              style={{ fontSize: '11px', padding: '3px 8px' }}
              onClick={() => {
                setExpiresAt('');
                setComplimentary(true);
                setBillingStatus('active');
              }}
            >
              Indefinite Complimentary
            </button>
          </div>
          <label className="v2-owner-check">
            <input
              type="checkbox"
              checked={complimentary}
              onChange={(event) => setComplimentary(event.target.checked)}
            />
            Complimentary grant — never bill this workspace
          </label>
          <button type="button" className="v2-owner-primary" onClick={saveBilling} disabled={busy}>
            {busy ? 'Saving…' : 'Save plan grant'}
          </button>
          <small>Manual changes override the Stripe guard so grants and repairs are possible.</small>
        </section>

        <section className="v2-owner-control">
          <h3>Workspace access</h3>
          <p>
            Pause stops a workspace temporarily. Soft ban blocks it until you restore access and shows
            members your unlock instruction.
          </p>
          <label>
            Access
            <select value={accessStatus} onChange={(event) => setAccessStatus(event.target.value)}>
              <option value="active">Active</option>
              <option value="paused">Pause workspace</option>
              <option value="banned">Soft ban</option>
            </select>
          </label>
          <label>
            Message members see
            <textarea
              rows={3}
              maxLength={500}
              value={accessMessage}
              onChange={(event) => setAccessMessage(event.target.value)}
              placeholder={
                accessStatus === 'banned' ? DEFAULT_BAN_MESSAGE : DEFAULT_ACCESS_MESSAGE
              }
              disabled={accessStatus === 'active'}
            />
          </label>
          <label>
            Internal reason
            <input
              value={accessReason}
              onChange={(event) => setAccessReason(event.target.value)}
              maxLength={500}
              placeholder="Red-team testing, abuse report, payment review…"
            />
          </label>
          <button type="button" className="v2-owner-primary" onClick={saveAccess} disabled={busy}>
            {busy ? 'Saving…' : accessStatus === 'active' ? 'Restore access' : 'Apply restriction'}
          </button>
        </section>

        <section className="v2-owner-control">
          <h3>Managers</h3>
          <p>Owner-assigned workspace administrators.</p>
          <div className="v2-owner-manager-add">
            <input
              type="email"
              value={managerEmail}
              onChange={(event) => setManagerEmail(event.target.value)}
              placeholder="manager@example.org"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addManager();
                }
              }}
            />
            <button type="button" className="v2-owner-secondary" onClick={addManager} disabled={busy}>
              <UserCog size={13} /> Add
            </button>
          </div>
          <div className="v2-owner-manager-list">
            {(workspace.managers || []).map((manager) => (
              <div key={manager.membershipId || manager.email}>
                <span>{manager.email}</span>
                <button
                  type="button"
                  className="v2-owner-ghost"
                  onClick={() => onRemoveManager(workspace.id, manager)}
                  disabled={busy}
                  aria-label={`Remove ${manager.email}`}
                >
                  <UserMinus size={13} /> Remove
                </button>
              </div>
            ))}
            {!(workspace.managers || []).length ? <small>No manager seats registered.</small> : null}
          </div>
        </section>

        <section className="v2-owner-control v2-owner-recovery">
          <h3>Member account recovery</h3>
          <p>
            Create a one-hour link for an active member who lost their password and team code. They verify
            their registered email, then set both credentials. Changing the team code affects everyone in
            this workspace; you will not see their new credentials.
          </p>
          <label htmlFor={`recovery-email-${workspace.id}`}>Registered member email</label>
          <div className="v2-owner-manager-add">
            <input
              id={`recovery-email-${workspace.id}`}
              type="email"
              autoComplete="off"
              value={recoveryEmail}
              onChange={(event) => setRecoveryEmail(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void issueRecoveryLink();
                }
              }}
              placeholder="member@example.org"
              disabled={busy || recoveryBusy}
            />
            <button
              type="button"
              className="v2-owner-secondary"
              onClick={() => void issueRecoveryLink()}
              disabled={busy || recoveryBusy || !recoveryEmail.trim()}
            >
              {recoveryBusy ? 'Creating…' : 'Create recovery link'}
            </button>
          </div>
          {recoveryLink ? (
            <div className="v2-owner-recovery-link" aria-live="polite">
              <label htmlFor={`recovery-link-${workspace.id}`}>Link to share with the member</label>
              <input
                id={`recovery-link-${workspace.id}`}
                type="url"
                readOnly
                value={recoveryLink}
                onFocus={(event) => event.currentTarget.select()}
              />
              <button type="button" className="v2-owner-ghost" onClick={copyRecoveryLink}>
                {recoveryCopied === 'copied' ? 'Copied link' : 'Copy recovery link'}
              </button>
              {recoveryCopied === 'failed' ? (
                <small role="status">Could not copy automatically. Select the link above and copy it manually.</small>
              ) : (
                <small role="status">Single-use; expires in one hour. Share it directly with the member.</small>
              )}
            </div>
          ) : (
            <small>Only active, approved members of this workspace can receive a recovery link.</small>
          )}
        </section>

        <section className="v2-owner-control">
          <h3>Message managers</h3>
          <p>Deliver an in-app notification and email to every approved manager.</p>
          <textarea
            rows={3}
            maxLength={2000}
            value={messageDraft}
            onChange={(event) => setMessageDraft(event.target.value)}
            placeholder="Your grant has been applied. Here is what changed…"
          />
          <button
            type="button"
            className="v2-owner-secondary"
            onClick={() => {
              if (!messageDraft.trim()) return;
              onMessage(workspace.id, messageDraft.trim());
              setMessageDraft('');
            }}
            disabled={busy || !messageDraft.trim()}
          >
            <Send size={13} /> Send message
          </button>
        </section>
      </div>

      <section className="v2-owner-danger">
        <div>
          <strong>{deleting ? 'Deletion scheduled' : 'Delete workspace'}</strong>
          <p>
            {deleting
              ? 'Restore the workspace before the grace period ends.'
              : 'Starts a reversible 7-day deletion grace period. Members lose access immediately.'}
          </p>
        </div>
        {deleting ? (
          <button type="button" className="v2-owner-secondary" onClick={() => onCancelDeletion(workspace)} disabled={busy}>
            <Undo2 size={13} /> Restore workspace
          </button>
        ) : (
          <button type="button" className="v2-owner-danger-button" onClick={() => onDelete(workspace)} disabled={busy}>
            <Trash2 size={13} /> Delete workspace
          </button>
        )}
      </section>
    </div>
  );
}

/* The last good read outlives the component. A remount used to flash an empty
   panel while it re-read, so the desk looked like it was alternating between
   a skeleton and a blank page; painting the previous answer first makes a
   remount invisible. */
let deskSnapshot = null;

function OwnerDeskBody() {
  const navigate = useNavigate();
  const { user, logout } = useAuth() || {};
  const [section, setSection] = useState('workspaces');
  const [workspaces, setWorkspaces] = useState(() => deskSnapshot?.workspaces || []);
  const [pricing, setPricing] = useState(() => deskSnapshot?.pricing || DEFAULT_PRICING_CONFIG);
  const [tickets, setTickets] = useState(() => deskSnapshot?.tickets || []);
  const [abuse, setAbuse] = useState({ entries: [], activeSuspensions: [], scoutReports: [] });
  const [audit, setAudit] = useState(() => deskSnapshot?.audit || []);
  const [maintenance, setMaintenance] = useState(() => deskSnapshot?.maintenance || false);
  const [query, setQuery] = useState('');
  const [openWorkspaceId, setOpenWorkspaceId] = useState(null);
  const [loading, setLoading] = useState(() => !deskSnapshot);
  /** Re-runs the five opening reads. The panel used to have no way back from
   * a failed load, so a single bad response left it on the skeleton forever. */
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [passwordResetLink, setPasswordResetLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [eloBusy, setEloBusy] = useState(false);
  const [eloSummary, setEloSummary] = useState('');
  const [supportBusy, setSupportBusy] = useState('');
  const [abuseBusy, setAbuseBusy] = useState('');
  const [auditCategory, setAuditCategory] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [integrity, setIntegrity] = useState(null);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [integrityError, setIntegrityError] = useState('');

  const fetchAuditLogs = useCallback(async (cat = auditCategory, q = auditSearch) => {
    try {
      setAuditLoading(true);
      const res = await api.get('/prose-owner/audit-log', {
        params: { category: cat, search: q.trim() || undefined, limit: 100 },
      });
      setAudit(Array.isArray(res.data) ? res.data : res.data?.entries || []);
    } catch (err) {
      console.error('Failed to load audit logs:', err);
    } finally {
      setAuditLoading(false);
    }
  }, [auditCategory, auditSearch]);

  useEffect(() => {
    if (section === 'audit') {
      fetchAuditLogs(auditCategory, auditSearch);
    }
  }, [section, auditCategory, fetchAuditLogs]);

  useEffect(() => {
    if (api?.defaults?.headers?.common) {
      api.defaults.headers.common['x-prose-owner'] = 'true';
    }
    return () => {
      if (api?.defaults?.headers?.common) {
        delete api.defaults.headers.common['x-prose-owner'];
      }
    };
  }, []);

  const [platformUsers, setPlatformUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userActionBusy, setUserActionBusy] = useState('');
  const [userSearch, setUserSearch] = useState('');

  const fetchUsers = useCallback(async (searchQuery = '') => {
    setUsersLoading(true);
    try {
      const res = await api.get('/prose-owner/users', { params: { search: searchQuery } });
      const rows = Array.isArray(res.data) ? res.data : [];
      setPlatformUsers(rows);
    } catch {
      // Fallback to manager users from workspaces if endpoint fails
      setPlatformUsers(
        workspaces.flatMap((w) =>
          (w.managers || []).map((m) => ({
            id: m.id || m.email,
            name: m.name || m.email,
            email: m.email,
            initials: (m.name || m.email || 'U')[0].toUpperCase(),
            isAdmin: false,
            disabled: false,
            sessionVersion: 1,
            createdAt: w.createdAt,
            lastActiveAt: null,
            workspaces: [{ id: w.id, name: w.name, slug: w.slug, role: 'prose_manager' }],
          }))
        )
      );
    } finally {
      setUsersLoading(false);
    }
  }, [workspaces]);

  useEffect(() => {
    if (section === 'users') {
      fetchUsers(userSearch);
    }
  }, [section, fetchUsers, userSearch]);

  const resetUserPassword = async (user) => {
    if (!window.confirm(`Reset password for ${user.name || user.email}? This revokes all active sessions and passkeys, and creates a one-use reset link.`)) return;
    setUserActionBusy(user.id);
    setError('');
    setNotice('');
    setPasswordResetLink('');
    try {
      const res = await api.post(`/prose-owner/users/${user.id}/reset-password`);
      setNotice(res.data?.message || `Password reset link issued for ${user.email}.`);
      if (res.data?.resetUrl) setPasswordResetLink(res.data.resetUrl);
      fetchUsers(userSearch);
      refreshAudit();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset user password.'));
    } finally {
      setUserActionBusy('');
    }
  };

  const revokeUserSessions = async (user) => {
    if (!window.confirm(`Revoke all active sessions for ${user.name || user.email}? They will be forced to log in again.`)) return;
    setUserActionBusy(user.id);
    setError('');
    setNotice('');
    setPasswordResetLink('');
    try {
      const res = await api.post(`/prose-owner/users/${user.id}/revoke-sessions`);
      setNotice(res.data?.message || `Active sessions revoked for ${user.email}.`);
      fetchUsers(userSearch);
      refreshAudit();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not revoke sessions.'));
    } finally {
      setUserActionBusy('');
    }
  };

  const toggleUserStatus = async (user) => {
    const nextDisabled = !user.disabled;
    if (
      !window.confirm(
        nextDisabled
          ? `Suspend ${user.name || user.email}? Their access will be blocked and active sessions revoked.`
          : `Activate ${user.name || user.email}? Their platform access will be restored.`
      )
    ) return;
    setUserActionBusy(user.id);
    setError('');
    setNotice('');
    try {
      const res = await api.post(`/prose-owner/users/${user.id}/status`, { disabled: nextDisabled });
      setNotice(res.data?.message || `User status updated for ${user.email}.`);
      fetchUsers(userSearch);
      refreshAudit();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not update user status.'));
    } finally {
      setUserActionBusy('');
    }
  };

  useEffect(() => {
    document.title = 'Owner panel — P.R.O.S.E.';
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer = 0;
    /* One read that never answers used to hold the whole desk on its skeleton,
       and a burst of retries then made a slow origin slower. Every read is
       bounded, the panel keeps whatever did arrive, and one automatic retry
       covers a blip before the owner is asked to do anything. */
    const READ_TIMEOUT_MS = 15000;
    const RETRY_DELAY_MS = 2500;

    const settled = (request) =>
      new Promise((resolve) => {
        const timer = window.setTimeout(
          () => resolve({ ok: false, error: new Error('The server did not answer in time.') }),
          READ_TIMEOUT_MS
        );
        request.then(
          (value) => {
            window.clearTimeout(timer);
            resolve({ ok: true, value });
          },
          (error) => {
            window.clearTimeout(timer);
            resolve({ ok: false, error });
          }
        );
      });

    const load = async (attempt) => {
      if (cancelled) return;
      setLoading(true);
      const [workspaceRead, maintenanceRead, auditRead, pricingRead, ticketRead] = await Promise.all([
        settled(api.get('/prose-owner/workspaces').then((response) => response.data)),
        settled(api.get('/prose-owner/maintenance').then((response) => response.data)),
        settled(api.get('/prose-owner/audit-log?category=all&limit=30').then((response) => response.data)),
        settled(api.get('/prose-owner/pricing').then((response) => response.data)),
        settled(api.get('/support/tickets').then((response) => response.data)),
      ]);
      if (cancelled) return;

      const failures = [];
      const workspaceRows = workspaceRead.ok && Array.isArray(workspaceRead.value) ? workspaceRead.value : null;
      if (workspaceRows) setWorkspaces(workspaceRows);
      else failures.push('the workspace list');

      const maintenanceActive = maintenanceRead.ok ? maintenanceRead.value?.active === true : null;
      if (maintenanceActive !== null) setMaintenance(maintenanceActive);

      let auditRows = null;
      if (auditRead.ok) {
        auditRows = Array.isArray(auditRead.value) ? auditRead.value : auditRead.value?.entries || [];
        setAudit(auditRows);
      } else {
        failures.push('the audit log');
      }

      let pricingRows = null;
      if (pricingRead.ok) {
        try {
          pricingRows = normalizePricingConfig(pricingRead.value) || DEFAULT_PRICING_CONFIG;
          setPricing(pricingRows);
        } catch {
          pricingRows = null;
        }
      }
      const ticketRows = ticketRead.ok && Array.isArray(ticketRead.value) ? ticketRead.value : null;
      if (ticketRows) setTickets(ticketRows);

      if (failures.length && attempt < 2) {
        retryTimer = window.setTimeout(() => {
          void load(attempt + 1);
        }, RETRY_DELAY_MS);
        return;
      }

      if (failures.length) {
        const firstFailure = [workspaceRead, maintenanceRead, auditRead].find((read) => !read.ok);
        setError(
          getApiErrorMessage(
            firstFailure?.error,
            `Could not load ${failures.join(' or ')}. Retry when the connection settles.`
          )
        );
      } else {
        setError('');
        deskSnapshot = {
          workspaces: workspaceRows || [],
          maintenance: maintenanceActive === true,
          audit: auditRows || [],
          pricing: pricingRows || DEFAULT_PRICING_CONFIG,
          tickets: ticketRows || [],
        };
      }
      setLoading(false);
    };

    void load(1);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [reloadToken]);

  useEffect(() => {
    if (section !== 'abuse') return undefined;
    let cancelled = false;
    setAbuseBusy('loading');
    api.get('/prose-owner/ai-audit')
      .then((response) => {
        if (cancelled) return;
        setAbuse({
          entries: Array.isArray(response.data?.entries) ? response.data.entries : [],
          activeSuspensions: Array.isArray(response.data?.activeSuspensions)
            ? response.data.activeSuspensions
            : [],
          scoutReports: Array.isArray(response.data?.scoutReports)
            ? response.data.scoutReports
            : [],
        });
      })
      .catch((err) => {
        if (!cancelled) setError(getApiErrorMessage(err, 'Could not load AI abuse telemetry.'));
      })
      .finally(() => {
        if (!cancelled) setAbuseBusy('');
      });
    return () => {
      cancelled = true;
    };
  }, [section]);

  const tiers = pricing?.tiers?.length ? pricing.tiers : DEFAULT_PRICING_CONFIG.tiers;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return workspaces;
    return workspaces.filter((workspace) =>
      [
        workspace.name,
        workspace.shortName,
        workspace.slug,
        planLabel(workspace, tiers),
        accessLabel(workspace),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle))
    );
  }, [workspaces, query, tiers]);

  const users = useMemo(
    () =>
      workspaces.flatMap((workspace) =>
        (workspace.managers || []).map((manager) => ({ ...manager, workspace: workspace.name }))
      ),
    [workspaces]
  );

  const totalMembers = workspaces.reduce((sum, workspace) => sum + (workspace.memberCount || 0), 0);
  const restrictedCount = workspaces.filter(
    (workspace) => (workspace.access?.status || 'active') !== 'active'
  ).length;
  const openTickets = tickets.filter((ticket) => ticket.status !== 'closed').length;

  const replaceWorkspace = (updated) =>
    setWorkspaces((previous) =>
      previous.map((workspace) => (workspace.id === updated.id ? updated : workspace))
    );

  const refreshAudit = () =>
    api
      .get('/prose-owner/audit-log?category=all&limit=30')
      .then((response) => setAudit(Array.isArray(response.data) ? response.data : response.data?.entries || []))
      .catch(() => {});

  const runWorkspaceAction = async (action, successMessage) => {
    if (workspaceBusy) return;
    setWorkspaceBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await action();
      if (result) replaceWorkspace(result);
      if (successMessage) setNotice(successMessage);
      refreshAudit();
      return result;
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not update the workspace.'));
      return null;
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const saveBilling = (workspaceId, patch) =>
    runWorkspaceAction(async () => {
      const response = await api.patch(`/prose-owner/workspaces/${workspaceId}/plan`, patch);
      return response.data;
    }, 'Plan grant saved.');

  const saveAccess = (workspaceId, patch) =>
    runWorkspaceAction(async () => {
      const response = await api.patch(`/prose-owner/workspaces/${workspaceId}/access`, patch);
      return response.data;
    }, patch.status === 'active' ? 'Workspace access restored.' : 'Workspace restriction applied.');

  const messageWorkspace = (workspaceId, message) =>
    runWorkspaceAction(async () => {
      const response = await api.post(`/prose-owner/workspaces/${workspaceId}/message`, { message });
      setNotice(`Message delivered to ${response.data?.delivered ?? 0} manager(s).`);
      return null;
    }, '');

  const createRecoveryLink = (workspaceId, email) =>
    runWorkspaceAction(async () => {
      const response = await api.post(
        `/prose-owner/workspaces/${workspaceId}/account-recovery-link`,
        { email },
      );
      return response.data;
    }, 'Recovery link created. Share it directly with the member.');

  const addManager = (workspaceId, email) =>
    runWorkspaceAction(async () => {
      const response = await api.post(`/prose-owner/workspaces/${workspaceId}/managers`, { email });
      return response.data?.workspace || null;
    }, `${email} added as a P.R.O.S.E Manager.`);

  const removeManager = (workspaceId, manager) =>
    runWorkspaceAction(async () => {
      const response = await api.delete(
        `/prose-owner/workspaces/${workspaceId}/managers/${manager.membershipId}`
      );
      return response.data;
    }, `${manager.email} removed from P.R.O.S.E Managers.`);

  const deleteWorkspace = (workspace) => {
    if (
      !window.confirm(
        `Delete ${workspace.name}? This starts a reversible 7-day grace period; members lose access immediately.`
      )
    ) {
      return;
    }
    runWorkspaceAction(async () => {
      const response = await api.post(`/prose-owner/workspaces/${workspace.id}/delete-request`);
      return response.data;
    }, 'Workspace scheduled for deletion.');
  };

  const cancelDeletion = (workspace) => {
    if (!window.confirm(`Restore ${workspace.name} and cancel its scheduled deletion?`)) return;
    runWorkspaceAction(async () => {
      const response = await api.post(`/prose-owner/workspaces/${workspace.id}/cancel-deletion`);
      return response.data;
    }, 'Workspace restored.');
  };

  const toggleMaintenance = async () => {
    if (busy) return;
    const next = !maintenance;
    if (next && !window.confirm('Enable maintenance mode? Public endpoints will return 503.')) return;
    setBusy(true);
    setNotice('');
    try {
      const response = await api.post('/prose-owner/maintenance', { active: next });
      setMaintenance(response.data?.active === true);
      setNotice(`Maintenance mode ${next ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not change maintenance mode.'));
    } finally {
      setBusy(false);
    }
  };

  const runEloReset = async (dryRun) => {
    if (eloBusy) return;
    if (
      !dryRun &&
      !window.confirm(
        "Reset every problem Elo and every person's solver and author Elo from the stored problems, reviews and solve stats? This rewrites ratings across the whole platform."
      )
    ) {
      return;
    }
    setEloBusy(true);
    setNotice('');
    setError('');
    try {
      const response = await api.post('/prose-owner/ratings/reset', dryRun ? { dryRun: true } : {});
      const data = response.data || {};
      setEloSummary(
        `${dryRun ? 'Preview' : 'Reset complete'}: ${data.problems ?? 0} problems and ${data.usersUpdated ?? 0} people, ` +
          `${data.graded ?? 0} graded reviews replayed (${data.ungraded ?? 0} ungraded)` +
          `${dryRun ? ' — nothing written.' : '.'}`
      );
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset Elo ratings.'));
    } finally {
      setEloBusy(false);
    }
  };

  const updateTicket = async (ticket, status) => {
    if (supportBusy) return;
    setSupportBusy(ticket.id);
    setError('');
    try {
      const response = await api.patch(`/support/tickets/${ticket.id}`, { status });
      setTickets((previous) => previous.map((row) => (row.id === ticket.id ? response.data : row)));
      setNotice('Support ticket updated.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not update the ticket.'));
    } finally {
      setSupportBusy('');
    }
  };

  const deleteTicket = async (ticket) => {
    if (!window.confirm('Delete this support inquiry? This removes it from the owner desk.')) return;
    if (supportBusy) return;
    setSupportBusy(ticket.id);
    setError('');
    try {
      await api.delete(`/support/tickets/${ticket.id}`);
      setTickets((previous) => previous.filter((row) => row.id !== ticket.id));
      setNotice('Support inquiry deleted.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not delete the ticket.'));
    } finally {
      setSupportBusy('');
    }
  };

  const resetAiStrike = async (userId) => {
    if (abuseBusy) return;
    setAbuseBusy(userId);
    setError('');
    try {
      const response = await api.post('/prose-owner/ai-strike-reset', { userId });
      setAbuse((previous) => ({
        ...previous,
        activeSuspensions: Array.isArray(response.data?.activeSuspensions)
          ? response.data.activeSuspensions
          : previous.activeSuspensions.filter((entry) => entry.userId !== userId),
      }));
      setNotice('AI suspension lifted and strikes reset.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reset AI strikes.'));
    } finally {
      setAbuseBusy('');
    }
  };

  const signOut = async () => {
    try {
      await logout?.();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  return (
    <div className="v2-owner" data-screen="owner">
      <aside className="v2-owner-side">
        <div className="v2-owner-side-top">
          <Link to="/home" aria-label="Back to workspace">
            <ArrowLeft size={16} /> <span>Back</span>
          </Link>
          <div>
            <Link to="/help" aria-label="Help">
              <HelpCircle size={16} />
            </Link>
            <button
              type="button"
              className="v2-owner-signout"
              onClick={signOut}
              aria-label="Sign out of owner desk"
            >
              <ShieldCheck size={16} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
        <div className="v2-owner-kicker">Owner</div>
        <nav className="v2-owner-nav" aria-label="Owner sections">
          {NAV.map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              className={section === key ? 'is-active' : ''}
              onClick={() => {
                setSection(key);
                setError('');
                setNotice('');
              }}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </nav>
        <div className="v2-owner-account">
          <div>
            <strong>{user?.name || `${user?.firstName || 'Owner'} ${user?.lastName || ''}`.trim() || 'Owner'}</strong>
            <span>Platform owner</span>
          </div>
        </div>
      </aside>

      <main className="v2-owner-main">
        <header className="v2-owner-head">
          <h1>Owner panel</h1>
          <label className="v2-owner-search">
            <Search size={15} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              aria-label="Search owner data"
            />
          </label>
        </header>

        {loading ? <SkeletonTable rows={6} columns={5} label="Loading owner data…" /> : null}
        {error ? (
          <div className="v2-owner-error" role="alert">
            <span>{error}</span>
            <div className="v2-owner-error__actions">
              <button
                type="button"
                className="v2-owner-secondary"
                onClick={() => setReloadToken((token) => token + 1)}
                disabled={loading}
              >
                {loading ? 'Retrying…' : 'Retry'}
              </button>
              <button type="button" className="v2-owner-secondary" onClick={signOut}>
                Sign out
              </button>
            </div>
          </div>
        ) : null}
        {notice ? <div className="v2-owner-notice">{notice}</div> : null}
        {passwordResetLink ? (
          <div className="v2-owner-notice" role="status">
            <span>One-use password reset link (expires in 10 minutes): </span>
            <input
              readOnly
              value={passwordResetLink}
              aria-label="Password reset link"
              onFocus={(event) => event.target.select()}
              style={{ width: '100%', marginTop: 6 }}
            />
            <button
              type="button"
              className="v2-owner-secondary"
              onClick={() => navigator.clipboard?.writeText(passwordResetLink)}
            >
              Copy link
            </button>
          </div>
        ) : null}

        {!loading && section === 'workspaces' ? (
          <>
            <section className="v2-owner-stats" aria-label="Workspace totals">
              <div><strong>{workspaces.length}</strong><span>Workspaces</span></div>
              <div><strong>{totalMembers}</strong><span>Users</span></div>
              <div><strong>{restrictedCount}</strong><span>Paused / banned</span></div>
              <div><strong>{openTickets}</strong><span>Open tickets</span></div>
            </section>
            <div className="v2-owner-table-wrap">
              <table className="v2-owner-table">
                <thead>
                  <tr>
                    <th>Workspace</th>
                    <th>Plan</th>
                    <th>Access</th>
                    <th>Seats</th>
                    <th>Problems</th>
                    <th>Created</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((workspace) => {
                    const deleting = isDeleting(workspace);
                    const status = workspace.access?.status || 'active';
                    return (
                      <Fragment key={workspace.id}>
                        <tr className={openWorkspaceId === workspace.id ? 'is-open' : ''}>
                          <td>
                            <strong>{workspace.name}</strong>
                            <span className="v2-owner-subtle">/{workspace.slug}</span>
                          </td>
                          <td>{planLabel(workspace, tiers)}</td>
                          <td>
                            <span className={`v2-owner-access is-${deleting ? 'deleting' : status}`}>
                              {deleting ? 'Deleting' : accessLabel(workspace)}
                            </span>
                          </td>
                          <td>{workspace.memberCount || 0}</td>
                          <td>{workspace.problemCount || 0}</td>
                          <td>
                            <span title={fmtDateTime(workspace.createdAt)}>{fmtDateTime(workspace.createdAt)}</span>
                          </td>
                          <td className="v2-owner-actions">
                            <button
                              type="button"
                              className="v2-owner-secondary"
                              onClick={() =>
                                setOpenWorkspaceId((current) => (current === workspace.id ? null : workspace.id))
                              }
                              aria-label={`Manage ${workspace.name}`}
                            >
                              {workspace.id === openWorkspaceId ? 'Close' : 'Manage'}
                            </button>
                            <button
                              type="button"
                              className="v2-owner-ghost"
                              style={{ fontSize: '12px', padding: '4px 8px' }}
                              onClick={() => {
                                const nextStatus = status === 'active' ? 'paused' : 'active';
                                saveAccess(workspace.id, {
                                  status: nextStatus,
                                  message: nextStatus === 'paused' ? 'Workspace paused by owner.' : '',
                                  reason: 'Quick toggle from owner desk',
                                });
                              }}
                              title={status === 'active' ? 'Pause workspace' : 'Restore active access'}
                              disabled={workspaceBusy}
                            >
                              {status === 'active' ? 'Pause' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                        {openWorkspaceId === workspace.id ? (
                          <tr>
                            <td colSpan={7}>
                              <WorkspaceDrawer
                                workspace={workspace}
                                tiers={tiers}
                                busy={workspaceBusy}
                                onSaveBilling={saveBilling}
                                onSaveAccess={saveAccess}
                                onMessage={messageWorkspace}
                                onAddManager={addManager}
                                onRemoveManager={removeManager}
                                onCreateRecoveryLink={createRecoveryLink}
                                onDelete={deleteWorkspace}
                                onCancelDeletion={cancelDeletion}
                                onClose={() => setOpenWorkspaceId(null)}
                              />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                  {!filtered.length ? (
                    <tr><td colSpan={7} className="v2-owner-empty">No workspaces match this search.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {!loading && section === 'users' ? (
          <section className="v2-owner-panel v2-owner-panel--wide">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h2>Platform Users</h2>
                <p className="v2-owner-copy" style={{ margin: '4px 0 0' }}>
                  Manage account status, revoke hijacked sessions, and initiate password resets across all workspaces.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="Search users by name, email, or org…"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  style={{
                    padding: '6px 12px',
                    fontSize: '12px',
                    borderRadius: 'var(--radius-sm, 6px)',
                    border: '1px solid var(--line)',
                    background: 'var(--bg-inset, rgba(255,255,255,0.03))',
                    color: 'var(--t1)',
                    width: '260px',
                  }}
                />
                <button
                  type="button"
                  className="v2-owner-secondary"
                  onClick={() => fetchUsers(userSearch)}
                  disabled={usersLoading}
                >
                  <RefreshCcw size={13} className={usersLoading ? 'spin' : ''} /> {usersLoading ? 'Loading…' : 'Refresh'}
                </button>
              </div>
            </div>

            <div className="v2-owner-table-wrap">
              <table className="v2-owner-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Workspaces & Role</th>
                    <th>Status</th>
                    <th>Sessions</th>
                    <th>Joined</th>
                    <th>Last Active</th>
                    <th aria-label="Actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {platformUsers.map((u) => {
                    const isBusy = userActionBusy === u.id;
                    return (
                      <tr key={u.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div style={{
                              width: '28px',
                              height: '28px',
                              borderRadius: '50%',
                              background: u.isAdmin ? 'var(--color-accent, #6366f1)' : 'var(--surface-sunken, #2a2a2e)',
                              color: '#ffffff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '11px',
                              fontWeight: 600,
                              flexShrink: 0,
                            }}>
                              {u.initials || 'U'}
                            </div>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <strong>{u.name}</strong>
                                {u.isAdmin && (
                                  <span style={{
                                    fontSize: '9.5px',
                                    fontWeight: 700,
                                    padding: '1px 5px',
                                    borderRadius: '3px',
                                    background: 'rgba(99, 102, 241, 0.2)',
                                    color: 'var(--color-accent, #6366f1)',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.04em'
                                  }}>
                                    Admin
                                  </span>
                                )}
                              </div>
                              <span className="v2-owner-subtle">{u.email}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          {u.workspaces?.length ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              {u.workspaces.map((w, idx) => (
                                <span key={idx} style={{ fontSize: '11.5px' }}>
                                  <strong>{w.name}</strong> <span style={{ color: 'var(--t3)' }}>({w.role || 'member'})</span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--t3)', fontSize: '11.5px' }}>None</span>
                          )}
                        </td>
                        <td>
                          <span className={`v2-owner-access is-${u.disabled ? 'banned' : 'active'}`}>
                            {u.disabled ? 'Suspended' : 'Active'}
                          </span>
                        </td>
                        <td>
                          <span style={{ fontFamily: 'var(--mono)', fontSize: '11px', color: 'var(--t2)' }}>
                            v{u.sessionVersion ?? 1}
                          </span>
                        </td>
                        <td>
                          <span title={fmtDateTime(u.createdAt)} style={{ fontSize: '11.5px' }}>
                            {fmtDateTime(u.createdAt)}
                          </span>
                        </td>
                        <td>
                          <span title={fmtDateTime(u.lastActiveAt)} style={{ fontSize: '11.5px', color: u.lastActiveAt ? 'var(--t1)' : 'var(--t3)' }}>
                            {u.lastActiveAt ? fmtDateTime(u.lastActiveAt) : 'Never'}
                          </span>
                        </td>
                        <td className="v2-owner-actions">
                          <button
                            type="button"
                            className="v2-owner-ghost"
                            style={{ fontSize: '11px', padding: '3px 8px' }}
                            onClick={() => resetUserPassword(u)}
                            disabled={isBusy}
                            title="Reset password and invalidate tokens"
                          >
                            Reset Password
                          </button>
                          <button
                            type="button"
                            className="v2-owner-ghost"
                            style={{ fontSize: '11px', padding: '3px 8px' }}
                            onClick={() => revokeUserSessions(u)}
                            disabled={isBusy}
                            title="Kick user from all active sessions"
                          >
                            Revoke Sessions
                          </button>
                          <button
                            type="button"
                            className={u.disabled ? 'v2-owner-secondary' : 'v2-owner-danger-button'}
                            style={{ fontSize: '11px', padding: '3px 8px' }}
                            onClick={() => toggleUserStatus(u)}
                            disabled={isBusy}
                            title={u.disabled ? 'Restore user access' : 'Suspend user account'}
                          >
                            {u.disabled ? 'Activate' : 'Suspend'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {!platformUsers.length && !usersLoading ? (
                    <tr>
                      <td colSpan={7} className="v2-owner-empty">
                        No users match this search.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {!loading && section === 'maintenance' ? (
          <section className="v2-owner-panel">
            <h2>Maintenance</h2>
            <p className="v2-owner-copy">
              When maintenance is on, public endpoints return 503 and only owners keep access.
            </p>
            <div className="v2-owner-switch-row">
              <strong>Platform maintenance: {maintenance ? 'On' : 'Off'}</strong>
              <button type="button" onClick={toggleMaintenance} disabled={busy}>
                {busy ? 'Saving…' : maintenance ? 'Turn off' : 'Turn on'}
              </button>
            </div>
          </section>
        ) : null}

        {!loading && section === 'ratings' ? (
          <section className="v2-owner-panel">
            <h2>Ratings</h2>
            <p className="v2-owner-copy">
              Rebuilds every problem Elo and every person&apos;s solver and author Elo from the stored
              evidence: each problem creation and every review, replayed in time order on the same
              engine the live routes use. Nothing is blanked, no model is called, so the 40 RPM
              budget is untouched and two runs over the same data give the same numbers. Author Elo
              comes from the author&apos;s own problems — endorsements, the reviewers&apos; creativity and
              quality averages, and the calibration gap of the graded ones — so an author nobody has
              reviewed yet is still rated from their work.
            </p>
            <div className="v2-owner-switch-row">
              <strong>{eloSummary || 'No reset run in this session.'}</strong>
              <button type="button" onClick={() => runEloReset(true)} disabled={eloBusy}>
                {eloBusy ? 'Working…' : 'Preview'}
              </button>
              <button type="button" onClick={() => runEloReset(false)} disabled={eloBusy}>
                Reset every Elo
              </button>
            </div>
          </section>
        ) : null}

        {!loading && section === 'support' ? (
          <section className="v2-owner-panel v2-owner-panel--wide">
            <div className="v2-owner-section-head">
              <div>
                <h2>Support inquiries</h2>
                <p className="v2-owner-copy">
                  Public contact messages. Close or delete spam; workspace members still use their own
                  support route.
                </p>
              </div>
              <Link className="v2-owner-link-button" to="/contact">Open public form</Link>
            </div>
            <div className="v2-owner-ticket-list">
              {tickets.map((ticket) => (
                <article key={ticket.id} className="v2-owner-ticket">
                  <div className="v2-owner-ticket-head">
                    <strong>{ticket.subject || 'Support request'}</strong>
                    <span>{ticket.status || 'open'} · {fmtDateTime(ticket.createdAt)}</span>
                  </div>
                  <p>{ticket.body || ticket.messages?.[0]?.body || 'No message body.'}</p>
                  <div className="v2-owner-ticket-actions">
                    {ticket.status !== 'closed' ? (
                      <button
                        type="button"
                        className="v2-owner-secondary"
                        onClick={() => updateTicket(ticket, 'closed')}
                        disabled={supportBusy === ticket.id}
                      >
                        Mark closed
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="v2-owner-secondary"
                        onClick={() => updateTicket(ticket, 'open')}
                        disabled={supportBusy === ticket.id}
                      >
                        Reopen
                      </button>
                    )}
                    <button
                      type="button"
                      className="v2-owner-danger-button"
                      onClick={() => deleteTicket(ticket)}
                      disabled={supportBusy === ticket.id}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                </article>
              ))}
              {!tickets.length ? <p className="v2-owner-copy">No support inquiries.</p> : null}
            </div>
          </section>
        ) : null}

        {!loading && section === 'abuse' ? (
          <section className="v2-owner-panel v2-owner-panel--wide">
            <h2>AI abuse</h2>
            <p className="v2-owner-copy">
              Accounts that repeatedly hammer AI endpoints are suspended automatically. Reset a strike
              only after reviewing the activity.
            </p>
            <div className="v2-owner-abuse-list">
              {abuse.activeSuspensions.map((suspension) => (
                <div key={suspension.userId} className="v2-owner-abuse-row">
                  <div>
                    <strong>User {suspension.userId}</strong>
                    <span>
                      Strike {suspension.strikes ?? '—'} · {suspension.durationLabel || 'suspension'} ·{' '}
                      {suspension.remainingFormatted || 'active'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="v2-owner-secondary"
                    onClick={() => resetAiStrike(suspension.userId)}
                    disabled={abuseBusy === suspension.userId}
                  >
                    <RefreshCcw size={13} /> Reset strikes
                  </button>
                </div>
              ))}
              {abuseBusy === 'loading' ? <p className="v2-owner-copy">Loading abuse telemetry…</p> : null}
              {!abuseBusy && !abuse.activeSuspensions.length ? (
                <p className="v2-owner-copy">No active AI suspensions.</p>
              ) : null}
            </div>
            {abuse.scoutReports?.length ? (
              <div className="v2-owner-audit">
                <h3>Reported SCOUT replies</h3>
                {abuse.scoutReports.slice(0, 20).map((report) => (
                  <div key={report.id}>
                    <strong>
                      {report.reason || 'Report'} · {report.pageKind || 'unknown'}
                      {report.problemId ? ` · ${report.problemId}` : ''}
                    </strong>
                    <p>{report.note || report.message}</p>
                    <p>{report.reply ? report.reply.slice(0, 220) : 'No reply text.'}</p>
                    <span>{fmtDateTime(report.createdAt)}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {abuse.entries.length ? (
              <div className="v2-owner-audit">
                <h3>Recent AI activity</h3>
                {abuse.entries.slice(0, 20).map((entry, index) => (
                  <div key={entry.id || index}>
                    <strong>{entry.eventType || 'ai.event'}</strong>
                    <p>{entry.message || entry.detail || ''}</p>
                    <span>{fmtDateTime(entry.createdAt)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {!loading && section === 'integrity' ? (
          <section className="v2-owner-panel v2-owner-panel--wide">
            <div className="v2-owner-section-head">
              <div>
                <h2>Key integrity</h2>
                <p className="v2-owner-copy">
                  Reads every problem and every revision on the platform and reports the shapes a
                  wrong or missing key leaves behind: the same answer and solution on two different
                  statements, a revision that changed only the key, a solution emptied by an edit,
                  and problems with no history to restore from. It is read-only, it changes
                  nothing, and no solution text leaves the server.
                </p>
              </div>
              <button
                type="button"
                disabled={integrityBusy}
                onClick={async () => {
                  setIntegrityBusy(true);
                  setIntegrityError('');
                  try {
                    const response = await api.get('/prose-owner/data-integrity', {
                      params: { refresh: 1 },
                    });
                    setIntegrity(response.data);
                  } catch (err) {
                    setIntegrityError(getApiErrorMessage(err, 'Could not run the sweep.'));
                  } finally {
                    setIntegrityBusy(false);
                  }
                }}
              >
                {integrityBusy ? 'Sweeping…' : 'Run sweep'}
              </button>
            </div>

            {integrityError ? (
              <div className="v2-owner-error" role="alert">
                {integrityError}
              </div>
            ) : null}

            {integrity ? (
              <>
                <section className="v2-owner-stats" aria-label="Integrity totals">
                  <div><strong>{integrity.totals.duplicateKeyGroups}</strong><span>Shared keys</span></div>
                  <div><strong>{integrity.totals.keySwapRevisions}</strong><span>Key-only edits</span></div>
                  <div><strong>{integrity.totals.emptiedSolutions}</strong><span>Emptied</span></div>
                  <div><strong>{integrity.totals.problemsWithoutHistory}</strong><span>No history</span></div>
                </section>
                <p className="v2-owner-copy">
                  {integrity.totals.problems.toLocaleString()} problems and{' '}
                  {integrity.totals.revisions.toLocaleString()} revisions in{' '}
                  {integrity.totals.organizations.toLocaleString()} workspaces,{' '}
                  {integrity.cached ? 'from the sweep cached at ' : 'swept at '}
                  {fmtDate(integrity.generatedAt)}.
                </p>

                {integrity.duplicateKeys.length ? (
                  <div className="v2-owner-table-wrap">
                    <table
                      className="v2-owner-table v2-owner-table--records"
                      aria-label="Problems sharing a key"
                    >
                      <thead>
                        <tr>
                          <th>Shared key</th>
                          <th>Problems carrying it</th>
                          <th>Workspace</th>
                        </tr>
                      </thead>
                      <tbody>
                        {integrity.duplicateKeys.map((group) => (
                          <tr key={group.fingerprint}>
                            <td data-label="Shared key">
                              <strong>{group.fingerprint}</strong>
                              <span className="v2-owner-subtle">
                                answer {group.problems[0]?.answer || '—'}
                              </span>
                            </td>
                            <td data-label="Problems">
                              {group.problems.map((problem) => (
                                <Link key={problem.id} to={`/problems/${problem.id}`}>
                                  {problem.displayId}
                                </Link>
                              ))}
                            </td>
                            <td data-label="Workspace">
                              {[...new Set(group.problems.map((p) => p.organizationName || '—'))].join(
                                ', '
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="v2-owner-copy">No problem shares another problem&apos;s key.</p>
                )}

                {integrity.keySwaps.length ? (
                  <div className="v2-owner-table-wrap">
                    <table
                      className="v2-owner-table v2-owner-table--records"
                      aria-label="Revisions that changed only the key"
                    >
                      <thead>
                        <tr>
                          <th>Problem</th>
                          <th>Version</th>
                          <th>What changed</th>
                          <th>By</th>
                          <th>When</th>
                        </tr>
                      </thead>
                      <tbody>
                        {integrity.keySwaps.map((swap) => (
                          <tr key={`${swap.problemId}-${swap.version}`}>
                            <td data-label="Problem">
                              <Link to={`/problems/${swap.problemId}`}>{swap.displayId}</Link>
                              <span className="v2-owner-subtle">{swap.organizationName || '—'}</span>
                            </td>
                            <td data-label="Version">v{swap.version}</td>
                            <td data-label="What changed">
                              {[swap.solutionChanged ? 'solution' : null, swap.answerChanged ? 'answer' : null]
                                .filter(Boolean)
                                .join(' + ')}
                            </td>
                            <td data-label="By">
                              <span className="v2-owner-id">{swap.userId}</span>
                            </td>
                            <td data-label="When">{fmtDateTime(swap.at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {integrity.emptiedSolutions.length ? (
                  <div className="v2-owner-table-wrap">
                    <table
                      className="v2-owner-table v2-owner-table--records"
                      aria-label="Solutions emptied by an edit"
                    >
                      <thead>
                        <tr>
                          <th>Problem</th>
                          <th>Version</th>
                          <th>Lost</th>
                          <th>By</th>
                          <th>When</th>
                        </tr>
                      </thead>
                      <tbody>
                        {integrity.emptiedSolutions.map((empty) => (
                          <tr key={`${empty.problemId}-${empty.version}`}>
                            <td data-label="Problem">
                              <Link to={`/problems/${empty.problemId}`}>{empty.displayId}</Link>
                              <span className="v2-owner-subtle">{empty.organizationName || '—'}</span>
                            </td>
                            <td data-label="Version">v{empty.version}</td>
                            <td data-label="Lost">{empty.lostLength} chars</td>
                            <td data-label="By">
                              <span className="v2-owner-id">{empty.userId}</span>
                            </td>
                            <td data-label="When">{fmtDateTime(empty.at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {integrity.noHistory?.length ? (
                  <div className="v2-owner-table-wrap">
                    <table
                      className="v2-owner-table v2-owner-table--records"
                      aria-label="Problems with no history"
                    >
                      <thead>
                        <tr>
                          <th>Problem</th>
                          <th>Workspace</th>
                          <th>Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {integrity.noHistory.map((item) => (
                          <tr key={item.id}>
                            <td data-label="Problem">
                              <Link to={`/problems/${item.id}`}>{item.displayId}</Link>
                            </td>
                            <td data-label="Workspace">{item.organizationName || '—'}</td>
                            <td data-label="Created">{fmtDate(item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="v2-owner-copy">No sweep in this session. Run one to see the full list.</p>
            )}
          </section>
        ) : null}

        {!loading && section === 'audit' ? (
          <section className="v2-owner-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
              <h2>Security & Platform Audit</h2>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="Filter logs or search message…"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') fetchAuditLogs(auditCategory, auditSearch);
                  }}
                  style={{
                    padding: '6px 12px',
                    fontSize: '12px',
                    borderRadius: 'var(--radius-sm, 6px)',
                    border: '1px solid var(--line)',
                    background: 'var(--bg-inset, rgba(255,255,255,0.03))',
                    color: 'var(--t1)',
                  }}
                />
                <button
                  type="button"
                  className="v2-owner-secondary"
                  onClick={() => fetchAuditLogs(auditCategory, auditSearch)}
                  disabled={auditLoading}
                >
                  <RefreshCcw size={13} className={auditLoading ? 'spin' : ''} /> {auditLoading ? 'Loading…' : 'Refresh'}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px', marginBottom: '16px', flexWrap: 'wrap' }}>
              {[
                ['all', 'All Events'],
                ['owner', 'Owner Actions'],
                ['auth', 'Auth & Sessions'],
                ['compile', 'TeX & Compile'],
                ['errors', 'Errors & Crashes'],
                ['ai', 'AI Activity'],
              ].map(([cat, label]) => (
                <button
                  key={cat}
                  type="button"
                  className={auditCategory === cat ? 'v2-owner-primary' : 'v2-owner-ghost'}
                  style={{ fontSize: '12px', padding: '4px 10px' }}
                  onClick={() => {
                    setAuditCategory(cat);
                    fetchAuditLogs(cat, auditSearch);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="v2-owner-audit">
              {audit.map((entry, index) => {
                const entryId = entry.id || index;
                const isExpanded = expandedAuditId === entryId;
                const hasMeta = entry.metadata && Object.keys(entry.metadata).length > 0;
                return (
                  <div key={entryId} style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <span style={{
                          fontFamily: 'var(--mono)',
                          fontSize: '11px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: entry.severity === 'error' ? 'rgba(239, 68, 68, 0.15)' : 'var(--bg-inset, rgba(255,255,255,0.06))',
                          color: entry.severity === 'error' ? 'var(--red, #ef4444)' : 'var(--t1)',
                          border: '1px solid var(--line)'
                        }}>
                          {entry.eventType || 'event'}
                        </span>
                        {entry.actorName ? (
                          <span style={{ fontSize: '11px', color: 'var(--t2)', fontWeight: 500 }}>
                            by {entry.actorName}
                          </span>
                        ) : null}
                      </div>
                      <span title={fmtDateTime(entry.createdAt)} style={{ color: 'var(--t3)', fontSize: '11px' }}>
                        {fmtDateTime(entry.createdAt)}
                      </span>
                    </div>

                    <p style={{ margin: '6px 0', color: 'var(--t2)', fontSize: '13px' }}>
                      {entry.message || entry.detail || 'No description provided.'}
                    </p>

                    {hasMeta ? (
                      <div>
                        <button
                          type="button"
                          className="v2-owner-ghost"
                          style={{ fontSize: '11px', padding: '2px 6px', marginTop: '4px' }}
                          onClick={() => setExpandedAuditId(isExpanded ? null : entryId)}
                        >
                          {isExpanded ? 'Hide metadata' : 'Inspect metadata'}
                        </button>
                        {isExpanded ? (
                          <pre style={{
                            margin: '8px 0 0',
                            padding: '8px 12px',
                            background: 'var(--bg-inset, rgba(0,0,0,0.4))',
                            borderRadius: '4px',
                            fontSize: '11px',
                            fontFamily: 'var(--mono)',
                            color: 'var(--t2)',
                            overflowX: 'auto',
                            maxHeight: '240px',
                          }}>
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {!audit.length && !auditLoading ? (
                <p className="v2-owner-copy" style={{ padding: '24px 0' }}>No audit entries match the current filter.</p>
              ) : null}
              {auditLoading ? (
                <p className="v2-owner-copy" style={{ padding: '24px 0' }}>Loading audit logs…</p>
              ) : null}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}

export default function OwnerDesk() {
  const demo = useOptionalDemo();
  if (demo?.isDemo) {
    return (
      <div className="v2-owner" data-screen="owner">
        <main className="v2-owner-main">
          <header className="v2-owner-head">
            <h1>Owner panel</h1>
          </header>
          <section className="v2-owner-panel">
            <h2>Not available in the public demo</h2>
            <p className="v2-owner-copy">
              The owner control panel is private. Sign in with an owner account to use it.
            </p>
            <Link className="v2-owner-link-button" to="/home">
              Back to workspace
            </Link>
          </section>
        </main>
      </div>
    );
  }
  return <OwnerDeskBody />;
}
