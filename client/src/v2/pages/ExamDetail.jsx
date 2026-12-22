import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CalendarDays,
  Check,
  ChevronDown,
  Eye,
  FileText,
  Flag,
  Layers,
  Lock,
  MoreHorizontal,
  Pencil,
  Send,
  Share2,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import Header from '../shell/Header.jsx';
import UserLink from '../components/UserLink.jsx';
import TagPill from '../components/TagPill.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { stripTikz } from '../../lib/latexRender.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Menu } from '../ui/Menu.jsx';
import { formatRating } from '../domain/rating.js';
import { SkeletonDesk, useDelayedLoading } from '../ui/Skeleton.jsx';
import {
  EXAM_PRIORITIES,
  assignmentSlots,
  formatExamDate,
  normalizeExam,
  relativeTime,
} from '../lib/exams.js';
import './ExamDetail.css';

function personName(person) {
  if (!person) return '';
  return [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
}

function initialsOf(person) {
  if (person?.initials) return person.initials;
  return personName(person)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?';
}

function dateInputValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatFull(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return relativeTime(iso);
}

/* Exam rows are one-line index entries, not the problem surface. Remove
   drawing blocks, source images and graphics includes so a pinned diagram
   cannot expand the list to hundreds of pixels. */
function previewStatement(value) {
  return stripTikz(String(value || ''))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\\includegraphics(?:\[[^\]]*\])?\{[^}]*\}/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function errorText(err, fallback) {
  return err?.response?.data?.error?.message || err?.response?.data?.error || err?.message || fallback;
}

function revisionSummary(revision) {
  const changes = revision?.changes && typeof revision.changes === 'object' ? revision.changes : {};
  const fields = Object.keys(changes).filter((key) => !key.startsWith('_'));
  if (!fields.length) return 'updated the exam';
  const labels = {
    name: 'name',
    competition: 'event',
    description: 'description',
    examTopics: 'tags',
    roundName: 'round',
    timeLimit: 'time limit',
    sections: 'slot layout',
    priority: 'priority',
    targetDate: 'target date',
    leadId: 'lead',
    leadIds: 'leads',
    packetConfig: 'document settings',
    lifecycle: 'status',
  };
  if (fields.length === 1) {
    const key = fields[0];
    const value = changes[key];
    if (key === 'priority' && typeof value === 'string') return `set priority to ${value}`;
    if (key === 'targetDate') return 'changed the target date';
    if (key === 'leadId') return 'changed the lead';
    if (key === 'leadIds') return 'changed the leads';
    if (key === 'lifecycle' && typeof value === 'string') return `moved the exam to ${value}`;
    return `updated the ${labels[key] || key}`;
  }
  return `updated ${fields.map((key) => labels[key] || key).join(', ')}`;
}

function statusActions(lifecycle) {
  if (lifecycle === 'Draft') {
    return [{ id: 'submitForReview', label: 'Submit for review' }];
  }
  if (lifecycle === 'Review') {
    return [
      { id: 'approve', label: 'Publish exam' },
      { id: 'reject', label: 'Return to draft' },
    ];
  }
  if (lifecycle === 'Published') {
    // The server has always allowed a published exam to go back to Review or
    // Draft; the menu only offered Archive, which made Published look final.
    return [
      { id: 'returnToReview', label: 'Send back to review' },
      { id: 'unpublish', label: 'Return to draft' },
      { id: 'archive', label: 'Archive exam' },
    ];
  }
  if (lifecycle === 'Archived') {
    return [{ id: 'unarchive', label: 'Restore to draft' }];
  }
  return [];
}

function testsolveStatusLabel(status) {
  if (!status || status === 'none') return 'Not sent';
  if (status === 'active') return 'In progress';
  if (status === 'closed') return 'Closed';
  return String(status);
}

function PropertyMenu({ open, children, className = '' }) {
  if (!open) return null;
  return (
    <div className={`v2-exam-pop ${className}`.trim()}>
      {children}
    </div>
  );
}

