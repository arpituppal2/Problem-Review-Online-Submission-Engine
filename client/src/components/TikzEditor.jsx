import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button } from './ui/Button';
import api from '../utils/api';
import LatexEditor from './latex/LatexEditor.jsx';
import { normalizeTikzSnippet } from '../utils/tikzSnippet.js';

/* TikZ diagram editor — opened from the + corner or clickable diagram cards.
   Code on the left, server-compiled preview on the right. Insert/Save stays
   disabled while code fails to compile so broken diagrams never land in a
   problem. Closing the sheet keeps the code as a local draft; reopening the
   same diagram restores it. */

const DEFAULT_TEMPLATE = `\\begin{tikzpicture}
  \\draw[->] (-0.5,0) -- (3,0) node[right] {$x$};
  \\draw[->] (0,-0.5) -- (0,2.5) node[above] {$y$};
  \\draw[thick, domain=0:2.5] plot (\\x, {0.5*\\x*\\x});
\\end{tikzpicture}`;

const COMPILE_DEBOUNCE_MS = 800;
const LOCAL_DRAFT_PREFIX = 'prose:tikz-draft:';

const readLocalDraft = (key) => {
  if (!key) return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) || 'null');
    return typeof saved?.code === 'string' ? saved.code : null;
  } catch {
    return null;
  }
};

const writeLocalDraft = (key, code) => {
  if (!key) return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ code, savedAt: Date.now() }));
  } catch {
    /* A full or blocked storage must not block the editor. */
  }
};

const clearLocalDraft = (key) => {
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* best-effort */
  }
};

