import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderLatexToHtml } from '../lib/latexRender.js';
import api from '../utils/api';

/* `block` — for whole-content surfaces (statement/solution previews): the root
   becomes a full-width block instead of shrink-wrapping to the longest line.
   Without it the inline-block root caps every inner .katex-display at the
   longest line's width, so "centred" display math centres relative to that
   line rather than the panel box. Inline fragments (answer choices, label-
   adjacent snippets) keep the shrink-wrap on purpose. */
/* Live TikZ diagrams: the static renderer emits a .latex-tikz placeholder
   carrying the snippet (data-tikz). This enhancer swaps each one for a
   server-compiled PNG. Debounced per code (typing re-renders constantly),
   cached in memory, and failures keep the placeholder — a missing preview
   must never blank the problem. */
const tikzImageCache = new Map();
const tikzInflight = new Map();
const tikzDebounceTimers = new Map();

const ENHANCER_DEBOUNCE_MS = 400;
/* Must stay above the preview server's 45s compile plus 20s rasterize
   allowances (lib/tikzPreview.js). Scout replies use a shorter watchdog and
   abort their own request; editor previews wait for the full server budget so
   a slow-but-successful cold compile can still finish and cache. */
const TIKZ_REQUEST_TIMEOUT_MS = 120_000;

export const tikzFailureCopy = (result = {}) => {
  switch (result.kind) {
    case 'timeout':
      return {
        title: 'TikZ preview timed out',
        explanation:
          'The diagram compiler did not return in time. This is a timeout, not a TikZ syntax error. Retry usually loads the finished diagram instantly.',
      };
    case 'compile':
      return {
        title: 'TikZ compile error',
        explanation:
          'Tectonic rejected this snippet. The compiler log below shows what it objected to; the raw source is available underneath.',
      };
    case 'unavailable':
      return {
        title: 'TikZ compiler unavailable',
        explanation: 'This server has no working TeX engine, so the diagram cannot be rendered here.',
      };
    case 'busy':
      return {
        title: 'TikZ compiler busy',
        explanation: 'The diagram queue is full. Wait a moment, then retry.',
      };
    default:
      return {
        title: 'TikZ diagram — preview failed',
        explanation: 'The preview service returned an error. The technical detail is below.',
      };
  }
};

const clientQueue = [];
let clientInflight = 0;
const MAX_CLIENT_CONCURRENT = 2;

function pumpClientQueue() {
  while (clientInflight < MAX_CLIENT_CONCURRENT && clientQueue.length > 0) {
    const { fn, resolve, reject } = clientQueue.shift();
    clientInflight++;
    let work;
    try {
      work = Promise.resolve(fn());
    } catch (err) {
      work = Promise.reject(err);
    }
    work
      .then(resolve, reject)
      .finally(() => {
        clientInflight--;
        pumpClientQueue();
      });
  }
}

function runClientQueued(fn) {
  return new Promise((resolve, reject) => {
    clientQueue.push({ fn, resolve, reject });
    pumpClientQueue();
  });
}

