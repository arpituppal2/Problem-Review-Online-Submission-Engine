import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Moon,
  MoveHorizontal,
  MoveVertical,
  RotateCw,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import './PdfPreview.css';

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;
const MIN_PAGE_WIDTH = 180;
const PAGE_GUTTER = 48;
const PAGE_SCROLL_OFFSET = 24;

let pdfjsPromise = null;

/* Load PDF.js and its worker only when the first PDF is shown. The import is
   dynamic so the exam editor does not pay for the renderer on every visit. */
function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

function clampZoom(value) {
  const next = Number(value);
  if (!Number.isFinite(next)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
}

function clampPage(value, total) {
  const next = Math.round(Number(value));
  if (!Number.isFinite(next)) return 1;
  return Math.min(Math.max(1, next), Math.max(1, total));
}

/* One canvas per page. Every page is mounted so the document reads like a
   normal continuous PDF instead of replacing page 1 with page 2. */
function PdfPage({ pdfDocument, pageNumber, scale, title, pageRef }) {
  const canvasRef = useRef(null);
  const [renderError, setRenderError] = useState('');

  useEffect(() => {
    if (!pdfDocument || !scale) return undefined;
    let cancelled = false;
    let renderTask = null;
    setRenderError('');

    pdfDocument
      .getPage(pageNumber)
      .then((pdfPage) => {
        if (cancelled) return undefined;
        const pixelRatio = Math.min(
          typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
          scale > 1.5 ? 1.5 : 2
        );
        const viewport = pdfPage.getViewport({ scale: scale * pixelRatio });
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is unavailable in this browser.');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = `${viewport.width / pixelRatio}px`;
        canvas.style.height = `${viewport.height / pixelRatio}px`;
        renderTask = pdfPage.render({ canvasContext: context, viewport, canvas });
        return renderTask.promise;
      })
      .catch((error) => {
        if (cancelled || error?.name === 'RenderingCancelledException') return;
        setRenderError(error?.message || 'This page could not be rendered.');
      });

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfDocument, pageNumber, scale]);

  return (
    <div
      className="v2-pdf-viewer__page"
      data-page-number={pageNumber}
      ref={pageRef}
    >
      <canvas
        ref={canvasRef}
        aria-label={`${title}, page ${pageNumber}`}
        role="img"
      />
      {renderError ? (
        <p className="v2-pdf-viewer__pageError" role="alert">
          {renderError}
        </p>
      ) : null}
    </div>
  );
}

export default function PdfPreview({
  src,
  title = 'PDF',
  dark = false,
  onToggleDark,
  downloadHref = '',
  onDownload,
  onDownloadOptions,
  onSwitchToEditor,
}) {
  const [pdfDocument, setPdfDocument] = useState(null);
  const [documentState, setDocumentState] = useState('loading');
  const [documentError, setDocumentError] = useState('');
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');
  const [pageSize, setPageSize] = useState(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [fitMode, setFitMode] = useState('width');
  const [zoom, setZoom] = useState(1);

  const viewerRef = useRef(null);
  const scrollRef = useRef(null);
  const pageRefs = useRef([]);
  const scaleRef = useRef(1);
  const gestureStartScaleRef = useRef(1);
  const setPageNode = useCallback((node) => {
    if (!node) return;
    const pageNumber = Number(node.dataset.pageNumber);
    if (pageNumber) pageRefs.current[pageNumber - 1] = node;
  }, []);

  useEffect(() => {
    if (!src) return undefined;
    let cancelled = false;
    let loadingTask = null;
    let loadedDocument = null;

    setPdfDocument(null);
    setDocumentState('loading');
    setDocumentError('');
    setPageCount(0);
    setPage(1);
    setPageDraft('1');
    setPageSize(null);
    setFitMode('width');
    pageRefs.current = [];
    if (scrollRef.current) scrollRef.current.scrollTop = 0;

    getPdfjs()
      .then((pdfjs) => {
        if (cancelled) return null;
        loadingTask = pdfjs.getDocument({ url: src });
        return loadingTask.promise;
      })
      .then(async (nextDocument) => {
        if (!nextDocument) return;
        if (cancelled) {
          void nextDocument.destroy();
          return;
        }
        loadedDocument = nextDocument;
        // The first page supplies the document-wide fit ratio. The page itself
        // is rendered by PdfPage below; fetching it here avoids a blank frame
        // while the scale is still unknown.
        const firstPage = await nextDocument.getPage(1);
        if (cancelled) {
          void nextDocument.destroy();
          return;
        }
        setPageSize(firstPage.getViewport({ scale: 1 }));
        setPdfDocument(nextDocument);
        setPageCount(nextDocument.numPages);
        setDocumentState('ready');
      })
      .catch((error) => {
        if (cancelled || error?.name === 'AbortException') return;
        setDocumentError(error?.message || 'This PDF could not be opened.');
        setDocumentState('error');
      });

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
      else if (loadedDocument) void loadedDocument.destroy();
    };
  }, [src]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    const measure = () =>
      setViewportSize({
        width: Math.max(0, node.clientWidth),
        height: Math.max(0, node.clientHeight),
      });
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const scale = useMemo(() => {
    if (fitMode === 'custom') return clampZoom(zoom);
    if (!pageSize || !viewportSize.width) return clampZoom(zoom);
    if (fitMode === 'height') {
      const availableHeight = Math.max(MIN_PAGE_WIDTH, viewportSize.height - PAGE_GUTTER);
      return clampZoom(availableHeight / pageSize.height);
    }
    const availableWidth = Math.max(MIN_PAGE_WIDTH, viewportSize.width - PAGE_GUTTER);
    return clampZoom(availableWidth / pageSize.width);
  }, [fitMode, pageSize, viewportSize, zoom]);

  scaleRef.current = scale;

  /* Trackpad pinch arrives as a ctrl/meta + wheel event in Chromium. Without
     this native, non-passive listener the browser turns it into page zoom and
     scales the whole app. Keep ordinary two-finger scrolling passive. */
  useEffect(() => {
    const node = viewerRef.current;
    if (!node) return undefined;

    const applyZoomAt = (nextScale, clientX, clientY) => {
      const scroll = scrollRef.current;
      const oldScale = scaleRef.current;
      const next = clampZoom(nextScale);
      if (!Number.isFinite(next) || next === oldScale) return;
      scaleRef.current = next;
      setFitMode('custom');
      setZoom(next);

      // Keep the paper under the pointer while the pages re-scale. Exact
      // anchoring is not possible with the fixed page gutters, but this keeps
      // the gesture from jumping to the top-left of the document.
      if (!scroll) return;
      const rect = scroll.getBoundingClientRect();
      const x = Math.min(Math.max(0, (clientX || 0) - rect.left), rect.width);
      const y = Math.min(Math.max(0, (clientY || 0) - rect.top), rect.height);
      const ratio = next / oldScale;
      window.requestAnimationFrame(() => {
        scroll.scrollLeft = Math.max(0, (scroll.scrollLeft + x) * ratio - x);
        scroll.scrollTop = Math.max(0, (scroll.scrollTop + y) * ratio - y);
      });
    };

    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const delta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      const normalized =
        event.deltaMode === 1
          ? delta * 16
          : event.deltaMode === 2
            ? delta * (scrollRef.current?.clientHeight || 800)
            : delta;
      const step = Math.max(-0.2, Math.min(0.2, -normalized * 0.01));
      if (!step) return;
      applyZoomAt(scaleRef.current * (1 + step), event.clientX, event.clientY);
    };

    // Safari exposes pinch as cumulative gesture events instead of ctrl+wheel.
    const onGestureStart = (event) => {
      event.preventDefault();
      gestureStartScaleRef.current = scaleRef.current;
    };
    const onGestureChange = (event) => {
      event.preventDefault();
      if (!Number.isFinite(event.scale) || event.scale <= 0) return;
      applyZoomAt(
        gestureStartScaleRef.current * event.scale,
        event.clientX,
        event.clientY
      );
    };
    const onGestureEnd = (event) => event.preventDefault();

    node.addEventListener('wheel', onWheel, { passive: false });
    if ('ongesturestart' in window) {
      node.addEventListener('gesturestart', onGestureStart, { passive: false });
      node.addEventListener('gesturechange', onGestureChange, { passive: false });
      node.addEventListener('gestureend', onGestureEnd, { passive: false });
    }
    return () => {
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onGestureStart);
      node.removeEventListener('gesturechange', onGestureChange);
      node.removeEventListener('gestureend', onGestureEnd);
    };
  }, []);

  /* Track which page owns the top of the viewport while the continuous stack
     scrolls. The pager follows the paper; it no longer drives the page. */
  useEffect(() => {
    const node = scrollRef.current;
    if (!node || documentState !== 'ready') return undefined;
    let frame = 0;
    const updatePage = () => {
      frame = 0;
      const nodeRect = node.getBoundingClientRect();
      let active = 1;
      let visibleArea = -1;
      pageRefs.current.forEach((element, index) => {
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const visible = Math.max(
          0,
          Math.min(rect.bottom, nodeRect.bottom) - Math.max(rect.top, nodeRect.top)
        );
        if (visible > visibleArea) {
          visibleArea = visible;
          active = index + 1;
        }
      });
      setPage((current) => (current === active ? current : active));
      setPageDraft((current) => (current === String(active) ? current : String(active)));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(updatePage);
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    // A fit change or a new scale can move pages under the viewport without a
    // scroll event. Re-evaluate once so the pager follows the paper.
    frame = window.requestAnimationFrame(updatePage);
    return () => {
      node.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [documentState, pageCount, scale]);

  const scrollToPage = useCallback((nextPage) => {
    const node = scrollRef.current;
    const target = pageRefs.current[nextPage - 1];
    if (!node || !target) return;
    const nodeTop = node.getBoundingClientRect().top;
    const targetTop = target.getBoundingClientRect().top;
    const top = Math.max(0, node.scrollTop + targetTop - nodeTop - PAGE_SCROLL_OFFSET);
    node.scrollTo?.({ top, behavior: 'smooth' });
  }, []);

  const goToPage = useCallback(
    (value) => {
      const next = clampPage(value, pageCount);
      setPage(next);
      setPageDraft(String(next));
      scrollToPage(next);
    },
    [pageCount, scrollToPage]
  );

  const stepZoom = (direction) => {
    const next = clampZoom((fitMode === 'custom' ? zoom : scale) + direction * 0.1);
    setFitMode('custom');
    setZoom(next);
  };

  const showError = documentState === 'error';

  return (
    <div className={`v2-pdf-viewer${dark ? ' is-night' : ''}`} ref={viewerRef}>
      <div className="v2-pdf-toolbar" role="toolbar" aria-label="PDF controls">
        <div className="v2-pdf-toolbar__group v2-pdf-toolbar__pager">
          <button
            type="button"
            className="v2-pdf-toolbar__button"
            aria-label="Previous page"
            disabled={page <= 1 || documentState !== 'ready'}
            onClick={() => goToPage(page - 1)}
          >
            <ChevronLeft size={16} strokeWidth={1.8} />
          </button>
          <label className="v2-pdf-toolbar__pageField">
            <span className="v2-sr-only">Page number</span>
            <input
              aria-label="Page number"
              inputMode="numeric"
              value={pageDraft}
              disabled={documentState !== 'ready'}
              onChange={(event) => setPageDraft(event.target.value.replace(/[^0-9]/g, ''))}
              onBlur={() => goToPage(pageDraft)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  goToPage(pageDraft);
                  event.currentTarget.blur();
                } else if (event.key === 'Escape') {
                  setPageDraft(String(page));
                  event.currentTarget.blur();
                }
              }}
            />
          </label>
          <span className="v2-pdf-toolbar__count" aria-live="polite">
            / {pageCount || '—'}
          </span>
          <button
            type="button"
            className="v2-pdf-toolbar__button"
            aria-label="Next page"
            disabled={!pageCount || page >= pageCount || documentState !== 'ready'}
            onClick={() => goToPage(page + 1)}
          >
            <ChevronRight size={16} strokeWidth={1.8} />
          </button>
        </div>

        <div className="v2-pdf-toolbar__group v2-pdf-toolbar__right">
          <button
            type="button"
            className="v2-pdf-toolbar__button"
            aria-label="Zoom out"
            disabled={documentState !== 'ready' || scale <= MIN_ZOOM}
            onClick={() => stepZoom(-1)}
          >
            <ZoomOut size={15} strokeWidth={1.8} />
          </button>
          <span className="v2-pdf-toolbar__zoom" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="v2-pdf-toolbar__button"
            aria-label="Zoom in"
            disabled={documentState !== 'ready' || scale >= MAX_ZOOM}
            onClick={() => stepZoom(1)}
          >
            <ZoomIn size={15} strokeWidth={1.8} />
          </button>
          <div className="v2-pdf-toolbar__fitGroup" role="group" aria-label="Fit page">
            <button
              type="button"
              className={`v2-pdf-toolbar__button v2-pdf-toolbar__fitButton${
                fitMode === 'width' ? ' is-on' : ''
              }`}
              aria-label="Fit width"
              aria-pressed={fitMode === 'width'}
              title="Fit width"
              disabled={documentState !== 'ready'}
              onClick={() => setFitMode('width')}
            >
              <MoveHorizontal size={14} strokeWidth={1.8} />
              <span className="v2-pdf-toolbar__fitLabel">Fit width</span>
            </button>
            <button
              type="button"
              className={`v2-pdf-toolbar__button v2-pdf-toolbar__fitButton${
                fitMode === 'height' ? ' is-on' : ''
              }`}
              aria-label="Fit height"
              aria-pressed={fitMode === 'height'}
              title="Fit height"
              disabled={documentState !== 'ready'}
              onClick={() => setFitMode('height')}
            >
              <MoveVertical size={14} strokeWidth={1.8} />
              <span className="v2-pdf-toolbar__fitLabel">Fit height</span>
            </button>
          </div>
          <span className="v2-pdf-toolbar__divider" aria-hidden="true" />
          <button
            type="button"
            className={`v2-pdf-toolbar__button${dark ? ' is-on' : ''}`}
            aria-label={dark ? 'Switch PDF to light mode' : 'Switch PDF to dark mode'}
            aria-pressed={dark}
            onClick={onToggleDark}
          >
            {dark ? <Sun size={15} strokeWidth={1.8} /> : <Moon size={15} strokeWidth={1.8} />}
          </button>
          <button
            type="button"
            className="v2-pdf-toolbar__button"
            aria-label={onDownloadOptions ? 'Download options' : 'Download PDF'}
            title={onDownloadOptions ? 'Download options' : 'Download PDF'}
            onClick={onDownloadOptions || onDownload}
            disabled={!onDownloadOptions && !downloadHref}
          >
            <Download size={15} strokeWidth={1.8} />
          </button>
          {onSwitchToEditor ? (
            <>
              <span className="v2-pdf-toolbar__divider" aria-hidden="true" />
              <button
                type="button"
                className="v2-pdf-toolbar__switch"
                onClick={onSwitchToEditor}
              >
                <Code2 size={14} strokeWidth={1.8} />
                Switch to editor
              </button>
            </>
          ) : null}
        </div>
      </div>

                <div className="v2-pdf-viewer__scroll" ref={scrollRef}>

        {showError ? (
          <div className="v2-pdf-viewer__message" role="alert">
            <b>This PDF could not be displayed.</b>
            <span>{documentError}</span>
            {downloadHref ? (
              <a className="btn secondary" href={downloadHref}>
                <Download size={14} strokeWidth={1.8} />
                Download PDF
              </a>
            ) : null}
          </div>
        ) : documentState === 'loading' ? (
          <div className="v2-pdf-viewer__message" role="status">
            <RotateCw size={18} strokeWidth={1.7} className="v2-spin" />
            <span>Loading PDF…</span>
          </div>
        ) : (
          <div className="v2-pdf-viewer__document" aria-label={`${title} pages`}>
            {Array.from({ length: pageCount }, (_, index) => {
              const pageNumber = index + 1;
              return (
                <PdfPage
                  key={pageNumber}
                  pdfDocument={pdfDocument}
                  pageNumber={pageNumber}
                  scale={scale}
                  title={title}
                  pageRef={setPageNode}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
