import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../utils/api.js';
import { getThemePreference, setThemePreference } from '../theme.js';
import { SCOUT_MESSAGE_LIMIT, SCOUT_MESSAGE_LIMIT_ERROR } from './scoutMessageLimit.js';
import { clearScoutThreadUnread } from './scoutUnread.js';

const ROOT = '/ai/scout/threads';
const CHANGED = 'prose:scout-threads-changed';
const ACTIVE = 'prose:scout-active';
const ACTIVE_KEY = 'prose.scout.activeThread';
const threadPath = (id) => `${ROOT}/${encodeURIComponent(id)}`;
export const scoutError = (err, fallback) => {
  const error = err?.response?.data?.error;
  return error?.message || (typeof error === 'string' ? error : null) || err?.response?.data?.message || fallback;
};

const waitForRetry = (ms, signal) => new Promise((resolve, reject) => {
  if (!signal) {
    setTimeout(resolve, ms);
    return;
  }
  const abortError = () => {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
  };
  if (signal.aborted) {
    reject(abortError());
    return;
  }
  let timer = null;
  const onAbort = () => {
    if (timer !== null) clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    reject(abortError());
  };
  timer = setTimeout(() => {
    signal.removeEventListener('abort', onAbort);
    resolve();
  }, ms);
  signal.addEventListener('abort', onAbort, { once: true });
});

const openEditProposalRow = (messages = []) => {
  const rows = Array.isArray(messages) ? messages : [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row) continue;
    if (row.role === 'user') return null;
    if (row.role !== 'assistant') continue;
    const payload = row.trace?.payload;
    const isEdit = row.trace?.proposal === 'problem-edit' || payload?.type === 'problem-edit';
    if (!isEdit) continue;
    const proposalId = row.id ? `${row.id}:0` : '';
    const decision = proposalId ? row.actions?.[proposalId]?.decision : null;
    if (decision) return null;
    return proposalId ? row : null;
  }
  return null;
};

