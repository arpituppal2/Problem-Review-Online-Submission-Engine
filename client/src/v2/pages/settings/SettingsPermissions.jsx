import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import api from '../../../utils/api.js';
import { Dialog } from '../../ui/Dialog.jsx';
import { SkeletonDesk, useDelayedLoading } from '../../ui/Skeleton.jsx';

const FALLBACK_CATALOG = [
  { key: 'problems.create', group: 'Problems', label: 'Create problems' },
  { key: 'problems.editOwn', group: 'Problems', label: 'Edit own problems' },
  { key: 'content.editAny', group: 'Problems', label: 'Edit any problem' },
  { key: 'problems.deleteOwn', group: 'Problems', label: 'Delete own problems' },
  { key: 'problems.deleteAny', group: 'Problems', label: 'Delete any problem' },
  { key: 'problems.archiveOwn', group: 'Problems', label: 'Archive own problems' },
  { key: 'problems.archiveAny', group: 'Problems', label: 'Archive any problem' },
  { key: 'problems.restoreAny', group: 'Problems', label: 'Restore archived problems' },
  { key: 'problems.viewSolutionsAny', group: 'Problems', label: 'See answers and solutions on any problem' },
  { key: 'content.manage', group: 'Problems', label: 'Manage all content operations' },
  { key: 'content.publish', group: 'Problems', label: 'Publish final problem material' },
  { key: 'review.submit', group: 'Review', label: 'Submit reviews' },
  { key: 'review.editOwn', group: 'Review', label: 'Edit own feedback' },
  { key: 'review.deleteOwn', group: 'Review', label: 'Delete own feedback' },
  { key: 'review.deleteAny', group: 'Review', label: "Delete anyone's feedback" },
  { key: 'review.resolveAny', group: 'Review', label: 'Resolve feedback on any problem' },
  { key: 'review.assign', group: 'Review', label: 'Assign problems for review' },
  { key: 'review.seeReviewerNames', group: 'Review', label: 'See reviewer names on blind problems' },
  { key: 'exams.create', group: 'Exams', label: 'Create exams' },
  { key: 'exams.editOwn', group: 'Exams', label: 'Edit own exams' },
  { key: 'exams.editAny', group: 'Exams', label: 'Edit any exam' },
  { key: 'exams.deleteOwn', group: 'Exams', label: 'Delete own exams' },
  { key: 'exams.deleteAny', group: 'Exams', label: 'Delete any exam' },
  { key: 'exams.publish', group: 'Exams', label: 'Publish and unpublish exams' },
  { key: 'exams.assignProblems', group: 'Exams', label: 'Add and reorder problems in exams' },
  { key: 'exams.inviteTestsolvers', group: 'Exams', label: 'Invite testsolvers' },
  { key: 'exams.viewResults', group: 'Exams', label: 'View testsolve results' },
  { key: 'exams.lock', group: 'Exams', label: 'Lock and unlock exams' },
  { key: 'exams.manageAccess', group: 'Exams', label: 'Change exam access lists' },
  { key: 'inventory.view', group: 'Inventory', label: 'Open the problem inventory' },
  { key: 'inventory.export', group: 'Inventory', label: 'Export inventory data' },
  { key: 'inventory.import', group: 'Inventory', label: 'Import problems' },
  { key: 'inventory.bulkEdit', group: 'Inventory', label: 'Bulk edit inventory rows' },
  { key: 'inventory.delete', group: 'Inventory', label: 'Delete inventory rows' },
  { key: 'members.view', group: 'Members', label: 'View members' },
  { key: 'members.viewProfiles', group: 'Members', label: 'View member profiles' },
  { key: 'members.invite', group: 'Members', label: 'Invite members' },
  { key: 'members.approve', group: 'Members', label: 'Approve contributors' },
  { key: 'members.remove', group: 'Members', label: 'Remove members' },
  { key: 'members.changeRole', group: 'Members', label: 'Change member roles' },
  { key: 'members.disable', group: 'Members', label: 'Disable contributors' },
  { key: 'members.assignBelow', group: 'Members', label: 'Manage lower-role access' },
  { key: 'members.passwordReset', group: 'Members', label: 'Generate password reset links' },
  { key: 'roles.manage', group: 'Roles', label: 'Manage roles and permissions' },
  { key: 'roles.create', group: 'Roles', label: 'Create and duplicate roles' },
  { key: 'roles.delete', group: 'Roles', label: 'Delete custom roles' },
  { key: 'workspace.settings', group: 'Workspace', label: 'Manage team settings' },
  { key: 'workspace.theme', group: 'Workspace', label: 'Manage theme and logo' },
  { key: 'workspace.formats', group: 'Workspace', label: 'Manage formats, tags, and answer types' },
  { key: 'workspace.teamCode', group: 'Workspace', label: 'Rotate team code' },
  { key: 'workspace.managementPolicy', group: 'Workspace', label: 'Manage statuses and point rules' },
  { key: 'workspace.integrations', group: 'Workspace', label: 'Manage integrations and webhooks' },
  { key: 'workspace.billing', group: 'Workspace', label: 'Manage plan and billing' },
  { key: 'workspace.support', group: 'Workspace', label: 'Manage support tickets' },
  { key: 'workspace.diagnostics', group: 'Workspace', label: 'View diagnostics' },
  { key: 'workspace.audit', group: 'Workspace', label: 'View the audit log' },
  { key: 'workspace.deletion', group: 'Workspace', label: 'Approve or cancel deletion' },
  { key: 'workspace.managers', group: 'Workspace', label: 'Assign P.R.O.S.E Managers' },
  { key: 'discussions.post', group: 'Discussions', label: 'Post in discussions' },
  { key: 'discussions.moderate', group: 'Discussions', label: 'Moderate discussions' },
  { key: 'discussions.manageBoards', group: 'Discussions', label: 'Manage discussion boards' },
  { key: 'leaderboard.manage', group: 'Points', label: 'Manage contributor points' },
  { key: 'data.export', group: 'Data', label: 'Export workspace data' },
  { key: 'data.audit', group: 'Data', label: 'View permission and role history' },
];

