import { useCallback, useEffect, useState } from 'react';
import { Download, Pencil, Plus, Trash2 } from 'lucide-react';
import api from '../../utils/api.js';
import { Button } from '../ui/Button.jsx';

/**
 * Settings → Scout: the account's own instructions and memory. Scout saves
 * durable preferences and facts from chat automatically, so the member does
 * not need to say "remember this". This panel shows those notes and lets the
 * member add, edit, remove or clear them. There is no note limit.
 */
const EMPTY = {
  instructions: '',
  memoryEnabled: true,
  retentionDays: 30,
};

const KIND_OPTIONS = [
  { value: 'about', label: 'About you' },
  { value: 'instruction', label: 'Instruction' },
  { value: 'workspace', label: 'Workspace' },
  { value: 'format', label: 'Format' },
];
const KIND_LABELS = Object.fromEntries(KIND_OPTIONS.map((option) => [option.value, option.label]));

const hashValue = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
};

const keyFor = (value) => {
  const clean = String(value || '').trim();
  const slug = clean
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join('-');
  return `${(slug || 'note').slice(0, 60)}-${hashValue(clean)}`;
};

const errorText = (err, fallback) =>
  err?.response?.data?.error?.message ||
  (typeof err?.response?.data?.error === 'string' ? err.response.data.error : '') ||
  fallback;

