import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, FileText, GripVertical, Lightbulb, ListChecks, Ruler, X } from 'lucide-react';
import Orb from './ThinkingOrb.jsx';
import { heroDots } from './heroOrbRender.js';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api.js';
import { Button } from '@/components/ui/shadcn/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog';
import { Input } from '@/components/ui/shadcn/input';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { TooltipProvider } from '@/components/ui/shadcn/tooltip';
import Header from '../shell/Header.jsx';
import ScoutComposer from './ScoutComposer.jsx';
import ScoutCharCount from './ScoutCharCount.jsx';
import { SCOUT_MESSAGE_LIMIT_ERROR, scoutMessageLimitState } from './scoutMessageLimit.js';
import ScoutHeader from './ScoutHeader.jsx';
import ScoutReport from './ScoutReport.jsx';
import ScoutTranscript from './ScoutTranscript.jsx';
import { messageText } from './scoutToolTrace.js';
import { contextLabel, originContextLabel, suggestionsFor } from './suggestionsFor.js';
import { copyScoutText } from './scoutClipboard.js';
import { useScoutChat } from './useScoutChat.js';
import { useScoutProposals } from './useScoutProposals.js';
import '../styles/scout.css';

const PAGE_CONTEXT = { page: '/scout' };
const SIGNAL_ICONS = { review: ListChecks, exam: Ruler, idea: Lightbulb, draft: FileText };
const STARTER_ICONS = { problem: ListChecks, inventory: Ruler, exam: Ruler, write: Lightbulb, review: ListChecks, home: Lightbulb, other: Lightbulb };

export const ORB_FLIGHT_MS = 700;
export const ORB_CROSSFADE_AT_MS = 550;
export const ORB_CROSSFADE_MS = 150;

/* Fly the hero snapshot across the full duration, then crossfade it out as
   the thinking orb fades in. A strong ease-out here collapsed the orb to its
   final size in ~100ms and left a faint dot waiting before the target popped. */
export const orbFlightAnimation = (dx, dy, scale) => ({
  keyframes: [
    { transform: 'translate(0px, 0px) scale(1)', opacity: 1, offset: 0, easing: 'cubic-bezier(0.33, 0, 0.2, 1)' },
    {
      transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
      opacity: 1,
      offset: ORB_CROSSFADE_AT_MS / ORB_FLIGHT_MS,
      easing: 'linear',
    },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0, offset: 1 },
  ],
  options: { duration: ORB_FLIGHT_MS, easing: 'linear' },
});