const FALLBACK_PROTECTED = [
  'members.passwordReset',
  'roles.manage',
  'workspace.settings',
  'workspace.theme',
  'workspace.formats',
  'workspace.teamCode',
  'workspace.managementPolicy',
  'workspace.billing',
  'workspace.support',
  'workspace.diagnostics',
  'workspace.deletion',
  'workspace.managers',
];

const FALLBACK_PAGE_KEYS = [
  'dashboard',
  'write',
  'inventory',
  'feedback',
  'exams',
  'discussions',
  'archive',
  'hallOfFame',
  'leaderboard',
  'admin',
];

const PAGE_LABELS = {
  dashboard: 'Dashboard',
  write: 'Write',
  inventory: 'Inventory',
  feedback: 'Review',
  exams: 'Exams',
  discussions: 'Discussions',
  archive: 'Archive',
  hallOfFame: 'Hall of Fame',
  leaderboard: 'Leaderboard',
  admin: 'Admin',
};

const GROUP_ORDER = [
  'Problems',
  'Review',
  'Exams',
  'Inventory',
  'Members',
  'Roles',
  'Workspace',
  'Discussions',
  'Points',
  'Data',
];

const actions = (allowed = []) =>
  Object.fromEntries(FALLBACK_CATALOG.map((entry) => [entry.key, allowed.includes(entry.key)]));

const pages = (allowed = []) =>
  Object.fromEntries(FALLBACK_PAGE_KEYS.map((key) => [key, allowed.includes(key)]));

