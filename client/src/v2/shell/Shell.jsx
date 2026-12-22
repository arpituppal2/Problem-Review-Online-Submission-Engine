/* The authenticated shell owns its chrome and editor styles now that the shell
   is lazy. Plane/write load before Sidebar's stylesheet; shell/editor/composer
   load after it, preserving the previous cascade order inside this chunk. */
import "../ui/ui.css";
import "../../styles/plane-shell.css";
import "../../styles/write.css";

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useSearchParams } from "react-router-dom";
import LinearSidebarIcon from "./LinearSidebarIcon.jsx";
import Sidebar from "./Sidebar.jsx";
import Floaters from "./Floaters.jsx";
import Shortcuts from "./Shortcuts.jsx";
import UndoToast from "./UndoToast.jsx";
import TestsolveInvitePrompt from "./TestsolveInvitePrompt.jsx";
import Dock from "../scout/Dock.jsx";
import { clearScoutThreadUnread, markScoutThreadUnread } from "../scout/scoutUnread.js";
import { scoutEnabledForUser } from "../../utils/scoutPrefs.js";
import { useDeviceMode } from "../../utils/useDeviceMode.js";
import "../styles/responsive-modes.css";
import {
  readSideCollapsed,
  storeSideCollapsed,
  readSideWidth,
  storeSideWidth,
  clampSideWidth,
  resizeHintTop,
  SIDE_MIN,
  sideMaxFor,
  SIDE_REOPEN_MS,
  sideDragOutcome,
} from "./sidebarPrefs.js";
import "../styles/shell.css";
import "../styles/editor.css";
import "../../styles/composer.css";
/* KaTeX's stylesheets and font faces belong to the authenticated math surfaces.
   Public/auth routes render no math, so the vendor sheet stays out of their
   entry CSS and loads with the shell chunk. */
import "katex/dist/katex.min.css";

/* The peek is a hover-only reading of the rail, not a second persisted state.
   Give the pointer a short grace period to cross the frame, and let the rail
   finish sliding before the full sidebar tree is replaced by its collapsed
   form. */
const PEEK_GRACE_MS = 80;
/* Hover intent: resting in the left gutter for three-eighths of a second
   before the sheet commits. Crossing the gutter on the way somewhere else
   no longer flashes the whole rail open. */
const PEEK_OPEN_DELAY_MS = 375;
/* The transient sheet must finish its retract before the tree is replaced by
   the collapsed rail; swapping early is what makes labels snap mid-slide.
   The sheet retracts on the 318.75ms fold beat; the swap waits a short beat
   longer than the slide. */
const PEEK_EXIT_MS = 409;
/* Pinning is a shape change, not a state swap: the peek card keeps its box
   while it lifts into the full-height rail and the page takes its width. The
   hold matches the fold beat; the peek state is cleared once the geometry has
   landed. */
const PEEK_PIN_MS = 334;

/* The peek is anchored by its sheet, the icon that opened it, the edge
   gutter and the resize line. The sheet starts below the header so it reads
   as an overlay, not as the side of the app running to the top edge. */
const PEEK_SURFACES =
  ".v2-side, .v2-rail-toggle, .v2-side-peek-zone, .v2-resize, .v2-corner-menu, .v2-side-menu";
const isPeekTarget = (target) => Boolean(target?.closest?.(PEEK_SURFACES));

const isTypingTarget = (target) => {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.closest?.('[contenteditable="true"], .cm-content, .cm-editor')) return true;
  const tag = String(target.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
};

/* Both dialogs can render math, so neither belongs in the entry chunk. The
   search dialog mounts on first use; the chat drawer mounts on its first
   open event and then keeps its own open/closed state. */
const SearchDialog = lazy(() => import("./SearchDialog.jsx"));
const GlobalChatDrawer = lazy(() => import("../../components/GlobalChatDrawer.jsx"));

export const ShellContext = React.createContext({
  collapsed: false,
  toggleCollapsed: () => {},
  setCollapsedOn: () => {},
  isMobile: false,
});

export const useShell = () => React.useContext(ShellContext);