export const fetchTikzPreview = (code, { force = false, retry = true, signal } = {}) => {
  if (!force && tikzImageCache.has(code)) return Promise.resolve(tikzImageCache.get(code));
  // A caller with its own abort signal must not reuse another request: the
  // shared promise would die with the first caller's controller (React's
  // StrictMode effect replay showed this as an immediate timeout).
  if (!force && !signal && tikzInflight.has(code)) return tikzInflight.get(code);

  const requestOnce = () => {
    const config = { timeout: TIKZ_REQUEST_TIMEOUT_MS };
    if (signal) config.signal = signal;
    return Promise.resolve()
      .then(() => api.post('/preview/tikz', { code }, config))
      .then((res) => {
        const image = res.data?.image || null;
        if (image) {
          const item = { ok: true, image };
          tikzImageCache.set(code, item);
          if (tikzImageCache.size > 60) {
            const oldest = tikzImageCache.keys().next().value;
            tikzImageCache.delete(oldest);
          }
          return item;
        }
        return { ok: false, error: 'Server returned empty image.' };
      })
      .catch((err) => {
        const status = err?.response?.status;
        const resData = err?.response?.data;
        const serverCode = resData?.error?.code || resData?.code || null;
        const aborted =
          err?.code === 'ERR_CANCELED' ||
          err?.name === 'CanceledError' ||
          err?.name === 'AbortError';
        const timedOut =
          aborted ||
          err?.code === 'ECONNABORTED' ||
          /timeout of \d+ms exceeded/i.test(String(err?.message || ''));
        let message = 'Diagram preview failed.';
        if (typeof resData?.error === 'string') {
          message = resData.error;
        } else if (resData?.error?.message) {
          message = resData.error.message;
        } else if (typeof resData?.message === 'string') {
          message = resData.message;
        } else if (err?.message) {
          message = err.message;
        }
        let kind = 'unknown';
        if (timedOut || serverCode === 'TIKZ_TIMEOUT') kind = 'timeout';
        else if (status === 503 || serverCode === 'TECTONIC_MISSING') kind = 'unavailable';
        else if (status === 400) kind = 'compile';
        else if (status === 429) kind = 'busy';
        if (aborted) message = 'Diagram preview timed out.';
        return {
          ok: false,
          kind,
          status: status || null,
          code: serverCode || err?.code || null,
          error: message,
          timeoutMs: TIKZ_REQUEST_TIMEOUT_MS,
        };
      });
  };

  const pending = runClientQueued(async () => {
    let result = await requestOnce();
    // Retry a busy compile queue once. This must happen inside the same
    // queued job: re-entering fetchTikzPreview while this call is still in
    // tikzInflight returned the pending promise and waited on itself forever.
    if (retry && result?.kind === 'busy') {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      result = await requestOnce();
    }
    return result;
  }).finally(() => {
    if (tikzInflight.get(code) === pending) tikzInflight.delete(code);
  });

  if (!signal) tikzInflight.set(code, pending);
  return pending;
};

const attachTikzSource = (node, code) => {
  if (node.querySelector('.latex-tikz__source')) return;
  const details = document.createElement('details');
  details.className = 'latex-tikz__source';
  const summary = document.createElement('summary');
  summary.textContent = 'View TikZ source';
  const source = document.createElement('pre');
  source.className = 'latex-tikz__source-code';
  source.textContent = code;
  details.append(summary, source);
  node.appendChild(details);
};

const showTikzError = (node, code, result, editable) => {
  if (!node || !node.isConnected) return;
  node.classList.remove('is-loading', 'is-ready', 'is-collapsed');
  node.classList.add('is-error');
  node.setAttribute('aria-label', 'TikZ diagram preview failed');
  const copy = tikzFailureCopy(result);

  const header = document.createElement('div');
  header.className = 'latex-tikz__error-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'latex-tikz__error-title';

  const icon = document.createElement('span');
  icon.className = 'latex-tikz__error-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '⚠';

  const label = document.createElement('span');
  label.className = 'latex-tikz__label';
  label.textContent = copy.title;

  titleWrap.appendChild(icon);
  titleWrap.appendChild(label);

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'latex-tikz__error-actions';
  actionsWrap.style.display = 'flex';
  actionsWrap.style.gap = '6px';

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'latex-tikz__retry';
  retryBtn.textContent = 'Retry';
  retryBtn.title = 'Retry diagram generation';
  retryBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    tikzImageCache.delete(code);
    delete node.dataset.tikzDone;
    node.classList.add('is-loading');
    node.classList.remove('is-error', 'is-ready', 'is-collapsed');
    node.innerHTML =
      '<span class="latex-tikz__spinner" aria-hidden="true"></span>' +
      '<span class="latex-tikz__label">TikZ diagram</span>' +
      '<span class="latex-tikz__hint">Rendering diagram preview…</span>';
    enhanceTikzNode(node, editable);
  });

  if (editable) {
    const editBrokenBtn = document.createElement('button');
    editBrokenBtn.type = 'button';
    editBrokenBtn.className = 'latex-tikz__retry';
    editBrokenBtn.textContent = 'Edit diagram';
    editBrokenBtn.title = 'Edit and fix this TikZ diagram';
    editBrokenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('prose:edit-tikz', { detail: { code } }));
    });
    actionsWrap.appendChild(editBrokenBtn);
  }
  actionsWrap.appendChild(retryBtn);
  header.appendChild(titleWrap);
  header.appendChild(actionsWrap);

  const explanation = document.createElement('p');
  explanation.className = 'latex-tikz__error-explain';
  explanation.textContent = copy.explanation;

  const errorMsg = document.createElement('pre');
  errorMsg.className = 'latex-tikz__error-msg';
  errorMsg.textContent = result?.error || 'Preview generation failed.';

  const sourceDetails = document.createElement('details');
  sourceDetails.className = 'latex-tikz__source';
  const sourceSummary = document.createElement('summary');
  sourceSummary.textContent = 'View TikZ source';
  const sourceCode = document.createElement('pre');
  sourceCode.className = 'latex-tikz__source-code';
  sourceCode.textContent = code;
  sourceDetails.append(sourceSummary, sourceCode);

  node.replaceChildren(header, explanation, errorMsg, sourceDetails);
};