const recentTime = (iso) => {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 45) return 'now';
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.max(1, Math.floor(seconds / 3600))}hr`;
  return `${Math.max(1, Math.floor(seconds / 86400))}d`;
};

export default function ScoutChat({ dock = false, open = true, onClose, onDismiss, onExpand, keyboardInset, requestedId, onThreadChange, keepActiveThread = false, context = PAGE_CONTEXT, dockGeometry = null, dockInteraction = '', onDockHeaderPointerDown, onDockResizePointerDown }) {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const composerWrapRef = useRef(null);
  const newChatFocusRef = useRef(false);
  const [orbFlight, setOrbFlight] = useState(null);
  const [orbArriving, setOrbArriving] = useState(false);
  const [recentScrolled, setRecentScrolled] = useState(false);
  const recentListRef = useRef(null);
  const [dialog, setDialog] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [report, setReport] = useState(null);
  const [reported, setReported] = useState(() => new Set());
  const [signals, setSignals] = useState(null);
  const [pageKeyboard, setPageKeyboard] = useState(0);
  const chat = useScoutChat({ open, requestedId, onThreadChange, context, turnPath: dock ? '/ai/scout' : '/ai/scout/turns', inputRef, navigate, keepActiveThread, surface: dock ? 'dock' : 'page' });
  const { decide, deciding } = useScoutProposals({ chat, navigate, page: context.page, setNotice });
  const rows = chat.thread?.messages || [];
  const threadId = chat.thread?.id;
  const locked = Boolean(chat.pending || chat.loading || actionBusy || deciding);
  const emptyStart = !threadId && rows.length === 0 && !chat.pending && !chat.loading && !chat.stopped;
  const center = !dock && emptyStart;
  const dockStart = dock && emptyStart;
  const showStart = center || dockStart;

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open || !dockStart) setRecentScrolled(false);
  }, [open, dockStart]);

  // The full Scout page is inside the fixed shell, so follow the visual
  // viewport when the phone keyboard opens and keep the composer above it.
  useEffect(() => {
    if (dock || !open || typeof window === 'undefined' || !window.visualViewport) return undefined;
    const viewport = window.visualViewport;
    const update = () => {
      const covered = window.innerHeight - (viewport.height + viewport.offsetTop);
      setPageKeyboard(covered > 40 ? Math.round(covered) : 0);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [dock, open]);

  useEffect(() => {
    if (!newChatFocusRef.current || !center) return;
    newChatFocusRef.current = false;
    inputRef.current?.focus({ preventScroll: true });
  }, [center]);

  useEffect(() => {
    const focus = () => inputRef.current?.focus({ preventScroll: true });
    const fresh = () => {
      if (center) {
        chat.openThread(null);
        inputRef.current?.focus({ preventScroll: true });
        return;
      }
      // The old transcript composer unmounts on the switch to the empty state;
      // wait for the new composer before moving focus and opening the keyboard.
      newChatFocusRef.current = true;
      chat.openThread(null);
    };
    window.addEventListener('prose:scout-focus', focus);
    window.addEventListener('prose:scout-new-chat', fresh);
    return () => {
      window.removeEventListener('prose:scout-focus', focus);
      window.removeEventListener('prose:scout-new-chat', fresh);
    };
  }, [chat, center]);

  // Live workspace signals for the empty canvas: real review blockers, exam
  // gaps, drafts and ideation rather than generic onboarding filler.
  useEffect(() => {
    if (!open || !center) return undefined;
    let cancelled = false;
    Promise.resolve(api.get('/ai/scout/signals', { params: { page: context.page || '/scout' } }))
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res?.data?.suggestions) ? res.data.suggestions : [];
        setSignals(rows);
      })
      .catch(() => { if (!cancelled) setSignals([]); });
    return () => { cancelled = true; };
  }, [open, center, context.page]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const copy = async (text) => {
    chat.setError('');
    try {
      await copyScoutText(text);
      setNotice('Copied');
      return true;
    } catch {
      chat.setError('Could not copy.');
      return false;
    }
  };
  // Capture the empty-state orb and composer before the send switches the
  // view. The layout effect below FLIPs the real composer down and flies a
  // snapshot of the hero orb into the thinking orb instead of swapping them.
  const beginStartTransition = () => {
    if (!showStart || locked || chat.disabled) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const root = rootRef.current;
    const hero = root?.querySelector('.scout-start .scout-hero');
    const sourceOrb = hero?.querySelector('svg') || hero;
    const composerEl = composerWrapRef.current;
    const orbRect = sourceOrb?.getBoundingClientRect?.();
    const composerRect = composerEl?.getBoundingClientRect?.();
    if (!orbRect || orbRect.width < 2 || orbRect.height < 2) return;
    let orbHtml = '';
    try {
      const clone = sourceOrb.cloneNode(true);
      clone.setAttribute('width', '100%');
      clone.setAttribute('height', '100%');
      clone.setAttribute('style', 'display:block;width:100%;height:100%;');
      if (clone.classList) clone.classList.remove('scout-hero-orb', 'scout-thinking-orb__svg');
      clone.setAttribute('aria-hidden', 'true');
      clone.removeAttribute('role');
      clone.removeAttribute('aria-label');
      orbHtml = clone.outerHTML;
    } catch {
      return;
    }
    if (!orbHtml) return;
    const heroStyle = hero && typeof window.getComputedStyle === 'function' ? window.getComputedStyle(hero) : null;
    const maskImage = heroStyle
      ? [heroStyle.maskImage, heroStyle.webkitMaskImage].find((value) => value && value !== 'none') || ''
      : '';
    setOrbArriving(true);
    setOrbFlight({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      orbHtml,
      color: heroStyle?.color || '',
      maskImage,
      orbRect: { left: orbRect.left, top: orbRect.top, width: orbRect.width, height: orbRect.height },
      composerRect: composerRect && composerRect.width ? { left: composerRect.left, top: composerRect.top } : null,
    });
  };
  const draftContext = () => {
    const proposal = [...rows].reverse().map((row) => row.trace?.payload).find((payload) => ['draft', 'draft-problem'].includes(payload?.type) && payload.statement);
    return proposal ? { ...proposal, latex: proposal.statement } : null;
  };
  const send = (sending = chat.attachments) => {
    if (!locked && !chat.disabled && (chat.draft.trim() || sending.length)) beginStartTransition();
    return chat.send({
      workingDraft: draftContext(),
      attachments: sending,
    });
  };
  const revisionFor = (row, mode) => {
    const index = rows.indexOf(row);
    return { mode, messageId: row.id, expectedTailId: rows.at(-1)?.id, discardLater: index + (mode === 'edit' ? 2 : 1) < rows.length };
  };
  const retry = (row) => {
    const revision = revisionFor(row, 'retry');
    if (revision.discardLater) setDialog({ kind: 'retry', revision });
    else void chat.send({ revision });
  };
  const submitDialog = async (event) => {
    event.preventDefault();
    if (actionBusy || !dialog) return;
    if (dialog.kind === 'edit' && scoutMessageLimitState(dialog.text.length).over) return;
    const targetId = dialog.targetId || threadId;
    const { kind, revision, text = '' } = dialog;
    if (kind === 'rename' || kind === 'delete') {
      setActionBusy(true);
      try {
        const success = kind === 'rename'
          ? await chat.manage(targetId, { title: text.trim() })
          : await chat.manage(targetId);
        if (success) setDialog(null);
      } finally {
        setActionBusy(false);
      }
      return;
    }
    // Retry and edit start a streamed turn; close the modal first so the
    // composer's Stop control stays reachable while the reply runs.
    setDialog(null);
    await chat.send({ revision, message: text });
  };
  useLayoutEffect(() => {
    if (!orbFlight) return undefined;
    const root = rootRef.current;
    const composerEl = composerWrapRef.current;
    const flightEl = typeof document !== 'undefined' ? document.querySelector('.scout-orb-flight') : null;
    const targetWrapper = root?.querySelector('.scout-thinking-orb');
    const targetOrb = targetWrapper?.querySelector('svg') || targetWrapper;
    const animations = [];
    let flightAnimated = false;
    if (composerEl && typeof composerEl.animate === 'function' && orbFlight.composerRect) {
      const to = composerEl.getBoundingClientRect();
      const dx = orbFlight.composerRect.left - to.left;
      const dy = orbFlight.composerRect.top - to.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        animations.push(composerEl.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
          { duration: 520, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' }
        ));
      }
    }
    if (flightEl && typeof flightEl.animate === 'function' && targetOrb) {
      const to = targetOrb.getBoundingClientRect();
      const from = orbFlight.orbRect;
      if (to.width > 0 && to.height > 0) {
        const dx = to.left + to.width / 2 - (from.left + from.width / 2);
        const dy = to.top + to.height / 2 - (from.top + from.height / 2);
        const scale = Math.max(0.02, Math.min(to.width / from.width, to.height / from.height));
        const { keyframes, options } = orbFlightAnimation(dx, dy, scale);
        animations.push(flightEl.animate(keyframes, options));
        flightAnimated = true;
      }
    }
    let done = false;
    let crossfadeTimer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (crossfadeTimer !== null) window.clearTimeout(crossfadeTimer);
      setOrbFlight(null);
      setOrbArriving(false);
    };
    if (!animations.length) {
      finish();
      return undefined;
    }
    // Fade the real thinking orb in while the flight fades out at the target;
    // it is fully visible by the time the snapshot is removed.
    if (flightAnimated) {
      crossfadeTimer = window.setTimeout(() => {
        if (!done) setOrbArriving(false);
      }, ORB_CROSSFADE_AT_MS);
    }
    let remaining = animations.length;
    animations.forEach((anim) => {
      anim.addEventListener?.('finish', () => {
        remaining -= 1;
        if (remaining <= 0) finish();
      }, { once: true });
    });
    const timer = window.setTimeout(finish, 1250);
    return () => {
      done = true;
      window.clearTimeout(timer);
      if (crossfadeTimer !== null) window.clearTimeout(crossfadeTimer);
      animations.forEach((anim) => { try { anim.cancel(); } catch { /* detached */ } });
    };
  }, [orbFlight]);

  if (!open) return null;

  const keyboard = keyboardInset || pageKeyboard;
  const starters = dock ? [] : suggestionsFor(context.page, 3);
  const composer = (
    <div className="scout-composer-wrap" ref={composerWrapRef}>
      {chat.error && !dialog ? <p className="scout-status text-bad" role="alert">{chat.error}</p> : null}
      {notice ? <p className="scout-status" role="status">{notice}</p> : null}
      <ScoutComposer inputRef={inputRef} draft={chat.draft} setDraft={chat.setDraft} onSend={send}
        onStop={chat.stop} canStop={Boolean(chat.pending)}
        busy={locked} disabled={chat.disabled} hasMessages={Boolean(rows.length || chat.pending || chat.stopped)}
        attachments={chat.attachments} setAttachments={chat.setAttachments} />
    </div>
  );

  const copyThread = async (row) => {
    chat.setError('');
    try {
      let messages = row.id === threadId ? rows : [];
      if (row.id !== threadId) {
        const { data } = await api.get(`/ai/scout/threads/${encodeURIComponent(row.id)}`);
        messages = data?.thread?.messages || [];
      }
      await copyScoutText(messages.map((item) => `**${item.role === 'user' ? 'You' : 'Scout'}**\n\n${messageText(item.trace, item.content)}`).join('\n\n---\n\n'));
      setNotice('Copied');
    } catch {
      chat.setError('Could not copy.');
    }
  };
  const threadAction = (action, row) => {
    if (!row?.id) return;
    if (action === 'rename') setDialog({ kind: 'rename', text: row.title || '', targetId: row.id, targetTitle: row.title || '' });
    else if (action === 'delete') setDialog({ kind: 'delete', targetId: row.id, targetTitle: row.title || '' });
    else if (action === 'copy') void copyThread(row);
    else if (action === 'pin') void chat.manage(row.id, { pinned: !row.pinnedAt });
    else if (action === 'archive') void chat.manage(row.id, { archived: !row.archivedAt });
    else if (action === 'open') chat.openThread(row.id);
  };
  const contextSummary = originContextLabel(context) || contextLabel(context.page, context);
  const header = <ScoutHeader
    chat={chat} dock={dock} onMinimize={onClose} onClose={onDismiss || onClose}
    onExpand={() => onExpand?.(threadId)}
    onRename={() => threadAction('rename', chat.thread)}
    onDelete={() => threadAction('delete', chat.thread)}
    onCopy={() => void copyThread(chat.thread)}
    onPin={() => threadAction('pin', chat.thread)}
    onArchive={() => threadAction('archive', chat.thread)}
    onThreadAction={threadAction}
  />;
  const titles = { rename: 'Rename chat', delete: 'Delete chat?', edit: 'Edit message', retry: 'Retry reply?' };
  const labels = { rename: 'Save', delete: 'Delete chat', edit: 'Save and resend', retry: 'Retry' };
  const hasField = dialog?.kind === 'edit' || dialog?.kind === 'rename';
  const dialogEditLimit = dialog?.kind === 'edit' ? scoutMessageLimitState(dialog.text.length) : null;
  const retryQuestion = dialog?.kind === 'retry'
    ? rows[rows.findIndex((row) => row.id === dialog.revision?.messageId) - 1]
    : null;
  const retryContext = retryQuestion ? originContextLabel(retryQuestion.trace?.context) : '';
  const descriptionParts = [];
  if (dialog?.kind === 'delete') {
    descriptionParts.push(`This removes “${dialog.targetTitle || chat.thread?.title || 'this chat'}” from your history.`);
  } else {
    if (dialog?.kind === 'retry' && retryContext) descriptionParts.push(`This retries your question with ${retryContext} attached.`);
    if (dialog?.revision?.discardLater) descriptionParts.push('This replaces the reply and removes all later messages.');
  }
  const description = descriptionParts.join(' ');
  const recentDockChats = chat.threads.length ? (
    <div className="scout-dock-recent" data-scout="recent" ref={recentListRef}
      onScroll={(event) => { if (event.currentTarget.scrollTop > 0) setRecentScrolled(true); }}>
      <p className="scout-recent-label">Recent chats</p>
      {chat.threads.slice(0, 5).map((row) => (
        <div key={row.id} className="scout-recent-row">
          <button type="button" className="scout-recent-open" onClick={() => chat.openThread(row.id)}>
            <span className="truncate">{row.title}</span>
            {recentTime(row.lastMessageAt) ? <small>{recentTime(row.lastMessageAt)}</small> : null}
          </button>
          <button type="button" className="scout-recent-remove" aria-label={`Delete ${row.title}`}
            onClick={() => setDialog({ kind: 'delete', targetId: row.id, targetTitle: row.title })}>
            <X size={12} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  ) : null;

  const dockFloating = Boolean(dock && dockGeometry);
  const rootClass = [
    dock ? 'v2-scout scout-surface' : 'scout-page scout-surface',
    dockFloating ? 'is-floating' : '',
    dockInteraction ? 'is-interacting' : '',
  ].filter(Boolean).join(' ');
  const rootStyle = {
    ...(keyboard ? { '--scout-keyboard': `${keyboard}px` } : {}),
    ...(dockFloating ? {
      position: 'fixed',
      left: `${dockGeometry.left}px`,
      top: `${dockGeometry.top}px`,
      width: `${dockGeometry.width}px`,
      height: `${dockGeometry.height}px`,
      right: 'auto',
      bottom: 'auto',
      maxWidth: 'none',
      maxHeight: 'none',
    } : {}),
  };
  const hasRootStyle = Object.keys(rootStyle).length > 0;

  return (
    <div ref={rootRef} className={rootClass}
      data-scout={dock ? 'dock' : undefined} data-page={dock ? undefined : 'scout'}
      data-dock-floating={dockFloating ? '1' : undefined}
      data-dock-interaction={dockInteraction || undefined}
      data-orb-arriving={orbArriving ? '1' : undefined}
      role={dock ? 'dialog' : undefined} aria-label={dock ? 'Scout' : undefined}
      style={hasRootStyle ? rootStyle : undefined}>
      <TooltipProvider delayDuration={280}>
        {dock ? (
          <header className="scout-dock-header" onPointerDown={onDockHeaderPointerDown}>
            {onDockHeaderPointerDown ? (
              <span className="scout-dock-grip" data-scout="dock-grip" aria-hidden="true">
                <GripVertical size={13} strokeWidth={1.8} />
              </span>
            ) : null}
            {header}
          </header>
        ) : <Header title="Scout" className="scout-page-header" showDemoButton={false} crumbs={header} />}
        {!showStart ? (
          <ScoutTranscript key={threadId || 'new'} chat={chat} locked={locked || chat.disabled} navigate={navigate}
            onSaveEdit={(row, message) => chat.send({ revision: revisionFor(row, 'edit'), message })}
            onSaveStopped={(message) => chat.resendStopped({ message, workingDraft: draftContext() })}
            onDeleteMessage={(row) => {
              const index = rows.indexOf(row);
              return chat.send({ revision: {
                mode: 'delete', messageId: row.id,
                expectedTailId: rows.at(-1)?.id,
                discardLater: index + 2 < rows.length,
              } });
            }}
            onRetry={retry} onCopy={copy} onReport={setReport} reported={reported} decide={decide} />
        ) : null}
        {center ? (
          <div className="scout-start">
            <div className="scout-stage">
              <div className="scout-hero" aria-hidden="true">
                <Orb state="idle" variant="default" size={480} density={1.25} dotSize={0.85} speed={0.55} render={heroDots} label="Scout ready" className="scout-hero-orb" />
              </div>
              {contextSummary ? <p className="scout-context-pill" data-scout="context-pill">{contextSummary}</p> : null}
              {composer}
            </div>
            {(() => {
              const rows = Array.isArray(signals) && signals.length ? signals : starters;
              if (!rows.length) return null;
              const kind = context.page || '';
              return (
                <div className="scout-suggestions" aria-label="Workspace signals">
                  {rows.map((item) => {
                    const Icon = SIGNAL_ICONS[item.icon] || STARTER_ICONS[String(kind).includes('exam') ? 'exam' : 'other'] || Lightbulb;
                    return (
                      <button key={item.id || item.label} type="button" className="scout-suggestion scout-suggestion-signal" data-scout="suggestion"
                        disabled={chat.disabled} onClick={() => { beginStartTransition(); void chat.send({ message: item.message }); }}>
                        <Icon size={15} aria-hidden className="scout-suggestion-mark" />
                        <span className="scout-suggestion-label">{item.label}</span>
                        {item.detail ? <span className="scout-suggestion-detail">{item.detail}</span> : null}
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        ) : null}
        {dockStart ? (
          <div className={`scout-start scout-start--dock${recentScrolled ? ' is-recent-scrolled' : ''}`}
            data-scout="dock-start" data-recent-scrolled={recentScrolled ? '1' : undefined}
            onWheel={(event) => {
              if (event.deltaY > 0) setRecentScrolled(true);
              else if (event.deltaY < 0 && (recentListRef.current?.scrollTop || 0) <= 0) setRecentScrolled(false);
            }}>
            <div className="scout-dock-hero-area">
              <div className="scout-hero scout-hero--dock" aria-hidden="true">
                <Orb state="idle" variant="default" size={168} density={1.25} dotSize={0.85} speed={0.55} render={heroDots} label="Scout ready" className="scout-hero-orb" />
              </div>
              <p className="scout-dock-hero-title">What are we working on today?</p>
            </div>
            {recentDockChats}
            <div className="scout-bottom">{composer}</div>
          </div>
        ) : null}
        {!showStart ? <div className="scout-bottom">{composer}</div> : null}
        {dialog ? <Dialog open onOpenChange={(next) => { if (!next && !actionBusy) { setDialog(null); chat.setError(''); } }}>
          <DialogContent aria-describedby={description ? undefined : null} onOpenAutoFocus={dialog.kind === 'delete' ? (event) => {
            const cancel = event.currentTarget.querySelector('[data-scout-cancel]');
            if (cancel) { event.preventDefault(); cancel.focus(); }
          } : undefined}>
            <DialogHeader>
              <DialogTitle>{titles[dialog.kind]}</DialogTitle>
              {description ? <DialogDescription>{description}</DialogDescription> : null}
            </DialogHeader>
            <form className="grid gap-3" onSubmit={submitDialog}>
              {hasField ? (dialog.kind === 'rename'
                ? <Input aria-label="Thread title" value={dialog.text} maxLength={80} onChange={(event) => setDialog({ ...dialog, text: event.target.value })} />
                : <Textarea aria-label="Message" className="min-h-[110px] rounded-md border border-border p-2" value={dialog.text}
                    aria-invalid={dialogEditLimit?.over || undefined}
                    onChange={(event) => setDialog({ ...dialog, text: event.target.value })} />) : null}
              {dialog.kind === 'edit' && dialogEditLimit?.visible ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ScoutCharCount length={dialog.text.length} />
                  {dialogEditLimit.over ? <p className="text-xs text-bad" role="alert">{SCOUT_MESSAGE_LIMIT_ERROR}</p> : null}
                </div>
              ) : null}
              {chat.error ? <p className="text-xs text-bad" role="alert">{chat.error}</p> : null}
              <DialogFooter>
                <Button data-scout-cancel="" variant="ghost" size="sm" disabled={actionBusy} onClick={() => { setDialog(null); chat.setError(''); }}>Cancel</Button>
                <Button type="submit" variant={dialog.kind === 'delete' ? 'destructive' : 'default'} size="sm"
                  disabled={actionBusy || (hasField && !dialog.text.trim()) || (dialog.kind === 'edit' && Boolean(dialogEditLimit?.over))}>{actionBusy ? 'Working…' : labels[dialog.kind]}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog> : null}
        {report ? <ScoutReport turnId={report} onClose={() => setReport(null)} onReported={(id) => {
          setReported((prev) => new Set(prev).add(id));
          setReport(null);
        }} /> : null}
        {typeof document !== 'undefined' && orbFlight ? createPortal(
          <div className="scout-orb-flight" aria-hidden="true"
            style={{
              left: `${orbFlight.orbRect.left}px`, top: `${orbFlight.orbRect.top}px`,
              width: `${orbFlight.orbRect.width}px`, height: `${orbFlight.orbRect.height}px`,
              color: orbFlight.color || undefined,
              ...(orbFlight.maskImage ? { maskImage: orbFlight.maskImage, WebkitMaskImage: orbFlight.maskImage } : {}),
            }}>
            <div className="scout-orb-flight__inner" dangerouslySetInnerHTML={{ __html: orbFlight.orbHtml }} />
          </div>,
          document.body
        ) : null}
      </TooltipProvider>
      {dock && onDockResizePointerDown ? (
        <>
          {['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((direction) => (
            <div
              key={direction}
              className={`scout-dock-resize scout-dock-resize--${direction}`}
              data-resize={direction}
              aria-hidden="true"
              onPointerDown={onDockResizePointerDown(direction)}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}