const FALLBACK_POLICY = {
  roles: [
    {
      id: 'contributor',
      label: 'Contributor',
      badgeColor: '#6B8BAD',
      rank: 10,
      system: true,
      protected: false,
      permissions: {
        pages: pages(['dashboard', 'write', 'inventory', 'discussions', 'leaderboard']),
        actions: actions([
          'problems.create',
          'problems.editOwn',
          'problems.deleteOwn',
          'problems.archiveOwn',
          'review.submit',
          'review.editOwn',
          'review.deleteOwn',
          'inventory.view',
          'inventory.export',
          'discussions.post',
        ]),
        examAccess: { mode: 'all', examIds: [] },
      },
    },
    {
      id: 'admin',
      label: 'Admin',
      badgeColor: '#2774AE',
      rank: 60,
      system: true,
      protected: false,
      permissions: {
        pages: pages([
          'dashboard',
          'write',
          'inventory',
          'feedback',
          'exams',
          'discussions',
          'archive',
          'hallOfFame',
          'leaderboard',
          'admin',
        ]),
        actions: actions([
          'problems.create',
          'problems.editOwn',
          'content.editAny',
          'problems.deleteOwn',
          'problems.deleteAny',
          'problems.archiveOwn',
          'problems.archiveAny',
          'problems.restoreAny',
          'problems.viewSolutionsAny',
          'content.manage',
          'content.publish',
          'review.submit',
          'review.editOwn',
          'review.deleteOwn',
          'review.deleteAny',
          'review.resolveAny',
          'review.assign',
          'review.seeReviewerNames',
          'exams.create',
          'exams.editOwn',
          'exams.editAny',
          'exams.deleteOwn',
          'exams.deleteAny',
          'exams.publish',
          'exams.assignProblems',
          'exams.inviteTestsolvers',
          'exams.viewResults',
          'exams.lock',
          'exams.manageAccess',
          'inventory.view',
          'inventory.export',
          'inventory.import',
          'inventory.bulkEdit',
          'inventory.delete',
          'members.view',
          'members.viewProfiles',
          'members.invite',
          'members.approve',
          'members.remove',
          'members.changeRole',
          'members.disable',
          'members.assignBelow',
          'roles.create',
          'roles.delete',
          'workspace.integrations',
          'workspace.audit',
          'discussions.post',
          'discussions.moderate',
          'discussions.manageBoards',
          'leaderboard.manage',
          'data.export',
          'data.audit',
        ]),
        examAccess: { mode: 'all', examIds: [] },
      },
    },
    {
      id: 'prose_manager',
      label: 'P.R.O.S.E. Manager',
      badgeColor: '#8C6D00',
      rank: 100,
      system: true,
      protected: true,
      permissions: {
        pages: pages(FALLBACK_PAGE_KEYS),
        actions: actions(FALLBACK_CATALOG.map((entry) => entry.key)),
        examAccess: { mode: 'all', examIds: [] },
      },
    },
  ],
};

const slugify = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_ -]/g, '')
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '');

const normalizePolicy = (value) => {
  const source = value && Array.isArray(value.roles) ? value : FALLBACK_POLICY;
  return {
    ...source,
    roles: source.roles.map((role) => ({
      ...role,
      permissions: {
        ...(role.permissions || {}),
        pages: { ...(role.permissions?.pages || {}) },
        actions: { ...(role.permissions?.actions || {}) },
        examAccess: {
          mode: role.permissions?.examAccess?.mode === 'selected' ? 'selected' : 'all',
          examIds: Array.isArray(role.permissions?.examAccess?.examIds)
            ? [...role.permissions.examAccess.examIds]
            : [],
        },
      },
    })),
  };
};

const examAccessOf = (role) =>
  role?.permissions?.examAccess || { mode: 'all', examIds: [] };