const enhanceTikzNode = (node, editable = false) => {
  if (!node || node.dataset.tikzDone === '1') return;
  let code = null;
  try {
    code = decodeURIComponent(node.dataset.tikz || '');
  } catch {
    return;
  }
  if (!code) return;
  node.dataset.tikzDone = '1';
  node.classList.add('is-loading');
  node.classList.remove('is-error', 'is-ready', 'is-collapsed');

  const execute = () => {
    attachTikzSource(node, code);
    const slowTimer = setTimeout(() => {
      if (!node.isConnected || !node.classList.contains('is-loading')) return;
      const hint = node.querySelector('.latex-tikz__hint');
      if (hint) {
        hint.textContent = 'Still compiling — the first compile can take longer.';
      }
    }, 10_000);
    fetchTikzPreview(code).then((result) => {
      clearTimeout(slowTimer);
      if (!node.isConnected) return;
      node.classList.remove('is-loading');

      if (result?.ok && result.image) {
        node.classList.remove('is-error');
        node.classList.add('is-ready');
        const img = document.createElement('img');
        img.src = result.image;
        img.alt = 'TikZ diagram preview — activate to expand';
        img.className = 'latex-tikz__img';
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            img.click();
          }
        });

        const collapseBtn = document.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'latex-tikz__collapse';
        collapseBtn.setAttribute('aria-label', 'Hide diagram');
        collapseBtn.setAttribute('aria-expanded', 'true');
        collapseBtn.title = 'Hide diagram';
        collapseBtn.innerHTML =
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
        collapseBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const collapsed = node.classList.toggle('is-collapsed');
          collapseBtn.setAttribute('aria-expanded', String(!collapsed));
          collapseBtn.setAttribute('aria-label', collapsed ? 'Show diagram' : 'Hide diagram');
          collapseBtn.title = collapsed ? 'Show diagram' : 'Hide diagram';
        });

        // Editing belongs to surfaces that actually host an editor. A
        // read-only preview must not offer an action that cannot work — or
        // that the viewer is not allowed to take.
        if (editable) {
          const toolbar = document.createElement('div');
          toolbar.className = 'latex-tikz__toolbar';

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'latex-tikz__edit-btn';
          editBtn.setAttribute('aria-label', 'Edit this TikZ diagram');
          editBtn.title = 'Edit this TikZ diagram';
          editBtn.innerHTML =
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px;"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>Edit diagram';
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent('prose:edit-tikz', { detail: { code } }));
          });

          toolbar.appendChild(editBtn);
          node.replaceChildren(img, collapseBtn, toolbar);
        } else {
          node.replaceChildren(img, collapseBtn);
        }
        node.setAttribute('aria-label', 'TikZ diagram preview');
      } else {
        showTikzError(node, code, result, editable);
      }
    }).catch((error) => {
      clearTimeout(slowTimer);
      showTikzError(node, code, { kind: 'unknown', error: error?.message || 'Preview generation failed.' }, editable);
    });
  };

  if (tikzImageCache.has(code)) {
    execute();
    return;
  }

  if (tikzDebounceTimers.has(code)) clearTimeout(tikzDebounceTimers.get(code));
  tikzDebounceTimers.set(
    code,
    setTimeout(() => {
      tikzDebounceTimers.delete(code);
      execute();
    }, ENHANCER_DEBOUNCE_MS)
  );
};

