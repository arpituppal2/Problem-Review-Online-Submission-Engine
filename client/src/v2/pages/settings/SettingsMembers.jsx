import { useEffect, useState } from 'react';
import { ChevronDown, Download, Mail, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import api from '../../../utils/api.js';
import { Dialog } from '../../ui/Dialog.jsx';
import UserLink from '../../components/UserLink.jsx';
import { Skeleton, useDelayedLoading } from '../../ui/Skeleton.jsx';

const DEMO_NOW = Date.now();
const demoSeen = (minutesAgo) => new Date(DEMO_NOW - minutesAgo * 60 * 1000).toISOString();

const DEMO_MEMBERS = [
  { id: 'm0-pending-1', name: 'Devon Smith', email: 'devon.smith@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'DS', joined: 'Yesterday', status: 'pending' },
  { id: 'm0-pending-2', name: 'Elena Rostova', email: 'elena.rostova@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'ER', joined: '3 days ago', status: 'pending' },
  { id: 'm1', name: 'Jordan Lee', email: 'jordan@riverside.edu', role: 'Director', rawRole: 'prose_manager', initials: 'JL', joined: 'March 2024', lastActiveAt: demoSeen(2), status: 'approved' },
  { id: 'm2', name: 'Alice Chen', email: 'alice.chen@riverside.edu', role: 'Director', rawRole: 'prose_manager', initials: 'AC', joined: 'April 2024', lastActiveAt: demoSeen(42), status: 'approved' },
  { id: 'm3', name: 'Ben Okafor', email: 'ben.okafor@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'BO', joined: 'May 2024', lastActiveAt: demoSeen(180), status: 'approved' },
  { id: 'm4', name: 'Chloe Park', email: 'chloe.park@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'CP', joined: 'June 2024', lastActiveAt: demoSeen(2 * 24 * 60), status: 'approved' },
  { id: 'm5', name: 'Rohan Mehta', email: 'rohan.mehta@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'RM', joined: 'July 2024', lastActiveAt: demoSeen(5 * 24 * 60), status: 'approved' },
  { id: 'm6', name: 'David Reyes', email: 'david.reyes@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'DR', joined: 'August 2024', lastActiveAt: demoSeen(8 * 24 * 60), status: 'approved' },
  { id: 'm7', name: 'Maya Lin', email: 'maya.lin@riverside.edu', role: 'Reviewer', rawRole: 'reviewer', initials: 'ML', joined: 'September 2024', lastActiveAt: demoSeen(12 * 24 * 60), status: 'approved' },
  { id: 'm8', name: 'Arpit Uppal', email: 'arpit@riverside.edu', role: 'Director', rawRole: 'prose_manager', initials: 'AU', joined: 'October 2024', lastActiveAt: demoSeen(20 * 24 * 60), status: 'approved' },
  { id: 'm9', name: 'Eva Fischer', email: 'eva.fischer@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'EF', joined: 'September 2024', lastActiveAt: demoSeen(75), status: 'approved' },
  { id: 'm10', name: 'Farah Malik', email: 'farah.malik@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'FM', joined: 'September 2024', lastActiveAt: demoSeen(6 * 60), status: 'approved' },
  { id: 'm11', name: 'Gabriel Stone', email: 'gabriel.stone@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'GS', joined: 'October 2024', lastActiveAt: demoSeen(4 * 24 * 60), status: 'approved' },
  { id: 'm12', name: 'Hana Ito', email: 'hana.ito@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'HI', joined: 'October 2024', lastActiveAt: demoSeen(9 * 24 * 60), status: 'approved' },
  { id: 'm13', name: 'Isaac Mendez', email: 'isaac.mendez@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'IM', joined: 'October 2024', lastActiveAt: demoSeen(15 * 24 * 60), status: 'approved' },
  { id: 'm14', name: 'Jules Kim', email: 'jules.kim@riverside.edu', role: 'Writer', rawRole: 'contributor', initials: 'JK', joined: 'October 2024', lastActiveAt: demoSeen(22 * 24 * 60), status: 'approved' },
];

const DEMO_TEAMS = [
  {
    id: 'demo-team-algebra',
    name: 'Algebra',
    description: 'Algebra and number theory drafting',
    color: '#8b5cf6',
    members: [
      { id: 'dtm-1', userId: 'm1', user: { id: 'm1', firstName: 'Jordan' } },
      { id: 'dtm-2', userId: 'm4', user: { id: 'm4', firstName: 'Chloe' } },
    ],
    memberCount: 2,
    createdAt: '2024-08-22T00:00:00.000Z',
  },
  {
    id: 'demo-team-geometry',
    name: 'Geometry',
    description: 'Geometry, combinatorics and proof review',
    color: '#f59e0b',
    members: [{ id: 'dtm-3', userId: 'm3', user: { id: 'm3', firstName: 'Ben' } }],
    memberCount: 1,
    createdAt: '2024-09-04T00:00:00.000Z',
  },
];

const ROLE_LABELS = {
  prose_manager: 'Director',
  owner: 'Owner',
  admin: 'Director',
  director: 'Director',
  reviewer: 'Reviewer',
  contributor: 'Writer',
  member: 'Writer',
  newbie: 'Newbie',
};

const humanizeRole = (role) =>
  String(role || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim() || 'Writer';

const roleLabel = (role) => ROLE_LABELS[role] || humanizeRole(role);

// Built-in labels keep the workspace's written language (Writer, Reviewer,
// Director). Roles created in Settings → Permissions are merged in from the
// live policy, so a custom role can be assigned from the same row or editor.
const BASE_ROLE_OPTIONS = [
  { id: 'newbie', label: 'Newbie' },
  { id: 'contributor', label: 'Writer' },
  { id: 'reviewer', label: 'Reviewer' },
  { id: 'admin', label: 'Admin' },
  { id: 'prose_manager', label: 'Director' },
];

const mergeRoleOptions = (roles) => {
  const merged = new Map(BASE_ROLE_OPTIONS.map((role) => [role.id, role]));
  (Array.isArray(roles) ? roles : []).forEach((role) => {
    if (!role?.id) return;
    const base = merged.get(role.id);
    merged.set(role.id, {
      id: role.id,
      label: base?.label || role.label || role.id,
    });
  });
  return [...merged.values()];
};

const initialsFor = (member) => {
  const user = member?.user || member || {};
  const first = user.firstName || '';
  const last = user.lastName || '';
  return (
    user.initials ||
    member?.initials ||
    `${first[0] || ''}${last[0] || ''}`.toUpperCase() ||
    (user.name || 'M')[0].toUpperCase()
  ).slice(0, 3);
};

const displayName = (member) => {
  const user = member?.user || member || {};
  const name = user.name || [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || 'Member';
};

const normalizeMember = (member, fallback = null) => {
  const user = member?.user || member || {};
  const rawRole = member?.rawRole || member?.role || user.role || fallback?.rawRole || 'contributor';
  return {
    id: member?.id || user.id || fallback?.id,
    userId: member?.userId || user.id || fallback?.id,
    name: displayName(member) || fallback?.name || 'Member',
    email: user.email || member?.email || fallback?.email || '',
    role: roleLabel(rawRole),
    rawRole,
    initials: initialsFor(member) || fallback?.initials || 'M',
    joined: member?.createdAt || member?.joinedAt || member?.joined || fallback?.joined || null,
    lastActiveAt: user.lastActiveAt || member?.lastActiveAt || user.lastSeenAt || fallback?.lastActiveAt || null,
    status: member?.status || fallback?.status || 'approved',
    disabled: Boolean(user.disabled),
  };
};

const formatJoined = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatSeen = (value) => {
  if (!value) return { label: '—', online: false };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { label: '—', online: false };
  const diff = Date.now() - date.getTime();
  if (diff >= 0 && diff < 5 * 60 * 1000) return { label: 'Online', online: true };
  if (diff >= 0 && diff < 24 * 60 * 60 * 1000) return { label: 'Today', online: false };
  return { label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), online: false };
};

const toCsv = (rows) => {
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  return [['Name', 'Email', 'Role', 'Teams', 'Joined', 'Last seen'], ...rows]
    .map((row) => row.map(cell).join(','))
    .join('\n');
};

const downloadCsv = (rows) => {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'prose-members.csv';
  link.click();
  URL.revokeObjectURL(url);
};

export default function SettingsMembers({ isDemo = false }) {
  const [members, setMembers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('contributor');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [roleOptions, setRoleOptions] = useState(BASE_ROLE_OPTIONS);
  const [editMember, setEditMember] = useState(null);
  const [editRole, setEditRole] = useState('contributor');
  const [editTeamIds, setEditTeamIds] = useState([]);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    const [memberResult, teamResult, roleResult] = await Promise.allSettled([
      api.get('/workspace/members'),
      api.get('/subteams'),
      api.get('/workspace/roles'),
    ]);

    const loadedMembers =
      memberResult.status === 'fulfilled' && Array.isArray(memberResult.value.data)
        ? memberResult.value.data
        : null;

    // The demo sandbox answers /workspace/members with an empty list, so a
    // fulfilled response cannot be trusted as the demo roster. Keep the
    // fixture whenever the sandbox has nothing to show.
    if (isDemo && (!loadedMembers || loadedMembers.length === 0)) {
      setMembers(DEMO_MEMBERS.map(normalizeMember));
    } else if (loadedMembers) {
      setMembers(loadedMembers.map((member) => {
        const fallback = isDemo
          ? DEMO_MEMBERS.find((entry) => entry.name === displayName(member))
          : null;
        return normalizeMember(member, fallback);
      }));
    } else {
      setMembers([]);
      setError(memberResult.status === 'rejected'
        ? 'Could not load workspace members.'
        : 'The server returned no member list.');
    }

    const loadedTeams =
      teamResult.status === 'fulfilled' && Array.isArray(teamResult.value.data?.subteams)
        ? teamResult.value.data.subteams
        : null;
    setTeams(isDemo && (!loadedTeams || loadedTeams.length === 0) ? DEMO_TEAMS : loadedTeams || []);
    if (roleResult.status === 'fulfilled') {
      setRoleOptions(mergeRoleOptions(roleResult.value.data?.rolePolicy?.roles));
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  const teamMemberFor = (team, member) => {
    const members = team.members || [];
    const direct = members.find(
      (entry) => String(entry.userId || entry.user?.id) === String(member.userId)
    );
    if (direct) return direct;
    if (!isDemo) return null;
    const firstName = member.name.split(' ')[0];
    return members.find((entry) => entry.user?.firstName === firstName) || null;
  };

  const teamNamesFor = (member) =>
    teams.filter((team) => teamMemberFor(team, member)).map((team) => team.name);

  const teamIdsFor = (member) =>
    teams.filter((team) => teamMemberFor(team, member)).map((team) => team.id);

  const labelForRole = (role) =>
    roleOptions.find((option) => option.id === role)?.label || roleLabel(role);

  const roleOptionsFor = (role) =>
    roleOptions.some((option) => option.id === role)
      ? roleOptions
      : [...roleOptions, { id: role, label: roleLabel(role) }];

  const openEditor = (member) => {
    setEditMember(member);
    setEditRole(member.rawRole);
    setEditTeamIds(teamIdsFor(member));
    setEditError('');
  };

  const closeEditor = () => {
    if (editBusy) return;
    setEditMember(null);
    setEditError('');
  };

  const pending = members.filter((member) => member.status === 'pending');
  const active = members.filter((member) => member.status !== 'pending');
  const needle = query.trim().toLowerCase();
  const matches = (member) =>
    (!needle || `${member.name} ${member.email}`.toLowerCase().includes(needle)) &&
    (roleFilter === 'all' || member.rawRole === roleFilter);
  const visibleActive = active.filter(matches);
  const visiblePending = pending.filter(matches);

  const say = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 3500);
  };

  const changeRole = async (member, nextRole) => {
    const previous = member.rawRole;
    setMembers((current) =>
      current.map((entry) =>
        entry.id === member.id ? { ...entry, rawRole: nextRole, role: labelForRole(nextRole) } : entry
      )
    );
    say(`Role updated to ${labelForRole(nextRole)}.`);
    try {
      await api.patch(`/workspace/members/${member.id}`, { role: nextRole });
    } catch {
      setMembers((current) =>
        current.map((entry) =>
          entry.id === member.id ? { ...entry, rawRole: previous, role: labelForRole(previous) } : entry
        )
      );
      say('Role update was not saved.');
    }
  };

  const saveMember = async () => {
    if (!editMember) return;
    const initialTeamIds = teamIdsFor(editMember);
    const nextTeamIds = new Set(editTeamIds);
    const roleChanged = editRole !== editMember.rawRole;
    const addedTeamIds = editTeamIds.filter((teamId) => !initialTeamIds.includes(teamId));
    const removedTeamIds = initialTeamIds.filter((teamId) => !nextTeamIds.has(teamId));
    if (!roleChanged && !addedTeamIds.length && !removedTeamIds.length) {
      setEditMember(null);
      return;
    }

    setEditBusy(true);
    setEditError('');
    try {
      if (roleChanged) {
        await api.patch(`/workspace/members/${editMember.id}`, { role: editRole });
      }

      if (!isDemo) {
        for (const teamId of addedTeamIds) {
          await api.post(`/subteams/${teamId}/members`, {
            userId: editMember.userId,
            role: 'contributor',
          });
        }
        for (const teamId of removedTeamIds) {
          const team = teams.find((entry) => entry.id === teamId);
          const membership = team ? teamMemberFor(team, editMember) : null;
          if (membership?.id) {
            await api.delete(`/subteams/${teamId}/members/${membership.id}`);
          }
        }
      }

      setMembers((current) =>
        current.map((entry) =>
          entry.id === editMember.id
            ? { ...entry, rawRole: editRole, role: labelForRole(editRole) }
            : entry
        )
      );

      if (isDemo) {
        setTeams((current) =>
          current.map((team) => {
            const existing = teamMemberFor(team, editMember);
            const shouldInclude = nextTeamIds.has(team.id);
            if (Boolean(existing) === shouldInclude) return team;
            const members = shouldInclude
              ? [
                  ...(team.members || []),
                  {
                    id: `local-${team.id}-${editMember.userId}`,
                    userId: editMember.userId,
                    user: { id: editMember.userId, firstName: editMember.name.split(' ')[0] },
                  },
                ]
              : (team.members || []).filter((entry) => entry !== existing);
            return { ...team, members, memberCount: members.length };
          })
        );
      } else {
        await load();
      }

      setEditMember(null);
      say(`${editMember.name} was updated.`);
    } catch (err) {
      setEditError(
        err?.response?.data?.error?.message || 'Could not save these changes. Try again.'
      );
    } finally {
      setEditBusy(false);
    }
  };

  const approve = async (member) => {
    setMembers((current) =>
      current.map((entry) => (entry.id === member.id ? { ...entry, status: 'approved' } : entry))
    );
    say(`${member.name} can now join the workspace.`);
    try {
      await api.patch(`/workspace/members/${member.id}`, { status: 'approved' });
    } catch {
      setMembers((current) =>
        current.map((entry) => (entry.id === member.id ? { ...entry, status: 'pending' } : entry))
      );
      say('The approval was not saved.');
    }
  };

  const decline = async (member) => {
    setMembers((current) => current.filter((entry) => entry.id !== member.id));
    say(`Declined ${member.name}.`);
    try {
      await api.delete(`/workspace/members/${member.id}`);
    } catch {
      say('The request could not be removed.');
      load();
    }
  };

  const remove = async (member) => {
    if (!window.confirm(`Remove ${member.name} from this workspace?`)) return;
    setMembers((current) => current.filter((entry) => entry.id !== member.id));
    say(`${member.name} was removed.`);
    try {
      await api.delete(`/workspace/members/${member.id}`);
    } catch {
      setMembers((current) => [...current, member]);
      say('The removal was not saved.');
    }
  };

  const submitInvite = async () => {
    if (isDemo) {
      setInviteError('Invitations are unavailable in the demo workspace.');
      return;
    }
    const email = inviteEmail.trim();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setInviteError('Enter a valid email address.');
      return;
    }
    setInviteBusy(true);
    setInviteError('');
    try {
      const { data } = await api.post('/workspace/invites', { emails: email, role: inviteRole });
      const result = data?.results?.[0];
      if (!result || !['invited', 'already_invited'].includes(result.status)) {
        const reasons = {
          no_account: 'That person needs a PROSE account before they can be invited.',
          already_member: 'That person is already in this workspace.',
          invalid_email: 'Enter a valid email address.',
        };
        setInviteError(reasons[result?.status] || 'The invitation could not be created.');
        return;
      }
      setInviteOpen(false);
      setInviteEmail('');
      setInviteRole('contributor');
      say(`Invitation ready for ${result.email}.`);
    } catch (err) {
      setInviteError(err?.response?.data?.error?.message || 'Could not create the invitation.');
    } finally {
      setInviteBusy(false);
    }
  };

  const editingSeen = editMember ? formatSeen(editMember.lastActiveAt) : null;
  const currentEditTeamIds = editMember ? teamIdsFor(editMember) : [];
  const editDirty =
    Boolean(editMember) &&
    (editRole !== editMember.rawRole ||
      editTeamIds.length !== currentEditTeamIds.length ||
      editTeamIds.some((teamId) => !currentEditTeamIds.includes(teamId)));

  return (
    <section className="v2-set-page v2-set-members-page">
      <header className="v2-set-page__head">
        <div>
          <h1>Members</h1>
        </div>
      </header>

      <div className="v2-set-toolbar">
        <label className="v2-set-search">
          <Search size={14} strokeWidth={1.7} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name or email"
            aria-label="Search members"
          />
        </label>
        <span className="v2-set-filter-wrap">
          <select
            className="v2-set-filter"
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            aria-label="Filter by role"
          >
            <option value="all">All</option>
            <option value="prose_manager">Directors</option>
            <option value="reviewer">Reviewers</option>
            <option value="contributor">Writers</option>
          </select>
          <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="v2-set-toolbar__grow" />
        <button
          type="button"
          className="v2-set-btn secondary"
          onClick={() => downloadCsv(visibleActive)}
          disabled={!visibleActive.length}
        >
          <Download size={14} strokeWidth={1.7} />
          Export CSV
        </button>
        <button type="button" className="v2-set-btn primary" onClick={() => setInviteOpen(true)}>
          <Plus size={14} strokeWidth={1.8} />
          Invite
        </button>
      </div>

      {notice ? <p className="v2-set-status" role="status">{notice}</p> : null}
      {error ? <p className="v2-set-error" role="alert">{error}</p> : null}

      <div className="v2-set-tablebar">
        <span>Active</span>
        <b>{visibleActive.length}</b>
      </div>
      <table className="v2-set-table" aria-label="Active members">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Teams</th>
            <th>Joined</th>
            <th>Last seen</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {visibleActive.map((member) => {
            const seen = formatSeen(member.lastActiveAt);
            return (
              <tr
                key={member.id}
                className="v2-set-member-row"
                onClick={(event) => {
                  if (event.target.closest?.('a, button, select, input, textarea, label')) return;
                  openEditor(member);
                }}
              >
                <td>
                  <div className="v2-set-person">
                    <b><UserLink userId={member.userId} name={member.name} /></b>
                  </div>
                </td>
                <td className="v2-set-muted">{member.email || '—'}</td>
                <td>
                  <select
                    className="v2-set-role"
                    value={member.rawRole}
                    onChange={(event) => changeRole(member, event.target.value)}
                    aria-label={`Role for ${member.name}`}
                  >
                    {roleOptionsFor(member.rawRole).map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="v2-set-muted">
                  {teamNamesFor(member).join(', ') || '—'}
                </td>
                <td className="v2-set-muted">{formatJoined(member.joined)}</td>
                <td className={`v2-set-seen${seen.online ? ' is-online' : ''}`}>
                  {seen.online ? <i aria-hidden="true" /> : null}
                  {seen.label}
                </td>
                <td>
                  <div className="v2-set-rowactions v2-set-member-actions">
                    <button
                      type="button"
                      className="v2-set-iconbtn"
                      onClick={(event) => {
                        event.stopPropagation();
                        openEditor(member);
                      }}
                      aria-label={`Edit ${member.name}`}
                      title="Edit member"
                    >
                      <Pencil size={13} strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      className="v2-set-iconbtn"
                      onClick={(event) => {
                        event.stopPropagation();
                        remove(member);
                      }}
                      aria-label={`Remove ${member.name}`}
                      title="Remove from workspace"
                    >
                      <Trash2 size={13} strokeWidth={1.7} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {loading && showSkeleton
            ? Array.from({ length: 5 }).map((_, rowIndex) => (
                <tr key={`skeleton-${rowIndex}`} className="v2-set-skeleton-row" aria-hidden="true">
                  {Array.from({ length: 7 }).map((__, columnIndex) => (
                    <td key={columnIndex}>
                      <Skeleton width={columnIndex === 1 ? '70%' : '52%'} />
                    </td>
                  ))}
                </tr>
              ))
            : null}
          {!loading && !visibleActive.length ? (
            <tr>
              <td colSpan={7} className="v2-set-empty">
                {query || roleFilter !== 'all' ? 'No members match this filter.' : 'No active members yet.'}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <div className="v2-set-tablebar v2-set-tablebar--applications">
        <span>Applications</span>
        <b>{visiblePending.length}</b>
      </div>
      <table className="v2-set-table" aria-label="Member applications">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Requested</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {visiblePending.map((member) => (
            <tr key={member.id}>
              <td>
                <div className="v2-set-person">

                  <b>{member.name}</b>
                </div>
              </td>
              <td className="v2-set-muted">{member.email || '—'}</td>
              <td>
                <select
                  className="v2-set-role"
                  value={member.rawRole}
                  onChange={(event) => changeRole(member, event.target.value)}
                  aria-label={`Role for ${member.name}`}
                >
                  {roleOptionsFor(member.rawRole).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </td>
              <td className="v2-set-muted">{formatJoined(member.joined)}</td>
              <td>
                <div className="v2-set-rowactions">
                  <button type="button" className="v2-set-btn primary" onClick={() => approve(member)}>
                    Approve
                  </button>
                  <button type="button" className="v2-set-btn secondary" onClick={() => decline(member)}>
                    Decline
                  </button>
                </div>
              </td>
            </tr>
          ))}
          {!visiblePending.length ? (
            <tr>
              <td colSpan={5} className="v2-set-empty">
                No pending applications.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <Dialog
        open={inviteOpen}
        onClose={() => !inviteBusy && setInviteOpen(false)}
        title="Invite members"
        footer={
          <>
            <button type="button" className="v2-set-btn secondary" onClick={() => setInviteOpen(false)} disabled={inviteBusy}>
              Cancel
            </button>
            <button type="button" className="v2-set-btn primary" onClick={submitInvite} disabled={inviteBusy}>
              {inviteBusy ? 'Sending…' : 'Send invitation'}
            </button>
          </>
        }
      >
        <p className="v2-set-copy">
          Invite someone who already has a PROSE account. They will join as a pending member until a director approves them.
        </p>
        <label className="v2-set-field" htmlFor="member-invite-email">
          <span className="lab">Email</span>
          <div className="v2-set-search v2-set-search--boxed">
            <Mail size={14} strokeWidth={1.7} aria-hidden="true" />
            <input
              id="member-invite-email"
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="name@example.com"
              disabled={inviteBusy}
            />
          </div>
        </label>
        <label className="v2-set-field" htmlFor="member-invite-role">
          <span className="lab">Role</span>
          <select
            id="member-invite-role"
            className="v2-set-input"
            value={inviteRole}
            onChange={(event) => setInviteRole(event.target.value)}
            disabled={inviteBusy}
          >
            <option value="contributor">Writer</option>
            <option value="reviewer">Reviewer</option>
            <option value="admin">Director</option>
          </select>
        </label>
        {inviteError ? <p className="v2-set-error" role="alert">{inviteError}</p> : null}
      </Dialog>

      <Dialog
        open={Boolean(editMember)}
        onClose={closeEditor}
        className="v2-set-member-edit"
        title="Member details"
        footer={
          <>
            <button
              type="button"
              className="v2-set-btn secondary"
              onClick={closeEditor}
              disabled={editBusy}
            >
              Cancel
            </button>
            <button
              type="button"
              className="v2-set-btn primary"
              onClick={saveMember}
              disabled={editBusy || !editDirty}
            >
              {editBusy ? 'Saving…' : 'Save changes'}
            </button>
          </>
        }
      >
        {editMember ? (
          <>
            <div className="v2-set-member-edit__head">
              <span className="v2-set-member-edit__avatar" aria-hidden="true">
                {editMember.initials}
              </span>
              <div className="v2-set-member-edit__identity">
                <b>{editMember.name}</b>
                <span>{editMember.email || 'No email on file'}</span>
              </div>
              <span className="v2-set-member-edit__pill">
                {editMember.status === 'pending'
                  ? 'Pending'
                  : editMember.disabled
                    ? 'Suspended'
                    : 'Active'}
              </span>
            </div>

            <div className="v2-set-member-edit__meta">
              <div>
                <span>Joined</span>
                <b>{formatJoined(editMember.joined)}</b>
              </div>
              <div>
                <span>Last seen</span>
                <b>{editingSeen?.label || '—'}</b>
              </div>
            </div>

            <label className="v2-set-field" htmlFor="member-edit-role">
              <span className="lab">Role</span>
              <select
                id="member-edit-role"
                className="v2-set-input"
                value={editRole}
                onChange={(event) => setEditRole(event.target.value)}
                aria-label={`Workspace role for ${editMember.name}`}
                disabled={editBusy}
              >
                {roleOptionsFor(editRole).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <span className="v2-set-member-edit__hint">
                Custom roles from Settings → Permissions are available here.
              </span>
            </label>

            <fieldset className="v2-set-member-edit__teams">
              <legend>Teams</legend>
              {teams.length ? (
                teams.map((team) => (
                  <label className="v2-set-member-edit__team" key={team.id}>
                    <input
                      type="checkbox"
                      checked={editTeamIds.includes(team.id)}
                      onChange={(event) =>
                        setEditTeamIds((current) =>
                          event.target.checked
                            ? [...new Set([...current, team.id])]
                            : current.filter((teamId) => teamId !== team.id)
                        )
                      }
                      aria-label={team.name}
                      disabled={editBusy}
                    />
                    <i
                      style={{ background: team.color || 'var(--accent)' }}
                      aria-hidden="true"
                    />
                    <span className="v2-set-member-edit__teamcopy">
                      <b>{team.name}</b>
                      {team.description ? <small>{team.description}</small> : null}
                    </span>
                  </label>
                ))
              ) : (
                <p className="v2-set-member-edit__empty">
                  No teams yet. Create one in Settings → Teams first.
                </p>
              )}
            </fieldset>

            {editError ? <p className="v2-set-error" role="alert">{editError}</p> : null}
          </>
        ) : null}
      </Dialog>
    </section>
  );
}