export default function SettingsPermissions({ isDemo = false }) {
  const [policy, setPolicy] = useState(null);
  const [catalog, setCatalog] = useState(FALLBACK_CATALOG);
  const [pageKeys, setPageKeys] = useState(FALLBACK_PAGE_KEYS);
  const [protectedActions, setProtectedActions] = useState(FALLBACK_PROTECTED);
  const [exams, setExams] = useState([]);
  const [selectedId, setSelectedId] = useState('admin');
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [roleOpen, setRoleOpen] = useState(false);
  const [roleForm, setRoleForm] = useState({ name: '', baseId: '' });
  const [roleError, setRoleError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    const [rolesResult, examsResult] = await Promise.allSettled([
      api.get('/workspace/roles'),
      api.get('/exams'),
    ]);

    if (rolesResult.status === 'fulfilled') {
      const data = rolesResult.value?.data || {};
      setPolicy(normalizePolicy(data.rolePolicy));
      if (Array.isArray(data.permissionCatalog) && data.permissionCatalog.length) {
        const localByKey = new Map(FALLBACK_CATALOG.map((entry) => [entry.key, entry]));
        const merged = data.permissionCatalog.map((item) => {
          const local = localByKey.get(item.key);
          return local ? { ...item, group: local.group, label: local.label } : item;
        });
        FALLBACK_CATALOG.forEach((entry) => {
          if (!merged.some((item) => item.key === entry.key)) merged.push(entry);
        });
        setCatalog(merged);
      }
      if (Array.isArray(data.pageKeys) && data.pageKeys.length) {
        setPageKeys(data.pageKeys);
      }
      if (Array.isArray(data.protectedPermissions)) {
        setProtectedActions(
          Array.from(new Set([...data.protectedPermissions, ...FALLBACK_PROTECTED]))
        );
      }
    } else if (isDemo) {
      setPolicy(normalizePolicy(FALLBACK_POLICY));
    } else {
      setPolicy(null);
      setError('Could not load workspace permissions.');
    }

    if (examsResult.status === 'fulfilled') {
      const data = examsResult.value?.data;
      const list = Array.isArray(data) ? data : Array.isArray(data?.exams) ? data.exams : [];
      setExams(
        list
          .filter((exam) => exam?.id)
          .map((exam) => ({
            id: String(exam.id),
            name: exam.name || exam.competition || 'Untitled exam',
          }))
      );
    } else {
      setExams([]);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  const selected = useMemo(
    () => policy?.roles?.find((role) => role.id === selectedId) || policy?.roles?.[0] || null,
    [policy, selectedId]
  );

  const { groups, specialEntries } = useMemo(() => {
    const grouped = new Map();
    const specials = [];
    catalog.forEach((action) => {
      if (protectedActions.includes(action.key)) {
        specials.push(action);
        return;
      }
      const key = action.group || 'Workspace';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(action);
    });
    const ordered = [...grouped.entries()].sort(
      (a, b) =>
        (GROUP_ORDER.indexOf(a[0]) === -1 ? 99 : GROUP_ORDER.indexOf(a[0])) -
        (GROUP_ORDER.indexOf(b[0]) === -1 ? 99 : GROUP_ORDER.indexOf(b[0]))
    );
    return { groups: ordered, specialEntries: specials };
  }, [catalog, protectedActions]);

  const needle = filter.trim().toLowerCase();
  const matches = (value) => !needle || String(value || '').toLowerCase().includes(needle);
  const visibleGroups = groups
    .map(([group, entries]) => [
      group,
      entries.filter((entry) => matches(entry.label) || matches(group)),
    ])
    .filter(([, entries]) => entries.length > 0);
  const visibleSpecialEntries = specialEntries.filter(
    (entry) => matches(entry.label) || matches('Special manager permissions')
  );
  const visiblePages = pageKeys.filter(
    (key) => matches(PAGE_LABELS[key] || key) || matches('Access')
  );
  const showExamAccess =
    !needle || matches('Exam access') || matches('exams');

  const updateRole = (updater) => {
    if (!selected) return;
    setDirty(true);
    setStatus('');
    setPolicy((current) => ({
      ...current,
      roles: current.roles.map((role) => (role.id === selected.id ? updater(role) : role)),
    }));
  };

  const setAction = (key, allowed) => {
    if (!selected || selected.protected) return;
    const current = Boolean(selected.permissions?.actions?.[key]);
    if (protectedActions.includes(key) && allowed && !current) {
      const entry = catalog.find((item) => item.key === key);
      const label = entry?.label || key;
      const confirmed = window.confirm(
        `Grant "${label}" to ${selected.label}? This is a special workspace permission reserved for P.R.O.S.E Managers and owners by default.`
      );
      if (!confirmed) return;
    }
    updateRole((role) => ({
      ...role,
      permissions: {
        ...role.permissions,
        actions: { ...role.permissions.actions, [key]: allowed },
      },
    }));
  };

  const setPage = (key, allowed) => {
    if (!selected || selected.protected) return;
    updateRole((role) => ({
      ...role,
      permissions: {
        ...role.permissions,
        pages: { ...role.permissions.pages, [key]: allowed },
      },
    }));
  };

  const setExamMode = (mode) => {
    if (!selected || selected.protected) return;
    updateRole((role) => ({
      ...role,
      permissions: {
        ...role.permissions,
        examAccess: { ...examAccessOf(role), mode },
      },
    }));
  };

  const toggleExam = (examId) => {
    if (!selected || selected.protected) return;
    updateRole((role) => {
      const access = examAccessOf(role);
      const next = access.examIds.map(String).includes(String(examId))
        ? access.examIds.filter((id) => String(id) !== String(examId))
        : [...access.examIds, examId];
      return {
        ...role,
        permissions: {
          ...role.permissions,
          examAccess: { ...access, examIds: next },
        },
      };
    });
  };

  const openRoleDialog = (base) => {
    setRoleForm({
      name: base ? `${base.label} copy` : '',
      baseId: base?.id || '',
    });
    setRoleError('');
    setRoleOpen(true);
  };

  const createRole = () => {
    const name = roleForm.name.trim();
    if (!name) {
      setRoleError('Enter a role name.');
      return;
    }
    const id = slugify(name);
    if (!id) {
      setRoleError('Use letters or numbers in the role name.');
      return;
    }
    if (['owner', 'pending', 'demo'].includes(id)) {
      setRoleError('That role name is reserved.');
      return;
    }
    if (policy.roles.some((role) => role.id === id)) {
      setRoleError('A role with that name already exists.');
      return;
    }
    const base = policy.roles.find((role) => role.id === roleForm.baseId) || null;
    const baseActions = base?.permissions?.actions || {};
    const basePages = base?.permissions?.pages || {};
    const baseExamAccess = base ? examAccessOf(base) : { mode: 'all', examIds: [] };
    const nextRole = {
      id,
      label: name.slice(0, 80),
      description: '',
      badgeColor: base?.badgeColor || '#6B8BAD',
      rank: Math.min(99, (Number(base?.rank) || 30) + 1),
      system: false,
      protected: false,
      permissions: {
        pages: Object.fromEntries(pageKeys.map((key) => [key, Boolean(basePages[key])])),
        actions: Object.fromEntries(
          catalog.map((entry) => [
            entry.key,
            Boolean(baseActions[entry.key]) && !protectedActions.includes(entry.key),
          ])
        ),
        examAccess: {
          mode: baseExamAccess.mode === 'selected' ? 'selected' : 'all',
          examIds: [...(baseExamAccess.examIds || [])],
        },
      },
    };
    setPolicy((current) => ({ ...current, roles: [...current.roles, nextRole] }));
    setSelectedId(id);
    setDirty(true);
    setStatus('');
    setRoleOpen(false);
    setRoleError('');
  };

  const removeRole = () => {
    if (!selected || selected.system || selected.protected) return;
    if (!window.confirm(`Delete the ${selected.label} role?`)) return;
    const remaining = policy.roles.filter((role) => role.id !== selected.id);
    setPolicy((current) => ({ ...current, roles: remaining }));
    setSelectedId(remaining[0]?.id || '');
    setDirty(true);
    setStatus('');
  };

  const save = async () => {
    if (!policy || !dirty || busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const { data } = await api.patch('/workspace/roles', { rolePolicy: policy });
      if (data?.rolePolicy) {
        setPolicy(normalizePolicy(data.rolePolicy));
        setSelectedId((current) =>
          data.rolePolicy.roles?.some((role) => role.id === current)
            ? current
            : data.rolePolicy.roles?.[0]?.id || current
        );
      }
      setDirty(false);
      setStatus('Permissions saved.');
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Could not save permissions.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-set-page v2-set-permissions">
      <header className="v2-set-page__head">
        <div>
          <h1>Permissions</h1>
        </div>
      </header>

      {!policy && loading ? (
        showSkeleton ? <SkeletonDesk label="Loading permissions…" lines={4} /> : null
      ) : !policy ? (
        <p className={error ? 'v2-set-error' : 'v2-set-copy'} role={error ? 'alert' : undefined}>
          {error || 'No roles are available.'}
        </p>
      ) : (
        <>
          <div className="v2-perm-roles" role="tablist" aria-label="Workspace roles">
            {policy.roles.map((role) => (
              <button
                key={role.id}
                type="button"
                role="tab"
                aria-selected={selected?.id === role.id}
                className={`v2-perm-role${selected?.id === role.id ? ' on' : ''}`}
                onClick={() => {
                  setSelectedId(role.id);
                  setStatus('');
                }}
              >
                <i style={{ background: role.badgeColor || 'var(--accent)' }} aria-hidden="true" />
                <span>
                  <b>{role.label}</b>
                </span>
              </button>
            ))}
            <button
              type="button"
              className="v2-perm-role v2-perm-role--new"
              onClick={() => openRoleDialog(null)}
            >
              <Plus size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>
                <b>New role</b>
              </span>
            </button>
          </div>

          <div className="v2-perm-head">
            <h2>{selected?.label || 'Role'} permissions</h2>
            <div className="v2-perm-tools">
              {selected && !selected.protected ? (
                <button
                  type="button"
                  className="v2-set-btn secondary"
                  onClick={() => openRoleDialog(selected)}
                >
                  Duplicate
                </button>
              ) : null}
              {selected && !selected.system && !selected.protected ? (
                <button
                  type="button"
                  className="v2-set-btn secondary"
                  onClick={removeRole}
                  aria-label={`Delete ${selected.label}`}
                >
                  <Trash2 size={13} strokeWidth={1.7} aria-hidden="true" />
                  Delete
                </button>
              ) : null}
              <button
                type="button"
                className="v2-set-btn primary"
                onClick={save}
                disabled={!dirty || busy}
              >
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>

          <label className="v2-perm-filter">
            <Search size={14} strokeWidth={1.7} aria-hidden="true" />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter permissions"
              aria-label="Filter permissions"
            />
          </label>

          <div className="v2-perm-card">
            {visiblePages.length ? (
              <div className="v2-perm-group" key="access">
                <h3>Access</h3>
                {visiblePages.map((key) => {
                  const label = PAGE_LABELS[key] || key;
                  const allowed = selected?.protected ? true : Boolean(selected?.permissions?.pages?.[key]);
                  return (
                    <div className="v2-perm-row" key={`page-${key}`}>
                      <span>{label}</span>
                      <select
                        className="v2-perm-select"
                        value={allowed ? 'allowed' : 'none'}
                        onChange={(event) => setPage(key, event.target.value === 'allowed')}
                        aria-label={`${label} page access for ${selected?.label || 'role'}`}
                        disabled={Boolean(selected?.protected)}
                      >
                        <option value="allowed">Allowed</option>
                        <option value="none">Not allowed</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {visibleGroups.map(([group, entries]) => (
              <div className="v2-perm-group" key={group}>
                <h3>{group}</h3>
                {entries.map((entry) => {
                  const locked =
                    Boolean(selected?.protected) ||
                    (protectedActions.includes(entry.key) &&
                      selected?.permissions?.actions?.[entry.key] !== true);
                  const allowed = selected?.protected
                    ? true
                    : Boolean(selected?.permissions?.actions?.[entry.key]);
                  return (
                    <div className="v2-perm-row" key={entry.key}>
                      <span>{entry.label}</span>
                      <select
                        className="v2-perm-select"
                        value={allowed ? 'allowed' : 'none'}
                        onChange={(event) => setAction(entry.key, event.target.value === 'allowed')}
                        aria-label={`${entry.label} for ${selected?.label || 'role'}`}
                        disabled={locked}
                      >
                        <option value="allowed">Allowed</option>
                        <option value="none">Not allowed</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            ))}

            {visibleSpecialEntries.length ? (
              <div className="v2-perm-group" key="special-permissions">
                <h3>Special manager permissions</h3>
                <p className="v2-set-hint">
                  Only P.R.O.S.E Managers and owners have these by default. Granting one to another role requires confirmation.
                </p>
                {visibleSpecialEntries.map((entry) => {
                  const allowed = selected?.protected
                    ? true
                    : Boolean(selected?.permissions?.actions?.[entry.key]);
                  return (
                    <div className="v2-perm-row" key={entry.key}>
                      <span>
                        {entry.label}
                        <em
                          style={{
                            marginLeft: 8,
                            fontSize: 11,
                            color: 'var(--t3)',
                            fontStyle: 'normal',
                          }}
                        >
                          Special
                        </em>
                      </span>
                      <select
                        className="v2-perm-select"
                        value={allowed ? 'allowed' : 'none'}
                        onChange={(event) => setAction(entry.key, event.target.value === 'allowed')}
                        aria-label={`${entry.label} for ${selected?.label || 'role'}`}
                        disabled={Boolean(selected?.protected)}
                      >
                        <option value="allowed">Allowed</option>
                        <option value="none">Not allowed</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {showExamAccess && selected ? (
              <div className="v2-perm-group" key="exam-access">
                <h3>Exam access</h3>
                <div className="v2-perm-row">
                  <span>Which exams this role can open</span>
                  <select
                    className="v2-perm-select"
                    value={examAccessOf(selected).mode}
                    onChange={(event) => setExamMode(event.target.value)}
                    aria-label={`Exam access for ${selected.label}`}
                    disabled={Boolean(selected.protected)}
                  >
                    <option value="all">All exams</option>
                    <option value="selected">Selected exams</option>
                  </select>
                </div>
                {examAccessOf(selected).mode === 'selected' ? (
                  <div className="v2-perm-exams">
                    {exams.length ? (
                      exams.map((exam) => (
                        <label className="v2-perm-exam" key={exam.id}>
                          <input
                            type="checkbox"
                            checked={examAccessOf(selected).examIds
                              .map(String)
                              .includes(String(exam.id))}
                            onChange={() => toggleExam(exam.id)}
                            disabled={Boolean(selected.protected)}
                          />
                          <span>{exam.name}</span>
                        </label>
                      ))
                    ) : (
                      <p className="v2-perm-empty">No exams in this workspace.</p>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {!visiblePages.length && !visibleGroups.length && !visibleSpecialEntries.length && !showExamAccess ? (
              <div className="v2-perm-row">
                <span>No permissions match this filter.</span>
              </div>
            ) : null}
          </div>

          {status ? (
            <div className="v2-perm-foot">
              <b role="status">{status}</b>
            </div>
          ) : null}
          {error ? <p className="v2-set-error" role="alert">{error}</p> : null}
        </>
      )}

      <Dialog
        open={roleOpen}
        onClose={() => {
          setRoleOpen(false);
          setRoleError('');
        }}
        title="New role"
        footer={
          <>
            <button
              type="button"
              className="v2-set-btn secondary"
              onClick={() => {
                setRoleOpen(false);
                setRoleError('');
              }}
            >
              Cancel
            </button>
            <button type="button" className="v2-set-btn primary" onClick={createRole}>
              Create role
            </button>
          </>
        }
      >
        <label className="v2-set-field" htmlFor="new-role-name">
          <span className="lab">Role name</span>
          <input
            id="new-role-name"
            className="v2-set-input"
            value={roleForm.name}
            onChange={(event) => {
              setRoleForm((current) => ({ ...current, name: event.target.value }));
              setRoleError('');
            }}
            placeholder="Program chair"
          />
        </label>
        <label className="v2-set-field" htmlFor="new-role-base">
          <span className="lab">Start from</span>
          <select
            id="new-role-base"
            className="v2-set-input"
            value={roleForm.baseId}
            onChange={(event) =>
              setRoleForm((current) => ({ ...current, baseId: event.target.value }))
            }
          >
            <option value="">Blank role</option>
            {policy?.roles?.map((role) => (
              <option key={role.id} value={role.id}>
                {role.label}
              </option>
            ))}
          </select>
        </label>
        {roleError ? <p className="v2-set-error" role="alert">{roleError}</p> : null}
      </Dialog>
    </section>
  );
}
