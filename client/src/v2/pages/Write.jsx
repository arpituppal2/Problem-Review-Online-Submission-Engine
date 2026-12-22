import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Image as ImageIcon,
  Layers,
  Plus,
  Redo2,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import api from '../../utils/api.js';
import Header from '../shell/Header.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import TikzEditor from '../../components/TikzEditor.jsx';
import { parseDiagramsFromLatex } from '../../utils/problemDiagrams.js';
import { parseEmbeddedAttachments } from '../../utils/problemAttachments.jsx';
import { normalizeTikzSnippet } from '../../utils/tikzSnippet.js';
import { TagInput } from '../components/PropertyBar.jsx';
import { DraftHistoryDialog } from '../components/DraftHistory.jsx';
import { SkeletonDesk, useDelayedLoading } from '../ui/Skeleton.jsx';
import {
  draftKind,
  draftPreview,
  draftSnapshot,
  makeDraft,
  normalizeDraftFiles,
  recordDraftHistory,
  relativeDraftTime,
  seedDraftHistory,
} from '../lib/drafts.js';
import { setScoutLiveDraft } from '../scout/liveDraft.js';
import {
  BOX_HEIGHT_DEFAULT,
  BOX_HEIGHT_KEY,
  BOX_HEIGHT_MAX,
  BOX_HEIGHT_MIN,
  clampBoxHeight,
  clampSplit,
  SPLIT_MAX,
  SPLIT_MIN,
} from '../lib/editorLayout.js';

// Fix imports the same split geometry; the named export keeps the existing
// public surface the Write tests use.
export { clampSplit };

const META_SPLIT_DEFAULT = [45, 20, 35];
const META_SPLIT_MIN = 14;
const WRITE_SPLIT_DEFAULT = 50;

export const DIFFICULTY_TIERS = [
  { max: 3, key: 'easy', label: 'Easy' },
  { max: 6, key: 'medium', label: 'Medium' },
  { max: 8, key: 'hard', label: 'Hard' },
  { max: 10, key: 'olympiad', label: 'Olympiad' },
];

export const difficultyTier = (value) => {
  const level = Math.min(10, Math.max(1, Number(value) || 5));
  return DIFFICULTY_TIERS.find((tier) => level <= tier.max) || DIFFICULTY_TIERS[DIFFICULTY_TIERS.length - 1];
};

function resizeMetaSplit(current, boundary, delta) {
  const total = current[boundary] + current[boundary + 1];
  const next = Math.min(total - META_SPLIT_MIN, Math.max(META_SPLIT_MIN, current[boundary] + delta));
  return boundary === 0
    ? [next, total - next, current[2]]
    : [current[0], next, total - next];
}

