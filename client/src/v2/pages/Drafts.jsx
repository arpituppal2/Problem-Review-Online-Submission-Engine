import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  FileText,
  History,
  Pencil,
  Plus,
  Search,
  Share2,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import TagPill from '../components/TagPill.jsx';
import { TagInput } from '../components/PropertyBar.jsx';
import { SkeletonCards, useDelayedLoading } from '../ui/Skeleton.jsx';
import Write from './Write.jsx';
import DraftHistory, { DraftHistoryDialog } from '../components/DraftHistory.jsx';
import { clampSplit, SPLIT_MAX, SPLIT_MIN } from '../lib/editorLayout.js';
import {
  DRAFT_TAG_SUGGESTIONS,
  draftKind,
  draftPreview,
  draftSnapshot,
  makeDraft,
  normalizeDraftFiles,
  normalizeSharedDraftFiles,
  recordDraftHistory,
  relativeDraftTime,
  seedDraftHistory,
} from '../lib/drafts.js';
import './Drafts.css';

const DRAFT_SPLIT_KEY = 'prose:drafts_split';
const DRAFT_SPLIT_DEFAULT = 50;

function SaveStatus({ saving, error, saved }) {
  if (error) {
    return (
      <span className="v2-draft-save v2-draft-save--error" role="status">
        <AlertCircle size={12} /> Not saved
      </span>
    );
  }
  return (
    <span className="v2-draft-save" role="status">
      {saving ? 'Saving…' : saved ? <><Check size={12} /> Saved</> : 'Unsaved changes'}
    </span>
  );
}