export const TikzEditor = ({
  open,
  initialCode = '',
  initialTitle = '',
  draftKey = '',
  onInsert,
  onDelete,
  onClose,
}) => {
  const [code, setCode] = useState(initialCode || DEFAULT_TEMPLATE);
  const [image, setImage] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | compiling | ok | error
  const [errorText, setErrorText] = useState('');

  const timerRef = useRef(null);
  const seqRef = useRef(0);
  const codeRef = useRef(null);
  const storageKey = draftKey ? `${LOCAL_DRAFT_PREFIX}${draftKey}` : '';

  const compile = useCallback(async (snippet) => {
    const seq = (seqRef.current += 1);
    if (!snippet.trim()) {
      setImage(null);
      setStatus('idle');
      setErrorText('');
      return;
    }

    setStatus('compiling');
    setErrorText('');

    try {
      const res = await api.post('/preview/tikz', { code: snippet });
      if (seq !== seqRef.current) return; // stale keystroke
      if (res.data?.image) {
        setImage(res.data.image);
        setStatus('ok');
        setErrorText('');
      } else {
        setImage(null);
        setStatus('error');
        setErrorText('The server returned no image.');
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setImage(null);
      setStatus('error');

      const resData = err?.response?.data;
      let serverMessage = '';
      if (typeof resData?.error === 'string') {
        serverMessage = resData.error;
      } else if (typeof resData?.error?.message === 'string') {
        serverMessage = resData.error.message;
      } else if (typeof resData?.message === 'string') {
        serverMessage = resData.message;
      } else if (err?.message) {
        serverMessage = err.message;
      }

      const formatted =
        typeof serverMessage === 'string' && serverMessage.trim()
          ? serverMessage.trim().slice(0, 1000)
          : 'Compilation failed.';
      setErrorText(formatted);
    }
  }, []);

  // Debounced live compile as the author types.
  useEffect(() => {
    if (!open) return undefined;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => compile(code), COMPILE_DEBOUNCE_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [code, open, compile]);

  // Synchronize state when the editor opens with initial values. A local
  // draft wins over the passed snippet so Cancel/outside-click cannot lose an
  // edit; inserting the diagram clears it.
  useEffect(() => {
    if (!open) return;
    seqRef.current += 1;
    setErrorText('');
    setImage(null);
    setStatus('idle');

    const cleanCode = (initialCode || '').trim();
    setCode(readLocalDraft(storageKey) ?? (cleanCode || DEFAULT_TEMPLATE));
  }, [open, initialCode, storageKey]);

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => codeRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  // Round-trip escape hatch: re-inserting byte-identical code is always allowed
  const unchanged = Boolean(initialCode.trim()) && code.trim() === initialCode.trim();
  const normalizedCode = normalizeTikzSnippet(code);
  const canInsert = Boolean(normalizedCode) && (status === 'ok' || unchanged);
  const isEditing = Boolean(initialCode.trim());
  const hasDelete = isEditing && typeof onDelete === 'function';
  // Saving an empty source (whitespace, comments or only a preamble) on an
  // existing diagram removes its card.
  const canSaveEmpty = hasDelete && !normalizedCode;

  const keepDraft = (nextCode) => writeLocalDraft(storageKey, nextCode);

  const handleCodeChange = (nextCode) => {
    // Any edit invalidates the previous compile immediately; Insert/Save must
    // wait for the debounced compile of this exact source to succeed.
    seqRef.current += 1;
    setCode(nextCode);
    setErrorText('');
    setImage(null);
    setStatus(nextCode.trim() ? 'compiling' : 'idle');
    keepDraft(nextCode);
  };

  const handleClose = () => {
    keepDraft(code);
    onClose();
  };

  const handleDelete = () => {
    clearLocalDraft(storageKey);
    onDelete?.();
  };

  const handleSave = () => {
    if (canSaveEmpty) {
      handleDelete();
      return;
    }
    const finalTitle = initialTitle.trim().slice(0, 50) || 'TikZ Diagram';
    clearLocalDraft(storageKey);
    onInsert(normalizedCode || code.trim(), finalTitle);
  };

  return createPortal(
    <div
      className="modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        className="tikz-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tikz-editor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="tikz-editor__head">
          <div className="tikz-editor__head-info">
            <h2 id="tikz-editor-title" className="tikz-editor__title">
              {isEditing ? 'Edit TikZ diagram' : 'New TikZ diagram'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="btn-ghost btn-icon"
            aria-label="Close TikZ editor"
          >
            <X size={16} />
          </button>
        </div>

        <div className="tikz-editor__body">
          <div className="tikz-editor__col">
            <LatexEditor
              ref={codeRef}
              className="tikz-editor__code"
              value={code}
              onChange={handleCodeChange}
              label="TikZ code"
              placeholder={'\\begin{tikzpicture}\n  % draw here\n\\end{tikzpicture}'}
              minHeight={320}
            />
          </div>
          <div className="tikz-editor__preview" aria-live="polite">
            {status === 'compiling' && (
              <p className="tikz-editor__status">
                <Loader2 size={14} className="animate-spin" /> Compiling…
              </p>
            )}
            {status === 'ok' && image && (
              <>
                <img src={image} alt="Compiled TikZ preview" className="tikz-editor__img" />
                <p className="tikz-editor__status tikz-editor__status--ok">
                  <CheckCircle2 size={13} /> Compiles cleanly
                </p>
              </>
            )}
            {status === 'error' && (
              <div className="tikz-editor__error" role="alert">
                <p className="tikz-editor__error-title">
                  <AlertTriangle size={13} /> Compilation error
                </p>
                {errorText && <pre className="tikz-editor__error-log">{errorText}</pre>}
              </div>
            )}
            {status === 'idle' && (
              <p className="tikz-editor__status">Type TikZ code to preview it.</p>
            )}
          </div>
        </div>

        <div className="tikz-editor__foot">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            title="Close the editor. Your code stays saved as a local draft."
            onClick={handleClose}
          >
            Cancel
          </Button>
          {hasDelete ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              title="Remove this diagram from the problem"
              onClick={handleDelete}
            >
              Delete diagram
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!canInsert && !canSaveEmpty}
            title={
              canSaveEmpty
                ? 'Save the empty source to delete this diagram'
                : canInsert
                  ? 'Insert diagram into field'
                  : 'Fix compile errors first'
            }
            onClick={handleSave}
          >
            {isEditing ? 'Save diagram' : 'Insert diagram'}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default TikzEditor;