export default function Write() {
  const { draftId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isDraft = Boolean(draftId);
  const [mobileView, setMobileView] = useState('write');
  const [draftFileId, setDraftFileId] = useState(draftId || null);
  const [displayId, setDisplayId] = useState(draftId || null);
  const [boxHeights, setBoxHeights] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(BOX_HEIGHT_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        return {
          problem: clampBoxHeight(saved.problem),
          solution: clampBoxHeight(saved.solution),
        };
      }
    } catch {
      /* preference is best-effort */
    }
    return { problem: BOX_HEIGHT_DEFAULT, solution: BOX_HEIGHT_DEFAULT };
  });

  useEffect(() => {
    try {
      localStorage.setItem(BOX_HEIGHT_KEY, JSON.stringify(boxHeights));
    } catch {
      /* preference is best-effort */
    }
  }, [boxHeights]);

  const [statement, setStatement] = useState('');
  const [solution, setSolution] = useState('');
  const [answer, setAnswer] = useState('');
  const [difficulty, setDifficulty] = useState(5);
  const [tags, setTags] = useState([]);
  const [notes, setNotes] = useState('');
  const [insertOpen, setInsertOpen] = useState(null);
  const [attachments, setAttachments] = useState([]);
  const [tikzBlocks, setTikzBlocks] = useState([]);
  const [tikzOpen, setTikzOpen] = useState(false);
  const [tikzTarget, setTikzTarget] = useState('problem');
  const [tikzEdit, setTikzEdit] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [draftHistory, setDraftHistory] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeEditor, setActiveEditor] = useState('problem');
  const [editorHistory, setEditorHistory] = useState({
    problem: { canUndo: false, canRedo: false },
    solution: { canUndo: false, canRedo: false },
  });
  const [loading, setLoading] = useState(Boolean(draftId));
  const showSkeleton = useDelayedLoading(loading);
  const [split, setSplit] = useState(() => {
    try {
      return clampSplit(localStorage.getItem('prose:write_split'));
    } catch {
      return WRITE_SPLIT_DEFAULT;
    }
  });
  const [splitResizing, setSplitResizing] = useState(false);
  const [metaSplit, setMetaSplit] = useState(META_SPLIT_DEFAULT);
  const [metaResizing, setMetaResizing] = useState(null);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [drafts, setDrafts] = useState([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState('');
  const fileRef = useRef(null);
  const splitHostRef = useRef(null);
  const metaRowRef = useRef(null);
  const draftsMenuRef = useRef(null);
  const splitElRef = useRef(null);
  const saveNoticeTimerRef = useRef(null);
  const saveDraftRef = useRef(null);
  const assetSeqRef = useRef(Date.now());
  const lastSavedRef = useRef('');
  const draftFilesRef = useRef(null);
  const scoutSessionKeyRef = useRef(null);
  if (scoutSessionKeyRef.current === null) scoutSessionKeyRef.current = makeDraft().id;
  const draftFileIdRef = useRef(draftId || null);
  const draftHistoryRef = useRef([]);
  const saveQueueRef = useRef(Promise.resolve());
  const problemEditorRef = useRef(null);
  const solutionEditorRef = useRef(null);

  const setHistoryState = (next) => {
    draftHistoryRef.current = next;
    setDraftHistory(next);
  };

  const resetDraft = () => {
    setDraftFileId(null);
    setDisplayId(null);
    draftFileIdRef.current = null;
    setStatement('');
    setSolution('');
    setAnswer('');
    setDifficulty(5);
    setTags([]);
    setNotes('');
    setAttachments([]);
    setTikzBlocks([]);
    setHistoryState([]);
    setHistoryOpen(false);
    setError('');
    setSaveNotice('');
  };

  function hydrateDraftFile(file) {
    const problem = file.problem || {};
    const fileId = file.id || draftFileIdRef.current || makeDraft().id;
    const loadedTags = (Array.isArray(file.tags) ? file.tags : []).filter(
      (tag) => tag && tag !== 'Uncategorized'
    );
    const parsedAttachments = parseEmbeddedAttachments(file.content || '', problem.solution || '');
    const parsedProblem = parseDiagramsFromLatex(parsedAttachments.cleanLatex);
    const parsedSolution = parseDiagramsFromLatex(parsedAttachments.cleanSolution);
    const loadedTikz = [
      ...parsedProblem.diagrams.map((diagram, index) => ({
        id: `tikz:${fileId}:problem:${index}`,
        order: index,
        code: diagram.code,
        title: diagram.title,
        destination: 'problem',
      })),
      ...parsedSolution.diagrams.map((diagram, index) => ({
        id: `tikz:${fileId}:solution:${index}`,
        order: parsedProblem.diagrams.length + index,
        code: diagram.code,
        title: diagram.title,
        destination: 'solution',
      })),
    ];
    draftFileIdRef.current = fileId;
    setDraftFileId(fileId);
    setDisplayId(fileId);
    setHistoryState(seedDraftHistory({
      ...file,
      id: fileId,
      tags: loadedTags,
      problem: {
        solution: problem.solution || '',
        answer: problem.answer || '',
        notes: problem.notes || '',
        difficulty: Number(problem.difficulty) || 5,
      },
    }));
    setStatement(parsedProblem.cleanText);
    setSolution(parsedSolution.cleanText);
    setAnswer(problem.answer || '');
    setDifficulty(Number(problem.difficulty) || 5);
    setTags(loadedTags);
    setNotes(problem.notes || '');
    const loadedAttachments = parsedAttachments.images.map((item, index) => ({
      ...item,
      order: index,
    }));
    setAttachments(loadedAttachments);
    setTikzBlocks(loadedTikz);
    lastSavedRef.current = draftSignature({
      statement: parsedProblem.cleanText,
      solution: parsedSolution.cleanText,
      answer: problem.answer || '',
      notes: problem.notes || '',
      difficulty: Number(problem.difficulty) || 5,
      tags: loadedTags,
      tikzBlocks: loadedTikz,
      attachments: loadedAttachments,
    });
  }

  const transferDraftId = location.state?.draftTransferId || '';

  useEffect(() => {
    if (!draftId && !transferDraftId) {
      resetDraft();
      setLoading(false);
      return undefined;
    }
    const loadId = draftId || transferDraftId;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        // Move to Problem passes only the draft id; the scratchpad stays the
        // single source of truth so reloads and pending edits cannot go stale.
        const res = await api.get('/user/scratchpad');
        if (cancelled) return;
        const files = normalizeDraftFiles(res.data);
        draftFilesRef.current = files;
        const file = files.find((item) => item.id === loadId);
        if (!file) throw new Error('Draft not found');
        hydrateDraftFile(file);
        if (!draftId) {
          setSaveNotice('Draft opened in Write Problem. Add any remaining fields, then submit for review.');
        }
      } catch (err) {
        if (!cancelled) setError(err.response?.data?.error?.message || "Couldn't find this draft. It may have been deleted or moved.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId, transferDraftId]);

  /*
   * A draft applied from the dock arrives as navigation state, not storage: it
   * fills the editor once, this visit, and a later visit to Write starts empty
   * again. Nothing is saved here — Submit for review is still the author's step.
   */
  const [pendingHandoff, setPendingHandoff] = useState(null);
  const handedDraft = location.state?.scoutDraft;
  // The editor as it stands before a draft arrives. A ref keeps the handoff
  // effect off the keystroke path: it reads this once, when the draft lands.
  const editorBeforeHandoff = useRef({ statement: '', solution: '', answer: '', notes: '' });
  useEffect(() => {
    editorBeforeHandoff.current = { statement, solution, answer, notes };
  });

  const applyHandoff = (draft) => {
    setStatement(String(draft.statement).slice(0, 6000));
    setSolution(String(draft.solution || '').slice(0, 6000));
    setAnswer(String(draft.answer || '').slice(0, 200));
    const handedDifficulty = Number.parseInt(draft.difficulty, 10);
    if (Number.isFinite(handedDifficulty)) {
      setDifficulty(Math.min(10, Math.max(1, handedDifficulty)));
    }
    if (draft.topic) setTags([String(draft.topic).slice(0, 40)]);
    setSaveNotice('Scout’s draft is in the editor. Review it, then submit for review.');
    setPendingHandoff(null);
  };

  useEffect(() => {
    if (!handedDraft || typeof handedDraft.statement !== 'string' || !handedDraft.statement.trim()) {
      return;
    }
    const current = editorBeforeHandoff.current;
    // Re-delivering the same draft (React's second mount, or a second click on
    // the same card) is not a collision and must not ask anything.
    if (String(current.statement || '').trim() === String(handedDraft.statement).trim()) return;
    const hasWork = ['statement', 'solution', 'answer', 'notes'].some((field) =>
      String(current[field] || '').trim()
    );
    // Typed work is never thrown away by a click in a chat panel: the draft
    // waits behind a confirmation that names what it would replace.
    if (hasWork) {
      setPendingHandoff(handedDraft);
      return;
    }
    applyHandoff(handedDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handedDraft]);

  /* Scout answers questions about what is on the page, and on this page that
     is unsaved text. Publishing it (throttled) is what lets “make this clearer”
     name the statement being edited; leaving Write clears it. */
  useEffect(() => {
    const id = window.setTimeout(() => setScoutLiveDraft({
      latex: statement,
      solution,
      answer,
      difficulty,
      tags,
      draftId: draftFileId || scoutSessionKeyRef.current,
      draftSaved: Boolean(draftFileId),
      tikz: tikzBlocks.map(({ title, destination, code }) => ({
        title,
        destination,
        code: String(code || '').slice(0, 8000),
      })),
      page: draftId ? `/drafts/${draftId}` : '/write',
    }), 400);
    return () => window.clearTimeout(id);
  }, [statement, solution, answer, difficulty, tags, tikzBlocks, draftId, draftFileId]);

  // Approving Scout's problem-edit diff card patches the live editor state;
  // nothing is submitted or saved until the author does it.
  const applyScoutEdit = (proposal) => {
    if (proposal?.type !== 'problem-edit') return;
    const fields = proposal.fields && typeof proposal.fields === 'object' ? proposal.fields : {};
    if (typeof fields.statement === 'string') setStatement(fields.statement.slice(0, 6000));
    if (typeof fields.solution === 'string') setSolution(fields.solution.slice(0, 6000));
    if (typeof fields.answer === 'string') setAnswer(fields.answer.slice(0, 200));
    if (Array.isArray(fields.tags)) {
      setTags(fields.tags.map((tag) => String(tag).trim().slice(0, 40)).filter(Boolean).slice(0, 8));
    }
    if (fields.difficulty != null && Number.isFinite(Number(fields.difficulty))) {
      setDifficulty(Math.min(10, Math.max(1, Math.round(Number(fields.difficulty)))));
    }
    setSaveNotice('Scout’s edit was applied to the editor. Review it, then save or submit.');
  };

  useEffect(() => {
    const onApply = (event) => applyScoutEdit(event.detail?.proposal);
    window.addEventListener('prose:scout-apply', onApply);
    return () => window.removeEventListener('prose:scout-apply', onApply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An Approve click from Scout on another page opens this editor with the
  // proposal in router state; apply it after any draft has hydrated.
  const scoutHandoffAppliedRef = useRef('');
  useEffect(() => {
    const proposal = location.state?.scoutApplyProposal;
    if (loading || !proposal || proposal.type !== 'problem-edit') return;
    const key = String(proposal.proposalId || JSON.stringify(proposal.fields || {}));
    if (scoutHandoffAppliedRef.current === key) return;
    scoutHandoffAppliedRef.current = key;
    applyScoutEdit(proposal);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, location.state]);

  useEffect(() => () => setScoutLiveDraft(null), []);

  useEffect(() => {
    try {
      localStorage.setItem('prose:write_split', String(Math.round(split)));
    } catch {
      /* preference is best-effort */
    }
  }, [split]);

  useEffect(() => () => {
    if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
  }, []);

  /* Drafts live in the private scratchpad, the same store the Drafts surface
     reads. Nothing reaches the inventory until Submit for review. */
  const loadDrafts = async () => {
    setDraftsLoading(true);
    setDraftsError('');
    try {
      const { data } = await api.get('/user/scratchpad');
      const rows = normalizeDraftFiles(data)
        .filter((file) => draftKind(file) === 'problem')
        .sort(
          (a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
        );
      draftFilesRef.current = rows;
      setDrafts(rows);
    } catch (err) {
      setDraftsError(err.response?.data?.error?.message || 'Could not load your drafts.');
    } finally {
      setDraftsLoading(false);
    }
  };

  const toggleDrafts = () => {
    const next = !draftsOpen;
    setDraftsOpen(next);
    if (next) loadDrafts();
  };

  useEffect(() => {
    if (!draftsOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setDraftsOpen(false);
    };
    const onPointer = (event) => {
      if (!draftsMenuRef.current?.contains(event.target)) setDraftsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [draftsOpen]);

  const startBoxResize = (event, field) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = boxHeights[field];
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (moveEvent) => {
      const next = clampBoxHeight(startHeight + moveEvent.clientY - startY);
      setBoxHeights((current) => (current[field] === next ? current : { ...current, [field]: next }));
    };
    const stop = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const nudgeBoxHeight = (event, field) => {
    const step = event.shiftKey ? 40 : 16;
    const set = (next) =>
      setBoxHeights((current) => ({ ...current, [field]: clampBoxHeight(next(current[field])) }));
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      set((height) => height - step);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      set((height) => height + step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      set(() => BOX_HEIGHT_DEFAULT);
    }
  };

  const requiredMissing = useMemo(() => {
    const missing = [];
    if (!statement.trim()) missing.push('Problem');
    if (!answer.trim()) missing.push('Answer');
    if (!solution.trim()) missing.push('Solution');
    if (!tags.length) missing.push('Tags');
    return missing;
  }, [statement, solution, answer, tags]);
  const canSubmit = requiredMissing.length === 0;
  const missingText = `Missing: ${requiredMissing.join(', ')}`;
  const submitTitle = canSubmit ? 'Submit for review' : missingText;
  const moveDraftTitle = 'Move to Problem — open this draft in Write Problem';
  const primaryDisabled = busy || (!isDraft && !canSubmit);
  const primaryTitle = isDraft ? moveDraftTitle : submitTitle;

  const nextAssetOrder = () => {
    assetSeqRef.current += 1;
    return assetSeqRef.current;
  };

  const imageAssetKey = (item) =>
    item.id || `image:${item.name}:${String(item.dataUrl || '').slice(-24)}`;

  const assetsFor = (destination) => [
    ...attachments
      .filter((item) => item.destination === destination)
      .map((item) => ({
        kind: 'image',
        key: imageAssetKey(item),
        order: item.order ?? 0,
        item,
      })),
    ...tikzBlocks
      .filter((item) => item.destination === destination)
      .map((item) => ({
        kind: 'tikz',
        key: item.id,
        order: item.order ?? 0,
        item,
      })),
  ].sort((a, b) => a.order - b.order);

  /* Images stay in the prose they were attached to, formatted with user-defined
     width, alignment, and position (above or below text); diagrams are drawn as
     their own figures below the problem/solution card. */
  const withImages = (text, destination) => {
    const assets = assetsFor(destination).filter(({ kind }) => kind === 'image');
    if (!assets.length) return text;

    const above = [];
    const below = [];

    assets.forEach(({ item }) => {
      if (
        (item.dataUrl && text.includes(item.dataUrl)) ||
        (item.name && text.includes(`![${item.name}`))
      ) {
        return;
      }
      const width = item.width || 60;
      const align = item.align || 'center';
      const pos = item.position || 'below';
      const tag = `![${item.name}|w=${width}|align=${align}|pos=${pos}](${item.dataUrl})`;
      if (pos === 'above') {
        above.push(tag);
      } else {
        below.push(tag);
      }
    });

    const parts = [];
    if (above.length) parts.push(above.join('\n\n'));
    if (text.trim()) parts.push(text.trim());
    if (below.length) parts.push(below.join('\n\n'));

    return parts.join('\n\n');
  };

  /* Drafts and submissions still carry diagrams and photos as LaTeX so nothing
     is lost, encoding custom image size, alignment, and placement attributes. */
  const withBlocks = (text, destination) => {
    const assets = assetsFor(destination);
    if (!assets.length) return text;

    const above = [];
    const below = [];
    const diagrams = [];

    assets.forEach(({ kind, item }) => {
      if (kind === 'tikz') {
        diagrams.push(`% [tikz-title: ${item.title}]\n${item.code}`);
        return;
      }
      if (
        (item.dataUrl && text.includes(item.dataUrl)) ||
        (item.name && text.includes(`![${item.name}`))
      ) {
        return;
      }
      const width = item.width || 60;
      const align = item.align || 'center';
      const pos = item.position || 'below';
      const tag = `![${item.name}|w=${width}|align=${align}|pos=${pos}](${item.dataUrl})`;
      if (pos === 'above') {
        above.push(tag);
      } else {
        below.push(tag);
      }
    });

    const parts = [];
    if (above.length) parts.push(above.join('\n\n'));
    if (text.trim()) parts.push(text.trim());
    if (below.length) parts.push(below.join('\n\n'));
    if (diagrams.length) parts.push(diagrams.join('\n\n'));

    return parts.join('\n\n');
  };

  const hasPreviewText = (text, destination) =>
    Boolean(text.trim() || assetsFor(destination).some(({ kind }) => kind === 'image'));
  const hasProblemPreview = hasPreviewText(statement, 'problem');
  const hasSolutionPreview = hasPreviewText(solution, 'solution');
  const hasDraftContent = Boolean(
    statement.trim() ||
      solution.trim() ||
      answer.trim() ||
      notes.trim() ||
      tags.length ||
      attachments.length ||
      tikzBlocks.length
  );

  const addImage = (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError(`${file.name} is larger than 5 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const order = nextAssetOrder();
      setAttachments((current) => [
        ...current,
        {
          id: `image-${order}`,
          order,
          name: file.name,
          dataUrl: String(reader.result || ''),
          destination: insertOpen || 'problem',
          width: 60,
          align: 'center',
          position: 'below',
        },
      ]);
      setInsertOpen(null);
    };
    reader.onerror = () => setError('Could not read that image.');
    reader.readAsDataURL(file);
  };

  const saveTikz = (code, title) => {
    const normalized = normalizeTikzSnippet(code);
    if (!normalized) {
      if (tikzEdit) removeTikz(tikzEdit);
      return;
    }
    const order = tikzEdit ? null : nextAssetOrder();
    setTikzBlocks((current) => {
      if (tikzEdit) {
        return current.map((item) => (item.id === tikzEdit.id ? { ...item, code: normalized, title } : item));
      }
      return [
        ...current,
        { id: `tikz-${order}`, order, code: normalized, title, destination: tikzTarget },
      ];
    });
    setTikzOpen(false);
    setTikzEdit(null);
  };

  const removeTikz = (item = tikzEdit) => {
    if (!item) return;
    try {
      window.localStorage.removeItem(`prose:tikz-draft:diagram:${item.id}`);
    } catch {
      /* local storage is best-effort */
    }
    setTikzBlocks((current) => current.filter((block) => block.id !== item.id));
    if (tikzEdit && tikzEdit.id === item.id) {
      setTikzOpen(false);
      setTikzEdit(null);
    }
  };

  const announceSaved = (message) => {
    setSaveNotice(message);
    if (saveNoticeTimerRef.current) clearTimeout(saveNoticeTimerRef.current);
    saveNoticeTimerRef.current = setTimeout(() => setSaveNotice(''), 3200);
  };

  const composeBody = (draft) => ({
    latex: withBlocks(statement.trim(), 'problem'),
    solution: withBlocks(solution, 'solution'),
    answer: answer.trim(),
    notes: notes.trim(),
    difficulty: String(difficulty),
    quality: String(difficulty),
    topics: tags,
    draft,
  });

  /* Drafts are private scratchpad files, not problems. The same file is
     rewritten on every save, so autosave and Add to Drafts never create an
     inventory row. Submit for review is the only /problems write. */
  const saveDraftToScratchpad = ({ silent = false } = {}) => {
    const id = draftFileIdRef.current || makeDraft().id;
    draftFileIdRef.current = id;
    const body = composeBody(true);
    const file = {
      id,
      name:
        draftPreview(statement.trim(), 80) ||
        draftPreview(notes.trim(), 80) ||
        draftPreview(solution.trim(), 80) ||
        'Untitled draft',
      content: body.latex,
      tags,
      updatedAt: Date.now(),
      problem: {
        solution: body.solution,
        answer: body.answer,
        notes: body.notes,
        difficulty: Number(difficulty) || 5,
      },
    };

    const write = async () => {
      setBusy(true);
      setError('');
      setSaveNotice('');
      try {
        let files = draftFilesRef.current;
        if (!Array.isArray(files)) {
          const { data } = await api.get('/user/scratchpad');
          files = normalizeDraftFiles(data);
        }
        const existing = files.find((item) => item.id === id);
        const baseHistory = existing?.history?.length ? existing.history : draftHistoryRef.current;
        const history = recordDraftHistory(baseHistory, draftSnapshot(file), {
          savedAt: file.updatedAt,
          explicit: !silent,
        });
        const savedFile = { ...file, history };
        const nextFiles = [savedFile, ...files.filter((item) => item.id !== id)];
        await api.put('/user/scratchpad', {
          files: nextFiles,
          activeFileId: id,
          content: savedFile.content,
        });
        draftFilesRef.current = nextFiles;
        setHistoryState(history);
        setDraftFileId(id);
        setDisplayId(id);
        announceSaved(silent ? 'Saved' : 'Draft saved');
        return savedFile;
      } catch (err) {
        setError(
          err.response?.data?.error?.message ||
            err.message ||
            "Couldn't save draft. Check your connection and try again."
        );
        return null;
      } finally {
        setBusy(false);
      }
    };

    saveQueueRef.current = saveQueueRef.current.catch(() => {}).then(write);
    return saveQueueRef.current;
  };

  const draftSignature = (state = {}) =>
    JSON.stringify([
      state.statement ?? statement,
      state.solution ?? solution,
      state.answer ?? answer,
      state.notes ?? notes,
      state.difficulty ?? difficulty,
      state.tags ?? tags,
      (state.tikzBlocks ?? tikzBlocks).map(({ title, code, destination, order }) => [
        title,
        code,
        destination,
        order,
      ]),
      (state.attachments ?? attachments).map(
        ({ id, name, destination, order, dataUrl, width, align, position }) => [
          id,
          name,
          destination,
          order,
          width ?? 60,
          align ?? 'center',
          position ?? 'below',
          String(dataUrl || '').length,
        ]
      ),
    ]);

  /* Autosave writes only to the private Drafts store. The first meaningful
     keystroke creates the file, later edits update it in place, and Submit for
     review is the one action that creates an inventory problem. */
  useEffect(() => {
    if (loading) return undefined;
    const meaningful = Boolean(
      statement.trim() ||
        solution.trim() ||
        answer.trim() ||
        notes.trim() ||
        tags.length ||
        attachments.length ||
        tikzBlocks.length
    );
    if (!meaningful) return undefined;
    const signature = draftSignature();
    if (signature === lastSavedRef.current) return undefined;
    const timer = setTimeout(async () => {
      if (busy) return;
      // An explicit Save clears this same signature while the timer is already
      // pending; re-check so it does not write the draft a second time.
      if (signature === lastSavedRef.current) return;
      const saved = await saveDraftToScratchpad({ silent: true });
      if (saved) lastSavedRef.current = signature;
    }, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statement, solution, answer, notes, difficulty, tags, attachments, tikzBlocks, loading]);

  /* Duplicate guard: once a statement is substantial, look it up against the
     workspace bank and surface near-matches beside the statement. Best-effort —
     a failed lookup never blocks writing. */
  useEffect(() => {
    const text = String(statement || '').replace(/\s+/g, ' ').trim();
    if (text.length < 40) {
      setSimilar([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .get('/search', { params: { q: text.slice(0, 80) } })
        .then(({ data }) => {
          if (cancelled) return;
          const hits = (Array.isArray(data?.problems) ? data.problems : []).filter(
            (hit) => hit.displayId !== displayId
          );
          setSimilar(hits.slice(0, 3));
        })
        .catch(() => {
          if (!cancelled) setSimilar([]);
        });
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [statement, displayId]);

  const moveAsset = (destination, key, delta) => {
    const list = assetsFor(destination);
    const index = list.findIndex((entry) => entry.key === key);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;

    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    const nextOrder = new Map(reordered.map((entry, position) => [entry.key, position]));

    setAttachments((current) =>
      current.map((item) => {
        const itemKey = imageAssetKey(item);
        return nextOrder.has(itemKey) ? { ...item, order: nextOrder.get(itemKey) } : item;
      })
    );
    setTikzBlocks((current) =>
      current.map((item) =>
        nextOrder.has(item.id) ? { ...item, order: nextOrder.get(item.id) } : item
      )
    );
  };

  const startSplitResize = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const host = splitHostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width) return;
    setSplitResizing(true);
    const paint = (clientY) => {
      const el = splitElRef.current;
      const lineRect = el?.getBoundingClientRect();
      if (el && lineRect) {
        el.style.setProperty("--resize-y", `${Math.max(0, clientY - lineRect.top)}px`);
      }
    };
    const apply = (clientX, clientY) => {
      setSplit(clampSplit(((clientX - rect.left) / rect.width) * 100));
      if (clientY != null) paint(clientY);
    };
    apply(event.clientX, event.clientY);
    const onMove = (moveEvent) => apply(moveEvent.clientX, moveEvent.clientY);
    const onUp = () => {
      setSplitResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startMetaResize = (event, boundary) => {
    if (event.button !== 0) return;
    const host = metaRowRef.current;
    const rect = host?.getBoundingClientRect();
    if (!host || !rect?.width) return;
    event.preventDefault();
    setMetaResizing(boundary);
    const available = Math.max(1, rect.width - 22);
    const startX = event.clientX;
    const start = metaSplit;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (moveEvent) => {
      const delta = ((moveEvent.clientX - startX) / available) * 100;
      setMetaSplit(resizeMetaSplit(start, boundary, delta));
    };
    const onUp = () => {
      setMetaResizing(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const trackResizeY = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      '--resize-y',
      `${Math.max(0, event.clientY - rect.top)}px`,
    );
  };

  const nudgeMetaSplit = (event, boundary) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setMetaSplit((current) =>
      resizeMetaSplit(current, boundary, event.key === 'ArrowRight' ? 2 : -2)
    );
  };

  const saveDraft = async () => {
    const signature = draftSignature();
    const saved = await saveDraftToScratchpad();
    // Keep autosave from immediately repeating the same write.
    if (saved) lastSavedRef.current = signature;
  };

  /* The command palette saves the same draft the toolbar button does. The
     handler lives here so it only exists while the Write desk is mounted. */
  useEffect(() => {
    saveDraftRef.current = saveDraft;
  }, [saveDraft]);

  useEffect(() => {
    const onSave = () => saveDraftRef.current?.();
    window.addEventListener('prose:save-draft', onSave);
    return () => window.removeEventListener('prose:save-draft', onSave);
  }, []);

  const moveDraftToProblem = async () => {
    if (busy) return;
    // Flush pending edits before the route change; Write hydrates from the
    // saved scratchpad entry, not from a stale copy in router state.
    const saved = await saveDraftToScratchpad({ silent: true });
    if (!saved) return;
    navigate('/write', { state: { draftTransferId: saved.id } });
  };

  const submitForReview = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    setSaveNotice('');
    try {
      const sourceDraftKeys = [...new Set(
        [draftFileIdRef.current, draftFileId, scoutSessionKeyRef.current]
          .map((key) => String(key || '').trim())
          .filter(Boolean)
      )];
      const { data } = await api.post('/problems', { ...composeBody(false), sourceDraftKeys });
      const removedId = draftFileIdRef.current;
      let files = draftFilesRef.current;
      if (removedId && !Array.isArray(files)) {
        try {
          const { data: pad } = await api.get('/user/scratchpad');
          files = normalizeDraftFiles(pad);
          draftFilesRef.current = files;
        } catch {
          files = null;
        }
      }
      if (removedId && Array.isArray(files) && files.some((item) => item.id === removedId)) {
        const nextFiles = files.filter((item) => item.id !== removedId);
        try {
          await api.put('/user/scratchpad', {
            files: nextFiles,
            activeFileId: '',
            content: '',
          });
          draftFilesRef.current = nextFiles;
        } catch {
          /* The problem exists; a stale draft is better than a failed submit. */
        }
      }
      try {
        window.dispatchEvent(new CustomEvent('prose:scout-problem-published', {
          detail: {
            problemId: data.id || data.displayId || '',
            displayId: data.displayId || '',
            draftKeys: sourceDraftKeys,
          },
        }));
      } catch { /* Scout refresh is best-effort */ }
      // A submitted problem opens on its own page, not the editor.
      navigate(`/problem/${encodeURIComponent(data.id || data.displayId)}`);
    } catch (err) {
      setError(
        err.response?.data?.error?.message ||
          err.message ||
          "Couldn't submit this problem. Check your connection and try again."
      );
    } finally {
      setBusy(false);
    }
  };

  const updateAssetImage = (key, updates) => {
    setAttachments((current) =>
      current.map((file) =>
        imageAssetKey(file) === key ? { ...file, ...updates } : file
      )
    );
  };

  const renderAttachments = (destination) => {
    const assets = assetsFor(destination);
    if (!assets.length) return null;
    return (
      <div className="v2-write__assets">
        {assets.map(({ kind, key, item }, index) => {
          const name = kind === 'image' ? item.name : item.title;
          const orderControls = (
            <span className="v2-write__asset-order" role="group" aria-label={`Reorder ${name}`}>
              <button
                type="button"
                className="ib"
                aria-label={`Move ${name} up`}
                title="Move up"
                disabled={index === 0}
                onClick={() => moveAsset(destination, key, -1)}
              >
                <ChevronUp size={12} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="ib"
                aria-label={`Move ${name} down`}
                title="Move down"
                disabled={index === assets.length - 1}
                onClick={() => moveAsset(destination, key, 1)}
              >
                <ChevronDown size={12} strokeWidth={1.8} />
              </button>
            </span>
          );

          if (kind === 'image') {
            const currentWidth = item.width || 60;
            const currentAlign = item.align || 'center';
            const currentPos = item.position || 'below';

            return (
              <div key={key} className="v2-write__asset">
                <span className="v2-write__asset-icon">
                  <ImageIcon size={14} strokeWidth={1.6} />
                </span>
                <span className="v2-write__asset-name" title={item.name}>
                  {item.name}
                </span>

                <div className="v2-write__asset-ctrls">
                  {/* Size buttons */}
                  <div className="v2-write__asset-group" role="group" aria-label="Image size">
                    {[25, 50, 75, 100].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={`v2-write__asset-btn${currentWidth === sz ? ' is-active' : ''}`}
                        onClick={() => updateAssetImage(key, { width: sz })}
                        title={`Width ${sz}%`}
                      >
                        {sz}%
                      </button>
                    ))}
                  </div>

                  {/* Alignment buttons */}
                  <div className="v2-write__asset-group" role="group" aria-label="Image alignment">
                    <button
                      type="button"
                      className={`v2-write__asset-btn${currentAlign === 'left' ? ' is-active' : ''}`}
                      onClick={() => updateAssetImage(key, { align: 'left' })}
                      title="Align left"
                      aria-label="Align left"
                    >
                      <AlignLeft size={12} strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      className={`v2-write__asset-btn${currentAlign === 'center' ? ' is-active' : ''}`}
                      onClick={() => updateAssetImage(key, { align: 'center' })}
                      title="Align center"
                      aria-label="Align center"
                    >
                      <AlignCenter size={12} strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      className={`v2-write__asset-btn${currentAlign === 'right' ? ' is-active' : ''}`}
                      onClick={() => updateAssetImage(key, { align: 'right' })}
                      title="Align right"
                      aria-label="Align right"
                    >
                      <AlignRight size={12} strokeWidth={1.8} />
                    </button>
                  </div>

                  {/* Placement (Top / Bottom) */}
                  <div className="v2-write__asset-group" role="group" aria-label="Image placement">
                    <button
                      type="button"
                      className={`v2-write__asset-btn${currentPos === 'above' ? ' is-active' : ''}`}
                      onClick={() => updateAssetImage(key, { position: 'above' })}
                      title="Place above text"
                    >
                      Top
                    </button>
                    <button
                      type="button"
                      className={`v2-write__asset-btn${currentPos === 'below' ? ' is-active' : ''}`}
                      onClick={() => updateAssetImage(key, { position: 'below' })}
                      title="Place below text"
                    >
                      Bottom
                    </button>
                  </div>

                  {/* Move destination */}
                  <button
                    type="button"
                    className="link"
                    title={`Move to ${destination === 'problem' ? 'solution' : 'problem'}`}
                    onClick={() =>
                      updateAssetImage(key, {
                        destination: destination === 'problem' ? 'solution' : 'problem',
                      })
                    }
                  >
                    {destination === 'problem' ? '↓ Solution' : '↑ Problem'}
                  </button>

                  {orderControls}

                  <button
                    type="button"
                    className="ib"
                    aria-label={`Remove ${item.name}`}
                    onClick={() =>
                      setAttachments((current) =>
                        current.filter((file) => imageAssetKey(file) !== key)
                      )
                    }
                  >
                    <X size={12} strokeWidth={1.6} />
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div key={key} className="v2-write__asset v2-write__asset--diagram">
              <button
                type="button"
                className="v2-write__asset-main"
                onClick={() => {
                  setTikzEdit(item);
                  setTikzTarget(destination);
                  setTikzOpen(true);
                }}
              >
                <span className="v2-write__asset-icon"><Layers size={14} strokeWidth={1.6} /></span>
                <span className="v2-write__asset-name">{item.title}</span>
                <span className="v2-write__asset-meta">Edit diagram</span>
              </button>
              {orderControls}
              <button
                type="button"
                className="ib v2-write__asset-delete"
                aria-label={`Delete diagram: ${item.title}`}
                title="Delete diagram"
                onClick={() => removeTikz(item)}
              >
                <Trash2 size={12} strokeWidth={1.6} />
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  const renderPreviewDiagrams = (destination) => {
    const diagrams = assetsFor(destination).filter(({ kind }) => kind === 'tikz');
    if (!diagrams.length) return null;
    return (
      <div className="v2-write__preview-diagrams">
        {diagrams.map(({ key, item }) => (
          <figure key={key} className="v2-write__preview-diagram">
            <KatexRenderer latex={item.code} block />
          </figure>
        ))}
      </div>
    );
  };

  const tikzDraftKey = tikzEdit ? `diagram:${tikzEdit.id}` : `new:${tikzTarget}`;

  const renderInsert = (destination) => (
    <div className="v2-write__insert">
      <button
        type="button"
        className="ib"
        aria-label={`Insert into ${destination}`}
        title="Insert"
        onClick={() => setInsertOpen((open) => (open === destination ? null : destination))}
      >
        <Plus size={15} strokeWidth={1.6} />
      </button>
      {insertOpen === destination ? (
        <div className="v2-write__insert-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => fileRef.current?.click()}>
            <ImageIcon size={15} strokeWidth={1.6} /> Image
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setTikzEdit(null);
              setTikzTarget(destination);
              setTikzOpen(true);
              setInsertOpen(null);
            }}
          >
            <Layers size={15} strokeWidth={1.6} /> TikZ diagram
          </button>
        </div>
      ) : null}
    </div>
  );

  const updateEditorHistory = (field, state) => {
    if (!state || typeof state !== 'object') return;
    setEditorHistory((current) => {
      const previous = current[field] || {};
      if (previous.canUndo === Boolean(state.canUndo) && previous.canRedo === Boolean(state.canRedo)) {
        return current;
      }
      return {
        ...current,
        [field]: { canUndo: Boolean(state.canUndo), canRedo: Boolean(state.canRedo) },
      };
    });
  };

  const activeEditorRef = () => (activeEditor === 'solution' ? solutionEditorRef.current : problemEditorRef.current);
  const runEditorHistory = (action) => {
    const editor = activeEditorRef();
    const run = editor?.[action];
    if (typeof run !== 'function') return;
    run();
    editor.focus?.();
  };
  const activeHistory = editorHistory[activeEditor] || {};
  const historyHasActiveEditor = Boolean(activeEditorRef());

  const headerCrumbs = isDraft ? (
    <>
      <Link className="v2-write__crumb-link" to="/drafts">
        Drafts
      </Link>
      <span className="v2-write__crumb-sep" aria-hidden="true">/</span>
      <b>Problem draft</b>
      <span className="v2-write__draft-badge" title="Only you can see this draft.">
        Private
      </span>
    </>
  ) : (
    <b>
      <span className="v2-hide-phone">New problem</span>
      <span className="v2-only-phone">New</span>
    </b>
  );

  const draftsControl = (
    <div className="v2-write__drafts" ref={draftsMenuRef}>
      <button
        type="button"
        className="v2-write__drafts-btn"
        aria-haspopup="dialog"
        aria-expanded={draftsOpen}
        onClick={toggleDrafts}
      >
        <FileText size={14} strokeWidth={1.7} />
        Drafts
        <ChevronDown size={13} strokeWidth={1.8} />
      </button>
      {draftsOpen ? (
        <div className="v2-write__drafts-menu" role="dialog" aria-label="Your problem drafts">
          <div className="v2-write__drafts-head">
            <span>Your drafts</span>
            <button
              type="button"
              className="ib"
              aria-label="Close drafts"
              onClick={() => setDraftsOpen(false)}
            >
              <X size={13} strokeWidth={1.8} />
            </button>
          </div>
          {draftsLoading ? <p className="v2-write__drafts-note">Loading drafts…</p> : null}
          {draftsError ? (
            <p className="v2-write__drafts-note v2-write__drafts-note--error" role="alert">
              {draftsError}
            </p>
          ) : null}
          {!draftsLoading && !draftsError && drafts.length === 0 ? (
            <p className="v2-write__drafts-note">
              {isDraft
                ? 'No problem drafts yet. Save draft keeps it here.'
                : 'No problem drafts yet. Add to Drafts saves it here.'}
            </p>
          ) : null}
          {drafts.map((item) => {
            const current = String(item.id) === String(draftFileId);
            const title = draftPreview(item.content || '', 90) || item.name || 'Untitled draft';
            return (
              <button
                key={item.id}
                type="button"
                className={`v2-write__draft-row${current ? ' is-current' : ''}`}
                aria-current={current ? 'true' : undefined}
                onClick={() => {
                  setDraftsOpen(false);
                  if (!current) {
                    navigate(`/drafts/${encodeURIComponent(item.id)}`);
                  }
                }}
              >
                <span className="v2-write__draft-code">DRAFT</span>
                <span className="v2-write__draft-time">
                  {relativeDraftTime(item.updatedAt || item.createdAt)}
                </span>
                <span className="v2-write__draft-title">{title}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );

  const headerTools = (
    <div className="v2-write__head-tools">
      <div className="v2-write__head-group">
        <div className="v2-write__history-nav" role="group" aria-label="Editor history">
          <button
            type="button"
            className="v2-write__head-btn"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!historyHasActiveEditor || !activeHistory.canUndo}
            onClick={() => runEditorHistory('undo')}
          >
            <Undo2 size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="v2-write__head-btn"
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            disabled={!historyHasActiveEditor || !activeHistory.canRedo}
            onClick={() => runEditorHistory('redo')}
          >
            <Redo2 size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          className="v2-write__head-btn v2-write__history-btn"
          aria-haspopup="dialog"
          aria-expanded={historyOpen}
          title="Draft history"
          onClick={() => setHistoryOpen(true)}
        >
          <History size={15} strokeWidth={1.7} aria-hidden="true" />
          History
        </button>
      </div>
      {draftsControl}
    </div>
  );

  if (loading) {
    return (
      <>
        <Header title={isDraft ? 'Problem draft' : 'Write a problem'} crumbs={headerCrumbs} />
        {showSkeleton ? <SkeletonDesk label="Loading draft…" lines={6} /> : null}
      </>
    );
  }

  return (
    <>
      <Header
        title={isDraft ? 'Problem draft' : 'Write a problem'}
        crumbs={headerCrumbs}
        right={headerTools}
      />

      {error ? (
        <div role="alert" style={{ padding: '8px 20px', color: 'var(--bad)', fontSize: 'var(--fs-meta)' }}>{error}</div>
      ) : null}

      <div className="v2-write" data-mobile-view={mobileView}>
        <div className="v2-write-tabs" role="tablist" aria-label="Edit or preview">
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'write'}
            className={mobileView === 'write' ? 'on' : ''}
            onClick={() => setMobileView('write')}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'preview'}
            className={mobileView === 'preview' ? 'on' : ''}
            onClick={() => setMobileView('preview')}
          >
            Preview
          </button>
        </div>

        <div className="v2-write__sheet" ref={splitHostRef} style={{ '--write-split': `${split}%` }}>
          <div
            ref={splitElRef}
            className={`v2-write__split${splitResizing ? ' is-resizing' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and preview"
            aria-valuemin={SPLIT_MIN}
            aria-valuemax={SPLIT_MAX}
            aria-valuenow={Math.round(split)}
            title="Drag to resize; double-click to reset"
            style={{ left: `${split}%` }}
            onPointerDown={startSplitResize}
            onDoubleClick={() => setSplit(WRITE_SPLIT_DEFAULT)}
            onPointerMove={trackResizeY}
          />

          <div className="v2-write__form">
            {pendingHandoff ? (
              <div className="v2-write__handoff" role="alert">
                <div className="v2-write__handoff-text">
                  <strong>Scout sent a draft problem.</strong>
                  <span>
                    Using it replaces the statement, solution and answer already in this editor.
                    Nothing is saved until you submit.
                  </span>
                </div>
                <div className="v2-write__handoff-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => applyHandoff(pendingHandoff)}
                  >
                    Use Scout’s draft
                  </button>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => setPendingHandoff(null)}
                  >
                    Keep my work
                  </button>
                </div>
              </div>
            ) : null}
            <section className="v2-write__field v2-write__problem-field">
              <div className="v2-write__fieldhead">
                <span>Problem <span className="v2-write__req" aria-hidden="true">*</span></span>
                {renderInsert('problem')}
              </div>
              <div
                className="v2-write__editor-frame"
                style={{ '--write-box-height': `${boxHeights.problem}px` }}
              >
                <LatexEditor
                  ref={problemEditorRef}
                  value={statement}
                  onChange={setStatement}
                  label="Problem"
                  minHeight={BOX_HEIGHT_MIN}
                  onFocus={() => setActiveEditor('problem')}
                  onHistoryChange={(state) => updateEditorHistory('problem', state)}
                />
                <div
                  className="v2-write__resize-grip"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize Problem editor"
                  aria-valuemin={BOX_HEIGHT_MIN}
                  aria-valuemax={BOX_HEIGHT_MAX}
                  aria-valuenow={boxHeights.problem}
                  tabIndex={0}
                  title="Drag to resize the Problem box"
                  onPointerDown={(event) => startBoxResize(event, 'problem')}
                  onKeyDown={(event) => nudgeBoxHeight(event, 'problem')}
                />
              </div>
              {renderAttachments('problem')}
              {similar.length ? (
                <div className="v2-write__similar" role="status">
                  <span>Similar problems already in the bank:</span>
                  {similar.map((hit) => (
                    <a key={hit.id} href={`/problems/${encodeURIComponent(hit.displayId || hit.id)}`}>
                      {hit.displayId || hit.id}
                    </a>
                  ))}
                </div>
              ) : null}
            </section>

            <section className="v2-write__field">
              <div className="v2-write__fieldhead"><span>Answer <span className="v2-write__req" aria-hidden="true">*</span></span></div>
              <input
                className="v2-write__answer-input"
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                aria-label="Answer"
                autoComplete="off"
                spellCheck="false"
                placeholder="e.g. $42$"
              />
            </section>

            <section className="v2-write__field">
              <div className="v2-write__fieldhead">
                <span>Solution <span className="v2-write__req" aria-hidden="true">*</span></span>
                {renderInsert('solution')}
              </div>
              <div
                className="v2-write__editor-frame"
                style={{ '--write-box-height': `${boxHeights.solution}px` }}
              >
                <LatexEditor
                  ref={solutionEditorRef}
                  value={solution}
                  onChange={setSolution}
                  label="Solution"
                  placeholder="Write the proof or computation here."
                  minHeight={BOX_HEIGHT_MIN}
                  onFocus={() => setActiveEditor('solution')}
                  onHistoryChange={(state) => updateEditorHistory('solution', state)}
                />
                <div
                  className="v2-write__resize-grip"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize Solution editor"
                  aria-valuemin={BOX_HEIGHT_MIN}
                  aria-valuemax={BOX_HEIGHT_MAX}
                  aria-valuenow={boxHeights.solution}
                  tabIndex={0}
                  title="Drag to resize the Solution box"
                  onPointerDown={(event) => startBoxResize(event, 'solution')}
                  onKeyDown={(event) => nudgeBoxHeight(event, 'solution')}
                />
              </div>
              {renderAttachments('solution')}
            </section>

          </div>

          <aside className="v2-write__preview" aria-label="Preview">
            <div className="v2-write__preview-head v2-write__preview-head--sr">Preview</div>
            <div className="v2-write__preview-body v2-write__preview-body--stacked">
              <section className="v2-write__preview-block">
                <div className="v2-write__preview-label">Problem</div>
                <div
                  className="v2-write__preview-card"
                  style={{ '--write-box-height': `${boxHeights.problem}px` }}
                >
                  {hasProblemPreview ? (
                    <KatexRenderer latex={withImages(statement, 'problem')} block />
                  ) : (
                    <p className="v2-write__preview-muted">Your problem statement will render here.</p>
                  )}
                </div>
                {renderPreviewDiagrams('problem')}
              </section>
              <section className="v2-write__preview-block">
                <div className="v2-write__preview-label">Answer</div>
                <div className="v2-write__preview-card v2-write__preview-card--answer">
                  {answer.trim() ? (
                    <KatexRenderer latex={answer} block math />
                  ) : (
                    <p className="v2-write__preview-muted">Your answer will render here.</p>
                  )}
                </div>
              </section>
              <section className="v2-write__preview-block">
                <div className="v2-write__preview-label">Solution</div>
                <div
                  className="v2-write__preview-card"
                  style={{ '--write-box-height': `${boxHeights.solution}px` }}
                >
                  {hasSolutionPreview ? (
                    <KatexRenderer latex={withImages(solution, 'solution')} block />
                  ) : (
                    <p className="v2-write__preview-muted">Your solution will render here.</p>
                  )}
                </div>
                {renderPreviewDiagrams('solution')}
              </section>
            </div>
          </aside>
        </div>

        {/* Notes, Difficulty and Tags belong to the problem, not to the left
            half of the split: the row runs the full desk width under both
            columns instead of squeezing into the form column. */}
        <div
          className="v2-write__meta-row"
          ref={metaRowRef}
          style={{
            '--meta-notes': `${metaSplit[0]}fr`,
            '--meta-difficulty': `${metaSplit[1]}fr`,
            '--meta-tags': `${metaSplit[2]}fr`,
          }}
        >
          <section className="v2-write__meta-pane">
            <div className="v2-write__fieldhead">Notes (Optional)</div>
            <textarea
              className="v2-write__notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              aria-label="Notes"
              placeholder="Private notes for reviewers: source, intent, edge cases."
            />
          </section>
          <div
            className={`v2-write__meta-gutter${metaResizing === 0 ? ' is-resizing' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize notes and difficulty"
            aria-valuemin={META_SPLIT_MIN}
            aria-valuemax={Math.round(metaSplit[0] + metaSplit[1] - META_SPLIT_MIN)}
            aria-valuenow={Math.round(metaSplit[0])}
            tabIndex={0}
            title="Drag to resize; double-click to reset"
            onPointerDown={(event) => startMetaResize(event, 0)}
            onPointerMove={trackResizeY}
            onDoubleClick={() => setMetaSplit([...META_SPLIT_DEFAULT])}
            onKeyDown={(event) => nudgeMetaSplit(event, 0)}
          />
          <section className="v2-write__meta-pane">
            <div className="v2-write__fieldhead">Difficulty</div>
            <div className="v2-difficulty" role="group" aria-label="Difficulty">
              <button
                type="button"
                className="v2-difficulty__step"
                aria-label="Decrease difficulty"
                disabled={difficulty <= 1}
                onClick={() => setDifficulty((value) => Math.max(1, value - 1))}
              >
                −
              </button>
              <span className="v2-difficulty__value" aria-live="polite">
                <b>{difficulty}</b>
                <span>/ 10</span>
              </span>
              <button
                type="button"
                className="v2-difficulty__step"
                aria-label="Increase difficulty"
                disabled={difficulty >= 10}
                onClick={() => setDifficulty((value) => Math.min(10, value + 1))}
              >
                +
              </button>
              <span className={`v2-difficulty__badge is-${difficultyTier(difficulty).key}`}>
                {difficultyTier(difficulty).label}
              </span>
            </div>
          </section>
          <div
            className={`v2-write__meta-gutter${metaResizing === 1 ? ' is-resizing' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize difficulty and tags"
            aria-valuemin={META_SPLIT_MIN}
            aria-valuemax={Math.round(metaSplit[1] + metaSplit[2] - META_SPLIT_MIN)}
            aria-valuenow={Math.round(metaSplit[1])}
            tabIndex={0}
            title="Drag to resize; double-click to reset"
            onPointerDown={(event) => startMetaResize(event, 1)}
            onPointerMove={trackResizeY}
            onDoubleClick={() => setMetaSplit([...META_SPLIT_DEFAULT])}
            onKeyDown={(event) => nudgeMetaSplit(event, 1)}
          />
          <section className="v2-write__meta-pane">
            <div className="v2-write__fieldhead"><span>Tags <span className="v2-write__req" aria-hidden="true">*</span></span></div>
            <TagInput value={tags} onChange={setTags} showLabel={false} />
          </section>
        </div>

        <div
          className="v2-write__actions"
          role="group"
          aria-label={isDraft ? 'Draft actions' : 'Problem actions'}
        >
          <span className="v2-write__save-status" role="status" aria-live="polite">
            {busy ? 'Saving…' : saveNotice}
          </span>
          <div className="v2-write__actions-end">
            <button
              type="button"
              className="btn secondary"
              disabled={!hasDraftContent || busy}
              title={isDraft ? 'Save this private problem draft' : 'Save to Drafts'}
              onClick={saveDraft}
            >
              <Save size={14} strokeWidth={1.7} />
              {isDraft ? 'Save draft' : 'Add to Drafts'}
            </button>
            <span className="v2-write__submit-wrap v2-hide-phone">
              <button
                type="button"
                className="btn primary v2-write__submit"
                disabled={primaryDisabled}
                title={primaryTitle}
                aria-describedby={!isDraft && !canSubmit ? 'write-submit-missing-desk' : undefined}
                onClick={isDraft ? moveDraftToProblem : submitForReview}
              >
                {isDraft ? 'Move to Problem' : 'Submit for review'}
              </button>
              {!isDraft && !canSubmit ? (
                <span className="v2-write__submit-tip" id="write-submit-missing-desk" role="tooltip">
                  {missingText}
                </span>
              ) : null}
            </span>
            <span className="v2-write__submit-wrap v2-only-phone">
              <button
                type="button"
                className="btn primary v2-write__submit"
                disabled={primaryDisabled}
                title={primaryTitle}
                aria-describedby={!isDraft && !canSubmit ? 'write-submit-missing-phone' : undefined}
                onClick={isDraft ? moveDraftToProblem : submitForReview}
              >
                {isDraft ? 'Move' : 'Submit'}
              </button>
              {!isDraft && !canSubmit ? (
                <span className="v2-write__submit-tip" id="write-submit-missing-phone" role="tooltip">
                  {missingText}
                </span>
              ) : null}
            </span>
          </div>
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="Add an image"
        onChange={(event) => {
          const file = event.target.files?.[0];
          addImage(file);
          event.target.value = '';
        }}
      />
      <DraftHistoryDialog
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        history={draftHistory}
        problemMode
      />
      <TikzEditor
        open={tikzOpen}
        initialCode={tikzEdit?.code || ''}
        initialTitle={tikzEdit?.title || ''}
        draftKey={tikzDraftKey}
        onInsert={saveTikz}
        onDelete={() => removeTikz(tikzEdit)}
        onClose={() => {
          setTikzOpen(false);
          setTikzEdit(null);
        }}
      />
    </>
  );
}
