import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import TagPill from './TagPill.jsx';

/* A property that opens a menu where the choice is the list — the same shape
   as a Linear issue's Status or Priority chip. The scrim closes on any click
   outside; Escape closes from the trigger. */
export function PropMenu({ label, value, open, onToggle, onClose, children }) {
  return (
    <div className="v2-prop v2-prop--menu">
      <button
        type="button"
        className="v2-prop__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${value}`}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <span>{label}</span>
        <b>{value}</b>
        <ChevronDown size={12} strokeWidth={1.8} />
      </button>
      {open ? (
        <>
          <div className="v2-prop__scrim" onClick={onClose} aria-hidden="true" />
          <div className="v2-prop__menu" role="menu" aria-label={label}>
            {children}
          </div>
        </>
      ) : null}
    </div>
  );
}

const DEFAULT_TAG_SUGGESTIONS = [
  'Algebra',
  'Combinatorics',
  'Geometry',
  'Number Theory',
  'Proof',
  'Puzzle',
];

/* Tags are chips, not a textarea: the field opens a short list of common
   tags, Enter or a comma commits one, and typing an unlisted name offers an
   explicit Create action. Backspace on an empty field removes the last chip;
   every chip carries its own remove control. */
export function TagInput({
  value = [],
  onChange,
  suggestions = DEFAULT_TAG_SUGGESTIONS,
  showLabel = true,
}) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listId = useId();

  const query = draft.trim();
  const normalized = query.toLowerCase();
  const available = suggestions.filter(
    (tag) =>
      !value.some((item) => item.toLowerCase() === tag.toLowerCase()) &&
      (!normalized || tag.toLowerCase().includes(normalized)),
  );
  const canCreate =
    Boolean(query) &&
    !value.some((item) => item.toLowerCase() === normalized) &&
    !suggestions.some((tag) => tag.toLowerCase() === normalized);
  const showMenu = open && (available.length > 0 || canCreate);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const commit = (raw) => {
    const next = String(raw)
      .split(/[,\n]/)
      .map((tag) => tag.trim())
      .filter(
        (tag) =>
          tag &&
          !value.some((item) => item.toLowerCase() === tag.toLowerCase()),
      );
    if (next.length) onChange([...value, ...next]);
    setDraft('');
    setOpen(true);
  };

  return (
    <div
      className={`v2-tags${showLabel ? '' : ' v2-tags--nolabel'}`}
      ref={rootRef}
      title="Choose a suggested tag or type a new one."
    >
      {showLabel ? <span className="v2-tags__label">Tags</span> : null}
      <div className="v2-tags__box">
        {value.map((tag) => (
          <TagPill key={tag} tag={tag} className="v2-tags__chip">
            {tag}
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              onClick={() => onChange(value.filter((item) => item !== tag))}
            >
              <X size={10} strokeWidth={2.2} />
            </button>
          </TagPill>
        ))}
        <input
          value={draft}
          aria-label="Add a tag"
          placeholder={value.length ? 'Add another' : 'Add or create a tag'}
          aria-autocomplete="list"
          aria-controls={showMenu ? listId : undefined}
          aria-expanded={showMenu}
          autoComplete="off"
          spellCheck="false"
          onChange={(event) => {
            setDraft(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
            } else if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              commit(draft);
            } else if (event.key === 'Backspace' && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={(event) => {
            if (!rootRef.current?.contains(event.relatedTarget)) setOpen(false);
          }}
          onPaste={(event) => {
            const text = event.clipboardData?.getData('text') || '';
            if (/[,\n]/.test(text)) {
              event.preventDefault();
              commit(text);
            }
          }}
        />
        <ChevronDown className="v2-tags__chevron" size={12} strokeWidth={1.8} aria-hidden="true" />
      </div>
      {showMenu ? (
        <div className="v2-tags__menu" id={listId} role="listbox" aria-label="Tag suggestions">
          {available.length ? (
            <div className="v2-tags__menu-label" role="presentation">Suggested</div>
          ) : null}
          {available.map((tag) => (
            <button
              key={tag}
              type="button"
              role="option"
              aria-selected="false"
              className="v2-tags__option"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commit(tag)}
            >
              {tag}
            </button>
          ))}
          {canCreate ? (
            <button
              type="button"
              role="option"
              aria-selected="false"
              className="v2-tags__option v2-tags__option--create"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commit(query)}
            >
              Create “{query}”
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