export default function Shell({ user, isDemo = false }) {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const scoutParam = searchParams.get("scout");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const sideRef = useRef(null);
  const panelRef = useRef(null);
  const navToggleRef = useRef(null);
  const railToggleRef = useRef(null);
  const restoreFocusRef = useRef(false);
  const { deviceMode, isPhone, isTablet } = useDeviceMode();
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia("(max-width: 600px)").matches,
  );
  const [collapsed, setCollapsed] = useState(readSideCollapsed);
  const [sideWidth, setSideWidth] = useState(readSideWidth);
  const [resizing, setResizing] = useState(false);
  const [resizeHint, setResizeHint] = useState(false);
  const [resizeFocus, setResizeFocus] = useState(false);
  /* The width the hand is currently holding. Pointer moves paint the CSS
     variable straight into the frame; React only commits on release, so the
     page is not re-rendered (and its titles do not step) during the drag. */
  const liveSideWidthRef = useRef(sideWidth);
  const resizingRef = useRef(false);
  const [peek, setPeek] = useState("closed");
  const [peekPinning, setPeekPinning] = useState(false);
  const peekRef = useRef("closed");
  const peekCloseTimer = useRef(null);
  const peekEndTimer = useRef(null);
  const peekOpenTimer = useRef(null);
  const peekPinTimer = useRef(null);
  const peekPointRef = useRef(null);
  const reopenWidthRef = useRef(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchSeed, setSearchSeed] = useState("");
  const [chatUnread, setChatUnread] = useState(0);
  const [chatRequested, setChatRequested] = useState(false);
  const [scoutUnread, setScoutUnread] = useState(null);
  const scoutEnabled = scoutEnabledForUser(user);
  const isScoutPage = pathname === '/scout';
  const threadParam = searchParams.get('thread');
  const hasScoutThread = Boolean(threadParam);
  const [scoutOpen, setScoutOpen] = useState(
    () => scoutEnabled && Boolean(scoutParam && scoutParam !== "widget"),
  );
  const [scoutPreset, setScoutPreset] = useState(scoutParam || "1");
  const [scoutThreadId, setScoutThreadId] = useState(null);
  /* The bottom Scout button starts a fresh mini-chat every time it opens. The
     dock stays mounted while closed so a minimized chat can be resumed from
     the active-thread pill; a new session key remounts it on a fresh open. */
  const [scoutSession, setScoutSession] = useState(0);
  const [scoutDockThread, setScoutDockThread] = useState(null);
  const rememberDockThread = useCallback((id) => setScoutDockThread(id || null), []);
  const scoutOpenRef = useRef(scoutOpen);
  scoutOpenRef.current = scoutOpen;
  const isScoutPageRef = useRef(isScoutPage);
  isScoutPageRef.current = isScoutPage;
  const threadParamRef = useRef(threadParam);
  threadParamRef.current = threadParam;
  /* Minimize parks the current thread in the bottom recent row; Close removes
     it there when applicable. A newly created chat enters the bottom row only
     after the popup closes. */
  const closeScoutDock = useCallback((mode = "minimize") => {
    const pageThread = isScoutPageRef.current ? threadParamRef.current : null;
    const id = scoutDockThread || scoutThreadId || null;
    window.dispatchEvent(new CustomEvent("prose:scout-dock-close", { detail: { id, mode } }));
    setScoutOpen(false);
    if (mode !== "dismiss") return;
    setScoutThreadId(null);
    try {
      if (pageThread) window.localStorage.setItem("prose.scout.activeThread", pageThread);
      else window.localStorage.removeItem("prose.scout.activeThread");
    } catch { /* private mode */ }
    if (pageThread) {
      window.dispatchEvent(new CustomEvent("prose:scout-active", { detail: { id: pageThread } }));
    } else {
      window.dispatchEvent(new Event("prose:scout-active-cleared"));
    }
  }, [scoutDockThread, scoutThreadId]);
  const prevIsScoutPageRef = useRef(isScoutPage);
  /* Phone browsers can keep the layout viewport at the old fullscreen height
     after the user leaves fullscreen. That pushes the bottom of the shell, the
     drawer footer and the composer below the browser controls. Measure the
     visible viewport, expose it as --v2-viewport-h, and re-measure after
     fullscreen transitions once the browser chrome has settled. */
  useEffect(() => {
    const root = document.documentElement;
    let timers = [];
    const measure = () => {
      const viewport = window.visualViewport;
      const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
      const visible =
        coarse && viewport && viewport.scale === 1 && !isTypingTarget(document.activeElement)
          ? viewport.height
          : window.innerHeight;
      const height = Math.round(visible);
      if (height > 0) root.style.setProperty("--v2-viewport-h", `${height}px`);
    };
    const refresh = () => {
      measure();
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [0, 120, 320, 650, 1100].map((delay) =>
        window.setTimeout(measure, delay),
      );
    };
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("fullscreenchange", refresh);
    document.addEventListener("webkitfullscreenchange", refresh);
    window.visualViewport?.addEventListener("resize", refresh);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("fullscreenchange", refresh);
      document.removeEventListener("webkitfullscreenchange", refresh);
      window.visualViewport?.removeEventListener("resize", refresh);
      root.style.removeProperty("--v2-viewport-h");
    };
  }, []);

  const setPeekPhase = useCallback((phase) => {
    if (peekRef.current === phase) return;
    peekRef.current = phase;
    setPeek(phase);
  }, []);



  const clearPeekTimers = useCallback(() => {
    if (peekCloseTimer.current) {
      window.clearTimeout(peekCloseTimer.current);
      peekCloseTimer.current = null;
    }
    if (peekEndTimer.current) {
      window.clearTimeout(peekEndTimer.current);
      peekEndTimer.current = null;
    }
    if (peekOpenTimer.current) {
      window.clearTimeout(peekOpenTimer.current);
      peekOpenTimer.current = null;
    }
    if (peekPinTimer.current) {
      window.clearTimeout(peekPinTimer.current);
      peekPinTimer.current = null;
    }
  }, []);

  const resetPeek = useCallback(() => {
    clearPeekTimers();
    setPeekPinning(false);
    setPeekPhase("closed");
  }, [clearPeekTimers, setPeekPhase]);

  const closePeek = useCallback(() => {
    if (!collapsed || peekRef.current !== "open") return;
    clearPeekTimers();
    setPeekPhase("leaving");
    peekEndTimer.current = window.setTimeout(() => {
      peekEndTimer.current = null;
      setPeekPhase("closed");
    }, PEEK_EXIT_MS);
  }, [clearPeekTimers, collapsed, setPeekPhase]);

  const openPeek = useCallback(() => {
    if (!collapsed || isMobile) return;
    if (peekRef.current === "open" || peekOpenTimer.current) return;
    clearPeekTimers();
    peekOpenTimer.current = window.setTimeout(() => {
      peekOpenTimer.current = null;
      setPeekPhase("open");
    }, PEEK_OPEN_DELAY_MS);
  }, [clearPeekTimers, collapsed, isMobile, setPeekPhase]);

  const cancelPeekOpen = useCallback(() => {
    if (!peekOpenTimer.current) return;
    window.clearTimeout(peekOpenTimer.current);
    peekOpenTimer.current = null;
  }, []);

  const cancelPeekClose = useCallback(() => {
    if (!peekCloseTimer.current) return;
    window.clearTimeout(peekCloseTimer.current);
    peekCloseTimer.current = null;
  }, []);

  const schedulePeekClose = useCallback(() => {
    cancelPeekOpen();
    if (resizingRef.current) return;
    if (!collapsed || isMobile || peekRef.current === "closed") return;
    if (peekCloseTimer.current || peekEndTimer.current) return;
    peekCloseTimer.current = window.setTimeout(() => {
      peekCloseTimer.current = null;
      /* The last move decides: a click or a slide must not close a peek the
         pointer is still resting on. */
      if (peekPointRef.current?.inside) return;
      closePeek();
    }, PEEK_GRACE_MS);
  }, [cancelPeekOpen, closePeek, collapsed, isMobile]);

  const pinPeek = useCallback(() => {
    clearPeekTimers();
    setPeekPinning(true);
    setCollapsed(false);
    storeSideCollapsed(false);
    peekPinTimer.current = window.setTimeout(() => {
      peekPinTimer.current = null;
      setPeekPinning(false);
      setPeekPhase("closed");
    }, PEEK_PIN_MS);
  }, [clearPeekTimers, setPeekPhase]);

  const setCollapsedOn = useCallback((on) => {
    setCollapsed(Boolean(on));
    storeSideCollapsed(Boolean(on));
    resetPeek();
  }, [resetPeek]);

  const toggleCollapsed = useCallback(() => {
    cancelPeekOpen();
    setResizeHint(false);
    setResizeFocus(false);
    if (document.activeElement?.classList?.contains("v2-resize")) {
      document.activeElement.blur();
    }
    if (collapsed && peekRef.current === "open" && !isMobile) {
      pinPeek();
      return;
    }
    if (collapsed && reopenWidthRef.current != null) {
      const width = reopenWidthRef.current;
      reopenWidthRef.current = null;
      setSideWidth(width);
      storeSideWidth(width);
      /* Let the hidden rail pick up the restored width before it becomes
         visible, so the slide starts from a fully off-screen edge. */
      window.setTimeout(() => setCollapsedOn(false), 0);
      return;
    }
    setCollapsedOn(!collapsed);
  }, [collapsed, isMobile, pinPeek, setCollapsedOn]);

  /* Width is a reading of the rail, not a constant: drag the separator, or
     nudge it with the arrow keys. A press without travel is a click, and the
     separator is the rail's one fold control. The live width stays inside
     200–244, with a dead band under the minimum so a hand that stops at the
     narrowest width settles there instead of folding; push through the band
     and the rail folds on the same slide the fold control plays. */
  const startResize = useCallback((event) => {
    if (event.button !== 0 || isMobile) return;
    if (collapsed && peekRef.current !== "open") return;
    event.preventDefault();
    const startedCollapsed = collapsed;
    const app = document.querySelector(".v2-app");
    const handle = event.currentTarget;
    /* The drag is anchored to the edge's page coordinate at pointerdown and
       never re-anchored to a later pointer position. Re-taking the origin from
       a clamped width while the hand was far past the rail shifted the fold
       band into the page, so a short return could collapse before the line
       itself had moved. */
    const drag = {
      originX: event.clientX,
      originWidth: sideWidth,
      raw: sideWidth,
      live: sideWidth,
      moved: false,
      side: app?.getAttribute("data-side") === "right" ? "right" : "left",
    };
    const paint = (width) => {
      drag.live = width;
      liveSideWidthRef.current = width;
      app?.style.setProperty("--side", `${width}px`);
      handle?.setAttribute("aria-valuenow", String(width));
      handle?.setAttribute("aria-valuetext", `${width} pixels`);
    };
    liveSideWidthRef.current = sideWidth;
    resizingRef.current = true;
    cancelPeekClose();
    setResizing(true);
    document.body.classList.add("v2-side-resizing");

    /* Attached here, not in an effect: a quick press-move-release must still
       finish before React commits. A lost pointerup would leave the app in
       the resizing state, so window blur also ends the drag. */
    let stopped = false;
    let folded = false;
    /* Coming back out, the rail slides to the minimum first and the hand takes
       the width over after the beat, so it never teleports to the pointer. */
    let reopening = false;
    let reopenTimer = null;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", finish);
      if (reopenTimer) {
        window.clearTimeout(reopenTimer);
        reopenTimer = null;
      }
      resizingRef.current = false;
      setResizing(false);
      document.body.classList.remove("v2-side-resizing");
      if (
        startedCollapsed &&
        peekPointRef.current &&
        !peekPointRef.current.inside
      ) {
        schedulePeekClose();
      }
    };
    const fold = () => {
      /* Fold under the hand without ending the gesture. The pointer still
         owns the drag, so crossing back over the minimum must bring the rail
         out again without a release. Drop the drag's easing suppressor first:
         a fold is a state change, and it plays the same 319ms slide the fold
         control plays instead of swapping frames under the pointer. */
      folded = true;
      reopening = false;
      reopenWidthRef.current = drag.originWidth;
      document.body.classList.remove("v2-side-resizing");
      setResizing(false);
      setCollapsedOn(true);
    };
    const unfold = () => {
      /* Come back at the width under the hand. The sheet is off-screen while
         folded, so landing its geometry at the pointer's position is
         invisible; the slide then reveals the edge exactly where the hand
         already is. The page anchor stays unchanged here, so overshooting the
         slide cannot move the fold band later in the gesture. */
      folded = false;
      reopening = true;
      reopenWidthRef.current = null;
      const width = clampSideWidth(drag.raw);
      paint(width);
      setSideWidth(width);
      document.body.classList.remove("v2-side-resizing");
      setResizing(false);
      setCollapsedOn(false);
      if (reopenTimer) window.clearTimeout(reopenTimer);
      reopenTimer = window.setTimeout(() => {
        reopenTimer = null;
        reopening = false;
        if (stopped) return;
        document.body.classList.add("v2-side-resizing");
        setResizing(true);
      }, SIDE_REOPEN_MS);
    };
    const onMove = (moveEvent) => {
      if (stopped) return;
      const sign = drag.side === "right" ? -1 : 1;
      if (Math.abs(moveEvent.clientX - drag.originX) > 2) drag.moved = true;
      drag.raw = drag.originWidth + (moveEvent.clientX - drag.originX) * sign;
      if (startedCollapsed) {
        paint(clampSideWidth(drag.raw));
        return;
      }
      if (reopening) {
        /* The rail is sliding back out on its 319ms beat. The page-preserving
           anchor already places its edge under the hand, so only the current
           target width needs painting while the slide catches up. */
        paint(clampSideWidth(drag.raw));
        return;
      }
      /* Below the minimum is a dead band: the rail holds its narrowest width
         so a hand that stops at the edge settles there instead of folding.
         Past the band it folds; coming back it unfolds at the minimum, and the
         width only follows the pointer once that slide has landed. */
      const outcome = sideDragOutcome(drag.raw, { folded, reopening });
      if (outcome === "fold") {
        fold();
        return;
      }
      if (outcome === "unfold") {
        unfold();
        return;
      }
      if (outcome === "resize") paint(clampSideWidth(drag.raw));
    };
    const finish = () => {
      if (stopped) return;
      if (reopening) {
        /* Released mid-slide: keep the width the hand last held. */
        const width = clampSideWidth(drag.raw);
        paint(width);
        setSideWidth(width);
        storeSideWidth(width);
        stop();
        return;
      }
      stop();
      if (startedCollapsed) {
        const width = clampSideWidth(drag.raw);
        paint(width);
        setSideWidth(width);
        storeSideWidth(width);
        return;
      }
      if (!drag.moved && !folded) {
        /* A press on the hairline with no travel is a fold, not a 0px
           resize. This is the only surface that folds the rail. */
        toggleCollapsed();
        return;
      }
      if (!folded) {
        const width = clampSideWidth(drag.raw);
        paint(width);
        setSideWidth(width);
        storeSideWidth(width);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
  }, [
    cancelPeekClose,
    collapsed,
    isMobile,
    schedulePeekClose,
    sideWidth,
    setCollapsedOn,
    toggleCollapsed,
  ]);

  const resizeWithKey = useCallback((event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleCollapsed();
      return;
    }
    const right =
      document.querySelector(".v2-app")?.getAttribute("data-side") === "right";
    const step = event.shiftKey ? 32 : 16;
    let next = null;
    if (event.key === "ArrowLeft") next = sideWidth + (right ? step : -step);
    if (event.key === "ArrowRight") next = sideWidth + (right ? -step : step);
    if (event.key === "Home") next = SIDE_MIN;
    if (event.key === "End") next = sideMaxFor();
    if (next === null) return;
    event.preventDefault();
    const value = clampSideWidth(next);
    setSideWidth(value);
    storeSideWidth(value);
  }, [sideWidth, toggleCollapsed]);

  useEffect(() => {
    const onKey = (event) => {
      const k = String(event.key || "").toLowerCase();
      if ((event.metaKey || event.ctrlKey) && k === "k") {
        event.preventDefault();
        setSearchSeed("");
        setSearchOpen(true);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && k === "b") {
        if (event.defaultPrevented || isTypingTarget(event.target)) return;
        event.preventDefault();
        toggleCollapsed();
        return;
      }
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.key === "["
      ) {
        if (event.repeat || event.defaultPrevented || isMobile) return;
        if (isTypingTarget(event.target)) return;
        event.preventDefault();
        toggleCollapsed();
        return;
      }
      if (event.key === "Escape" && peekRef.current !== "closed") {
        event.preventDefault();
        closePeek();
      }
    };
    const onSearch = (event) => {
      setSearchSeed(event?.detail?.query || "");
      setSearchOpen(true);
    };
    const openScout = (event) => {
      if (!scoutEnabled || isScoutPage) return;
      setScoutPreset(event?.detail?.preset || "1");
      setScoutOpen(true);
    };
    const toggleScout = () => {
      if (!scoutEnabled || isScoutPage) return;
      setScoutPreset("1");
      setScoutOpen((open) => !open);
    };
    const toggleSidebar = () => toggleCollapsed();
    window.addEventListener("keydown", onKey);
    window.addEventListener("prose:open-search", onSearch);
    window.addEventListener("prose:toggle-sidebar", toggleSidebar);
    window.addEventListener("prose:open-scout", openScout);
    window.addEventListener("prose:toggle-scout", toggleScout);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("prose:open-search", onSearch);
      window.removeEventListener("prose:toggle-sidebar", toggleSidebar);
      window.removeEventListener("prose:open-scout", openScout);
      window.removeEventListener("prose:toggle-scout", toggleScout);
    };
  }, [toggleCollapsed, isMobile, closePeek, scoutEnabled, isScoutPage]);

  /* The chat drawer owns its own unread count; it broadcasts the state here so
     the sidebar button can carry the badge without a second poller. */
  useEffect(() => {
    const onChatState = (event) => {
      const count = Number(event?.detail?.unreadCount);
      setChatUnread(Number.isFinite(count) ? count : 0);
    };
    window.addEventListener("prose:chat-sync", onChatState);
    return () => window.removeEventListener("prose:chat-sync", onChatState);
  }, []);

  const markScoutSeen = useCallback(() => setScoutUnread(null), []);
  const isViewingScoutReply = useCallback((unread) => {
    if (!unread) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    const replyThread = unread.threadId ? String(unread.threadId) : '';
    if (unread.surface === 'dock') {
      if (scoutOpenRef.current) return true;
      return isScoutPageRef.current && Boolean(replyThread) && String(threadParamRef.current || '') === replyThread;
    }
    if (!isScoutPageRef.current) return false;
    if (!replyThread) return true;
    return String(threadParamRef.current || '') === replyThread;
  }, []);

  /* A completed Scout reply raises the dot on the Scout rail item when the
     member was not looking at that surface. Both the page and the dock
     announce their finished turns with their thread id; opening the matching
     Scout chat, dock, page or rail item clears the dot. */
  useEffect(() => {
    const onScoutReply = (event) => {
      const detail = event?.detail || {};
      const surface = detail.surface === 'dock' ? 'dock' : 'page';
      const replyThread = detail.threadId ? String(detail.threadId) : '';
      const hidden = typeof document !== 'undefined' && document.hidden;
      const onScoutPage = isScoutPageRef.current;
      const currentThread = String(threadParamRef.current || '');
      const pageViewing = onScoutPage && (
        detail.mounted !== false || (Boolean(replyThread) && currentThread === replyThread)
      );
      const dockViewing = scoutOpenRef.current || (
        onScoutPage && Boolean(replyThread) && currentThread === replyThread
      );
      const viewing = !hidden && (surface === 'dock' ? dockViewing : pageViewing);
      if (!viewing) {
        if (replyThread) markScoutThreadUnread(replyThread);
        setScoutUnread({ surface, threadId: replyThread || null });
      }
    };
    window.addEventListener("prose:scout-reply", onScoutReply);
    return () => window.removeEventListener("prose:scout-reply", onScoutReply);
  }, []);

  useEffect(() => {
    const check = () => {
      if (scoutUnread && isViewingScoutReply(scoutUnread)) {
        if (scoutUnread.threadId) clearScoutThreadUnread(scoutUnread.threadId);
        setScoutUnread(null);
      }
    };
    check();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [scoutUnread, isViewingScoutReply, isScoutPage, scoutOpen, threadParam]);

  useEffect(() => {
    const was = prevIsScoutPageRef.current;
    prevIsScoutPageRef.current = isScoutPage;
    if (isScoutPage && !was) setScoutUnread(null);
  }, [isScoutPage]);

  useEffect(() => {
    const requestChat = () => setChatRequested(true);
    window.addEventListener("prose:toggle-chat", requestChat);
    window.addEventListener("prose:open-chat", requestChat);
    return () => {
      window.removeEventListener("prose:toggle-chat", requestChat);
      window.removeEventListener("prose:open-chat", requestChat);
    };
  }, []);

  useEffect(() => {
    if (!scoutEnabled || isScoutPage) return;
    if (!scoutParam || scoutParam === "widget") return;
    setScoutPreset(scoutParam);
    setScoutOpen(true);
  }, [scoutParam, scoutEnabled, isScoutPage]);

  useEffect(() => {
    if (!scoutEnabled) setScoutOpen(false);
  }, [scoutEnabled]);

  /* A URL change while the dock is closed means the full Scout page is showing
     a different chat, so a minimized dock is no longer the thread behind the
     bottom pill. An open dock keeps its identity across page changes. */
  useEffect(() => {
    if (!scoutOpenRef.current) setScoutDockThread(null);
  }, [pathname, threadParam]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)");
    const update = () => setIsMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    restoreFocusRef.current = false;
    setMobileMenuOpen(false);
    resetPeek();
  }, [pathname, isMobile, resetPeek]);

  /* The transient rail follows the pointer without stealing hover from the
     panel. The pointer is inside while it sits within the rail's live box;
     the same grace clock as the edge trigger closes it after any exit. */
  useEffect(() => {
    if (peek !== "open" || !collapsed || isMobile) return undefined;
    const onMove = (event) => {
      if (event.pointerType === "touch") return;
      const inside = isPeekTarget(event.target);
      peekPointRef.current = { x: event.clientX, y: event.clientY, inside };
      if (inside) cancelPeekClose();
      else schedulePeekClose();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [peek, collapsed, isMobile, schedulePeekClose, cancelPeekClose]);

  /* A pointer that leaves the document is a real exit, not a hover: cancel a
     queued peek and retract an open one. Window blur covers the alt-tab path,
     where the pointer never sends another move. */
  useEffect(() => {
    const onPointerOut = (event) => {
      if (event.pointerType === "touch" || event.relatedTarget) return;
      cancelPeekOpen();
      if (peekRef.current === "open") closePeek();
    };
    const onBlur = () => {
      cancelPeekOpen();
      resetPeek();
    };
    document.addEventListener("pointerout", onPointerOut);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerout", onPointerOut);
      window.removeEventListener("blur", onBlur);
    };
  }, [cancelPeekOpen, closePeek, resetPeek]);

  useEffect(() => () => clearPeekTimers(), [clearPeekTimers]);

  /* The mobile drawer is a modal surface: focus enters it on open, Tab and
     Shift+Tab stay inside it, Escape closes it, and focus returns to the
     trigger. Following a link closes the drawer without pulling focus back to
     where the user came from. */
  useEffect(() => {
    if (!mobileMenuOpen || !isMobile) return undefined;
    const side = sideRef.current;
    if (!side) return undefined;
    const focusables = () =>
      Array.from(
        side.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => {
        if (el.getClientRects().length > 0) return true;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
    const initial = focusables()[0];
    if (initial) initial.focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        restoreFocusRef.current = true;
        setMobileMenuOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = side.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
        return;
      }
      if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mobileMenuOpen, isMobile]);

  useEffect(() => {
    if (mobileMenuOpen) return;
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      navToggleRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!isMobile) return;
    const side = sideRef.current;
    const active = document.activeElement;
    if (side && active && side.contains(active)) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [mobileMenuOpen, pathname, isMobile]);

  return (
    <ShellContext.Provider value={{ collapsed, toggleCollapsed, setCollapsedOn, isMobile }}>
      <div
        className="v2-app"
        data-device-mode={deviceMode}
        data-settings={pathname === '/settings' ? '1' : '0'}
        data-statusbar={scoutEnabled ? "on" : "off"}
        data-collapsed={collapsed && !isMobile ? "1" : "0"}
        data-peek={peek === "closed" ? "0" : "1"}
        data-peek-leaving={peek === "leaving" ? "1" : "0"}
        data-peek-pinning={peekPinning ? "1" : "0"}
        data-mobile-open={mobileMenuOpen ? "1" : "0"}
        data-scout-page={isScoutPage ? "1" : "0"}
        data-scout-thread={isScoutPage && hasScoutThread ? "1" : "0"}
        data-scout-dock={scoutOpen ? "1" : "0"}
        data-resizing={resizing ? "1" : "0"}
        data-resize-hover={resizeHint ? "1" : "0"}
        data-resize-focus={resizeFocus ? "1" : "0"}
        style={{
          '--side': `${resizing ? liveSideWidthRef.current : sideWidth}px`,
        }}
      >
      <a
        className="skip-link"
        href="#v2-main-content"
        onClick={(event) => {
          event.preventDefault();
          const main = document.getElementById("v2-main-content");
          main?.focus({ preventScroll: true });
          main?.scrollIntoView?.({ block: "start" });
        }}
      >
        Skip to content
      </a>
      <button
        type="button"
        className="v2-mobile-nav-toggle"
        ref={navToggleRef}
        aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}
        aria-expanded={mobileMenuOpen}
        onClick={() => {
          if (mobileMenuOpen) {
            restoreFocusRef.current = true;
            setMobileMenuOpen(false);
          } else {
            restoreFocusRef.current = false;
            setMobileMenuOpen(true);
          }
        }}
      >
        <LinearSidebarIcon size={18} strokeWidth={1.5} />
      </button>
      {mobileMenuOpen ? (
        <button
          type="button"
          className="v2-mobile-nav-scrim"
          aria-label="Close navigation"
          onClick={() => {
            restoreFocusRef.current = true;
            setMobileMenuOpen(false);
          }}
        />
      ) : null}
      {/* One fixed control in the shell's top-left slot. It is deliberately
          outside the rail: collapsing and peeking move the rail, never the
          button, so the control stays under the pointer. */}
      {collapsed && !isMobile ? (
        <button
          type="button"
          className="v2-rail-toggle"
          ref={railToggleRef}
          aria-label="Show sidebar"
          aria-keyshortcuts="Meta+B Control+B ["
          onPointerEnter={() => {
            clearPeekTimers();
            setPeekPhase("open");
          }}
          onPointerLeave={cancelPeekOpen}
          onClick={toggleCollapsed}
        >
          <LinearSidebarIcon size={16} strokeWidth={1.5} />
        </button>
      ) : null}
      {collapsed && !isMobile ? (
        <div
          className="v2-side-peek-zone"
          aria-hidden="true"
          onPointerEnter={openPeek}
          onPointerLeave={cancelPeekOpen}
          onClick={toggleCollapsed}
        />
      ) : null}
      {!isMobile && peek !== "closed" ? (
        <button
          type="button"
          className="v2-side-peek-scrim"
          aria-label="Close sidebar"
          tabIndex={-1}
          onClick={closePeek}
        />
      ) : null}
      <Sidebar
        sideRef={sideRef}
        user={user}
        isDemo={isDemo}
        collapsed={collapsed && !isMobile && peek === "closed"}
        chatUnread={chatUnread}
        scoutUnread={Boolean(scoutUnread)}
        onScoutSeen={markScoutSeen}
        onSearch={() => {
          setSearchSeed("");
          setSearchOpen(true);
        }}
      />
      {(!collapsed || peek === "open") && !isMobile ? (
        <>
          <div
            className="v2-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={SIDE_MIN}
            aria-valuemax={sideMaxFor()}
            aria-valuenow={sideWidth}
            aria-valuetext={`${sideWidth} pixels`}
            tabIndex={0}
            onPointerEnter={() => setResizeHint(true)}
            onPointerLeave={() => setResizeHint(false)}
            onFocus={() => setResizeFocus(true)}
            onBlur={() => setResizeFocus(false)}
            onPointerMove={(event) => {
              const side = document.querySelector(".v2-app aside.v2-side");
              if (!side) return;
              const panel = document.querySelector("main.v2-panel");
              const box = panel?.getBoundingClientRect();
              const radius = box
                ? parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 0
                : 0;
              const top = resizeHintTop(
                event.clientY,
                side.getBoundingClientRect(),
                box ? { top: box.top + radius, bottom: box.bottom - radius } : null,
              );
              if (top == null) return;
              side.style.setProperty("--resize-hint-top", `${top}px`);
            }}
            onPointerDown={startResize}
            onKeyDown={resizeWithKey}
          />
        </>
      ) : null}
      <UndoToast />
      <TestsolveInvitePrompt />
      <main className="v2-panel" id="v2-main-content" ref={panelRef} tabIndex={-1}>
        {/* The page column is the panel. Folding the rail hands its width
            straight to the page, so tables, grids and the review card widen
            instead of sliding left into new margins. */}
        <div className="v2-panel__content">
          {/* Different ids share one page component, so React otherwise keeps
              the previous member/problem/exam on screen until the next fetch
              resolves. Keying the outlet to the path makes the page mount from
              a clean state while leaving the shell (rail, chat) alone. */}
          <Outlet key={pathname} />
        </div>
        {scoutEnabled ? (
          <Dock
            key={`${user?.id}:${user?.organization?.id || user?.membership?.organizationId || ''}:${scoutSession}`}
            open={scoutOpen}
            presetMode={scoutPreset}
            requestedId={scoutThreadId}
            onThreadChange={rememberDockThread}
            keepActiveThread={isScoutPage && hasScoutThread}
            onClose={() => closeScoutDock("minimize")}
            onDismiss={() => closeScoutDock("dismiss")}
          />
        ) : null}
      </main>
      {/* One persistent chrome strip below the raised panel. Page-specific
          status items can use the left slot; shell actions stay pinned right. */}
      <footer className="v2-statusbar" aria-label="Workspace status">
        <div className="v2-statusbar__page" id="v2-page-status" />
        <Floaters
          onScout={() => {
            if (scoutOpen) {
              closeScoutDock("minimize");
              return;
            }
            // The bottom Scout button opens a separate mini-chat on any page,
            // including /scout; older chats stay in the active-thread pill
            // and history popover.
            setScoutThreadId(null);
            setScoutDockThread(null);
            const pageThread = isScoutPage ? threadParam : null;
            try {
              if (pageThread) window.localStorage.setItem('prose.scout.activeThread', pageThread);
              else window.localStorage.removeItem('prose.scout.activeThread');
            } catch { /* private mode */ }
            if (pageThread) {
              window.dispatchEvent(new CustomEvent('prose:scout-active', { detail: { id: pageThread } }));
            } else {
              window.dispatchEvent(new Event('prose:scout-active-cleared'));
            }
            setScoutPreset("1");
            setScoutSession((session) => session + 1);
            setScoutOpen(true);
          }}
          scoutOpen={scoutOpen}
          scoutEnabled={scoutEnabled}
          scoutPage={isScoutPage}
          hasScoutThread={hasScoutThread}
          currentThreadId={scoutThreadId}
          dockThreadId={scoutDockThread}
          onOpenThread={(id) => {
            // Bottom-bar history and the active pill always open the chat in
            // the dock, including on the full Scout page, so the page behind
            // keeps its own chat.
            setScoutThreadId(id);
            setScoutOpen(true);
          }}
        />
      </footer>
      {searchOpen ? (
        <Suspense fallback={null}>
          <SearchDialog
            open={searchOpen}
            initialQuery={searchSeed}
            onClose={() => setSearchOpen(false)}
          />
        </Suspense>
      ) : null}
      <Shortcuts />
      {chatRequested ? (
        <Suspense fallback={null}>
          <GlobalChatDrawer defaultOpen />
        </Suspense>
      ) : null}
    </div>
  </ShellContext.Provider>
  );
}
