import { useEffect, useState } from 'react';
import { normalizeHex } from '../../themeCustomization.js';

export function Toggle({ on, title, note, hint, onToggle, onChange, busy }) {
  const handleToggle = onToggle || onChange;
  const description = note || hint;
  return (
    <div
      className="v2-settings-tog"
      onClick={busy ? undefined : handleToggle}
      style={{ cursor: busy ? 'default' : 'pointer' }}
    >
      <div className="copy">
        <b>{title}</b>
        {description ? <p>{description}</p> : null}
      </div>
      <button
        type="button"
        className={`v2-settings-swi${on ? ' on' : ''}`}
        aria-pressed={on}
        aria-label={title}
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          handleToggle?.();
        }}
      >
        <span />
      </button>
    </div>
  );
}

export function ThemePreview({ mode }) {
  if (mode === 'system') {
    return (
      <div className="v2-settings-prev v2-settings-prev--split">
        <div className="half light"><i /><i className="ln" /><i className="ln short" /></div>
        <div className="half dark"><i /><i className="ln" /><i className="ln short" /></div>
      </div>
    );
  }
  return (
    <div className={`v2-settings-prev v2-settings-prev--${mode}`}>
      <i /><i className="ln" /><i className="ln short" />
    </div>
  );
}

export function HexColorField({ id, label, value, onChange }) {
  const [draft, setDraft] = useState(value.toUpperCase());

  useEffect(() => {
    setDraft(value.toUpperCase());
  }, [value]);

  const commit = (raw) => {
    const normalized = normalizeHex(raw);
    if (!normalized) return false;
    setDraft(normalized);
    onChange(normalized);
    return true;
  };

  const invalid = draft.length > 0 && !normalizeHex(draft);

  return (
    <div className="v2-theme-color">
      <span className="v2-theme-swatch" style={{ background: value }}>
        <input
          type="color"
          value={value}
          onChange={(event) => commit(event.target.value)}
          aria-label={`${label} color picker`}
        />
      </span>
      <input
        id={id}
        className="v2-theme-hex"
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          const normalized = normalizeHex(next);
          if (normalized) onChange(normalized);
        }}
        onBlur={() => {
          if (!commit(draft)) setDraft(value.toUpperCase());
        }}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        aria-label={`${label} hex value`}
        aria-invalid={invalid || undefined}
      />
    </div>
  );
}
