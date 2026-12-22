import React, { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import api from '../../../utils/api.js';
import { orgTopics } from '../../../utils/ConfigContext.jsx';
import TagPill from '../../components/TagPill.jsx';
import {
  TAG_COLOR_OPTIONS,
  normalizeHex,
  resolveTagColor,
  saveableTagColors,
  tagColorOption,
} from '../../domain/tagColors.js';

export default function SettingsTags({ organization, onSaved }) {
  const savedTags = useMemo(() => {
    const seen = new Set();
    return orgTopics(organization)
      .map((tag) => String(tag || '').trim())
      .filter((tag) => {
        if (!tag || seen.has(tag.toLowerCase())) return false;
        seen.add(tag.toLowerCase());
        return true;
      });
  }, [organization]);
  const savedTagsKey = savedTags.join('\u241f');
  const orgId = organization?.id;
  const tagColors = organization?.tagGroups?.tagColors || {};

  const [draftTags, setDraftTags] = useState([]);
  const [newTag, setNewTag] = useState('');
  const [addError, setAddError] = useState('');
  const [tagCounts, setTagCounts] = useState(null);
  const [colors, setColors] = useState(() => saveableTagColors(savedTags, tagColors));
  const [hexDrafts, setHexDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  // New rows live here until the Save button writes them to the workspace, so
  // they can be colored in the same pass as the existing catalog.
  const tags = useMemo(() => {
    const seen = new Set();
    return [...savedTags, ...draftTags].filter((tag) => {
      const key = tag.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [savedTags, draftTags]);

  useEffect(() => {
    setColors(saveableTagColors(savedTags, tagColors));
    setHexDrafts({});
    setError('');
    setSaved('');
    // Changes come from the serialized catalog, not the object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization?.id, savedTagsKey]);

  useEffect(() => {
    setDraftTags([]);
    setNewTag('');
    setAddError('');
  }, [organization?.id]);

  useEffect(() => {
    if (!orgId) {
      setTagCounts(null);
      return undefined;
    }
    let alive = true;
    api
      .get(`/organizations/${orgId}/tag-counts`)
      .then(({ data }) => {
        if (alive) setTagCounts(data?.counts || {});
      })
      .catch(() => {
        if (alive) setTagCounts(null);
      });
    return () => {
      alive = false;
    };
  }, [orgId]);

  const addTag = (event) => {
    event.preventDefault();
    if (!orgId || busy) return;
    const name = newTag.trim().replace(/\s+/g, ' ');
    if (!name) {
      setAddError('Enter a tag name.');
      return;
    }
    if (tags.some((tag) => tag.toLowerCase() === name.toLowerCase())) {
      setAddError(`“${name}” is already a tag.`);
      return;
    }
    setDraftTags((current) => [...current, name]);
    setColors((current) => ({ ...current, [name]: resolveTagColor(name, current) }));
    setNewTag('');
    setAddError('');
    setSaved('');
  };

  const chooseColor = (tag, colorId) => {
    const nextColor = normalizeHex(colorId) || colorId;
    setColors((current) => ({ ...current, [tag]: nextColor }));
    setHexDrafts((current) => {
      if (normalizeHex(nextColor)) return { ...current, [tag]: normalizeHex(nextColor) };
      if (!(tag in current)) return current;
      const next = { ...current };
      delete next[tag];
      return next;
    });
    setSaved('');
  };

  const resetHexDraft = (tag) => {
    setHexDrafts((current) => {
      if (!(tag in current)) return current;
      const next = { ...current };
      delete next[tag];
      return next;
    });
  };

  const save = async () => {
    if (!orgId || busy) return;
    setBusy(true);
    setError('');
    setSaved('');
    const nextColors = saveableTagColors(tags, colors);
    const nextTopics = Array.from(
      new Set([...(organization?.topics || []), ...tags].map((tag) => String(tag).trim()))
    ).filter(Boolean);
    try {
      const { data } = await api.patch(`/organizations/${orgId}/settings`, {
        topics: nextTopics,
        tagGroups: {
          ...(organization?.tagGroups || {}),
          subject: tags,
          tagColors: nextColors,
        },
      });
      if (!data?.id) throw new Error('The server did not return the saved workspace.');
      setColors(saveableTagColors(tags, data.tagGroups?.tagColors || nextColors));
      setSaved('Tags saved.');
      onSaved?.(data);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          "Couldn't save tag colors. Your changes are still here; try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v2-set-narrow v2-set-tags">
      <div className="v2-set-title">Tags</div>
      <p className="v2-set-copy">
        Add a tag, then choose the color it uses across Problem Inventory. New tags get a color
        automatically, and any color can be a custom hex.
      </p>
      <div className="rule" />

      <form className="v2-set-tag-add" onSubmit={addTag}>
        <input
          className="v2-set-input"
          value={newTag}
          onChange={(event) => {
            setNewTag(event.target.value);
            if (addError) setAddError('');
          }}
          placeholder="New tag name"
          aria-label="New tag name"
          maxLength={40}
          autoComplete="off"
        />
        <button
          type="submit"
          className="v2-set-btn secondary"
          disabled={!orgId || busy || !newTag.trim()}
        >
          Add tag
        </button>
      </form>
      {addError ? <p className="v2-set-error v2-set-tag-add-error" role="alert">{addError}</p> : null}

      {tags.length ? (
        <div className="v2-set-tag-list" aria-label="Workspace tags">
          {tags.map((tag) => {
            const currentId = colors[tag] || resolveTagColor(tag, tagColors);
            const current = tagColorOption(currentId);
            const currentHex = normalizeHex(currentId) || current.swatch;
            const custom = Boolean(normalizeHex(currentId));
            const draft = hexDrafts[tag] ?? currentHex;
            const draftValid = Boolean(normalizeHex(draft));
            const count = tagCounts ? tagCounts[tag.toLowerCase()] || 0 : null;
            return (
              <div className="v2-set-tag-row" key={tag}>
                <div className="v2-set-tag-label">
                  <TagPill
                    tag={tag}
                    color={currentId}
                    className="v2-set-tag-preview"
                  />
                  {count !== null ? (
                    <span className="v2-set-tag-count">
                      {count} {count === 1 ? 'problem' : 'problems'}
                    </span>
                  ) : null}
                </div>
                <div className="v2-set-tag-right">
                  <span className="v2-set-tag-current">{current.label}</span>
                  <div className="v2-set-tag-swatches" role="group" aria-label={`Color for ${tag}`}>
                    {TAG_COLOR_OPTIONS.map((option) => {
                      const selected = option.id === currentId;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          className={`v2-set-tag-swatch${selected ? ' is-on' : ''}`}
                          style={{ '--tag-swatch': option.swatch }}
                          aria-label={`${option.label} for ${tag}`}
                          aria-pressed={selected}
                          title={option.label}
                          onClick={() => chooseColor(tag, option.id)}
                        >
                          {selected ? <Check size={11} strokeWidth={2.6} aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="v2-set-tag-custom">
                    <input
                      type="color"
                      className={`v2-set-tag-picker${custom ? ' is-on' : ''}`}
                      style={{ '--tag-swatch': currentHex }}
                      value={currentHex}
                      aria-label={`Custom color for ${tag}`}
                      title="Pick a custom color"
                      onChange={(event) => chooseColor(tag, event.target.value)}
                    />
                    <input
                      type="text"
                      className="v2-set-tag-hex"
                      value={draft}
                      placeholder="#RRGGBB"
                      maxLength={7}
                      spellCheck={false}
                      aria-label={`Custom hex color for ${tag}`}
                      aria-invalid={draft.length > 0 && !draftValid}
                      onChange={(event) => {
                        const value = event.target.value;
                        setHexDrafts((current) => ({ ...current, [tag]: value }));
                        if (/^#?[0-9a-f]{6}$/i.test(value.trim())) chooseColor(tag, value);
                      }}
                      onBlur={(event) => {
                        const hex = normalizeHex(event.currentTarget.value);
                        if (hex) chooseColor(tag, hex);
                        else resetHexDraft(tag);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        const hex = normalizeHex(event.currentTarget.value);
                        if (hex) chooseColor(tag, hex);
                        else event.currentTarget.blur();
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="v2-set-hint">No tags in this workspace yet.</p>
      )}

      <div className="v2-set-form-actions" style={{ marginTop: 20 }}>
        <button type="button" className="v2-set-btn" onClick={save} disabled={!orgId || busy || !tags.length}>
          {busy ? 'Saving…' : 'Save tags'}
        </button>
        {saved ? <span className="v2-set-status" role="status">{saved}</span> : null}
      </div>
      {error ? <p className="v2-set-error" role="alert">{error}</p> : null}
    </section>
  );
}