function EditDetailsDialog({ exam, roster = [], onClose, onSave }) {
  const initialLeadIds = Array.isArray(exam?.leadIds)
    ? exam.leadIds.map(String)
    : [...new Set([...(exam?.leads || []).map((lead) => lead?.id), exam?.lead?.id, exam?.leadId].filter(Boolean).map(String))];
  const [form, setForm] = useState({
    name: exam?.name || '',
    competition: exam?.competition || '',
    label: exam?.roundName || exam?.roundType || '',
    timeLimit: exam?.timeLimit ?? 60,
    description: exam?.description || '',
    priority: exam?.priority || 'None',
    targetDate: dateInputValue(exam?.targetDate),
  });
  const [leadIds, setLeadIds] = useState(initialLeadIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const toggleLead = (memberId) => {
    const id = String(memberId);
    setLeadIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
    );
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Give the exam a name first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({
        details: {
          name: form.name.trim(),
          competition: form.competition.trim(),
          label: form.label.trim(),
          timeLimit: form.timeLimit === '' ? null : Number(form.timeLimit),
          description: form.description.trim() || null,
        },
        properties: {
          priority: form.priority,
          targetDate: form.targetDate
            ? new Date(`${form.targetDate}T12:00:00`).toISOString()
            : null,
          leadIds,
        },
      });
      onClose();
    } catch (err) {
      setError(errorText(err, 'Could not save these details.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="v2-exam-overlay" role="presentation" onMouseDown={onClose}>
      <div
        className="v2-exam-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Edit exam details"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="v2-exam-dialog__head">
          <div>
            <h2>Edit exam details</h2>
            <p>The paper's details and working properties.</p>
          </div>
          <button type="button" className="v2-exam-iconbtn" aria-label="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.7} />
          </button>
        </div>
        <form onSubmit={submit}>
          <label className="v2-exam-field">
            <span>Exam name</span>
            <input value={form.name} onChange={set('name')} autoFocus required />
          </label>
          <div className="v2-exam-fieldrow">
            <label className="v2-exam-field">
              <span>Event</span>
              <input value={form.competition} onChange={set('competition')} />
            </label>
            <label className="v2-exam-field">
              <span>Round</span>
              <input value={form.label} onChange={set('label')} />
            </label>
          </div>
          <label className="v2-exam-field">
            <span>Time limit</span>
            <div className="v2-exam-input-suffix">
              <input type="number" min="1" max="600" value={form.timeLimit} onChange={set('timeLimit')} />
              <span>min</span>
            </div>
          </label>
          <div className="v2-exam-fieldrow">
            <label className="v2-exam-field">
              <span>Priority</span>
              <select value={form.priority} onChange={set('priority')}>
                {EXAM_PRIORITIES.map((priority) => (
                  <option key={priority.value} value={priority.value}>{priority.label}</option>
                ))}
              </select>
            </label>
            <label className="v2-exam-field">
              <span>Target date</span>
              <input type="date" value={form.targetDate} onChange={set('targetDate')} />
            </label>
          </div>
          <fieldset className="v2-exam-field v2-exam-leadfield">
            <legend>Leads</legend>
            <p className="v2-exam-leadfield__hint">Choose everyone working on this paper. Most papers have two to five leads.</p>
            <div className="v2-exam-leadpicker v2-exam-leadpicker--dialog">
              {roster.length ? (
                roster.map((member) => {
                  const memberId = String(member.userId || member.id);
                  const name = member.name || personName(member.user) || 'Member';
                  return (
                    <label key={memberId} className="v2-exam-leadpicker__row">
                      <input
                        type="checkbox"
                        checked={leadIds.includes(memberId)}
                        onChange={() => toggleLead(memberId)}
                      />
                      <span>{name}</span>
                    </label>
                  );
                })
              ) : (
                <p className="v2-exam-leadpicker__empty">No workspace members loaded.</p>
              )}
            </div>
          </fieldset>
          <label className="v2-exam-field">
            <span>Description</span>
            <textarea rows={4} value={form.description} onChange={set('description')} />
          </label>
          {error ? <p className="v2-exam-formerror" role="alert">{error}</p> : null}
          <div className="v2-exam-dialog__foot">
            <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save details'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteDialog({ exam, onClose, onDelete }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canDelete = value.trim() === 'DELETE';

  const submit = async () => {
    if (!canDelete || busy) return;
    setBusy(true);
    setError('');
    try {
      await onDelete();
    } catch (err) {
      setError(errorText(err, 'Could not delete this exam.'));
      setBusy(false);
    }
  };

  return (
    <div className="v2-exam-overlay" role="presentation" onMouseDown={onClose}>
      <div
        className="v2-exam-dialog v2-exam-dialog--danger"
        role="alertdialog"
        aria-modal="true"
        aria-label="Delete exam"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="v2-exam-dialog__head">
          <div>
            <h2>Delete “{exam?.name}”?</h2>
            <p>This permanently removes the paper, its slots, comments and test-solve history.</p>
          </div>
          <button type="button" className="v2-exam-iconbtn" aria-label="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.7} />
          </button>
        </div>
        <p className="v2-exam-delete-warning">
          There is no undo. If you only need to retire it, archive the exam instead.
        </p>
        <label className="v2-exam-field">
          <span>Type <b>DELETE</b> to confirm</span>
          <input value={value} onChange={(event) => setValue(event.target.value)} autoFocus />
        </label>
        {error ? <p className="v2-exam-formerror" role="alert">{error}</p> : null}
        <div className="v2-exam-dialog__foot">
          <button type="button" className="btn secondary" onClick={onClose}>Keep exam</button>
          <button type="button" className="btn v2-exam-danger" disabled={!canDelete || busy} onClick={submit}>
            {busy ? 'Deleting…' : 'Delete exam'}
          </button>
        </div>
      </div>
    </div>
  );
}

const ACCESS_ROLE_LABELS = {
  view: 'View',
  comment: 'View and comment',
  edit: 'Edit',
  manage: 'Manage access',
};

const VISIBILITY_OPTIONS = [
  {
    value: 'private',
    label: 'Private',
    detail: 'Only you, the people below, and the teams below. Workspace managers are excluded unless you add them.',
  },
  {
    value: 'staff',
    label: 'Staff only',
    detail: 'Admins and PROSE managers, plus the people below. Useful for an exam only the leadership should see.',
  },
  {
    value: 'workspace',
    label: 'Workspace',
    detail: 'Every member with the Exams page can open it. Use this for a paper that is no longer secret.',
  },
];

function normalizedAccess(exam) {
  const raw = exam?.access && typeof exam.access === 'object' ? exam.access : {};
  const visibility = ['workspace', 'staff', 'private'].includes(raw.visibility)
    ? raw.visibility
    : 'workspace';
  const seenUsers = new Set();
  const collaborators = (Array.isArray(raw.collaborators) ? raw.collaborators : [])
    .map((entry) => ({
      userId: String(entry?.userId || ''),
      role: ACCESS_ROLE_LABELS[entry?.role] ? entry.role : 'view',
    }))
    .filter((entry) => {
      if (!entry.userId || seenUsers.has(entry.userId)) return false;
      seenUsers.add(entry.userId);
      return true;
    });
  const seenTeams = new Set();
  const teams = (Array.isArray(raw.teams) ? raw.teams : [])
    .map((entry) => ({
      teamId: String(entry?.teamId || ''),
      role: ACCESS_ROLE_LABELS[entry?.role] ? entry.role : 'view',
    }))
    .filter((entry) => {
      if (!entry.teamId || seenTeams.has(entry.teamId)) return false;
      seenTeams.add(entry.teamId);
      return true;
    });
  return { visibility, collaborators, teams };
}

function AccessDialog({ exam, roster = [], teams = [], onClose, onSave }) {
  const initial = normalizedAccess(exam);
  const [visibility, setVisibility] = useState(initial.visibility);
  const [collaborators, setCollaborators] = useState(initial.collaborators);
  const [teamGrants, setTeamGrants] = useState(initial.teams);
  const [personId, setPersonId] = useState('');
  const [personRole, setPersonRole] = useState('view');
  const [teamId, setTeamId] = useState('');
  const [teamRole, setTeamRole] = useState('view');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const personNameById = useMemo(() => {
    const map = new Map();
    roster.forEach((member) => {
      const memberId = String(member.userId || member.id || '');
      if (!memberId) return;
      map.set(memberId, member.name || personName(member.user) || member.email || 'Member');
    });
    if (exam?.author?.id) {
      map.set(String(exam.author.id), personName(exam.author) || 'Exam author');
    }
    return map;
  }, [exam, roster]);

  const teamNameById = useMemo(() => {
    const map = new Map();
    teams.forEach((team) => {
      if (team?.id) map.set(String(team.id), team.name || 'Subteam');
    });
    return map;
  }, [teams]);

  const listedPeople = new Set(collaborators.map((entry) => entry.userId));
  const availablePeople = roster
    .map((member) => {
      const memberId = String(member.userId || member.id || '');
      return {
        id: memberId,
        name: member.name || personName(member.user) || member.email || 'Member',
      };
    })
    .filter((member) => member.id && member.id !== String(exam?.authorId || exam?.author?.id || '') && !listedPeople.has(member.id));

  const listedTeams = new Set(teamGrants.map((entry) => entry.teamId));
  const availableTeams = teams
    .filter((team) => team?.id && !listedTeams.has(String(team.id)))
    .map((team) => ({ id: String(team.id), name: team.name || 'Subteam' }));

  const addPerson = () => {
    const chosen = personId || availablePeople[0]?.id;
    if (!chosen || listedPeople.has(chosen)) return;
    setCollaborators((current) => [...current, { userId: chosen, role: personRole }]);
    setPersonId('');
  };

  const addTeam = () => {
    const chosen = teamId || availableTeams[0]?.id;
    if (!chosen || listedTeams.has(chosen)) return;
    setTeamGrants((current) => [...current, { teamId: chosen, role: teamRole }]);
    setTeamId('');
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave({ visibility, collaborators, teams: teamGrants });
      onClose();
    } catch (err) {
      setError(errorText(err, 'Could not update who can see this exam.'));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Who can see this paper?"
      closeButton
      closeLabel="Close"
      className="v2-exam-access-dialog"
      footer={
        <>
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="exam-access-form" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save access'}
          </button>
        </>
      }
    >
      <p className="v2-exam-access-intro">
        Share a private exam without exposing its topic, round, or problems to the whole workspace.
      </p>

      <form id="exam-access-form" onSubmit={submit}>
          <div className="v2-exam-access-visibility" role="radiogroup" aria-label="Exam visibility">
            {VISIBILITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={visibility === option.value}
                className={`v2-exam-access-visibility__option${visibility === option.value ? ' is-selected' : ''}`}
                onClick={() => setVisibility(option.value)}
              >
                <span>{option.value === 'private' ? <Lock size={13} strokeWidth={1.8} /> : option.value === 'staff' ? <Users size={13} strokeWidth={1.8} /> : <User size={13} strokeWidth={1.8} />}</span>
                <b>{option.label}</b>
                <small>{option.detail}</small>
              </button>
            ))}
          </div>

          <section className="v2-exam-access-section">
            <div className="v2-exam-access-section__head">
              <h3>People</h3>
              <span>{collaborators.length + 1} listed</span>
            </div>
            <div className="v2-exam-access-row v2-exam-access-row--author">
              <span className="v2-exam-access-person">
                <i className="v2-exam-access-avatar">{initialsOf(exam?.author) || 'A'}</i>
                <span>
                  <b>{personName(exam?.author) || 'Exam author'}</b>
                  <small>Author · always has access</small>
                </span>
              </span>
              <span className="v2-exam-access-role">Owner</span>
            </div>
            {collaborators.map((entry) => (
              <div className="v2-exam-access-row" key={entry.userId}>
                <span className="v2-exam-access-person">
                  <i className="v2-exam-access-avatar">{(personNameById.get(entry.userId) || '?').slice(0, 2).toUpperCase()}</i>
                  <span>
                    <b>{personNameById.get(entry.userId) || 'Workspace member'}</b>
                    <small>Person</small>
                  </span>
                </span>
                <select
                  aria-label={`Access for ${personNameById.get(entry.userId) || 'person'}`}
                  value={entry.role}
                  onChange={(event) => setCollaborators((current) => current.map((row) => row.userId === entry.userId ? { ...row, role: event.target.value } : row))}
                >
                  {Object.entries(ACCESS_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button
                  type="button"
                  className="v2-exam-iconbtn v2-exam-iconbtn--small"
                  aria-label={`Remove access for ${personNameById.get(entry.userId) || 'person'}`}
                  onClick={() => setCollaborators((current) => current.filter((row) => row.userId !== entry.userId))}
                >
                  <Trash2 size={12} strokeWidth={1.6} />
                </button>
              </div>
            ))}
            {availablePeople.length ? (
              <div className="v2-exam-access-add">
                <select aria-label="Person to add" value={personId || availablePeople[0]?.id || ''} onChange={(event) => setPersonId(event.target.value)}>
                  {availablePeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
                <select aria-label="Role for new person" value={personRole} onChange={(event) => setPersonRole(event.target.value)}>
                  {Object.entries(ACCESS_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button type="button" className="btn secondary v2-exam-access-add__button" onClick={addPerson}>Add person</button>
              </div>
            ) : (
              <p className="v2-exam-muted">Every workspace member is already listed.</p>
            )}
          </section>

          <section className="v2-exam-access-section">
            <div className="v2-exam-access-section__head">
              <h3>Subteams</h3>
              <span>{teamGrants.length} listed</span>
            </div>
            {teamGrants.length ? teamGrants.map((entry) => (
              <div className="v2-exam-access-row" key={entry.teamId}>
                <span className="v2-exam-access-person">
                  <i className="v2-exam-access-avatar"><Users size={12} strokeWidth={1.8} /></i>
                  <span>
                    <b>{teamNameById.get(entry.teamId) || 'Subteam'}</b>
                    <small>Everyone on this team</small>
                  </span>
                </span>
                <select
                  aria-label={`Access for ${teamNameById.get(entry.teamId) || 'subteam'}`}
                  value={entry.role}
                  onChange={(event) => setTeamGrants((current) => current.map((row) => row.teamId === entry.teamId ? { ...row, role: event.target.value } : row))}
                >
                  {Object.entries(ACCESS_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button
                  type="button"
                  className="v2-exam-iconbtn v2-exam-iconbtn--small"
                  aria-label={`Remove access for ${teamNameById.get(entry.teamId) || 'subteam'}`}
                  onClick={() => setTeamGrants((current) => current.filter((row) => row.teamId !== entry.teamId))}
                >
                  <Trash2 size={12} strokeWidth={1.6} />
                </button>
              </div>
            )) : (
              <p className="v2-exam-muted">No subteam has access. A private exam can be exactly the author and three or four named people.</p>
            )}
            {availableTeams.length ? (
              <div className="v2-exam-access-add">
                <select aria-label="Subteam to add" value={teamId || availableTeams[0]?.id || ''} onChange={(event) => setTeamId(event.target.value)}>
                  {availableTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
                <select aria-label="Role for new subteam" value={teamRole} onChange={(event) => setTeamRole(event.target.value)}>
                  {Object.entries(ACCESS_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button type="button" className="btn secondary v2-exam-access-add__button" onClick={addTeam}>Add subteam</button>
              </div>
            ) : null}
          </section>

          <p className="v2-exam-access-note">
            <Lock size={12} strokeWidth={1.8} /> Private exams are hidden from workspace managers who are not listed here. View-only people cannot edit the paper or change its access.
          </p>
        {error ? <p className="v2-exam-formerror" role="alert">{error}</p> : null}
      </form>
    </Dialog>
  );
}

export default function ExamDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const [exam, setExam] = useState(null);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [error, setError] = useState('');
  const [comments, setComments] = useState([]);
  const [revisions, setRevisions] = useState([]);
  const [roster, setRoster] = useState([]);
  const [subteams, setSubteams] = useState([]);
  const [, setTab] = useState('overview');
  const [openProperty, setOpenProperty] = useState('');
  const [leadQuery, setLeadQuery] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState('');
  const [savingProperty, setSavingProperty] = useState('');
  const [notice, setNotice] = useState('');
  const moreRef = useRef(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const canManage = useMemo(() => {
    if (!exam) return false;
    if (isDemo) return true;
    // The server's per-exam capability is authoritative. Falling back to role
    // permissions would let a workspace manager who is not on a private exam's
    // committee see an Edit button the server will reject.
    if (exam.viewerAccess) return Boolean(exam.viewerAccess.canEdit);
    const permissions = user?.membership?.permissions || user?.permissions || {};
    return Boolean(
      String(user?.id) === String(exam.authorId || exam.author?.id) ||
        user?.isAdmin ||
        permissions['content.manage'] ||
        permissions['content.editAny'] ||
        permissions['exams.manage']
    );
  }, [exam, user, isDemo]);
  const canEditProperties = canManage;
  const canManageAccess = useMemo(() => {
    if (!exam) return false;
    if (isDemo) return true;
    return exam.viewerAccess ? Boolean(exam.viewerAccess.canManageAccess) : canManage;
  }, [canManage, exam, isDemo]);
  const canComment = useMemo(() => {
    if (!exam || isDemo) return Boolean(exam);
    return exam.viewerAccess ? Boolean(exam.viewerAccess.canComment) : canManage;
  }, [canManage, exam, isDemo]);
  const canInviteTestsolvers = useMemo(() => {
    if (!exam) return false;
    if (isDemo) return true;
    if (exam.viewerAccess) return Boolean(exam.viewerAccess.canEdit);
    const permissions = user?.membership?.permissions || user?.permissions || {};
    return Boolean(
      canManage ||
        user?.isAdmin ||
        permissions['exams.inviteTestsolvers'] ||
        permissions['content.manage']
    );
  }, [canManage, exam, isDemo, user]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setExam(null);
    setComments([]);
    setRevisions([]);
    setSubteams([]);
    setTab('overview');
    Promise.all([
      api.get(`/exams/${encodeURIComponent(id)}`),
      api.get(`/exams/${encodeURIComponent(id)}/comments`).catch(() => ({ data: [] })),
      api.get(`/exams/${encodeURIComponent(id)}/revisions`).catch(() => ({ data: [] })),
      api.get('/workspace/roster').catch(() => ({ data: [] })),
      api.get('/subteams').catch(() => ({ data: { subteams: [] } })),
    ])
      .then(([examRes, commentsRes, revisionsRes, rosterRes, subteamsRes]) => {
        if (cancelled) return;
        setExam(normalizeExam(examRes.data || null));
        setComments(Array.isArray(commentsRes.data) ? commentsRes.data : []);
        setRevisions(Array.isArray(revisionsRes.data) ? revisionsRes.data : []);
        const members = Array.isArray(rosterRes.data) ? rosterRes.data : rosterRes.data?.members || [];
        setRoster(members);
        const teams = Array.isArray(subteamsRes.data)
          ? subteamsRes.data
          : subteamsRes.data?.subteams || [];
        setSubteams(teams);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, 'Could not load this exam.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const slots = useMemo(() => (exam ? assignmentSlots(exam) : []), [exam]);
  const filledSlots = slots.filter((slot) => slot.code);
  /* Sets stay separate: eight sets of three is a paper, not a list of 24. */
  const paperSections = useMemo(() => {
    const groups = [];
    filledSlots.forEach((slot) => {
      const last = groups[groups.length - 1];
      if (last && last.index === slot.sectionIndex) last.slots.push(slot);
      else groups.push({ index: slot.sectionIndex, name: slot.sectionName, slots: [slot] });
    });
    return groups;
  }, [filledSlots]);
  const multiSection = paperSections.length > 1;
  const readiness = exam?.readiness || { total: 0, placed: 0, open: 0, percent: 0, health: { label: 'Planning', tone: 'muted', detail: '' } };
  const lifecycle = exam?.lifecycle || 'Draft';
  const availableStatusActions = statusActions(lifecycle);
  const tags = Array.isArray(exam?.examTopics) ? exam.examTopics : [];
  const leads = Array.isArray(exam?.leads) ? exam.leads.filter(Boolean) : exam?.lead ? [exam.lead] : [];
  const leadIds = Array.isArray(exam?.leadIds) && exam.leadIds.length
    ? exam.leadIds.map(String)
    : leads.map((lead) => String(lead.id));
  const leadNames = leads.map(personName).filter(Boolean);
  const leadLabel = !leadNames.length
    ? ''
    : leadNames.length <= 2
      ? leadNames.join(', ')
      : `${leadNames[0]} +${leadNames.length - 1}`;
  const access = normalizedAccess(exam);
  const visibilityMeta = VISIBILITY_OPTIONS.find((option) => option.value === access.visibility) || VISIBILITY_OPTIONS[2];
  const accessPeople = access.collaborators.length + 1;
  const accessSummary =
    access.visibility === 'private'
      ? accessPeople === 1 && !access.teams.length
        ? 'Only you'
        : `${accessPeople} ${accessPeople === 1 ? 'person' : 'people'}${access.teams.length ? `, ${access.teams.length} ${access.teams.length === 1 ? 'subteam' : 'subteams'}` : ''}`
      : visibilityMeta.label;

  const activity = useMemo(() => {
    if (!exam) return [];
    const rows = [];
    if (exam.createdAt) {
      rows.push({
        id: 'created',
        kind: 'created',
        at: exam.createdAt,
        userId: exam.author?.id || null,
        name: personName(exam.author) || 'A teammate',
        initials: initialsOf(exam.author),
        text: 'created this exam',
      });
    }
    revisions.forEach((revision) => {
      rows.push({
        id: `revision-${revision.id}`,
        kind: 'revision',
        at: revision.createdAt,
        userId: revision.user?.id || null,
        name: personName(revision.user) || 'A teammate',
        initials: initialsOf(revision.user),
        text: revisionSummary(revision),
        version: revision.version,
      });
    });
    comments.forEach((comment) => {
      rows.push({
        id: `comment-${comment.id}`,
        kind: 'comment',
        at: comment.createdAt,
        userId: comment.user?.id || null,
        name: personName(comment.user) || 'A teammate',
        initials: initialsOf(comment.user),
        text: 'commented',
        body: comment.body,
      });
    });
    return rows
      .filter((row) => row.at && !Number.isNaN(new Date(row.at).getTime()))
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }, [exam, revisions, comments]);

  const applyExam = (updated) => {
    if (!updated) return;
    setExam((current) => normalizeExam({ ...(current || {}), ...updated }));
  };

  /* The roster is the whole workspace, and a long roster turned the Lead
     menu into a wall of names. Filtering by the displayed name keeps the
     list short without changing what the picker saves. */
  const leadMatches = useMemo(() => {
    const needle = leadQuery.trim().toLowerCase();
    return roster
      .map((member) => ({
        id: member.userId || member.id,
        name: member.name || personName(member.user) || 'Member',
      }))
      .filter((member) => !needle || member.name.toLowerCase().includes(needle));
  }, [leadQuery, roster]);

  const saveAccess = async (nextAccess) => {
    const { data } = await api.patch(`/exams/${encodeURIComponent(id)}/access`, nextAccess);
    setExam((current) => normalizeExam({
      ...(current || {}),
      access: data?.access || current?.access,
      viewerAccess: data?.viewerAccess || current?.viewerAccess,
      revision: data?.revision ?? current?.revision,
    }));
    setNotice('Access updated');
  };

  const saveMetadata = async (patch, field) => {
    if (!canEditProperties) return;
    setSavingProperty(field);
    setOpenProperty('');
    setNotice('');
    try {
      const { data } = await api.patch(`/exams/${encodeURIComponent(id)}`, patch);
      applyExam(data);
      setNotice('Saved');
    } catch (err) {
      setNotice(errorText(err, 'Could not save that change.'));
    } finally {
      setSavingProperty('');
    }
  };

  /* Leads are a team: keep the menu open while the owner adds or removes
     people, and persist the whole ordered list on each toggle. */
  const saveLeads = async (nextLeadIds) => {
    if (!canEditProperties) return;
    setSavingProperty('lead');
    setNotice('');
    try {
      const { data } = await api.patch(`/exams/${encodeURIComponent(id)}`, {
        leadIds: nextLeadIds,
      });
      applyExam(data);
      setNotice('Leads saved');
    } catch (err) {
      setNotice(errorText(err, 'Could not save the leads.'));
    } finally {
      setSavingProperty('');
    }
  };

  const toggleLead = (memberId) => {
    const id = String(memberId);
    const next = leadIds.includes(id)
      ? leadIds.filter((leadId) => leadId !== id)
      : [...leadIds, id];
    saveLeads(next);
  };

  const runLifecycle = async (action) => {
    setSavingProperty('status');
    setOpenProperty('');
    setNotice('');
    try {
      const { data } = await api.post(`/exams/${encodeURIComponent(id)}/lifecycle`, { action });
      applyExam(data?.exam || data);
      setNotice('Status updated');
    } catch (err) {
      setNotice(errorText(err, 'Could not update the status.'));
    } finally {
      setSavingProperty('');
    }
  };

  const saveDetails = async ({ details, properties }) => {
    const { data } = await api.put(`/exams/${encodeURIComponent(id)}`, details);
    let updated = data;
    if (properties) {
      const { data: metadata } = await api.patch(`/exams/${encodeURIComponent(id)}`, properties);
      updated = { ...(updated || {}), ...(metadata || {}) };
    }
    applyExam(updated);
    setNotice('Details saved');
  };

  const deleteExam = async () => {
    await api.delete(`/exams/${encodeURIComponent(id)}`);
    navigate('/exams');
  };

  const submitComment = async (event) => {
    event.preventDefault();
    const body = commentDraft.trim();
    if (!body || commentBusy) return;
    setCommentBusy(true);
    setCommentError('');
    try {
      const { data } = await api.post(`/exams/${encodeURIComponent(id)}/comments`, { body });
      setComments((current) => [...current, data]);
      setCommentDraft('');
    } catch (err) {
      setCommentError(errorText(err, 'Could not post your comment.'));
    } finally {
      setCommentBusy(false);
    }
  };

  const deleteComment = async (commentId) => {
    try {
      await api.delete(`/exams/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`);
      setComments((current) => current.filter((comment) => comment.id !== commentId));
    } catch (err) {
      setCommentError(errorText(err, 'Could not remove this comment.'));
    }
  };

  const moreItems = [
    {
      id: 'access',
      label: 'Share exam',
      icon: <Users size={15} strokeWidth={1.7} />,
      disabled: !canManageAccess,
    },
    {
      id: 'delete',
      label: 'Delete exam',
      icon: <Trash2 size={15} strokeWidth={1.7} />,
      danger: true,
      disabled: !canManage,
      separator: true,
    },
  ];

  const chooseMore = (action) => {
    if (action === null) {
      setMoreOpen(false);
      moreRef.current?.focus();
      return;
    }
    setMoreOpen(false);
    if (action === 'access') setAccessOpen(true);
    if (action === 'delete') setDeleteOpen(true);
  };

  if (loading) {
    return (
      <>
        <Header crumbs={<span className="v2-exam-crumb-link">Exams</span>} />
        {showSkeleton ? <SkeletonDesk label="Loading exam…" lines={6} /> : null}
      </>
    );
  }

  if (error || !exam) {
    return (
      <>
        <Header
          crumbs={
            <>
              <Link to="/exams" className="v2-exam-crumb-link">Exams</Link>
              <span className="v2-exam-crumb-sep" aria-hidden="true">›</span>
              <b>Exam</b>
            </>
          }
        />
        <div className="v2-exam-detail-notice is-bad" role="alert">
          {error || 'Exam not found.'}{' '}
          <Link to="/exams">Back to exams</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <Header
        crumbs={
          <>
            <Link to="/exams" className="v2-exam-crumb-link">Exams</Link>
            <span className="v2-exam-crumb-sep" aria-hidden="true">›</span>
            <b className="v2-exam-crumb-name">{exam.name}</b>
          </>
        }
        right={
          <>
            {canManageAccess ? (
              <button
                type="button"
                className="v2-exam-btn v2-exam-btn--share"
                onClick={() => setAccessOpen(true)}
                aria-label="Share exam"
                title="Choose who can see this paper"
              >
                <Share2 size={14} strokeWidth={1.7} />
                Share
              </button>
            ) : null}
            {canManage ? (
              <button type="button" className="v2-exam-btn v2-exam-btn--primary" onClick={() => navigate(`/exams/${encodeURIComponent(id)}/edit`)}>
                <FileText size={14} strokeWidth={1.7} />
                Open builder
              </button>
            ) : null}
            <div className="v2-exam-more">
              <button
                ref={moreRef}
                type="button"
                className="v2-exam-iconbtn"
                aria-label="More exam actions"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((open) => !open)}
              >
                <MoreHorizontal size={16} strokeWidth={1.7} />
              </button>
              {moreOpen ? (
                <div className="v2-exam-more__pop">
                  <Menu items={moreItems} label="Exam actions" autoFocus onSelect={chooseMore} />
                </div>
              ) : null}
            </div>
          </>
        }
      />

      <div className="v2-page v2-exam-detail-page">
        <div className="v2-exam-detail__inner">
          <div className="v2-exam-hero">
            <div className="v2-exam-hero__top">
              <span className={`v2-exam-health-pill tone-${exam.status.dot}`}>
                <i className="dot" aria-hidden="true" />
                {exam.status.label}
              </span>
              <span className={`v2-exam-access-pill${access.visibility === 'private' ? ' is-private' : ''}`}>
                <Lock size={11} strokeWidth={1.8} aria-hidden="true" />
                {visibilityMeta.label === accessSummary
                  ? visibilityMeta.label
                  : `${visibilityMeta.label} · ${accessSummary}`}
              </span>
              <span className="v2-exam-hero__meta">
                {exam.round || 'Exam'} <span aria-hidden="true">·</span> Updated {formatTime(exam.updatedAt)}
              </span>
            </div>
            <h1>{exam.name}</h1>
          </div>

          <div className="v2-exam-detail__grid">
            <main className="v2-exam-detail__main">
              <div className="v2-exam-overview">
                  <section className="v2-exam-panel">
                    <div className="v2-exam-panel__head v2-exam-readiness__head">
                      <div>
                        <h2>Paper slots</h2>
                      </div>
                      <div className="v2-exam-readiness-grid">
                        <div><b>{readiness.placed} / {readiness.total}</b><span>Slots placed</span></div>
                        <div><b>{exam.testsolveStatus === 'none' ? '—' : exam.testsolveStatus || '—'}</b><span>Test-solve</span></div>
                        <div><b>{formatExamDate(exam.targetDate) || '—'}</b><span>Target date</span></div>
                      </div>
                      <span className={`v2-exam-percent tone-${readiness.health.tone}`}>{readiness.percent}%</span>
                    </div>
                    <div className="v2-exam-readiness-bar" aria-label={`${readiness.placed} of ${readiness.total} problem slots placed`}>
                      <i style={{ width: `${readiness.percent}%` }} />
                    </div>
                  </section>

                  <section className="v2-exam-panel">
                    <div className="v2-exam-panel__head">
                      <div>
                        <h2>Problems</h2>
                      </div>
                    </div>
                    {filledSlots.length ? (
                      <ol className="v2-exam-slot-preview">
                        {paperSections.map((group) => (
                          <React.Fragment key={group.index}>
                            {multiSection ? (
                              <li className="v2-exam-slot-preview__set">
                                Set {group.index + 1}
                                {group.name ? <span>{group.name}</span> : null}
                              </li>
                            ) : null}
                            {group.slots.map((slot) => (
                          <li key={slot.index}>
                            {/* Each slot is the way into its problem: the global
                                peek opens the same sheet Inventory uses. */}
                            <Link
                              className="v2-exam-slot-preview__row"
                              to={`/problem/${encodeURIComponent(slot.code || slot.problemId)}`}
                              title={`Preview ${slot.code || 'this problem'}`}
                            >
                              <span className="v2-exam-slot-preview__no">Q{slot.index + 1}</span>
                              <span className="v2-exam-slot-preview__body">
                                <b>{slot.code || 'Problem'}</b>
                                <span className="v2-exam-slot-preview__title">
                                  <KatexRenderer latex={previewStatement(slot.title)} preview />
                                </span>
                              </span>
                              {slot.elo ? (
                                <span className="v2-exam-slot-preview__elo" title="Elo rating">
                                  {formatRating(slot.elo)} <em>Elo</em>
                                </span>
                              ) : null}
                            </Link>
                          </li>
                            ))}
                          </React.Fragment>
                        ))}
                      </ol>
                    ) : (
                      <div className="v2-exam-inline-empty">
                        <Layers size={18} strokeWidth={1.6} />
                        <p>No problems placed yet. Add them in the builder.</p>
                      </div>
                    )}
                  </section>
                </div>

                <section className="v2-exam-panel">
                  <div className="v2-exam-panel__head">
                    <div>
                      <h2>Activity</h2>
                    </div>
                  </div>
                  {activity.length ? (
                    <ol className="v2-exam-timeline">
                      {activity.slice(0, 12).map((event) => (
                        <li key={event.id} className="v2-exam-timeline__row">
                          <span className="v2-exam-timeline__avatar" aria-hidden="true">
                            {event.initials}
                          </span>
                          <div className="v2-exam-timeline__copy">
                            <p>
                              <b>
                                <UserLink userId={event.userId} name={event.name} />
                              </b>{" "}
                              {event.text}
                              {event.version ? <span className="v2-exam-version">v{event.version}</span> : null}
                            </p>
                            <time dateTime={event.at}>{formatFull(event.at)} · {formatTime(event.at)}</time>
                            {event.body ? <blockquote>{event.body}</blockquote> : null}
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="v2-exam-inline-empty">No activity yet.</p>
                  )}
                </section>

                <section className="v2-exam-panel">
                  <div className="v2-exam-panel__head">
                    <div>
                      <h2>Comments</h2>
                    </div>
                  </div>
                  {canComment ? (
                    <form className="v2-exam-commentbox ui-composer" onSubmit={submitComment}>
                      <label htmlFor="exam-comment" className="v2-exam-sr">Leave a comment</label>
                      <textarea
                        id="exam-comment"
                        className="ui-composer__input"
                        rows={3}
                        value={commentDraft}
                        onChange={(event) => {
                          setCommentDraft(event.target.value);
                          if (commentError) setCommentError('');
                        }}
                        placeholder="Write a comment…"
                      />
                      <div className="v2-exam-commentbox__foot ui-composer__foot">
                        {commentError ? <span role="alert">{commentError}</span> : null}
                        <button type="submit" className="v2-exam-send ui-composer__send" disabled={!commentDraft.trim() || commentBusy} aria-label="Send comment">
                          <Send size={13} strokeWidth={1.8} />
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="v2-exam-muted">You have view-only access. Ask the author for comment or edit access to join the discussion.</p>
                  )}
                  <div className="v2-exam-commentlist">
                    {comments.length ? comments.map((comment) => (
                      <article key={comment.id} className="v2-exam-comment">
                        <div className="v2-exam-comment__body">
                          <p>
                            <b>
                              <UserLink
                                userId={comment.user?.id}
                                name={personName(comment.user) || 'Teammate'}
                              />
                            </b>{" "}
                            <time dateTime={comment.createdAt}>{formatTime(comment.createdAt)}</time>
                          </p>
                          <div>{comment.body}</div>
                        </div>
                        {String(comment.user?.id) === String(user?.id) || canManage ? (
                          <button
                            type="button"
                            className="v2-exam-iconbtn v2-exam-iconbtn--small"
                            aria-label="Delete comment"
                            onClick={() => deleteComment(comment.id)}
                          >
                            <Trash2 size={12} strokeWidth={1.6} />
                          </button>
                        ) : null}
                      </article>
                    )) : <p className="v2-exam-inline-empty">No comments yet. Start the conversation.</p>}
                  </div>
                </section>
            </main>

            <aside className="v2-exam-rail" aria-label="Exam properties">
              <div className="v2-exam-rail__head">
                <div>
                  <h2>Properties</h2>
                </div>
                <button
                  type="button"
                  className="v2-exam-rail__edit"
                  onClick={() => setEditOpen(true)}
                  disabled={!canManage}
                  aria-label="Edit exam details"
                  title={canManage ? 'Edit exam details and working properties' : 'Only the exam author or an editor can change these details.'}
                >
                  <Pencil size={13} strokeWidth={1.8} aria-hidden="true" /> Edit
                </button>
              </div>

              <div className="v2-exam-props">
                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Stage</span>
                  <div className="v2-exam-prop__value-wrap">
                    <button
                      type="button"
                      className="v2-exam-prop__value"
                      aria-haspopup={canManage ? 'menu' : undefined}
                      aria-expanded={openProperty === 'status'}
                      disabled={!canManage || savingProperty === 'status'}
                      onClick={() => setOpenProperty((current) => current === 'status' ? '' : 'status')}
                    >
                      <i className={`dot ${exam.status.dot}`} aria-hidden="true" />
                      {exam.status.label}
                    </button>
                    <PropertyMenu open={openProperty === 'status'}>
                      <p className="v2-exam-pop__label">Stage</p>
                      {availableStatusActions.length ? availableStatusActions.map((action) => (
                        <button key={action.id} type="button" className="v2-exam-pop__item" onClick={() => runLifecycle(action.id)}>
                          {action.label}
                        </button>
                      )) : <p className="v2-exam-pop__empty">No moves from here.</p>}
                    </PropertyMenu>
                  </div>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Access</span>
                  <button
                    type="button"
                    className="v2-exam-prop__value"
                    onClick={() => setAccessOpen(true)}
                    disabled={!canManageAccess}
                    title={canManageAccess ? 'Change who can see this exam' : 'Only the author or an access manager can change sharing.'}
                  >
                    <Lock size={13} strokeWidth={1.7} />
                    {accessSummary}
                  </button>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Slots placed</span>
                  <span
                    className="v2-exam-prop__value v2-exam-prop__value--static"
                    title={`${readiness.placed} of ${readiness.total} problem slots contain a problem. This is a count, not a review stage.`}
                  >
                    <Layers size={13} strokeWidth={1.7} /> {readiness.placed} / {readiness.total}
                  </span>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Priority</span>
                  <div className="v2-exam-prop__value-wrap">
                    <button
                      type="button"
                      className="v2-exam-prop__value"
                      aria-haspopup={canEditProperties ? 'menu' : undefined}
                      aria-expanded={openProperty === 'priority'}
                      disabled={!canEditProperties || savingProperty === 'priority'}
                      onClick={() => setOpenProperty((current) => current === 'priority' ? '' : 'priority')}
                    >
                      <Flag size={13} strokeWidth={1.7} />
                      {exam.priorityLabel}
                      <ChevronDown className="v2-exam-prop__chevron" size={12} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                    <PropertyMenu open={openProperty === 'priority'}>
                      <p className="v2-exam-pop__label">Priority</p>
                      {EXAM_PRIORITIES.map((priority) => (
                        <button
                          key={priority.value}
                          type="button"
                          className={`v2-exam-pop__item${priority.value === exam.priority ? ' is-selected' : ''}`}
                          onClick={() => saveMetadata({ priority: priority.value }, 'priority')}
                        >
                          <i className={`dot tone-${priority.tone}`} aria-hidden="true" />
                          {priority.label}
                          {priority.value === exam.priority ? <Check size={13} strokeWidth={1.8} /> : null}
                        </button>
                      ))}
                    </PropertyMenu>
                  </div>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Leads</span>
                  <div className="v2-exam-prop__value-wrap">
                    <button
                      type="button"
                      className="v2-exam-prop__value"
                      aria-haspopup={canEditProperties ? 'menu' : undefined}
                      aria-expanded={openProperty === 'lead'}
                      disabled={!canEditProperties || savingProperty === 'lead'}
                      title={leadNames.length ? leadNames.join(', ') : undefined}
                      onClick={() => {
                        setLeadQuery('');
                        setOpenProperty((current) => current === 'lead' ? '' : 'lead');
                      }}
                    >
                      {leads.length ? (
                        <>{leadLabel}</>
                      ) : (
                        <><User size={13} strokeWidth={1.7} /> Add leads</>
                      )}
                      <ChevronDown className="v2-exam-prop__chevron" size={12} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                    <PropertyMenu open={openProperty === 'lead'}>
                      <p className="v2-exam-pop__label">Leads</p>
                      <input
                        type="search"
                        className="v2-exam-pop__search"
                        aria-label="Search for a lead"
                        placeholder="Search people"
                        value={leadQuery}
                        onChange={(event) => setLeadQuery(event.target.value)}
                        autoFocus
                      />
                      {leadIds.length ? (
                        <button
                          type="button"
                          className="v2-exam-pop__item"
                          disabled={savingProperty === 'lead'}
                          onClick={() => saveLeads([])}
                        >
                          <User size={13} strokeWidth={1.7} /> Clear all leads
                        </button>
                      ) : null}
                      {leadMatches.length ? (
                        leadMatches.map((member) => {
                          const selected = leadIds.includes(String(member.id));
                          return (
                            <button
                              key={member.id}
                              type="button"
                              className={`v2-exam-pop__item${selected ? ' is-selected' : ''}`}
                              aria-label={member.name}
                              aria-pressed={selected}
                              disabled={savingProperty === 'lead'}
                              onClick={() => toggleLead(member.id)}
                            >
                              {member.name}
                              {selected ? <Check size={13} strokeWidth={1.8} /> : <span className="v2-exam-pop__add">Add</span>}
                            </button>
                          );
                        })
                      ) : (
                        <p className="v2-exam-pop__empty">
                          No one matches “{leadQuery.trim()}”.
                        </p>
                      )}
                      <button
                        type="button"
                        className="v2-exam-pop__done"
                        disabled={savingProperty === 'lead'}
                        onClick={() => setOpenProperty('')}
                      >
                        {savingProperty === 'lead' ? 'Saving…' : 'Done'}
                      </button>
                    </PropertyMenu>
                  </div>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Target date</span>
                  <span className="v2-exam-prop__value v2-exam-prop__value--input">
                    <CalendarDays size={13} strokeWidth={1.7} />
                    <input
                      type="date"
                      aria-label="Target date"
                      value={dateInputValue(exam.targetDate)}
                      disabled={!canEditProperties || savingProperty === 'target'}
                      title={
                        canEditProperties
                          ? undefined
                          : 'Only a workspace member can change the target date.'
                      }
                      onChange={(event) => {
                        const value = event.target.value;
                        saveMetadata(
                          { targetDate: value ? new Date(`${value}T12:00:00`).toISOString() : null },
                          'target'
                        );
                      }}
                    />
                  </span>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Event</span>
                  <span className="v2-exam-prop__value v2-exam-prop__value--static">{exam.competition || '—'}</span>
                </div>

                <div className="v2-exam-prop">
                  <span className="v2-exam-prop__label">Author</span>
                  <span className="v2-exam-prop__value v2-exam-prop__value--static">
                    {exam.author ? (
                      <Link to={`/users/${encodeURIComponent(exam.author.id || exam.authorId)}`} className="v2-exam-author-link">
                        {personName(exam.author)}
                      </Link>
                    ) : '—'}
                  </span>
                </div>
              </div>

              <div className="v2-exam-rail__section">
                <div className="v2-exam-rail__sectionhead">
                  <h3>Tags</h3>
                  <span>{tags.length}</span>
                </div>
                {tags.length ? (
                  <div className="v2-exam-tags">
                    {tags.map((tag) => <TagPill key={tag} tag={tag} />)}
                  </div>
                ) : <p className="v2-exam-muted">No tags yet.</p>}
              </div>

              <div className="v2-exam-rail__section v2-exam-rail__section--access">
                <div className="v2-exam-rail__sectionhead">
                  <h3>Access</h3>
                  <span>{visibilityMeta.label}</span>
                </div>
                <p className="v2-exam-muted v2-exam-access-summary">
                  {access.visibility === 'private'
                    ? `${accessSummary}. Hidden from managers who are not listed.`
                    : visibilityMeta.detail}
                </p>
                {canManageAccess ? (
                  <button type="button" className="v2-exam-testsolve__button btn secondary" onClick={() => setAccessOpen(true)}>
                    <Lock size={13} strokeWidth={1.8} aria-hidden="true" /> Manage access
                  </button>
                ) : null}
              </div>

              <div className="v2-exam-rail__section v2-exam-rail__section--testsolve">
                <div className="v2-exam-rail__sectionhead">
                  <h3>Test-solving</h3>
                  <span>{testsolveStatusLabel(exam.testsolveStatus)}</span>
                </div>
                <button
                  type="button"
                  className="v2-exam-testsolve__link"
                  onClick={() => navigate(`/exams/${encodeURIComponent(id)}/testsolve?view=preview`)}
                >
                  <Eye size={12} strokeWidth={1.8} aria-hidden="true" /> Preview test-solve
                </button>
                {canInviteTestsolvers ? (
                  <button
                    type="button"
                    className="v2-exam-btn v2-exam-testsolve__button"
                    onClick={() => navigate(`/exams/${encodeURIComponent(id)}/testsolve?view=invite`)}
                  >
                    <Send size={13} strokeWidth={1.8} aria-hidden="true" />
                    {exam.testsolveStatus && exam.testsolveStatus !== 'none'
                      ? 'Invite more test-solvers'
                      : 'Send to test-solvers'}
                  </button>
                ) : (
                  <p className="v2-exam-muted">Only the exam lead or an admin can send this paper.</p>
                )}
                {canInviteTestsolvers && exam.testsolveStatus && exam.testsolveStatus !== 'none' ? (
                  <button
                    type="button"
                    className="v2-exam-testsolve__link"
                    onClick={() => navigate(`/exams/${encodeURIComponent(id)}/testsolve/results`)}
                  >
                    View test-solve results
                  </button>
                ) : null}
              </div>

            </aside>
          </div>
        </div>
      </div>

      {notice ? <div className="v2-exam-toast" role="status">{notice}</div> : null}
      {editOpen ? <EditDetailsDialog exam={exam} roster={roster} onClose={() => setEditOpen(false)} onSave={saveDetails} /> : null}
      {accessOpen ? (
        <AccessDialog
          exam={exam}
          roster={roster}
          teams={subteams}
          onClose={() => setAccessOpen(false)}
          onSave={saveAccess}
        />
      ) : null}
      {deleteOpen ? <DeleteDialog exam={exam} onClose={() => setDeleteOpen(false)} onDelete={deleteExam} /> : null}
    </>
  );
}