export default function ScoutMemorySettings() {
  const [settings, setSettings] = useState(EMPTY);
  const [draft, setDraft] = useState('');
  const [memories, setMemories] = useState([]);
  const [max, setMax] = useState(2000);
  const [status, setStatus] = useState({ tone: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingValue, setEditingValue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newKind, setNewKind] = useState('about');
  const [newValue, setNewValue] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);

  const load = useCallback(async () => {
    if (typeof api.get !== 'function') return;
    try {
      const res = await api.get('/ai/scout/memories');
      const next = res?.data?.settings || EMPTY;
      setSettings({ ...EMPTY, ...next });
      setDraft(res?.data?.settings?.instructions || '');
      setMemories(Array.isArray(res?.data?.memories) ? res.data.memories : []);
      if (res?.data?.instructionsMax) setMax(res.data.instructionsMax);
      setLoaded(true);
    } catch {
      // The rest of Settings does not depend on this read. Show the panel's
      // defaults and a plain error rather than an empty section.
      setLoaded(false);
      setStatus({
        tone: 'bad',
        text: 'Could not load your Scout settings. Try again in a moment.',
      });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = useCallback(
    async (patch) => {
      if (typeof api.put !== 'function') return;
      setBusy(true);
      setStatus({ tone: '', text: '' });
      try {
        const res = await api.put('/ai/scout/settings', patch);
        const next = { ...settings, ...(res?.data?.settings || patch) };
        setSettings(next);
        if (patch.instructions !== undefined) setDraft(next.instructions || '');
        setStatus({ tone: 'ok', text: 'Saved.' });
      } catch (err) {
        setStatus({
          tone: 'bad',
          text: errorText(err, 'Could not save that.'),
        });
      } finally {
        setBusy(false);
      }
    },
    [settings]
  );

  const toggleMemory = () => {
    if (busy) return;
    if (settings.memoryEnabled) setAdding(false);
    save({ memoryEnabled: !settings.memoryEnabled });
  };

  const remove = useCallback(async (id) => {
    try {
      await api.delete(`/ai/scout/memories/${id}`);
      setMemories((prev) => prev.filter((row) => row.id !== id));
      setEditingId((current) => (current === id ? null : current));
    } catch (err) {
      setStatus({ tone: 'bad', text: errorText(err, 'Could not remove that note.') });
    }
  }, []);

  const startEdit = (row) => {
    setEditingId(row.id);
    setEditingValue(row.value);
    setStatus({ tone: '', text: '' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingValue('');
  };

  const commitEdit = async (row) => {
    const value = editingValue.trim();
    if (!value) {
      setStatus({ tone: 'bad', text: 'A note needs a value.' });
      return;
    }
    try {
      const res = await api.patch(`/ai/scout/memories/${row.id}`, { value });
      const next = res?.data?.memory;
      setMemories((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, ...next } : item))
      );
      cancelEdit();
      setStatus({ tone: 'ok', text: 'Note updated.' });
    } catch (err) {
      setStatus({ tone: 'bad', text: errorText(err, 'Could not edit that note.') });
    }
  };

  const addNote = async (event) => {
    event.preventDefault();
    const value = newValue.trim();
    if (!value) {
      setStatus({ tone: 'bad', text: 'A note needs a value.' });
      return;
    }
    setNoteBusy(true);
    setStatus({ tone: '', text: '' });
    try {
      const res = await api.post('/ai/scout/memories', {
        kind: newKind,
        key: keyFor(value),
        value,
      });
      const next = res?.data?.memory;
      if (next) {
        setMemories((prev) => [next, ...prev.filter((row) => row.id !== next.id)]);
      }
      setAdding(false);
      setNewValue('');
      setNewKind('about');
      setStatus({ tone: 'ok', text: 'Note added.' });
    } catch (err) {
      setStatus({ tone: 'bad', text: errorText(err, 'Could not add that note.') });
    } finally {
      setNoteBusy(false);
    }
  };

  const clearAll = useCallback(async () => {
    /* Clear is a loop of deletes, not a new bulk endpoint: each note is the
       member's own row and the same ownership check already guards it. */
    const rows = [...memories];
    for (const row of rows) {
      try {
        await api.delete(`/ai/scout/memories/${row.id}`);
        setMemories((prev) => prev.filter((item) => item.id !== row.id));
      } catch (err) {
        setStatus({ tone: 'bad', text: errorText(err, 'Some notes could not be removed.') });
        break;
      }
    }
    setConfirmClear(false);
    setEditingId(null);
  }, [memories]);

  const exportAll = useCallback(() => {
    const payload = JSON.stringify({ settings, memories }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'scout-memory.json';
    link.click();
    URL.revokeObjectURL(url);
  }, [memories, settings]);

  if (typeof api.get !== 'function') return null;

  const over = draft.length > max;
  const changed = draft !== (settings.instructions || '');
  const noteCountLabel = `${memories.length} ${memories.length === 1 ? 'note' : 'notes'}`;
  const showLoading = !loaded && !status.text;

  return (
    <div className="v2-scout-memory">
      <section className="v2-scout-card" aria-labelledby="v2-scout-instructions-title">
        <div className="v2-scout-card__head">
          <div>
            <h3 id="v2-scout-instructions-title">Custom instructions</h3>
            <p>
              Tell Scout how to write and work with you. These apply to every chat and never
              override safety rules.
            </p>
          </div>
        </div>
        <div className="v2-scout-card__body">
          <label className="v2-scout-label" htmlFor="v2-scout-instructions">
            Instructions
          </label>
          <textarea
            id="v2-scout-instructions"
            className="v2-scout-textarea"
            aria-label="Instructions"
            placeholder="Example: Use short hints. Keep math inline. Ask before giving a full solution."
            value={draft}
            maxLength={max + 100}
            onChange={(event) => setDraft(event.target.value)}
            rows={6}
          />
          <div className="v2-scout-foot">
            <span className="v2-scout-count" data-over={over ? 'true' : undefined}>
              {draft.length.toLocaleString('en-US')}/{max.toLocaleString('en-US')}
            </span>
            <div className="v2-scout-actions">
              <Button
                variant="quiet"
                disabled={busy || (!changed && !(settings.instructions || ''))}
                onClick={() => {
                  setDraft('');
                  if (settings.instructions) save({ instructions: '' });
                }}
              >
                Reset
              </Button>
              <Button
                variant="primary"
                disabled={busy || !changed || over}
                busy={busy}
                onClick={() => save({ instructions: draft })}
              >
                Save instructions
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="v2-scout-card" aria-labelledby="v2-scout-memory-title">
        <div className="v2-scout-card__head">
          <div>
            <h3 id="v2-scout-memory-title">Memory</h3>
            <p>
              Scout saves useful facts and preferences from your chats automatically. You do not
              need to say “remember this”. Review, edit, or remove notes here.
            </p>
          </div>
          <span className="v2-scout-badge">{noteCountLabel}</span>
        </div>
        <div className="v2-scout-card__body">
          <div className="v2-scout-toggle-row">
            <div className="v2-scout-toggle-copy">
              <b>Remember details from chats</b>
              <p>
                When on, Scout saves useful details and uses them in later chats. Turn off to stop
                new notes and keep saved notes out of replies.
              </p>
            </div>
            <button
              type="button"
              className={`v2-settings-swi${settings.memoryEnabled ? ' on' : ''}`}
              aria-label="Memory"
              aria-pressed={settings.memoryEnabled}
              disabled={busy}
              onClick={toggleMemory}
            >
              <span />
            </button>
          </div>

          <div className="v2-scout-memory__bar">
            <div className="v2-scout-memory__bar-copy">
              <b>Saved notes</b>
              <span>{memories.length ? noteCountLabel : 'No notes yet'}</span>
            </div>
            <div className="v2-scout-memory__actions">
              <Button
                variant="secondary"
                size="sm"
                disabled={!settings.memoryEnabled || noteBusy}
                onClick={() => {
                  setAdding(true);
                  setStatus({ tone: '', text: '' });
                }}
              >
                <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
                Add note
              </Button>
              <Button variant="quiet" size="sm" disabled={!memories.length} onClick={exportAll}>
                <Download size={14} strokeWidth={1.8} aria-hidden="true" />
                Export
              </Button>
              {confirmClear ? (
                <div className="v2-scout-confirm" role="group" aria-label="Confirm clear all notes">
                  <span>Remove every note?</span>
                  <Button variant="danger" size="sm" onClick={clearAll}>
                    Remove all
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => setConfirmClear(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={!memories.length}
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
                  Clear all
                </Button>
              )}
            </div>
          </div>

          {adding ? (
            <form className="v2-scout-add" onSubmit={addNote} aria-label="Add a memory note">
              <div className="v2-scout-add__row">
                <select
                  className="v2-scout-select"
                  aria-label="Note kind"
                  value={newKind}
                  onChange={(event) => setNewKind(event.target.value)}
                >
                  {KIND_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <input
                  className="v2-scout-note__input v2-scout-add__input"
                  aria-label="New note"
                  placeholder="Example: I prefer concise hints."
                  value={newValue}
                  maxLength={400}
                  onChange={(event) => setNewValue(event.target.value)}
                  autoFocus
                />
              </div>
              <div className="v2-scout-add__actions">
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => {
                    setAdding(false);
                    setNewValue('');
                    setNewKind('about');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  type="submit"
                  busy={noteBusy}
                  disabled={!newValue.trim()}
                >
                  Save note
                </Button>
              </div>
            </form>
          ) : null}

          {showLoading ? (
            <div className="v2-scout-empty" role="status">
              <b>Loading notes…</b>
            </div>
          ) : memories.length ? (
            <ul className="v2-scout-notes" aria-label="Scout notes">
              {memories.map((row) => (
                <li
                  key={row.id}
                  className={`v2-scout-note${editingId === row.id ? ' is-editing' : ''}`}
                >
                  <div className="v2-scout-note__main">
                    <span className="v2-scout-note__kind">
                      {KIND_LABELS[row.kind] || row.kind}
                    </span>
                    {editingId === row.id ? (
                      <form
                        className="v2-scout-note__edit"
                        onSubmit={(event) => {
                          event.preventDefault();
                          commitEdit(row);
                        }}
                      >
                        <input
                          className="v2-scout-note__input"
                          aria-label={`Edit note ${row.key}`}
                          value={editingValue}
                          maxLength={400}
                          onChange={(event) => setEditingValue(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') cancelEdit();
                          }}
                          autoFocus
                        />
                        <Button variant="secondary" size="sm" type="submit">
                          Save
                        </Button>
                        <Button variant="quiet" size="sm" onClick={cancelEdit}>
                          Cancel
                        </Button>
                      </form>
                    ) : (
                      <p className="v2-scout-note__value">{row.value}</p>
                    )}
                  </div>
                  {editingId !== row.id ? (
                    <div className="v2-scout-note__actions">
                      <button
                        type="button"
                        className="v2-scout-iconbtn"
                        onClick={() => startEdit(row)}
                        aria-label={`Edit note ${row.key}`}
                        title="Edit note"
                      >
                        <Pencil size={14} strokeWidth={1.8} />
                      </button>
                      <button
                        type="button"
                        className="v2-scout-iconbtn"
                        onClick={() => remove(row.id)}
                        aria-label={`Delete note ${row.key}`}
                        title="Delete note"
                      >
                        <Trash2 size={14} strokeWidth={1.8} />
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : !loaded && status.tone === 'bad' ? null : (
            <div className="v2-scout-empty">
              <b>No notes yet.</b>
              <span>
                When you tell Scout a preference or fact about your work, it saves a note here
                automatically.
              </span>
            </div>
          )}
        </div>
      </section>

      {status.text ? (
        <p
          className="v2-scout-status"
          data-tone={status.tone}
          role={status.tone === 'bad' ? 'alert' : 'status'}
        >
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