const KatexRenderer = ({
  latex,
  text,
  displayMode = false,
  block = false,
  preview = false,
  inline = false,
  math = false,
  diagramEditable = false,
}) => {
  const content = latex !== undefined ? latex : text;
  /* Answer fields are stored as bare LaTeX (`6\sqrt3-3\pi`), unlike
     statements and solutions, which use `$...$` delimiters. Without a math
     field flag the tokenizer treats the answer as prose and prints the
     backslashes. Plain-language answers such as "No solution" stay text. */
  const fieldContent = useMemo(() => {
    if (!math) return content;
    const value = String(content ?? '').trim();
    if (!value) return value;
    const hasDelimiters = /(^|[^\\])\$|\\\(|\\\[/.test(value);
    if (hasDelimiters) return value;
    return /\\[a-zA-Z]+|[\^_{}]/.test(value) ? `\\(${value}\\)` : value;
  }, [content, math]);
  const html = useMemo(
    () => renderLatexToHtml(fieldContent, { displayMode, preview }),
    [fieldContent, displayMode, preview]
  );
  const rootRef = useRef(null);
  // Chat runs a message through several inline fragments when it contains
  // mentions, so those fragments must not each become a block-level root.
  const RootTag = preview || inline ? 'span' : 'div';
  // Diagram lightbox: tall TikZ figures get clipped by fixed-height panes
  // (e.g. the review card), so clicking any rendered diagram opens it
  // full-size with zoom controls instead of leaving it severed.
  const [lightbox, setLightbox] = useState(null);
  const [zoom, setZoom] = useState(1);

  const openLightbox = useCallback((src) => {
    setZoom(1);
    setLightbox(src);
  }, []);

  const closeLightbox = useCallback(() => setLightbox(null), []);

  useEffect(() => {
    if (!lightbox) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') closeLightbox();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, closeLightbox]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    root
      .querySelectorAll('.latex-tikz[data-tikz]:not([data-tikz-done])')
      .forEach((node) => enhanceTikzNode(node, diagramEditable));
    const onClick = (e) => {
      const img = e.target?.closest?.('.latex-tikz__img');
      if (img?.src && root.contains(img)) openLightbox(img.src);
    };
    root.addEventListener('click', onClick);
    return () => root.removeEventListener('click', onClick);
  }, [html, openLightbox, diagramEditable]);

  return (
    <>
      <RootTag
        ref={rootRef}
        className={
/* `preview` — for truncated one-line surfaces (inventory rows, dashboard
   rows/cards): the root renders as flowing `inline` content instead of an
   atomic `inline-block` box, so the parent's text-overflow ellipsis can
   reach a long statement. Without it the whole statement clips mid-word
   with no "…", which reads as a typo rather than an abbreviation. */
        displayMode
          ? 'block my-4 katex-render-root'
          : block
            ? 'block w-full katex-render-root'
            : preview || inline
              ? 'inline max-w-full align-middle katex-render-root'
              : 'inline-block max-w-full align-middle katex-render-root'
        }
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {lightbox &&
        createPortal(
          <div className="tikz-lightbox" role="dialog" aria-modal="true" aria-label="Diagram viewer">
            <button
              type="button"
              className="tikz-lightbox__backdrop"
              aria-label="Close diagram viewer"
              onClick={closeLightbox}
            />
            <figure className="tikz-lightbox__figure">
              <div className="tikz-lightbox__toolbar" role="toolbar" aria-label="Diagram zoom controls">
                <button type="button" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} aria-label="Zoom out">
                  −
                </button>
                <span aria-live="polite">{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))} aria-label="Zoom in">
                  +
                </button>
                <button type="button" onClick={() => setZoom(1)} aria-label="Reset zoom">
                  Reset
                </button>
                <button type="button" onClick={closeLightbox} aria-label="Close diagram viewer" autoFocus>
                  ×
                </button>
              </div>
              <div className="tikz-lightbox__canvas">
                <img src={lightbox} alt="TikZ diagram, expanded" style={{ transform: `scale(${zoom})` }} />
              </div>
            </figure>
          </div>,
          document.body
        )}
    </>
  );
};

export default KatexRenderer;
// Re-export helpers for tests / callers that previously imported from here.
export { parseSegments, renderLatexToHtml, normalizeMustacheMathBody } from '../lib/latexRender.js';
