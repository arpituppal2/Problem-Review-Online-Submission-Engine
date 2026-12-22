import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ScoutChat from './ScoutChat.jsx';
import { useScoutLiveDraft } from './liveDraft.js';
import { useScoutPageContext } from './liveContext.js';
import {
  clampDockGeometry,
  dockSafeArea,
  isDesktopDockViewport,
  moveDockGeometry,
  readDockGeometry,
  resizeDockGeometry,
  writeDockGeometry,
} from './dockGeometry.js';

export default function Dock({ open, onClose, onDismiss = onClose, scoutContext = null, requestedId = null, onThreadChange, keepActiveThread = false }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const liveDraft = useScoutLiveDraft();
  const liveContext = useScoutPageContext();
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [geometry, setGeometry] = useState(() => readDockGeometry());
  const geometryRef = useRef(geometry);
  const [desktop, setDesktop] = useState(() => isDesktopDockViewport());
  const [interaction, setInteraction] = useState('');
  const cleanupRef = useRef(null);

  useEffect(() => {
    geometryRef.current = geometry;
  }, [geometry]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const query = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 601px)') : null;
    const update = () => setDesktop(query ? query.matches : Number(window.innerWidth) > 600);
    update();
    if (query?.addEventListener) query.addEventListener('change', update);
    else query?.addListener?.(update);
    return () => {
      if (query?.removeEventListener) query.removeEventListener('change', update);
      else query?.removeListener?.(update);
    };
  }, []);

  const syncGeometry = useCallback(() => {
    const current = geometryRef.current;
    if (!current) return;
    const next = clampDockGeometry(current, dockSafeArea());
    if (!next) return;
    if (
      next.left !== current.left || next.top !== current.top ||
      next.width !== current.width || next.height !== current.height
    ) {
      geometryRef.current = next;
      setGeometry(next);
      writeDockGeometry(next);
    }
  }, []);

  useEffect(() => {
    if (!desktop || typeof window === 'undefined') return undefined;
    syncGeometry();
    window.addEventListener('resize', syncGeometry);
    let observer = null;
    const panel = typeof document !== 'undefined' ? document.querySelector('.v2-app .v2-panel, .v2-panel') : null;
    if (panel && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncGeometry);
      observer.observe(panel);
    }
    return () => {
      window.removeEventListener('resize', syncGeometry);
      observer?.disconnect();
    };
  }, [desktop, syncGeometry]);

  useEffect(() => () => cleanupRef.current?.(), []);

  const startInteraction = useCallback((event, mode, direction = '') => {
    if (!desktop || event.button !== 0) return;
    const root = event.currentTarget?.closest?.('.v2-scout');
    if (!root) return;
    const rect = root.getBoundingClientRect?.();
    const start = geometryRef.current || (rect ? {
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    } : null);
    if (!start || !(Number(start.width) > 0) || !(Number(start.height) > 0)) return;
    event.preventDefault?.();
    cleanupRef.current?.();
    const startX = Number(event.clientX) || 0;
    const startY = Number(event.clientY) || 0;
    setInteraction(mode === 'move' ? 'move' : `resize-${direction}`);
    const onMove = (moveEvent) => {
      const dx = (Number(moveEvent.clientX) || 0) - startX;
      const dy = (Number(moveEvent.clientY) || 0) - startY;
      const viewport = dockSafeArea();
      const next = mode === 'move'
        ? moveDockGeometry(start, dx, dy, viewport)
        : resizeDockGeometry(start, dx, dy, direction, viewport);
      if (!next) return;
      geometryRef.current = next;
      setGeometry(next);
    };
    const finish = () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      setInteraction('');
      if (geometryRef.current) writeDockGeometry(geometryRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [desktop]);

  const onHeaderPointerDown = useCallback((event) => {
    if (event.target?.closest?.('button, a, input, textarea, select, [role="button"], [role="menu"], [contenteditable="true"]')) return;
    startInteraction(event, 'move');
  }, [startInteraction]);

  const onResizePointerDown = useCallback(
    (direction) => (event) => startInteraction(event, 'resize', direction),
    [startInteraction]
  );

  useEffect(() => {
    if (!open) return undefined;
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const update = () => {
      const covered = window.innerHeight - (viewport.height + viewport.offsetTop);
      setKeyboardInset(covered > 40 ? Math.round(covered) : 0);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [open]);

  return <ScoutChat
    dock open={open} onClose={onClose} onDismiss={onDismiss} keyboardInset={keyboardInset} requestedId={requestedId}
    onThreadChange={onThreadChange}
    keepActiveThread={keepActiveThread}
    dockGeometry={desktop ? geometry : null}
    dockInteraction={desktop ? interaction : ''}
    onDockHeaderPointerDown={desktop ? onHeaderPointerDown : undefined}
    onDockResizePointerDown={desktop ? onResizePointerDown : undefined}
    context={{ ...liveContext, ...scoutContext, ...(liveDraft ? { draft: liveDraft } : {}), page: pathname }}
    onExpand={(threadId) => {
      onClose?.();
      navigate(threadId ? `/scout?thread=${encodeURIComponent(threadId)}` : '/scout');
    }}
  />;
}