export function useScoutChat({ open, requestedId, onThreadChange, context, turnPath, inputRef, navigate = null, keepActiveThread = false, surface = 'page' }) {
  const [thread, setThread] = useState(null);
  const [threads, setThreads] = useState([]);
  const [pending, setPending] = useState(null);
  const [stopped, setStopped] = useState(null);
  const [streaming, setStreaming] = useState('');
  const [timeline, setTimeline] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [disabled, setDisabled] = useState(false);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const threadRef = useRef(null);
  threadRef.current = thread;
  const openRef = useRef(open);
  openRef.current = open;
  const seq = useRef(0);
  const listSeq = useRef(0);
  const lock = useRef(false);
  const source = useRef(Symbol('scout-chat'));
  const timelineSeq = useRef(0);
  const timelineRef = useRef([]);
  const streamingRef = useRef('');
  streamingRef.current = streaming;
  const activeRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadThreads = useCallback(async () => {
    const run = ++listSeq.current;
    try {
      const { data } = (await api.get(ROOT)) || {};
      if (run === listSeq.current) setThreads(Array.isArray(data?.threads) ? data.threads : []);
    } catch (err) {
      if (run !== listSeq.current) return;
      if (err?.response?.status === 403) setDisabled(true);
      setError(scoutError(err, 'Could not load chats.'));
    }
  }, []);

  const readThread = useCallback(async (id) => {
    const run = ++seq.current;
    setThread(null);
    setStopped(null);
    setLoading(Boolean(id));
    setError('');
    if (id) clearScoutThreadUnread(id);
    timelineRef.current = [];
    setTimeline([]);
    if (!id) return;
    try {
      const { data } = (await api.get(threadPath(id))) || {};
      if (run === seq.current) setThread(data?.thread || null);
    } catch (err) {
      if (run !== seq.current) return;
      if (err?.response?.status === 404) {
        try { window.localStorage.removeItem(ACTIVE_KEY); } catch { /* private mode */ }
        selected.current = null;
        setThread(null);
        setError('');
        window.dispatchEvent(new Event('prose:scout-active-cleared'));
        if (mountedRef.current) onThreadChange?.(null);
        return;
      }
      if (err?.response?.status === 403) setDisabled(true);
      setError(scoutError(err, 'Could not open chat.'));
    } finally {
      if (run === seq.current) setLoading(false);
    }
  }, []);

  // The full page owns its selection in the URL, including browser Back/Forward.
  // A request we just saved already has its transcript and needs no second read.
  const selected = useRef(null);
  const keepActiveRef = useRef(keepActiveThread);
  keepActiveRef.current = keepActiveThread;
  const select = useCallback((id, meta = {}) => {
    selected.current = id;
    if (id) clearScoutThreadUnread(id);
    try {
      if (id) window.localStorage.setItem(ACTIVE_KEY, id);
      else if (!keepActiveRef.current) window.localStorage.removeItem(ACTIVE_KEY);
    } catch { /* private mode */ }
    // Keep the bottom bar's recent-chat pills on the chat that is open,
    // including when a new chat clears it. A mini-chat opened over an open
    // Scout page chat leaves that page chat's pill in place until it has a
    // thread of its own.
    if (id) window.dispatchEvent(new CustomEvent(ACTIVE, { detail: { id, ...(meta?.created ? { created: true } : {}) } }));
    else if (!keepActiveRef.current) window.dispatchEvent(new Event('prose:scout-active-cleared'));
    if (mountedRef.current) onThreadChange?.(id);
  }, [onThreadChange]);
  useEffect(() => {
    if (requestedId === undefined || selected.current === requestedId) return;
    select(requestedId);
    // Starting a fresh chat (requestedId null) keeps the unsent composer
    // draft; only opening a different saved thread resets it.
    if (requestedId) setDraft('');
    setAttachments([]);
    void readThread(requestedId);
  }, [requestedId, readThread, select]);
  // A fresh chat (no requested thread) clears an active thread left over from
  // a previous session or page, so the bottom bar never shows an older title.
  useEffect(() => {
    if (!open || requestedId || keepActiveThread) return;
    if (selected.current !== null) return;
    let stored = '';
    try { stored = window.localStorage.getItem(ACTIVE_KEY) || ''; } catch { /* private mode */ }
    if (stored) select(null);
  }, [open, requestedId, select, keepActiveThread]);

  useEffect(() => {
    if (open) void loadThreads();
    else setAttachments([]);
  }, [open, loadThreads]);

  // The full Scout page starts a new chat when the page or problem changes.
  // An open dock keeps its thread across route changes: the next turn still
  // sends the new page context, while the transcript stays where it was.
  const contextKey = `${context?.page || ''}:${context?.problem?.id || context?.problemId || ''}`;
  const contextKeyRef = useRef(contextKey);
  useEffect(() => {
    if (contextKeyRef.current === contextKey) return;
    contextKeyRef.current = contextKey;
    if (surface === 'dock') return;
    // A closed page leaves the selection to the full page's Scout chat.
    if (!open) return;
    if (lock.current) return;
    if (selected.current) select(null);
    setPending(null);
    setStopped(null);
    streamingRef.current = '';
    setStreaming('');
    setAttachments([]);
    timelineRef.current = [];
    setTimeline([]);
    void readThread(null);
  }, [open, contextKey, readThread, select, surface]);

  const broadcast = useCallback((id, change) => {
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: { id, ...change, source: source.current } }));
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    const changed = ({ detail }) => {
      if (detail?.source === source.current) return;
      if (open) void loadThreads();
      if (!detail?.id || selected.current !== detail.id || lock.current) return;
      if (detail.deleted) {
        select(null);
        setDraft('');
        setAttachments([]);
        setStopped(null);
        void readThread(null);
      } else if (detail.thread) {
        setThread(detail.thread);
      } else {
        void readThread(detail.id);
      }
    };
    window.addEventListener(CHANGED, changed);
    return () => window.removeEventListener(CHANGED, changed);
  }, [open, loadThreads, readThread, select]);

  // Publishing a problem from Write Problem retargets saved Write-origin
  // messages on the server. Refresh the open chat so its context eyebrow shows
  // the new problem code without a reload.
  useEffect(() => {
    const published = () => {
      const id = threadRef.current?.id;
      if (!id) return;
      Promise.resolve(api.get(threadPath(id)))
        .then(({ data }) => {
          const next = data?.thread;
          if (!next) return;
          setThread((current) => (current?.id === id ? next : current));
          window.dispatchEvent(new CustomEvent(CHANGED, { detail: { id, thread: next, source: source.current } }));
        })
        .catch(() => {});
    };
    window.addEventListener('prose:scout-problem-published', published);
    return () => window.removeEventListener('prose:scout-problem-published', published);
  }, []);

  const stop = useCallback(() => {
    const active = activeRef.current;
    if (!active) return false;
    activeRef.current = null;
    seq.current += 1;
    active.cancel();
    lock.current = false;
    // Keep what was on screen as a quiet stopped turn. The composer draft and
    // any attachments typed while waiting stay exactly as they are.
    const stoppedTurn = active.revision ? null : {
      text: active.outgoing || active.text || '',
      attachments: Array.isArray(active.images) ? active.images : [],
      content: streamingRef.current || '',
      timeline: [...timelineRef.current],
    };
    setPending(null);
    streamingRef.current = '';
    setStreaming('');
    timelineRef.current = [];
    setTimeline([]);
    setError('');
    if (active.revision) {
      setStopped(null);
      if (active.previousThread) setThread(active.previousThread);
    } else {
      setStopped(stoppedTurn);
    }
    return true;
  }, []);

  const openThread = (id) => {
    if (lock.current && !stop()) return;
    select(id);
    // New Chat must not wipe text the member is still composing; attachments
    // still start fresh for the new chat.
    if (id) setDraft('');
    setAttachments([]);
    setStopped(null);
    setError('');
    void readThread(id);
    if (!id) inputRef.current?.focus();
  };

  const applyAction = (action) => {
    // UI side effects apply even when the sending surface unmounted (for
    // example a full-page turn that finished after the member changed tabs or
    // routes), so theme changes and toggles still stick.
    if (!action || typeof action !== 'object') return;
    if (Array.isArray(action.sideEffects)) action.sideEffects.forEach(applyAction);
    if (action.type === 'set_theme') {
      setThemePreference(action.preference === 'light' ? 'light' : action.preference === 'system' ? 'system' : 'dark');
    } else if (action.type === 'toggle_theme') {
      setThemePreference(getThemePreference() === 'dark' ? 'light' : 'dark');
    } else if (action.type === 'toggle_sidebar') {
      window.dispatchEvent(new Event('prose:toggle-sidebar'));
    } else if (action.type === 'open_live_chat') {
      window.dispatchEvent(new Event('prose:open-chat'));
    } else if (action.type === 'navigate' && Array.isArray(action.sideEffects) && action.sideEffects.length && typeof navigate === 'function' && typeof action.path === 'string' && /^\/(?!\/)/.test(action.path)) {
      // A compound turn already chose its destination; a single tool step
      // never navigates without the member pressing its Go-to button.
      navigate(action.path);
    }
  };

  const updateTimelineTool = (previous, frame, phase) => {
    const toolCallId = frame?.toolCallId ? String(frame.toolCallId) : '';
    const error = frame?.error || (typeof frame?.output?.error === 'string' ? frame.output.error : null);
    const index = toolCallId ? previous.findIndex((row) => row.kind === 'tool' && row.toolCallId === toolCallId) : -1;
    if (index !== -1) {
      const next = [...previous];
      next[index] = {
        ...next[index],
        phase,
        toolName: String(frame.toolName || next[index].toolName || 'tool'),
        ...(frame.input ? { input: frame.input } : {}),
        ...(frame.output !== undefined ? { output: frame.output } : {}),
        error: error || null,
      };
      return next;
    }
    timelineSeq.current += 1;
    return [...previous, {
      kind: 'tool',
      id: toolCallId || `tool-${timelineSeq.current}`,
      toolCallId,
      phase,
      toolName: String(frame?.toolName || 'tool'),
      input: frame?.input || null,
      output: frame?.output ?? null,
      error: error || null,
    }].slice(-40);
  };

  const pushTimeline = (updater) => {
    const next = typeof updater === 'function' ? updater(timelineRef.current) : updater;
    timelineRef.current = next;
    setTimeline(next);
  };

  const send = async ({ message = draft, revision = null, workingDraft, editRevision = null, attachments: suppliedAttachments = attachments, resendStopped = false } = {}) => {
    const rawMessage = String(message ?? '');
    if (!['retry', 'delete'].includes(revision?.mode) && rawMessage.length > SCOUT_MESSAGE_LIMIT) {
      setError(SCOUT_MESSAGE_LIMIT_ERROR);
      return false;
    }
    const text = rawMessage.trim();
    const images = Array.isArray(suppliedAttachments) ? suppliedAttachments.filter((item) => item?.dataUrl) : [];
    const outgoing = text || (images.length && !revision ? 'Please look at the attached image.' : '');
    if ((!outgoing && !['retry', 'delete'].includes(revision?.mode)) || lock.current || loading || disabled) return false;
    const id = thread?.id;
    const run = ++seq.current;
    lock.current = true;
    const previousThread = thread;
    const previousStopped = stopped;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let abortedByUser = false;
    activeRef.current = {
      run,
      text,
      outgoing: revision ? '' : outgoing,
      images,
      revision,
      previousThread,
      cancel: () => {
        abortedByUser = true;
        try { controller?.abort(); } catch { /* already stopped */ }
      },
    };
    // Edit/retry replaces the old turn; drop it from the view at once so the
    // old reply and its tool trace never sit beside the new pending message.
    if (revision && ['edit', 'retry'].includes(revision.mode) && thread?.messages) {
      const index = thread.messages.findIndex((row) => row.id === revision.messageId);
      if (index >= 0) {
        setThread({ ...thread, messages: thread.messages.slice(0, index) });
      }
    }
    // A new message leaves an open Draft edit proposal unanswered at once,
    // even if the turn fails or stops: grey the old card locally while keeping
    // it in the chat and in history.
    if (!revision && !editRevision) {
      const openEdit = openEditProposalRow(thread?.messages);
      if (openEdit) {
        const proposalId = `${openEdit.id}:0`;
        setThread({
          ...thread,
          messages: thread.messages.map((row) => (row.id === openEdit.id
            ? { ...row, actions: { ...(row.actions || {}), [proposalId]: { decision: 'unanswered', implicit: true } } }
            : row)),
        });
      }
    }
    setStopped(null);
    setPending({
      text: revision ? (revision.mode === 'edit' ? text : '') : outgoing,
      attachments: revision ? [] : images,
    });
    streamingRef.current = '';
    setStreaming('');
    timelineRef.current = [];
    setTimeline([]);
    setError('');
    if (!revision && !resendStopped) {
      setDraft('');
      setAttachments([]);
    }
    let appliedLive = false;
    let succeeded = false;
    try {
      const contextPayload = {
        ...context,
        ...(!revision && workingDraft && !context?.draft ? { draft: workingDraft } : {}),
        ...(!revision && editRevision && typeof editRevision === 'object' ? { editRevision } : {}),
      };
      if (!contextPayload.page && typeof window !== 'undefined' && window.location?.pathname) {
        contextPayload.page = window.location.pathname;
      }
      const payload = {
        ...(id ? { threadId: id } : {}),
        ...(revision ? { revision } : {}),
        ...(['retry', 'delete'].includes(revision?.mode) ? {} : { message: outgoing }),
        ...(!revision && images.length ? { attachments: images.map(({ id: imageId, name, type, size, dataUrl }) => ({ id: imageId, name, type, size, dataUrl })) } : {}),
        reasoningEffort: 'high',
        context: contextPayload,
      };
      const postTurn = async () => {
        if (typeof api.streamPost === 'function') {
          return api.streamPost(turnPath, payload, {
            onDelta: (chunk) => {
              if (run !== seq.current) return;
              setStreaming((previous) => {
                const next = `${previous}${chunk}`;
                streamingRef.current = next;
                return next;
              });
              pushTimeline((previous) => {
                const last = previous[previous.length - 1];
                if (last && last.kind === 'text') {
                  const next = [...previous];
                  next[next.length - 1] = { ...last, text: `${last.text}${chunk}` };
                  return next;
                }
                timelineSeq.current += 1;
                return [...previous, { kind: 'text', id: `text-${timelineSeq.current}`, text: chunk }].slice(-40);
              });
            },
            onEvent: ({ event, payload: frame }) => {
              if (run !== seq.current) return;
              if (event === 'client_action') {
                if (frame?.action) {
                  appliedLive = true;
                  applyAction(frame.action);
                }
                return;
              }
              if (event !== 'tool_start' && event !== 'tool_end') return;
              const phase = event === 'tool_start' ? 'start' : 'end';
              // Text from the previous step is already in the timeline; clear the
              // live buffer so Thinking… can sit below the finished tool row.
              if (event === 'tool_start') {
                streamingRef.current = '';
                setStreaming('');
              }
              pushTimeline((previous) => updateTimelineTool(previous, frame, phase));
            },
            signal: controller?.signal,
          });
        }
        return api.post(turnPath, payload);
      };
      let data;
      try {
        ({ data } = await postTurn());
      } catch (err) {
        const wait = Math.ceil(Number(err?.response?.headers?.['retry-after']));
        if (err?.response?.status !== 503 || !(wait > 0 && wait <= 5)) throw err;
        setPending({ text: revision ? '' : outgoing, attachments: revision ? [] : images, wait });
        await waitForRetry(wait * 1000, controller?.signal);
        if (run !== seq.current || abortedByUser) return false;
        setPending({ text: revision ? '' : outgoing, attachments: revision ? [] : images });
        streamingRef.current = '';
        setStreaming('');
        ({ data } = await postTurn());
      }
      if (abortedByUser) return false;
      setStreaming('');
      const nextId = data?.threadId || id;
      let saved = data?.thread?.messages ? data.thread : null;
      if (!saved && nextId) {
        // Compatibility with a server that returns only the thread ID.
        const opened = await Promise.resolve(api.get(threadPath(nextId))).catch(() => null);
        saved = opened?.data?.thread || null;
      }
      if (!saved && !revision && data?.reply) {
        saved = {
          id: nextId, title: thread?.title || outgoing.replace(/\s+/g, ' ').slice(0, 80),
          messages: [
            ...(thread?.messages || []), {
              id: `local-u-${run}`, role: 'user', content: outgoing,
              trace: images.length ? { attachments: images } : {},
            },
            { id: `local-a-${run}`, role: 'assistant', content: data.reply, trace: { turnId: data.turnId, ...(Array.isArray(data.timeline) && data.timeline.length ? { timeline: data.timeline } : {}) } },
          ],
        };
      }
      if (!saved) throw new Error('Missing saved reply');
      if (run !== seq.current) return false;
      let reply = [...saved.messages].reverse().find((row) => row.role === 'assistant');
      // Compatibility with a server that saved the reply without a timeline:
      // keep the live trace on the saved message instead of dropping it. Drop
      // the streamed final text item because the saved message content repeats it.
      if (reply && !(Array.isArray(reply.trace?.timeline) && reply.trace.timeline.length) && timelineRef.current.length) {
        const timelineForSaved = [...timelineRef.current];
        const last = timelineForSaved[timelineForSaved.length - 1];
        if (last?.kind === 'text' && String(last.text || '').trim() === String(reply.content || '').trim()) {
          timelineForSaved.pop();
        }
        const nextReply = { ...reply, trace: { ...reply.trace, timeline: timelineForSaved } };
        saved = { ...saved, messages: saved.messages.map((row) => row === reply ? nextReply : row) };
        reply = nextReply;
      }
      if (reply && (data?.proposal || data?.action)) {
        saved = { ...saved, messages: saved.messages.map((row) => row === reply ? {
          ...row, trace: {
            ...row.trace,
            ...(data.proposal ? { payload: data.proposal } : {}),
            ...(data.action ? { action: data.action.type, actionPath: data.action.path, actionLabel: data.action.label } : {}),
          },
        } : row) };
      }
      setThread(saved);
      if (nextId !== selected.current) select(nextId || null, { created: !id && Boolean(nextId) });
      if (nextId) broadcast(nextId, { thread: saved });
      // UI actions arrived as client_action frames while the turn ran; applying
      // the final aggregate again would toggle a theme or sidebar twice.
      if (!appliedLive) applyAction(data?.action || null);
      succeeded = true;
      try {
        if (nextId) window.dispatchEvent(new CustomEvent('prose:scout-message-sent', { detail: { id: nextId, surface } }));
      } catch { /* non-browser test environment */ }
      try {
        window.dispatchEvent(new CustomEvent('prose:scout-reply', {
          detail: { threadId: nextId || null, surface, mounted: mountedRef.current },
        }));
      } catch { /* non-browser test environment */ }
      return true;
    } catch (err) {
      const aborted = abortedByUser || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED';
      if (run !== seq.current) return false;
      if (aborted) {
        timelineRef.current = [];
        setTimeline([]);
        streamingRef.current = '';
        setError('');
        if (!revision) {
          if (resendStopped) setStopped(previousStopped);
          else {
            setDraft((current) => (String(current || '').trim() ? current : text));
            if (openRef.current && images.length) {
              setAttachments((current) => (current.length ? current : images));
            }
          }
        }
        if (revision && previousThread) setThread(previousThread);
        return false;
      }
      const wait = Number(err?.response?.headers?.['retry-after']);
      if (err?.response?.status === 403) setDisabled(true);
      setError(`${scoutError(err, 'Scout could not answer. Try again.')}${wait > 5 ? ` Try again in about ${Math.ceil(wait)}s.` : ''}`);
      if (!revision) {
        if (resendStopped) setStopped(previousStopped);
        else {
          setDraft(text);
          if (openRef.current && images.length) {
            setAttachments((current) => (current.length ? current : images));
          }
        }
      }
      if (revision && previousThread) setThread(previousThread);
      return false;
    } finally {
      if (run === seq.current) {
        lock.current = false;
        if (activeRef.current?.run === run) activeRef.current = null;
        setPending(null);
        setStreaming('');
        // A failed normal turn keeps its partial trace above the error; a
        // successful turn shows the saved trace, and a failed revision restores
        // the old thread without a stray live row.
        streamingRef.current = '';
        if (succeeded || revision || abortedByUser) {
          timelineRef.current = [];
          setTimeline([]);
        }
      }
    }
  };

  // Editing a stopped turn resends its message. Keep the composer draft and
  // attachments, and put the stopped turn back if the resend fails.
  const resendStopped = ({ message, workingDraft } = {}) => {
    if (!stopped) return Promise.resolve(false);
    return send({
      message,
      workingDraft,
      attachments: Array.isArray(stopped.attachments) ? stopped.attachments : [],
      resendStopped: true,
    });
  };

  const manage = async (id, patch) => {
    if (lock.current && !stop()) return false;
    lock.current = true;
    setError('');
    try {
      if (patch) {
        const { data } = (await api.patch(threadPath(id), patch)) || {};
        setThread((row) => row?.id === id ? { ...row, ...patch, ...data?.thread } : row);
        broadcast(id);
      } else {
        await api.delete(threadPath(id));
        if (selected.current === id) {
          select(null);
          setDraft('');
          setStopped(null);
          void readThread(null);
        }
        broadcast(id, { deleted: true });
      }
      return true;
    } catch (err) {
      setError(scoutError(err, patch ? 'Could not update chat.' : 'Could not delete chat.'));
      return false;
    } finally {
      lock.current = false;
    }
  };

  return { thread, setThread, threads, pending, stopped, loading, streaming, timeline, disabled, draft, setDraft, attachments, setAttachments, error, setError, send, resendStopped, stop, manage, openThread };
}