function DraftCard({ draft, onShare }) {
  const preview = draftPreview(draft.content);
  const kind = draftKind(draft);
  return (
    <div className={`v2-draft-card${draft.shared ? ' is-shared' : ''}`}>
      <Link
        className="v2-draft-card__link"
        to={`/drafts/${encodeURIComponent(draft.id)}`}
      >
        <div className="v2-draft-card__top">
          <span className="v2-draft-card__icon" aria-hidden="true"><FileText size={14} /></span>
          <span className="v2-draft-card__title">{draft.name}</span>
          <time className="v2-draft-card__time" dateTime={new Date(draft.updatedAt).toISOString()}>
            {relativeDraftTime(draft.updatedAt)}
          </time>
        </div>
        <p className={`v2-draft-card__preview${preview ? '' : ' is-empty'}`}>
          {preview || 'Add a line of LaTeX to get started.'}
        </p>
        <div className="v2-draft-card__tags">
          <span className="v2-draft-card__kind">
            {kind === 'problem' ? 'Problem draft' : 'Scratchpad'}
          </span>
          {draft.shared && draft.sharedBy ? (
            <span className="v2-draft-card__owner">Shared by {draft.sharedBy.name}</span>
          ) : null}
          {draft.tags.map((tag) => <TagPill tag={tag} className="v2-draft-tag" key={tag} />)}
        </div>
      </Link>
      {onShare ? (
        <button
          type="button"
          className="v2-draft-card__share"
          aria-label={`Share ${draft.name}`}
          title={`Share ${draft.name}`}
          onClick={() => onShare(draft)}
        >
          <Share2 size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function ShareDraftDialog({ draft, onClose, onSaved }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [editors, setEditors] = useState(() => new Set());
  const [supportsEdit, setSupportsEdit] = useState(!draft.problem);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get(`/user/drafts/${encodeURIComponent(draft.id)}/shares`)
      .then(({ data }) => {
        if (cancelled) return;
        setCandidates(Array.isArray(data?.candidates) ? data.candidates : []);
        setSelected(new Set((data?.shares || []).map((share) => String(share.userId))));
        setEditors(
          new Set(
            (data?.shares || [])
              .filter((share) => share.canEdit === true)
              .map((share) => String(share.userId)),
          ),
        );
        setSupportsEdit(data?.supportsEdit !== false && !draft.problem);
      })
      .catch((err) => {
        if (!cancelled) setError(err.response?.data?.error?.message || 'Could not load the people you can share with.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [draft.id, draft.problem]);

  const visibleCandidates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return candidates.filter((person) => !needle || person.name.toLowerCase().includes(needle));
  }, [candidates, query]);

  /* One menu per person owns both decisions: whether they are on the share
     list and whether they can edit. The old checkbox-then-role flow required
     a hidden first step before the access menu appeared. */
  const setAccess = (userId, access) => {
    setSelected((current) => {
      const next = new Set(current);
      if (access === 'none') next.delete(userId);
      else next.add(userId);
      return next;
    });
    setEditors((current) => {
      const next = new Set(current);
      if (access === 'edit') next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.put(`/user/drafts/${encodeURIComponent(draft.id)}/shares`, {
        recipientIds: [...selected],
        editorIds: supportsEdit ? [...editors].filter((id) => selected.has(id)) : [],
      });
      onSaved?.(Number(data?.recipientCount) || selected.size);
      onClose();
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Could not update who can see this draft.');
      setSaving(false);
    }
  };

  return (
    <div
      className="v2-draft-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="v2-draft-dialog v2-draft-share"
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-share-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="v2-draft-share__head">
          <div>
            <h2 id="draft-share-title">Share “{draft.name}”</h2>
            <p>
              {supportsEdit
                ? 'Give each teammate no access, Can view, or Can edit. Viewers stay read-only; editors can change this draft.'
                : 'Give each teammate no access or Can view. Problem drafts stay view only.'}
            </p>
          </div>
          <button type="button" className="v2-draft-share__close" aria-label="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.7} />
          </button>
        </header>

        <label className="v2-draft-share__search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a teammate"
            aria-label="Find a teammate"
          />
        </label>

        {loading ? (
          <div className="v2-draft-share__state"><span className="v2-spinner" aria-hidden="true" /> Loading people…</div>
        ) : error && !candidates.length ? (
          <div className="v2-draft-share__state is-error" role="alert">{error}</div>
        ) : visibleCandidates.length ? (
          <div className="v2-draft-share__people" role="group" aria-label="Access by teammate">
            {visibleCandidates.map((person) => {
              const access = !selected.has(person.userId)
                ? 'none'
                : editors.has(person.userId)
                  ? 'edit'
                  : 'view';
              return (
                <div className="v2-draft-share__person" key={person.userId}>
                  <i aria-hidden="true">{person.initials || person.name.slice(0, 2).toUpperCase()}</i>
                  <span>
                    <b>{person.name}</b>
                  </span>
                  <span className="v2-draft-share__permission">
                    <select
                      value={access}
                      onChange={(event) => setAccess(person.userId, event.target.value)}
                      aria-label={`Access for ${person.name}`}
                    >
                      <option value="none">No access</option>
                      <option value="view">Can view</option>
                      {supportsEdit ? <option value="edit">Can edit</option> : null}
                    </select>
                  </span>
                </div>
              );
            })}
          </div>
        ) : candidates.length ? (
          <div className="v2-draft-share__state">No teammate matches “{query}”.</div>
        ) : (
          <div className="v2-draft-share__state">No other workspace members are available yet.</div>
        )}

        {error && candidates.length ? <p className="v2-form-error" role="alert">{error}</p> : null}
        <footer className="v2-draft-share__foot">
          <span>
            {selected.size
              ? `${selected.size} ${selected.size === 1 ? 'person' : 'people'}${editors.size ? ` · ${editors.size} can edit` : ' can view'}`
              : 'Only you can see it'}
          </span>
          <div>
            <button type="button" className="btn secondary" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="button" className="btn primary" onClick={save} disabled={saving || loading}>
              {saving ? 'Saving…' : 'Save sharing'}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

function SharedProblemDraft({ draft, onBack }) {
  return (
    <div className="v2-draft-editor">
      <header className="v2-draft-editor__head">
        <button type="button" className="v2-draft-back" onClick={onBack} aria-label="Back to drafts">
          <ArrowLeft size={15} />
          <span>Drafts</span>
        </button>
        <div className="v2-draft-title-row">
          <div className="v2-draft-title-static">{draft.name}</div>
        </div>
        <span className="v2-draft-shared-badge">
          <Users size={12} /> Shared by {draft.sharedBy?.name || 'a teammate'} · view only
        </span>
      </header>

      <div className="v2-draft-meta">
        <span className="v2-draft-meta__label"><Tag size={12} /> Tags</span>
        <div className="v2-draft-readonly-tags">
          {draft.tags.length ? draft.tags.map((tag) => <TagPill tag={tag} className="v2-draft-tag" key={tag} />) : <span>No tags</span>}
        </div>
      </div>

      <div className="v2-draft-shared-problem">
        <section className="v2-draft-preview">
          <div className="v2-draft-readonly-label">Problem</div>
          {draft.content.trim() ? (
            <KatexRenderer latex={draft.content} />
          ) : (
            <p className="v2-draft-preview__empty">No statement yet.</p>
          )}
          <div className="v2-draft-readonly-label">Answer</div>
          {draft.problem?.answer ? <KatexRenderer latex={draft.problem.answer} math /> : <p>No answer yet.</p>}
          <div className="v2-draft-readonly-label">Solution</div>
          {draft.problem?.solution ? <KatexRenderer latex={draft.problem.solution} /> : <p>No solution yet.</p>}
          {draft.problem?.notes ? (
            <>
              <div className="v2-draft-readonly-label">Notes</div>
              <p>{draft.problem.notes}</p>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export default function Drafts() {
  const { draftId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const handoffDraft = location.state?.draft;
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [files, setFiles] = useState([]);
  const [sharedFiles, setSharedFiles] = useState([]);
  const [shareDraft, setShareDraft] = useState(null);
  const [shareNotice, setShareNotice] = useState('');
  const [requestingAccessId, setRequestingAccessId] = useState('');
  const [requestedAccessIds, setRequestedAccessIds] = useState(() => new Set());
  const filesRef = useRef([]);
  const sharedFilesRef = useRef([]);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [pane, setPane] = useState('write');
  const [split, setSplit] = useState(() => {
    try {
      return clampSplit(localStorage.getItem(DRAFT_SPLIT_KEY));
    } catch {
      return DRAFT_SPLIT_DEFAULT;
    }
  });
  const [splitResizing, setSplitResizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(true);
  const [saveError, setSaveError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const saveTimer = useRef(null);
  const saveQueue = useRef(Promise.resolve());
  const sharedSaveQueue = useRef(Promise.resolve());
  const saveSequence = useRef(0);
  const newMenuRef = useRef(null);
  const splitHostRef = useRef(null);

  const active = draftId
    ? files.find((file) => file.id === draftId) || sharedFiles.find((file) => file.id === draftId) || null
    : null;

  const commitFiles = useCallback((next) => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const commitSharedFiles = useCallback((next) => {
    sharedFilesRef.current = next;
    setSharedFiles(next);
  }, []);

  const loadDrafts = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const { data } = await api.get('/user/scratchpad');
      const stored = normalizeDraftFiles(data);
      /* A new draft is saved before navigation, but keep the route handoff as
         a fallback for a stale read on the first render. */
      const merged = handoffDraft && !stored.some((file) => file.id === handoffDraft.id)
        ? [handoffDraft, ...stored]
        : stored;
      commitFiles(merged.map((file) => (
        file.history?.length ? file : { ...file, history: seedDraftHistory(file) }
      )));
      const nextShared = normalizeSharedDraftFiles(data);
      sharedFilesRef.current = nextShared;
      setSharedFiles(nextShared);
      setSaved(true);
    } catch (err) {
      setLoadError(err.response?.data?.error?.message || 'Could not load your drafts.');
    } finally {
      setLoading(false);
    }
  }, [commitFiles, handoffDraft]);

  useEffect(() => {
    loadDrafts();
  }, [loadDrafts]);

  useEffect(() => {
    if (!shareNotice) return undefined;
    const timer = setTimeout(() => setShareNotice(''), 2600);
    return () => clearTimeout(timer);
  }, [shareNotice]);

  useEffect(() => {
    if (!newMenuOpen) return undefined;
    const closeOnDown = (event) => {
      if (!newMenuRef.current?.contains(event.target)) setNewMenuOpen(false);
    };
    const closeOnKey = (event) => {
      if (event.key === 'Escape') setNewMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnDown);
    document.addEventListener('keydown', closeOnKey);
    return () => {
      document.removeEventListener('pointerdown', closeOnDown);
      document.removeEventListener('keydown', closeOnKey);
    };
  }, [newMenuOpen]);

  useEffect(() => {
    setPane('write');
  }, [draftId]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_SPLIT_KEY, String(split));
    } catch {
      /* layout preference is best-effort */
    }
  }, [split]);

  const startSplitResize = (event) => {
    if (event.button !== 0) return;
    const host = splitHostRef.current;
    const rect = host?.getBoundingClientRect();
    if (!host || !rect?.width) return;
    event.preventDefault();
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    setSplitResizing(true);
    const apply = (clientX) => {
      setSplit(clampSplit(((clientX - rect.left) / rect.width) * 100));
    };
    apply(event.clientX);
    const onMove = (moveEvent) => apply(moveEvent.clientX);
    const stop = () => {
      setSplitResizing(false);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const nudgeSplit = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setSplit((current) => clampSplit(current + (event.key === 'ArrowRight' ? 2 : -2)));
  };

  const persist = useCallback((next, activeFileId) => {
    const sequence = ++saveSequence.current;
    setSaving(true);
    setSaveError('');
    const current = next.find((file) => file.id === activeFileId);
    const payload = {
      files: next,
      activeFileId: activeFileId || '',
      content: current?.content || '',
    };
    saveQueue.current = saveQueue.current
      .catch(() => {})
      .then(() => api.put('/user/scratchpad', payload))
      .then(() => {
        if (sequence !== saveSequence.current) return true;
        setSaving(false);
        setSaved(true);
        return true;
      })
      .catch((err) => {
        if (sequence !== saveSequence.current) return false;
        setSaving(false);
        setSaved(false);
        setSaveError(err.response?.data?.error?.message || 'Could not save this draft.');
        return false;
      });
    return saveQueue.current;
  }, []);

  const scheduleSave = useCallback(
    (next, activeFileId) => {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        persist(next, activeFileId);
      }, 650);
    },
    [persist],
  );

  const persistShared = useCallback((file) => {
    const sequence = ++saveSequence.current;
    setSaving(true);
    setSaveError('');
    sharedSaveQueue.current = sharedSaveQueue.current
      .catch(() => {})
      .then(() =>
        api.put(
          `/user/shared-drafts/${encodeURIComponent(file.ownerId)}/${encodeURIComponent(file.id)}`,
          { name: file.name, content: file.content, tags: file.tags },
        ),
      )
      .then(() => {
        if (sequence !== saveSequence.current) return true;
        setSaving(false);
        setSaved(true);
        return true;
      })
      .catch((err) => {
        if (sequence !== saveSequence.current) return false;
        setSaving(false);
        setSaved(false);
        setSaveError(err.response?.data?.error?.message || 'Could not save this shared draft.');
        return false;
      });
    return sharedSaveQueue.current;
  }, []);

  const scheduleSharedSave = useCallback(
    (file) => {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        persistShared(file);
      }, 650);
    },
    [persistShared],
  );

  const requestAccess = async (draft) => {
    if (!draft?.ownerId || !draft?.id || requestingAccessId) return;
    setRequestingAccessId(draft.id);
    try {
      await api.post(
        `/user/drafts/${encodeURIComponent(draft.ownerId)}/${encodeURIComponent(draft.id)}/request-access`,
      );
      setRequestedAccessIds((current) => new Set(current).add(draft.id));
      setShareNotice(`Access request sent to ${draft.sharedBy?.name || 'the owner'}.`);
    } catch (err) {
      setShareNotice(err.response?.data?.error?.message || 'Could not send the access request.');
    } finally {
      setRequestingAccessId('');
    }
  };

  const updateActive = useCallback(
    (patch, immediate = false) => {
      if (!active) return;
      if (active.shared) {
        if (!active.canEdit) return;
        const next = sharedFilesRef.current.map((file) =>
          file.id === active.id && file.ownerId === active.ownerId
            ? { ...file, ...patch, updatedAt: Date.now() }
            : file,
        );
        commitSharedFiles(next);
        setSaved(false);
        setSaveError('');
        const updated = next.find((file) => file.id === active.id && file.ownerId === active.ownerId);
        if (!updated) return;
        if (immediate) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
          persistShared(updated);
        } else {
          scheduleSharedSave(updated);
        }
        return;
      }
      const now = Date.now();
      const next = filesRef.current.map((file) => {
        if (file.id !== active.id) return file;
        const updated = { ...file, ...patch, updatedAt: now };
        const touchesSnapshot = patch.name !== undefined || patch.content !== undefined || patch.tags !== undefined;
        if (!touchesSnapshot) return updated;
        return {
          ...updated,
          history: recordDraftHistory(file.history || [], draftSnapshot(updated), {
            savedAt: now,
            explicit: immediate,
          }),
        };
      });
      commitFiles(next);
      setSaved(false);
      setSaveError('');
      if (immediate) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        persist(next, active.id);
      } else {
        scheduleSave(next, active.id);
      }
    },
    [active, commitFiles, commitSharedFiles, persist, persistShared, scheduleSave, scheduleSharedSave],
  );

  const newDraft = async (kind = 'scratchpad') => {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    setNewMenuOpen(false);
    const baseDraft = makeDraft(Date.now(), kind);
    const draft = { ...baseDraft, history: seedDraftHistory(baseDraft) };
    const next = [draft, ...filesRef.current];
    try {
      /* The Drafts page remounts when the URL gains a draft id. Saving first
         keeps that remount from replacing the new file with the older list. */
      const created = await persist(next, draft.id);
      if (!created) {
        setCreateError('Could not create this draft. Try again.');
        return;
      }
      commitFiles(next);
      setSaved(true);
      setQuery('');
      navigate(`/drafts/${encodeURIComponent(draft.id)}`, { state: { draft } });
    } finally {
      setCreating(false);
    }
  };

  const backToList = useCallback(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      /* Let the queued write finish in the background. Waiting for a slow or
         offline save made the back control look dead. */
      if (active?.shared && active.canEdit) persistShared(active);
      else if (active && !active.shared) persist(filesRef.current, active.id);
    }
    navigate('/drafts');
  }, [active, navigate, persist, persistShared]);

  const removeDraft = async () => {
    if (!active || active.shared || deleting) return;
    setDeleting(true);
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = filesRef.current.filter((file) => file.id !== active.id);
    commitFiles(next);
    setDeleteOpen(false);
    await persist(next, next[0]?.id || '');
    setDeleting(false);
    navigate('/drafts');
  };

  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
    },
    [],
  );

  const matchingQuery = useCallback(
    (file) => {
      const needle = query.trim().toLowerCase();
      if (!needle) return true;
      return [file.name, file.content, ...file.tags]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    },
    [query],
  );
  const visibleDrafts = useMemo(
    () => [...files].sort((a, b) => b.updatedAt - a.updatedAt).filter(matchingQuery),
    [files, matchingQuery],
  );
  const visibleSharedDrafts = useMemo(
    () => [...sharedFiles].sort((a, b) => b.updatedAt - a.updatedAt).filter(matchingQuery),
    [sharedFiles, matchingQuery],
  );

  if (draftId) {
    if (loading) {
      return (
        <div className="v2-draft-editor v2-draft-editor--state">
          <div className="v2-draft-state"><span className="v2-spinner" aria-hidden="true" /> Loading draft…</div>
        </div>
      );
    }
    if (!active) {
      return (
        <div className="v2-draft-editor v2-draft-editor--state">
          <div className="v2-draft-state">
            <FileText size={22} />
            <h1>{loadError ? 'Drafts are unavailable' : 'This draft is not here'}</h1>
            <p>{loadError || 'It may have been deleted, or the link is out of date.'}</p>
            {loadError ? (
              <button type="button" className="btn" onClick={loadDrafts}>Try again</button>
            ) : (
              <Link className="btn" to="/drafts">Back to drafts</Link>
            )}
          </div>
        </div>
      );
    }

    /* Problem drafts share the structured composer, but stay in the Drafts
       surface. A draft shared with you opens read-only here; opening one never
       changes the route to Write Problem. */
    if (draftKind(active) === 'problem') {
      if (active.shared) return <SharedProblemDraft draft={active} onBack={backToList} />;
      return <Write />;
    }

    return (
      <>
        <div className="v2-draft-editor" data-view={pane}>
          <header className="v2-draft-editor__head">
            <button type="button" className="v2-draft-back" onClick={backToList} aria-label="Back to drafts">
              <ArrowLeft size={15} />
              <span>Drafts</span>
            </button>
            <div className="v2-draft-title-row">
              <input
                className="v2-draft-title-input"
                value={active.name}
                disabled={active.shared && !active.canEdit}
                onChange={(event) => updateActive({ name: event.target.value })}
                onBlur={() => updateActive({ name: active.name.trim() || 'Untitled draft' }, true)}
                aria-label="Draft title"
              />
              {active.shared ? (
                <>
                  <span className="v2-draft-shared-badge">
                    <Users size={12} /> Shared by {active.sharedBy?.name || 'a teammate'}
                    {active.canEdit ? ' · can edit' : ' · view only'}
                  </span>
                  {active.canEdit ? <SaveStatus saving={saving} error={saveError} saved={saved} /> : null}
                </>
              ) : (
                <SaveStatus saving={saving} error={saveError} saved={saved} />
              )}
            </div>
            <div className="v2-draft-editor__actions">
              {active.shared && !active.canEdit ? (
                <button
                  type="button"
                  className="v2-draft-request"
                  onClick={() => requestAccess(active)}
                  disabled={requestingAccessId === active.id || requestedAccessIds.has(active.id)}
                >
                  {requestedAccessIds.has(active.id)
                    ? 'Request sent'
                    : requestingAccessId === active.id ? 'Requesting…' : 'Request access'}
                </button>
              ) : null}
              <button
                type="button"
                className="v2-icon-btn v2-draft-history-btn"
                onClick={() => setHistoryOpen(true)}
                aria-label="Draft history"
                title="Draft history"
              >
                <History size={15} />
              </button>
              {!active.shared ? (
                <button
                  type="button"
                  className="v2-icon-btn v2-draft-share-btn"
                  onClick={() => setShareDraft(active)}
                  aria-label="Share draft"
                  title="Share draft"
                >
                  <Share2 size={15} />
                </button>
              ) : null}
              {!active.shared ? (
                <button
                  type="button"
                  className="v2-icon-btn v2-draft-delete"
                  onClick={() => setDeleteOpen(true)}
                  aria-label="Delete draft"
                  title="Delete draft"
                >
                  <Trash2 size={15} />
                </button>
              ) : null}
            </div>
          </header>

          <div className="v2-draft-meta">
            <span className="v2-draft-meta__label"><Tag size={12} /> {active.shared ? 'Tags' : 'Personal tags'}</span>
            {active.shared && !active.canEdit ? (
              <div className="v2-draft-readonly-tags">
                {active.tags.length
                  ? active.tags.map((tag) => <TagPill tag={tag} className="v2-draft-tag" key={tag} />)
                  : <span>No tags</span>}
              </div>
            ) : (
              <TagInput
                key={active.id}
                showLabel={false}
                value={active.tags}
                onChange={(tags) => updateActive({ tags })}
                suggestions={DRAFT_TAG_SUGGESTIONS}
              />
            )}
            {saveError ? <span className="v2-draft-meta__error" role="alert">{saveError}</span> : null}
          </div>

          <div className="v2-draft-viewtabs" role="tablist" aria-label="Draft view">
            <button
              type="button"
              role="tab"
              aria-selected={pane === 'write'}
              className={pane === 'write' ? 'is-active' : ''}
              onClick={() => setPane('write')}
            >
              Write
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pane === 'preview'}
              className={pane === 'preview' ? 'is-active' : ''}
              onClick={() => setPane('preview')}
            >
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pane === 'history'}
              className={pane === 'history' ? 'is-active' : ''}
              onClick={() => setPane('history')}
            >
              History
            </button>
          </div>

          {pane === 'history' ? (
            <div className="v2-draft-history-pane" role="tabpanel" aria-label="Draft history">
              <div className="v2-draft-history-pane__inner">
                <DraftHistory
                  history={active.history || []}
                  problemMode={false}
                  shared={Boolean(active.shared)}
                />
              </div>
            </div>
          ) : (
          <div
            className="v2-draft-panes"
            ref={splitHostRef}
            style={{ '--draft-split': `${split}%` }}
          >
            <section className="v2-draft-pane v2-draft-pane--write" aria-label="Draft source">
              <LatexEditor
                value={active.content}
                onChange={(content) => updateActive({ content })}
                label="Draft LaTeX"
                minHeight={320}
                readOnly={active.shared && !active.canEdit}
              />
            </section>
            <div
              className={`v2-draft-split${splitResizing ? ' is-resizing' : ''}`}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize raw LaTeX and preview"
              aria-valuemin={SPLIT_MIN}
              aria-valuemax={SPLIT_MAX}
              aria-valuenow={Math.round(split)}
              tabIndex={0}
              title="Drag to resize; double-click to reset"
              style={{ left: `${split}%` }}
              onPointerDown={startSplitResize}
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                event.currentTarget.style.setProperty(
                  '--resize-y',
                  `${Math.max(0, event.clientY - rect.top)}px`,
                );
              }}
              onDoubleClick={() => setSplit(DRAFT_SPLIT_DEFAULT)}
              onKeyDown={nudgeSplit}
            />
            <section className="v2-draft-pane v2-draft-pane--preview" aria-label="Draft preview">
              <div className="v2-draft-preview">
                {active.content.trim() ? (
                  <KatexRenderer latex={active.content} />
                ) : (
                  <div className="v2-draft-preview__empty">
                    <FileText size={18} />
                    <p>Your rendered LaTeX will appear here.</p>
                  </div>
                )}
              </div>
            </section>
          </div>
          )}
        </div>

        {historyOpen ? (
          <DraftHistoryDialog
            open={historyOpen}
            onClose={() => setHistoryOpen(false)}
            history={active.history || []}
            problemMode={false}
            shared={Boolean(active.shared)}
          />
        ) : null}

        {shareDraft ? (
          <ShareDraftDialog
            draft={shareDraft}
            onClose={() => setShareDraft(null)}
            onSaved={(count) => {
              setShareNotice(count ? `Shared with ${count} ${count === 1 ? 'person' : 'people'}` : 'Sharing removed');
            }}
          />
        ) : null}

        {deleteOpen ? (
          <div
            className="v2-draft-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setDeleteOpen(false);
            }}
          >
            <section
              className="v2-draft-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="draft-delete-title"
            >
              <h2 id="draft-delete-title">Delete “{active.name}”?</h2>
              <p>This removes the draft from your private collection. It cannot be undone.</p>
              <div className="v2-draft-dialog__actions">
                <button type="button" className="btn" onClick={() => setDeleteOpen(false)}>Keep draft</button>
                <button type="button" className="btn danger" onClick={removeDraft} disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Delete draft'}
                </button>
              </div>
            </section>
          </div>
        ) : null}
        {shareNotice ? <div className="v2-draft-toast" role="status">{shareNotice}</div> : null}
      </>
    );
  }

  return (
    <div className="v2-drafts">
      <header className="v2-drafts__head">
        <div className="v2-drafts__heading">
          <h1>Drafts</h1>
        </div>
        <div className="v2-drafts__new-wrap" ref={newMenuRef}>
          <button
            type="button"
            className="v2-hdr-new-btn v2-drafts__new"
            aria-haspopup="menu"
            aria-expanded={newMenuOpen}
            aria-controls="v2-drafts-new-menu"
            onClick={() => {
              setCreateError('');
              setNewMenuOpen((open) => !open);
            }}
            disabled={creating}
          >
            <Plus size={13} strokeWidth={2} aria-hidden="true" />
            {creating ? 'Creating…' : 'New draft'}
          </button>
          {newMenuOpen ? (
            <div
              id="v2-drafts-new-menu"
              className="v2-drafts__new-menu"
              role="menu"
              aria-label="New draft type"
            >
              <button type="button" role="menuitem" onClick={() => newDraft('scratchpad')}>
                <Pencil size={15} strokeWidth={1.7} aria-hidden="true" />
                <span>
                  <b>Scratchpad</b>
                  <small>A loose LaTeX page for half-formed ideas and calculations.</small>
                </span>
              </button>
              <button type="button" role="menuitem" onClick={() => newDraft('problem')}>
                <FileText size={15} strokeWidth={1.7} aria-hidden="true" />
                <span>
                  <b>Problem draft</b>
                  <small>Structured statement, answer, solution, notes and tags.</small>
                </span>
              </button>
            </div>
          ) : null}
        </div>
        {createError ? <span className="v2-drafts__new-error" role="alert">{createError}</span> : null}
      </header>

      <div className="v2-drafts__body">
        <div className="v2-drafts__inner">
          <div className="v2-drafts__toolbar">
            <div className="v2-drafts__group-label">
              Your drafts <span>{files.length}</span>
            </div>
            <label className="v2-drafts__search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search drafts"
                aria-label="Search drafts"
              />
            </label>
          </div>

          {loading ? (
            showSkeleton ? <SkeletonCards count={6} label="Loading drafts…" /> : null
          ) : loadError ? (
            <div className="v2-drafts__state v2-drafts__state--error">
              <AlertCircle size={18} />
              <p>{loadError}</p>
              <button type="button" className="btn" onClick={loadDrafts}>Try again</button>
            </div>
          ) : visibleDrafts.length ? (
            <div className="v2-drafts__grid">
              {visibleDrafts.map((draft) => (
                <DraftCard draft={draft} key={draft.id} onShare={setShareDraft} />
              ))}
            </div>
          ) : query ? (
            <div className="v2-drafts__state">
              <Search size={18} />
              <p>No drafts match “{query}”.</p>
              <button type="button" className="btn" onClick={() => setQuery('')}>Clear search</button>
            </div>
          ) : (
            <div className="v2-drafts__empty">
              <div className="v2-drafts__empty-icon"><FileText size={20} /></div>
              <h2>Start a draft</h2>
              <p>Start a loose scratchpad or a structured problem draft.</p>
              <div className="v2-drafts__empty-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={creating}
                  onClick={() => newDraft('scratchpad')}
                >
                  <Pencil size={14} />
                  New scratchpad
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={creating}
                  onClick={() => newDraft('problem')}
                >
                  <FileText size={14} />
                  New problem draft
                </button>
              </div>
            </div>
          )}

          {!loading && !loadError && sharedFiles.length ? (
            <section className="v2-drafts__shared" aria-labelledby="shared-drafts-title">
              <div className="v2-drafts__group-label" id="shared-drafts-title">
                <Users size={12} aria-hidden="true" /> Shared with me <span>{sharedFiles.length}</span>
              </div>
              {visibleSharedDrafts.length ? (
                <div className="v2-drafts__grid">
                  {visibleSharedDrafts.map((draft) => (
                    <DraftCard draft={draft} key={`${draft.ownerId || 'shared'}-${draft.id}`} />
                  ))}
                </div>
              ) : (
                <p className="v2-drafts__shared-empty">No shared drafts match “{query}”.</p>
              )}
            </section>
          ) : null}
        </div>
      </div>

      {shareDraft ? (
        <ShareDraftDialog
          draft={shareDraft}
          onClose={() => setShareDraft(null)}
          onSaved={(count) => {
            setShareNotice(count ? `Shared with ${count} ${count === 1 ? 'person' : 'people'}` : 'Sharing removed');
          }}
        />
      ) : null}
      {shareNotice ? <div className="v2-draft-toast" role="status">{shareNotice}</div> : null}
    </div>
  );
}
