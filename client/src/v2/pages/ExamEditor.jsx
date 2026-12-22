import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  Check,
  ChevronDown,
  Columns,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  History,
  Maximize2,
  MoreHorizontal,
  Plus,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  Sliders,
  Sparkles,
  Upload,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import JSZip from 'jszip';
import api, { resolvePdfUrl } from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import Header from '../shell/Header.jsx';
import PdfPreview from '../components/PdfPreview.jsx';
import TagPill from '../components/TagPill.jsx';
import {
  assignmentSlots,
  BLANK_EXAM_LATEX,
  DEMO_EXAM,
  DEMO_PROBLEMS,
  examLatex,
  normalizeExam,
  slotsNeedingRepin,
  sourceSignature,
} from '../lib/exams.js';
import { useScoutEnabled } from '../../utils/scout.js';
import {
  parseContentTokens,
  expandExamLatex,
  expandExamLatexWithMap,
  findProblemInMap,
  parseProblemTokens,
  unresolvedProblemIds,
} from '../../lib/latexExamExpander.js';
import {
  companionEntries,
  companionStatus,
  syncCompanionFiles,
} from '../lib/examCompanions.js';
import { formatRating } from '../domain/rating.js';
import { stageDotKind } from '../domain/stages.js';
import {
  emptyPickerFilters,
  isPickerEligible,
  mapPickerProblem,
  PICKER_DIFFICULTY_BANDS,
  pickerProblemsFor,
  pickerTagOptions,
} from '../lib/examPicker.js';
import ProblemPeek from '../components/ProblemPeek.jsx';
import { freezeProblemTokens } from '../lib/exams.js';
import {
  describeChangeValue,
  diffLines,
  diffStats,
  fieldLabel,
  formatRevisionDate,
  groupRevisionSessions,
  groupRevisionsByDay,
  REVISION_SESSION_GAP_MS,
  revisionSource,
  revisionSummary,
} from '../lib/examHistory.js';
import { Dialog } from '../ui/Dialog.jsx';
import './Exams.css';

export const DEFAULT_COVER_LATEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{geometry}',
  '\\geometry{margin=1in}',
  '\\usepackage{tcolorbox}',
  '',
  '\\begin{document}',
  '\\begin{center}',
  '  {\\Huge \\textbf{Tournament Examination}} \\\\[1em]',
  '  {\\Large Official Competition Booklet} \\\\[2em]',
  '  \\textbf{Instructions and Rules}',
  '\\end{center}',
  '',
  '\\vspace{2em}',
  '\\begin{tcolorbox}[colback=blue!5!white,colframe=blue!75!black,title=Competition Rules]',
  '  \\begin{enumerate}',
  '    \\item Do not open this packet until instructed by the proctor.',
  '    \\item Calculators, cell phones, and electronic devices are strictly prohibited.',
  '    \\item Write all answers clearly on the designated answer sheet.',
  '    \\item Time limit: 60 minutes.',
  '  \\end{enumerate}',
  '\\end{tcolorbox}',
  '\\end{document}',
].join('\n');

export const DEFAULT_SOLUTIONS_LATEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{geometry}',
  '\\geometry{margin=1in}',
  '\\usepackage{tcolorbox}',
  '',
  '\\begin{document}',
  '\\begin{center}',
  '  {\\Huge \\textbf{Solutions Manual}} \\\\[1em]',
  '  {\\Large Complete Answer Key and Problem Solutions}',
  '\\end{center}',
  '',
  '\\vspace{1.5em}',
  '% Insert problem solutions using \\problem{ID} tokens',
  '\\problem{}',
  '',
  '\\end{document}',
].join('\n');

export const DEFAULT_RUBRIC_LATEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{geometry}',
  '\\geometry{margin=1in}',
  '\\usepackage{booktabs}',
  '',
  '\\begin{document}',
  '\\begin{center}',
  '  {\\Huge \\textbf{Scoring Rubric \\& Grading Key}} \\\\[1em]',
  '  {\\Large Proctor and Grader Reference}',
  '\\end{center}',
  '',
  '\\vspace{1.5em}',
  '% Answers and rubric breakdown',
  '\\problem{}',
  '',
  '\\end{document}',
].join('\n');

const EXAM_SPLIT_KEY = 'prose-exam-source-split';
const EXAM_SPLIT_MIN = 30;
const EXAM_SPLIT_MAX = 72;
const EXAM_SPLIT_DEFAULT = 54;

const DEFAULT_STANDARD_TABS = [
  { id: 'exam', fileName: 'exam.tex', label: 'Exam Paper' },
  { id: 'cover', fileName: 'cover.tex', label: 'Cover & Rules' },
  { id: 'solutions', fileName: 'solutions.tex', label: 'Solutions Manual' },
  { id: 'rubric', fileName: 'rubric.tex', label: 'Answer Key & Rubrics' },
];

const STANDARD_TAB_IDS = new Set(DEFAULT_STANDARD_TABS.map((tab) => tab.id));
const STANDARD_FILE_NAMES = new Set(DEFAULT_STANDARD_TABS.map((tab) => tab.fileName));
const DEFAULT_FILE_CONTENT = {
  cover: DEFAULT_COVER_LATEX,
  solutions: DEFAULT_SOLUTIONS_LATEX,
  rubric: DEFAULT_RUBRIC_LATEX,
};

const DEFAULT_CUSTOM_DOCUMENT_LATEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{geometry}',
  '\\geometry{margin=1in}',
  '',
  '\\begin{document}',
  '% New document',
  '\\end{document}',
].join('\n');

function cleanTabFileName(raw) {
  const value = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '');
  return /\.(tex|sty)$/i.test(value) ? value : '';
}

function safeTabLabel(raw, fallback) {
  const value = String(raw || '').trim();
  return value || fallback;
}

function cleanMediaFileName(raw) {
  const value = String(raw || '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .replace(/^[^a-zA-Z0-9]+/, '');
  return /\.(png|jpe?g|pdf)$/i.test(value) ? value : '';
}

function mediaDataParts(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg)|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    String(dataUrl || '')
  );
  if (!match) return null;
  return { type: match[1].toLowerCase(), base64: match[2].replace(/\s+/g, '') };
}

function normalizeMediaFiles(rows) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const out = [];
  let total = 0;
  rows.forEach((row) => {
    const name = cleanMediaFileName(row?.name);
    const parts = mediaDataParts(row?.dataUrl);
    const dataUrl = String(row?.dataUrl || '');
    if (!name || !parts || seen.has(name)) return;
    if (dataUrl.length > 3 * 1024 * 1024 || total + dataUrl.length > 6 * 1024 * 1024) return;
    seen.add(name);
    total += dataUrl.length;
    out.push({
      name,
      type: parts.type,
      size: Number(row?.size) || 0,
      dataUrl,
    });
  });
  return out;
}

/* Rebuild the tab strip and file map from a saved exam. Older exams have no
   fileTabs metadata; their four standard files keep the familiar names. */
function hydrateDocumentTabs(data = {}, loadedSource = '') {
  const storedFiles =
    data?.packetConfig?.files && typeof data.packetConfig.files === 'object'
      ? data.packetConfig.files
      : {};
  const storedTabs = Array.isArray(data?.packetConfig?.fileTabs)
    ? data.packetConfig.fileTabs
    : [];
  const removedStandardTabs = Array.isArray(data?.packetConfig?.removedStandardTabs)
    ? [...new Set(data.packetConfig.removedStandardTabs.map(String))].filter(
        (id) => STANDARD_TAB_IDS.has(id) && id !== 'exam'
      )
    : [];
  const removed = new Set(removedStandardTabs);
  const usedNames = new Set();

  const standardTabs = DEFAULT_STANDARD_TABS.filter((preset) => !removed.has(preset.id)).map((preset) => {
    const saved = storedTabs.find((row) => row?.id === preset.id) || {};
    let fileName = cleanTabFileName(saved.fileName) || preset.fileName;
    if (usedNames.has(fileName)) fileName = preset.fileName;
    let suffix = 2;
    while (usedNames.has(fileName)) {
      fileName = preset.fileName.replace(/(\.tex|\.sty)$/i, `-${suffix}$1`);
      suffix += 1;
    }
    usedNames.add(fileName);
    return {
      ...preset,
      fileName,
      label: safeTabLabel(saved.label, preset.label),
    };
  });

  const loadedFiles = {};
  standardTabs.forEach((tab) => {
    const preset = DEFAULT_STANDARD_TABS.find((row) => row.id === tab.id);
    let content = storedFiles[tab.fileName];
    if (tab.id === 'exam') content = loadedSource;
    else if (typeof content !== 'string') content = storedFiles[preset.fileName];
    if (typeof content !== 'string') content = DEFAULT_FILE_CONTENT[tab.id] || '';
    loadedFiles[tab.fileName] = content;
  });

  const customTabs = [];
  const addCustom = (fileName, label) => {
    if (!fileName || usedNames.has(fileName)) return;
    usedNames.add(fileName);
    customTabs.push({ id: fileName, fileName, label: safeTabLabel(label, fileName) });
  };

  storedTabs.forEach((row) => {
    if (!row || STANDARD_TAB_IDS.has(row.id)) return;
    const fileName = cleanTabFileName(row.fileName);
    if (!fileName || typeof storedFiles[fileName] !== 'string') return;
    addCustom(fileName, row.label);
  });

  Object.keys(storedFiles).forEach((fileName) => {
    if (usedNames.has(fileName) || STANDARD_FILE_NAMES.has(fileName)) return;
    if (!cleanTabFileName(fileName) || typeof storedFiles[fileName] !== 'string') return;
    addCustom(fileName, fileName);
  });

  customTabs.forEach((tab) => {
    loadedFiles[tab.fileName] = storedFiles[tab.fileName];
  });

  return {
    standardTabs,
    customTabs,
    loadedFiles,
    removedStandardTabs,
    mediaFiles: normalizeMediaFiles(data?.packetConfig?.mediaFiles),
  };
}

function readExamSplit() {
  if (typeof window === 'undefined') return EXAM_SPLIT_DEFAULT;
  try {
    const raw = window.localStorage.getItem(EXAM_SPLIT_KEY);
    if (raw !== null && raw !== '') {
      const stored = Number(raw);
      if (Number.isFinite(stored)) return Math.min(EXAM_SPLIT_MAX, Math.max(EXAM_SPLIT_MIN, stored));
    }
  } catch {
    // Local storage can be unavailable in private windows; the default still works.
  }
  return EXAM_SPLIT_DEFAULT;
}

/* The last PDF this browser rendered for an exam. Kept client-side rather
   than written back to the exam: a compile must not bump the collaborative
   revision other editors are saving against. */
const PDF_MEMORY_TTL_MS = 55 * 60 * 1000;

function pdfMemoryKey(examId) {
  return `prose.exam-pdf.${examId || 'unknown'}`;
}

function readRememberedPdf(examId) {
  try {
    const raw = window.localStorage.getItem(pdfMemoryKey(examId));
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved?.url || Number(saved.expiresAt) <= Date.now()) return null;
    return saved;
  } catch {
    return null;
  }
}

function rememberPdf(examId, entry) {
  try {
    window.localStorage.setItem(pdfMemoryKey(examId), JSON.stringify(entry));
  } catch {
    /* Storage disabled or full: the next visit simply compiles again. */
  }
}

function pdfTitleFor(name, tab, variant = 'exam') {
  const examTitle = String(name || 'Exam').trim() || 'Exam';
  if (variant === 'answer_key') return `${examTitle} — Answer Key`;
  if (variant === 'solutions') return `${examTitle} — Solutions`;
  if (tab && tab.id !== 'exam') {
    return `${examTitle} — ${tab.label || tab.fileName.replace(/\.(tex|sty)$/i, '')}`;
  }
  return examTitle;
}

/* A named route segment gives the opened or downloaded PDF a real filename;
   a bare blob URL always shows its UUID. The API accepts both. */
function pdfNamedUrl(remoteUrl, title, download = false) {
  if (!remoteUrl) return '';
  const clean = String(title || 'Document')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'Document';
  try {
    const url = new URL(resolvePdfUrl(remoteUrl));
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${encodeURIComponent(`${clean}.pdf`)}`;
    if (download) url.searchParams.set('download', '1');
    return url.toString();
  } catch {
    return remoteUrl;
  }
}

function downloadNamedPdf(remoteUrl, title) {
  const href = pdfNamedUrl(remoteUrl, title, true);
  if (!href) return;
  const link = document.createElement('a');
  link.href = href;
  link.download = `${String(title || 'Document').replace(/\.pdf$/i, '')}.pdf`;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function parsePageSelection(value, total) {
  const max = Math.max(1, Number(total) || 1);
  const tokens = String(value || '').split(/[,\s]+/).filter(Boolean);
  if (!tokens.length) throw new Error('Choose at least one page.');
  const pages = [];
  for (const token of tokens) {
    const match = token.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) throw new Error('Use page numbers or ranges, such as 1-2, 4.');
    const from = Number(match[1]);
    const to = Number(match[2] || match[1]);
    if (from < 1 || to < 1 || from > max || to > max) {
      throw new Error(`Pages must be between 1 and ${max}.`);
    }
    const step = from <= to ? 1 : -1;
    for (let page = from; page !== to + step; page += step) pages.push(page);
  }
  if (pages.length > 200) throw new Error('Choose 200 pages or fewer.');
  return pages;
}

async function pdfPagesBlob(sourceUrl, pages) {
  const { PDFDocument } = await import('pdf-lib');
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error('The compiled PDF could not be read.');
  const source = await PDFDocument.load(await response.arrayBuffer());
  if (pages.some((page) => page > source.getPageCount())) {
    throw new Error(`This PDF has ${source.getPageCount()} pages.`);
  }
  const output = await PDFDocument.create();
  const copied = await output.copyPages(
    source,
    pages.map((page) => page - 1),
  );
  copied.forEach((page) => output.addPage(page));
  return new Blob([await output.save()], { type: 'application/pdf' });
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function readableError(err) {
  const body = err?.response?.data;
  if (typeof body?.error === 'string') return body.error;
  return body?.error?.message || err?.message || 'Compilation failed.';
}


/* One entry per source position the compiler reported. Tectonic prints the
   offending source after a bare `l.19`; older lanes prefix `Line 19:`. The
   pane lists these like a build log, so a document with several errors shows
   all of them instead of only the first. */
function compileDiagnostics(message) {
  const text = String(message || '');
  const rows = text.split('\n');
  const out = [];
  const seen = new Set();
  const push = (line, detail) => {
    const number = Number(line);
    if (!Number.isInteger(number) || number < 1) return;
    const label = String(detail || '').replace(/^[\s.…]+/, '').trim() || 'LaTeX error';
    const key = `${number}:${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ line: number, message: label, severity: 'error' });
  };
  rows.forEach((row, index) => {
    const tectonic = row.match(/^\s*l\.(\d+)\b(.*)$/);
    if (tectonic) {
      push(tectonic[1], tectonic[2] || rows[index + 1]);
      return;
    }
    const legacy = row.match(/\bLine (\d+):\s*(.*)$/);
    if (legacy) push(legacy[1], legacy[2] || row);
  });
  if (!out.length) {
    const first = compileLine(text);
    if (first) push(first, rows.find((row) => row.trim()));
  }
  return out.slice(0, 8);
}

function compileLine(message) {
  const text = String(message || '');
  // Tectonic reports the source position as `l.48` after the error line; older
  // server paths prepend `Line 48:`. Neither is guaranteed, and inventing a
  // line when the engine did not give one is worse than showing none.
  const match =
    text.match(/Line\s+(\d+)/i) ||
    text.match(/^l\.(\d+)\b/m) ||
    text.match(/:(\d+):\s/);
  return match ? Number(match[1]) : null;
}

/* Document & exam settings: the paper-level controls a tournament director
   needs before printing — round identity, timing, sections and packet layout. */
function FileTabDialog({ state, onClose, onSubmit }) {
  const [fileName, setFileName] = useState(state?.fileName || '');
  const [label, setLabel] = useState(state?.label || '');
  const [error, setError] = useState('');

  useEffect(() => {
    setFileName(state?.fileName || '');
    setLabel(state?.label || '');
    setError('');
  }, [state]);

  if (!state) return null;
  const adding = state.mode === 'add';

  const submit = () => {
    const problem = onSubmit?.({ fileName, label });
    if (problem) setError(problem);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={adding ? 'Add a document tab' : `Rename ${state.label || state.fileName}`}
      className="v2-file-dialog"
      closeButton
      footer={
        <>
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={submit}>
            {adding ? 'Add tab' : 'Save tab'}
          </button>
        </>
      }
    >
      <div className="v2-file-dialog__body">
        <label className="v2-file-dialog__field">
          Tab title
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g. Scoring notes"
            autoFocus
          />
        </label>
        <label className="v2-file-dialog__field">
          File name
          <input
            value={fileName}
            onChange={(event) => setFileName(event.target.value)}
            placeholder="e.g. notes.tex"
            spellCheck="false"
          />
        </label>
        <p className="v2-file-dialog__hint">
          {state.isStandard
            ? 'This is a built-in document role. You can rename the file, but it must stay a .tex document.'
            : 'Use .tex for a document or .sty for a package. Letters, numbers, dots, dashes and underscores only.'}
        </p>
        {error ? (
          <p className="v2-file-dialog__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function DocumentSettingsModal({
  exam,
  name,
  autoCompanions: initialAutoCompanions = true,
  companionSummary = null,
  onFillCompanions,
  onClose,
  onSave,
  onUploadFrontPage,
  onRemoveFrontPage,
}) {
  const [autoCompanions, setAutoCompanions] = useState(initialAutoCompanions !== false);
  const [form, setForm] = useState({
    name: name || exam?.name || '',
    competition: exam?.competition || '',
    label: exam?.round || exam?.label || '',
    timeLimit: exam?.timeLimit ?? 60,
    documentKind: exam?.documentKind || 'exam',
    sections: (exam?.sections || [{ name: 'Main Round', slotCount: 10 }]).map((s) => ({
      name: s.name || 'Section',
      slotCount: s.slotCount || 10,
    })),
  });
  const set = (key) => (event) => {
    const value = event?.target?.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const [assetBusy, setAssetBusy] = useState(false);
  const [assetError, setAssetError] = useState('');
  const frontPage = exam?.frontPage || null;

  const uploadFrontPage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onUploadFrontPage) return;
    setAssetBusy(true);
    setAssetError('');
    try {
      await onUploadFrontPage(file);
    } catch (err) {
      setAssetError(readableError(err));
    } finally {
      setAssetBusy(false);
    }
  };

  const removeFrontPage = async () => {
    if (!onRemoveFrontPage) return;
    setAssetBusy(true);
    setAssetError('');
    try {
      await onRemoveFrontPage();
    } catch (err) {
      setAssetError(readableError(err));
    } finally {
      setAssetBusy(false);
    }
  };

  const submit = () => {
    onSave({
      name: form.name.trim() || 'Untitled exam',
      competition: form.competition,
      label: form.label,
      timeLimit: form.timeLimit === '' ? null : Number(form.timeLimit),
      documentKind: form.documentKind,
      sections: form.sections.map((s) => ({ name: s.name, slotCount: Number(s.slotCount) || 10 })),
      packetConfig: {
        ...(exam?.packetConfig || {}),
        autoCompanions,
      },
    });
  };

  return (
    <div className="v2-exam-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="v2-exam-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Document & exam settings"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="v2-exam-modal__head">
          <h2>Document &amp; exam settings</h2>
          <button type="button" className="ib" aria-label="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.6} />
          </button>
        </div>

        <div className="v2-exam-modal__body">
          <fieldset>
            <legend>Round</legend>
            <label>
              Exam title
              <input value={form.name} onChange={set('name')} />
            </label>
            <label>
              Team / event
              <input value={form.competition} onChange={set('competition')} />
            </label>
            <div className="v2-exam-modal__row">
              <label>
                Round label
                <input value={form.label} onChange={set('label')} placeholder="Individual" />
              </label>
              <label>
                Time limit (min)
                <input type="number" min="0" value={form.timeLimit} onChange={set('timeLimit')} />
              </label>
              <label>
                Document kind
                <select value={form.documentKind} onChange={set('documentKind')}>
                  <option value="exam">Exam</option>
                  <option value="power_round">Power round</option>
                  <option value="packet">Packet</option>
                </select>
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend>Sections</legend>
            {form.sections.map((section, index) => (
              <div className="v2-exam-modal__row" key={index}>
                <label>
                  Section name
                  <input
                    value={section.name}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sections: current.sections.map((s, i) =>
                          i === index ? { ...s, name: event.target.value } : s
                        ),
                      }))
                    }
                  />
                </label>
                <label>
                  Slots
                  <input
                    type="number"
                    min="1"
                    value={section.slotCount}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sections: current.sections.map((s, i) =>
                          i === index ? { ...s, slotCount: event.target.value } : s
                        ),
                      }))
                    }
                  />
                </label>
                <button
                  type="button"
                  className="ghost"
                  disabled={form.sections.length === 1}
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      sections: current.sections.filter((_, i) => i !== index),
                    }))
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className="ghost"
              onClick={() =>
                setForm((current) => ({
                  ...current,
                  sections: [...current.sections, { name: `Section ${current.sections.length + 1}`, slotCount: 10 }],
                }))
              }
            >
              + Add section
            </button>
          </fieldset>

          <fieldset>
            <legend>Answer &amp; solution sheets</legend>
            <label className="v2-exam-modal__check">
              <input
                type="checkbox"
                checked={autoCompanions}
                onChange={(event) => setAutoCompanions(event.target.checked)}
              />
              Add missing answer and solution entries when problems are added
            </label>
            {companionSummary ? (
              <div className="v2-exam-companion-summary">
                <span>
                  {companionSummary.entries.length} problems · answers{' '}
                  {companionSummary.answers.covered}/{companionSummary.answers.total} · solutions{' '}
                  {companionSummary.solutions.covered}/{companionSummary.solutions.total}
                </span>
                {companionSummary.answers.missing.length || companionSummary.solutions.missing.length ? (
                  <span>
                    Missing:{' '}
                    {[
                      ...companionSummary.answers.missing.map((entry) => `${entry.id} answer`),
                      ...companionSummary.solutions.missing.map((entry) => `${entry.id} solution`),
                    ]
                      .slice(0, 6)
                      .join(', ')}
                  </span>
                ) : (
                  <span>Every paper problem has its answer and solution entry.</span>
                )}
                <button
                  type="button"
                  className="ghost"
                  disabled={
                    !companionSummary.answers.missing.length &&
                    !companionSummary.solutions.missing.length
                  }
                  onClick={onFillCompanions}
                >
                  Add missing now
                </button>
              </div>
            ) : null}
          </fieldset>

          <fieldset>
            <legend>Assets</legend>
            <div className="v2-exam-modal__row">
              <label>
                Front page image (PNG, JPEG, WebP or PDF)
                <input
                  type="file"
                  aria-label="Front page image"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  disabled={assetBusy || !onUploadFrontPage}
                  onChange={uploadFrontPage}
                />
              </label>
              {frontPage?.name ? (
                <button type="button" className="ghost" onClick={removeFrontPage} disabled={assetBusy}>
                  Remove image
                </button>
              ) : null}
            </div>
            {frontPage?.name ? <p className="v2-exam-modal__asset">Current: {frontPage.name}</p> : null}
            {assetError ? <p role="alert">{assetError}</p> : null}
          </fieldset>
        </div>

        <div className="v2-exam-modal__foot">
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={submit}>
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
}

function ScoutPanel({ mode, name, onClose, onChoose, onCreate, onChange, busy, error }) {
  const [ask, setAsk] = useState('');
  if (mode === 'new') {
    return (
      <aside className="v2-exam-scout" aria-label="Scout new exam">
        <div className="v2-exam-scout__head">
          <Sparkles size={14} strokeWidth={1.6} />
          <span>Scout</span>
          <span className="muted">New exam</span>
          <span className="end">
            <button type="button" className="ib" aria-label="Close Scout" onClick={onClose}>
              <X size={14} strokeWidth={1.6} />
            </button>
          </span>
        </div>
        <div className="v2-exam-scout__body">
          <div className="v2-exam-scout__bubble">Create an exam with 10 problems</div>
          <p>Happy to. A few quick questions.</p>
          <div className="v2-exam-scout__bubble">{name || 'Riverside Open 2026 Individual'}</div>
          <p>Fill it with Ready problems?</p>
          <div className="v2-exam-scout__options">
            <button type="button" className="v2-exam-scout__option" onClick={() => onChoose('balanced')}>
              <span>1</span> Yes, balance topics and difficulty
            </button>
            <button type="button" className="v2-exam-scout__option" onClick={() => onChoose('pick')}>
              <span>2</span> Yes, but let me pick
            </button>
            <button type="button" className="v2-exam-scout__option" onClick={() => onChoose('empty')}>
              <span>3</span> No, leave slots empty
            </button>
          </div>
          <p style={{ marginTop: 14, fontSize: 'var(--fs-meta)', color: 'var(--t4)' }}>
            Nothing is created until you approve the draft.
          </p>
        </div>
        <div className="v2-exam-scout__composer">
          <input
            value={ask}
            onChange={(event) => setAsk(event.target.value)}
            placeholder="Ask about this exam"
            aria-label="Ask about this exam"
            onKeyDown={(event) => {
              if (event.key === 'Enter' && ask.trim()) onChoose('balanced');
            }}
          />
          <button type="button" className="ib" aria-label="Send to Scout" disabled={!ask.trim()} onClick={() => onChoose('balanced')}>
            ↑
          </button>
        </div>
      </aside>
    );
  }
  return (
    <aside className="v2-exam-scout" aria-label="Scout exam draft">
      <div className="v2-exam-scout__head">
        <Sparkles size={14} strokeWidth={1.6} />
        <span>Scout</span>
        <span className="muted">New exam</span>
        <span className="end">
          <button type="button" className="ib" aria-label="Close Scout" onClick={onClose}>
            <X size={14} strokeWidth={1.6} />
          </button>
        </span>
      </div>
      <div className="v2-exam-scout__body">
        <div className="v2-exam-scout__bubble">Yes, balance topics and difficulty</div>
        <p>Here&apos;s the draft. Nothing is saved until you create it.</p>
        <div className="v2-exam-scout__draft">
          <h4>
            <FileText size={14} strokeWidth={1.6} /> Draft exam · 10 problems
          </h4>
          <p>Algebra 3, Geometry 3, Combinatorics 2, Number theory 2 · difficulty 2–9</p>
          <div className="v2-exam-scout__actions">
            <button type="button" className="btn primary" onClick={onCreate} disabled={busy || !name.trim()}>
              {busy ? 'Creating…' : 'Create exam'}
            </button>
            <button type="button" className="btn secondary" onClick={onChange} disabled={busy}>
              Change something
            </button>
          </div>
          {error ? <p style={{ color: 'var(--bad)', marginTop: 8 }}>{error}</p> : null}
        </div>
      </div>
      <div className="v2-exam-scout__composer">
        <input
          value={ask}
          onChange={(event) => setAsk(event.target.value)}
          placeholder="Ask about this exam"
          aria-label="Ask about this exam draft"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && ask.trim()) setAsk('');
          }}
        />
        <button type="button" className="ib" aria-label="Send to Scout draft" disabled={!ask.trim()} onClick={() => setAsk('')}>
          ↑
        </button>
      </div>
    </aside>
  );
}

function _ExamPaper({ exam, slots, page, cover = true }) {
  if (cover && page === 1) {
    const rawExamName = exam?.name || 'Competition Exam';
    const cleanExamName = rawExamName.replace(/^.*?(?:20\d\d)\s+/, '') || rawExamName;
    return (
      <article className="v2-exam-paper v2-exam-paper--cover">
        <div className="v2-exam-cover-head">
          <img src="/logo.jpg" alt="" width={32} height={32} style={{ borderRadius: 4, objectFit: 'contain' }} />
          <div>
            <div className="v2-exam-cover-org">{exam?.competition || 'Tournament Exam'}</div>
            <h1 className="v2-exam-cover-title">{cleanExamName}</h1>
          </div>
        </div>
        <div className="v2-exam-cover-meta">
          <span>{exam?.packetConfig?.examDate || exam?.examDate || 'Spring 2026'}</span>
          <span>·</span>
          <span>{exam?.round || 'Individual Round'}</span>
          <span>·</span>
          <span>{exam?.timeLimit ? `${exam.timeLimit} minutes` : '60 minutes'}</span>
        </div>
        <div className="v2-exam-cover-idbox">
          <div className="v2-exam-id-field"><span>Student Name:</span> <div className="line" /></div>
          <div className="v2-exam-id-field"><span>School / Team:</span> <div className="line" /></div>
          <div className="v2-exam-id-row">
            <div className="v2-exam-id-field half"><span>Student ID:</span> <div className="line" /></div>
            <div className="v2-exam-id-field half"><span>Desk #:</span> <div className="line" /></div>
          </div>
        </div>
        <div className="v2-exam-cover-rules">
          <b>Official Tournament Instructions</b>
          <ol>
            <li>Do not open this booklet until instructed to begin by the proctor.</li>
            <li>Calculators, computing devices, notes, and external reference materials are strictly prohibited.</li>
            <li>All numerical answers must be written in exact, simplified form unless otherwise specified.</li>
            <li>Record all final answers on the official response sheet before time expires.</li>
            <li>Ties will be resolved using algorithmic problem weights and verified submission timestamps.</li>
          </ol>
        </div>
        <div className="v2-exam-cover-scoretable">
          <div className="head">Proctor Grading Summary</div>
          <div className="grid">
            {slots.slice(0, 10).map((s, idx) => (
              <div key={idx} className="cell">
                <span className="lbl">P{idx + 1}</span>
                <span className="box" />
              </div>
            ))}
            <div className="cell total">
              <span className="lbl">Total</span>
              <span className="box" />
            </div>
          </div>
        </div>
        <div className="pageno">Cover</div>
      </article>
    );
  }

  const problemPage = cover ? page - 1 : page;
  const start = (problemPage - 1) * 5;
  const visible = slots.slice(start, start + 5);
  if (!slots.some((slot) => slot.title)) {
    return (
      <article className="v2-exam-paper">
        <div className="pageno">{page}</div>
      </article>
    );
  }
  return (
    <article className="v2-exam-paper">
      {!cover && page === 1 ? (
        <>
          <h2>{exam?.name || 'Untitled exam'}</h2>
          {(exam?.packetConfig?.examDate || exam?.examDate) ? <div className="date">{exam.packetConfig?.examDate || exam.examDate}</div> : null}
          <div className="rule" />
          <div className="instructions">
            <b>Instructions.</b> Calculators are not allowed. Express every answer in exact form.
          </div>
        </>
      ) : null}
      <ol start={start + 1}>
        {visible.map((slot) => (
          <li key={slot.index}>
            {slot.title ? <KatexRenderer latex={slot.title} /> : null}
          </li>
        ))}
      </ol>
      <div className="pageno">{page}</div>
    </article>
  );
}

function PinOverrideForm({
  message,
  version,
  reason,
  confirmed,
  onReason,
  onConfirmed,
  onApply,
  onCancel,
  busy,
}) {
  return (
    <div className="v2-pin-override" role="alert">
      <b>Approval required</b>
      <p>{message || `v${version ?? '—'} is not the approved revision.`}</p>
      <label className="v2-pin-override__check">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => onConfirmed(event.target.checked)}
        />
        I understand this pins an unapproved revision.
      </label>
      <label>
        Why is this revision being pinned without review?
        <textarea
          value={reason}
          rows={3}
          onChange={(event) => onReason(event.target.value)}
          placeholder="Record the editorial reason for the audited override"
        />
      </label>
      <div className="v2-pin-override__actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy || !confirmed || !String(reason || '').trim()}
          onClick={onApply}
        >
          {busy ? 'Pinning…' : 'Record override and pin'}
        </button>
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function RevisionPickerModal({
  target,
  onClose,
  onPin,
  busy,
  error,
  override,
  overrideReason,
  onOverrideReason,
  overrideConfirmed,
  onOverrideConfirmed,
  onApplyOverride,
  onCancelOverride,
}) {
  const latestVersion = target?.latestVersion ?? null;
  const approved = target?.approval?.revisionId ? target.approval : null;
  const [choice, setChoice] = useState(approved ? 'approved' : 'latest');
  const approvedChoice = choice === 'approved' && approved;
  const selectedVersion = approvedChoice ? approved.version : latestVersion;

  return (
    <div className="v2-exam-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="v2-exam-modal v2-revision-picker"
        role="dialog"
        aria-modal="true"
        aria-label="Pin a problem revision"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="v2-exam-modal__head">
          <h2>Pin a revision</h2>
          <button type="button" className="ghost" onClick={onClose}>Close</button>
        </div>
        <div className="v2-revision-picker__body">
          <div className="v2-revision-picker__problem">
            <b>{target?.displayId || target?.id}</b>
            <span>{target?.latex?.slice(0, 160) || target?.title || 'Problem'}</span>
          </div>
          {error ? <p role="alert">{error}</p> : null}
          {override && override.kind === 'add' ? (
            <PinOverrideForm
              message={override.message}
              version={override.version}
              reason={overrideReason}
              confirmed={overrideConfirmed}
              onReason={onOverrideReason}
              onConfirmed={onOverrideConfirmed}
              onApply={onApplyOverride}
              onCancel={onCancelOverride}
              busy={busy}
            />
          ) : (
            <>
              {approved ? (
                <label className={`v2-revision-option${choice === 'approved' ? ' on' : ''}`}>
                  <input
                    type="radio"
                    name="revision-choice"
                    checked={choice === 'approved'}
                    onChange={() => setChoice('approved')}
                  />
                  <span>
                    <b>v{approved.version} — approved</b>
                    <em>
                      {approved.actor?.name || 'A reviewer'}
                      {approved.decidedAt ? ` · ${formatWhen(approved.decidedAt)}` : ''}
                    </em>
                    {approved.rationale ? <small>{approved.rationale}</small> : null}
                  </span>
                </label>
              ) : null}
              {latestVersion ? (
                <label className={`v2-revision-option${choice === 'latest' ? ' on' : ''}`}>
                  <input
                    type="radio"
                    name="revision-choice"
                    checked={choice === 'latest'}
                    onChange={() => setChoice('latest')}
                  />
                  <span>
                    <b>v{latestVersion} — latest</b>
                    <em>{approved?.isCurrent ? 'currently approved' : 'not approved'}</em>
                  </span>
                </label>
              ) : (
                <p className="v2-revision-picker__empty">
                  This problem has no tracked revisions yet. You can pin its current saved content.
                </p>
              )}
              <div className="v2-revision-picker__actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || (!selectedVersion && Boolean(latestVersion))}
                  onClick={() => onPin(approvedChoice ? approved.revisionId : null)}
                >
                  {busy
                    ? 'Pinning…'
                    : selectedVersion
                      ? `Pin v${selectedVersion}`
                      : 'Pin current version'}
                </button>
                <button type="button" className="ghost" onClick={onClose} disabled={busy}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function formatWhen(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function PinManifestModal({
  manifest,
  loading,
  error,
  onClose,
  onPin,
  busy,
  actionError,
  override,
  overrideReason,
  onOverrideReason,
  overrideConfirmed,
  onOverrideConfirmed,
  onApplyOverride,
  onCancelOverride,
}) {
  const slots = Array.isArray(manifest?.slots) ? manifest.slots : [];
  const warnings = Number.isFinite(manifest?.warnings) ? manifest.warnings : 0;
  return (
    <div className="v2-exam-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="v2-exam-modal v2-manifest"
        role="dialog"
        aria-modal="true"
        aria-label="Pin manifest"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="v2-exam-modal__head">
          <h2>Pin manifest</h2>
          <button type="button" className="ghost" onClick={onClose}>Close</button>
        </div>
        <div className="v2-manifest__body">
          {loading ? <p>Loading…</p> : null}
          {error ? <p role="alert">{error}</p> : null}
          {actionError ? <p role="alert">{actionError}</p> : null}
          {!loading && !error && manifest ? (
            <>
              <p className="v2-manifest__summary">
                {slots.length} slots · {warnings} warning{warnings === 1 ? '' : 's'}
              </p>
              {slots.length ? (
                <div className="v2-manifest__rows">
                  {slots.map((slot) => {
                    const missing = [
                      slot.readiness.missingStatement ? 'statement' : null,
                      slot.readiness.missingAnswer ? 'answer' : null,
                      slot.readiness.missingSolution ? 'solution' : null,
                      slot.readiness.contentSource === 'missing' ? 'pinned content' : null,
                    ].filter(Boolean);
                    const canPinApproved =
                      slot.approval.approvedRevisionId &&
                      slot.approval.approvedRevisionId !== slot.pinnedRevisionId;
                    const canPinLatest =
                      slot.latestVersion && slot.latestVersion !== slot.pinnedVersion;
                    return (
                      <div key={slot.assignmentId} className="v2-manifest__row">
                        <div className="v2-manifest__slot">
                          <b>{Number(slot.sectionIndex) + 1}.{Number(slot.slotIndex) + 1}</b>
                          <span>{slot.displayId || slot.problemId}</span>
                        </div>
                        <span className={`v2-manifest__badge ${slot.approval.state}`}>
                          {slot.approval.state === 'approved'
                            ? `v${slot.pinnedVersion} approved`
                            : slot.approval.state === 'legacy'
                              ? 'legacy approval'
                              : slot.approval.state === 'superseded'
                                ? `v${slot.approval.approvedVersion} approved; pin v${slot.pinnedVersion}`
                                : 'unapproved'}
                        </span>
                        <span className="v2-manifest__pin">
                          pinned v{slot.pinnedVersion ?? '—'} · latest v{slot.latestVersion ?? '—'}
                        </span>
                        {missing.length ? (
                          <span className="v2-manifest__missing">Missing: {missing.join(', ')}</span>
                        ) : null}
                        {slot.exception ? (
                          <span className="v2-manifest__exception">Override: {slot.exception.reason}</span>
                        ) : null}
                        <div className="v2-manifest__actions">
                          {canPinApproved ? (
                            <button
                              type="button"
                              className="ghost"
                              disabled={Boolean(busy)}
                              onClick={() => onPin(slot, slot.approval.approvedRevisionId)}
                            >
                              Pin approved v{slot.approval.approvedVersion}
                            </button>
                          ) : null}
                          {canPinLatest ? (
                            <button
                              type="button"
                              className="ghost"
                              disabled={Boolean(busy)}
                              onClick={() => onPin(slot, null)}
                            >
                              {busy === slot.assignmentId ? 'Pinning…' : `Pin latest v${slot.latestVersion}`}
                            </button>
                          ) : null}
                        </div>
                        {override?.assignmentId === slot.assignmentId ? (
                          <PinOverrideForm
                            message={override.message}
                            version={override.version}
                            reason={overrideReason}
                            confirmed={overrideConfirmed}
                            onReason={onOverrideReason}
                            onConfirmed={onOverrideConfirmed}
                            onApply={onApplyOverride}
                            onCancel={onCancelOverride}
                            busy={busy === slot.assignmentId}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p>No problems pinned yet.</p>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const pickerAuthorName = (author) => {
  if (!author) return '—';
  if (typeof author === 'string') return author;
  return (
    author.name ||
    [author.firstName, author.lastName].filter(Boolean).join(' ') ||
    author.initials ||
    '—'
  );
};

const formatPickerDay = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

function ProblemPickPanel({
  targetId,
  query,
  onQueryChange,
  problems,
  loading,
  bankError,
  error,
  selectedCode,
  onSelect,
  onClose,
  filters,
  onFiltersChange,
  tagOptions = [],
}) {
  const selectedTags = Array.isArray(filters?.tags) ? filters.tags : [];
  const tagMode = filters?.tagMode === 'all' ? 'all' : 'any';
  const difficulty = filters?.difficulty || 'any';
  const endorsedOnly = Boolean(filters?.endorsedOnly);
  const filtersActive = selectedTags.length > 0 || difficulty !== 'any' || endorsedOnly;
  const [tagOpen, setTagOpen] = useState(false);
  const tagWrapRef = useRef(null);
  const tagButtonRef = useRef(null);

  const patchFilters = (patch) => {
    onFiltersChange?.({ ...(filters || emptyPickerFilters()), ...patch });
  };
  const toggleTag = (tag) => {
    const exists = selectedTags.some(
      (item) => String(item).toLowerCase() === String(tag).toLowerCase()
    );
    patchFilters({
      tags: exists
        ? selectedTags.filter(
            (item) => String(item).toLowerCase() !== String(tag).toLowerCase()
          )
        : [...selectedTags, tag],
    });
  };

  useEffect(() => {
    if (!tagOpen) return undefined;
    const onPointerDown = (event) => {
      if (!tagWrapRef.current?.contains(event.target)) setTagOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setTagOpen(false);
      tagButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tagOpen]);

  return (
    <div className="v2-exam-pick">
      <div className="v2-exam-pick__head">
        <div>
          <b>Choose a problem</b>
          <span>{targetId ? `Replacing ${targetId}` : 'Inserting a problem token'}</span>
        </div>
        <button type="button" className="ib" aria-label="Close problem picker" onClick={onClose}>
          <X size={15} strokeWidth={1.7} />
        </button>
      </div>
      <div className="v2-exam-pick__body">
        <div className="v2-exam-pick__toolbar">
          <label className="v2-exam-pick__searchWrap">
            <Search size={14} strokeWidth={1.7} aria-hidden="true" />
            <input
              className="v2-exam-pick__search"
              autoFocus
              aria-label="Search problem bank"
              placeholder="Search problems"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
            />
          </label>
        </div>
        <div className="v2-exam-pick__filters" role="group" aria-label="Problem filters">
          <div className="v2-exam-pick__tagMenu" ref={tagWrapRef}>
            <button
              type="button"
              ref={tagButtonRef}
              className={`v2-exam-pick__filterBtn${selectedTags.length ? ' is-on' : ''}`}
              aria-expanded={tagOpen}
              aria-haspopup="dialog"
              onClick={() => setTagOpen((open) => !open)}
            >
              Tags
              {selectedTags.length ? (
                <span className="v2-exam-pick__filterCount">{selectedTags.length}</span>
              ) : null}
              <ChevronDown size={11} aria-hidden="true" />
            </button>
            {tagOpen ? (
              <div className="v2-exam-pick__tagPop" role="dialog" aria-label="Filter problems by tag">
                <div className="v2-exam-pick__tagPopHead">
                  <b>Tags</b>
                  {selectedTags.length > 1 ? (
                    <span className="v2-exam-pick__tagMode" role="group" aria-label="Tag match mode">
                      <button
                        type="button"
                        aria-pressed={tagMode === 'any'}
                        onClick={() => patchFilters({ tagMode: 'any' })}
                      >
                        Any
                      </button>
                      <button
                        type="button"
                        aria-pressed={tagMode === 'all'}
                        onClick={() => patchFilters({ tagMode: 'all' })}
                      >
                        All
                      </button>
                    </span>
                  ) : null}
                </div>
                {tagOptions.length ? (
                  <div className="v2-exam-pick__tagList">
                    {tagOptions.map((tag) => {
                      const checked = selectedTags.some(
                        (item) => String(item).toLowerCase() === String(tag).toLowerCase()
                      );
                      return (
                        <label key={tag} className="v2-exam-pick__tagOpt">
                          <input type="checkbox" checked={checked} onChange={() => toggleTag(tag)} />
                          <span>{tag}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="v2-exam-pick__muted">No tags in the bank.</p>
                )}
              </div>
            ) : null}
          </div>

          <label className="v2-exam-pick__selectWrap">
            <Sliders size={12} strokeWidth={1.7} aria-hidden="true" />
            <select
              className="v2-exam-pick__select"
              aria-label="Filter by difficulty"
              value={difficulty}
              onChange={(event) => patchFilters({ difficulty: event.target.value })}
            >
              <option value="any">Any difficulty</option>
              {PICKER_DIFFICULTY_BANDS.map((band) => (
                <option key={band.value} value={band.value}>
                  {band.label}
                </option>
              ))}
            </select>
            <ChevronDown size={11} aria-hidden="true" />
          </label>

          <button
            type="button"
            className={`v2-exam-pick__filterBtn${endorsedOnly ? ' is-on' : ''}`}
            aria-pressed={endorsedOnly}
            onClick={() => patchFilters({ endorsedOnly: !endorsedOnly })}
          >
            <Check size={12} strokeWidth={2} aria-hidden="true" />
            Endorsed
          </button>

          {filtersActive ? (
            <button
              type="button"
              className="v2-exam-pick__clear"
              onClick={() => patchFilters(emptyPickerFilters())}
            >
              <X size={11} aria-hidden="true" />
              Clear
            </button>
          ) : null}
        </div>
        {bankError ? (
          <p className="v2-exam-pick__error" role="alert">{bankError}</p>
        ) : null}
        {error ? <p className="v2-exam-pick__error" role="alert">{error}</p> : null}
        {loading ? <p className="v2-exam-pick__muted">Loading bank…</p> : null}
        {!loading && !bankError && !problems.length ? (
          <p className="v2-exam-pick__muted">
            {filtersActive
              ? 'No problems match that search or filters.'
              : 'No problems match that search.'}
          </p>
        ) : null}
        {!loading && problems.length ? (
          <div className="v2-exam-mini" role="table" aria-label="Problem inventory">
            <div className="v2-exam-mini__head" role="row">
              <span role="columnheader">Stage</span>
              <span role="columnheader">Code</span>
              <span role="columnheader">Problem</span>
              <span role="columnheader">Elo</span>
              <span role="columnheader" className="v2-exam-mini__tagsHead">Tags</span>
              <span role="columnheader" className="v2-exam-mini__authorHead">Author</span>
              <span role="columnheader" className="v2-exam-mini__dateHead">Date</span>
            </div>
            <div className="v2-exam-mini__body" role="rowgroup">
              {problems.map((problem) => {
                const selected = selectedCode === problem.code;
                return (
                  <div
                    key={problem.code}
                    role="row"
                    tabIndex={0}
                    className={`v2-exam-mini__row${selected ? ' is-selected' : ''}`}
                    aria-selected={selected}
                    onClick={() => onSelect(problem)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect(problem);
                      }
                    }}
                  >
                    <span className="v2-exam-mini__stage" role="cell">
                      <span className={`v2-exam-mini__dot ${stageDotKind(problem.stage)}`} aria-hidden="true" />
                      <span>{problem.stage || 'Draft'}</span>
                    </span>
                    <span className="v2-exam-mini__code" role="cell">{problem.code}</span>
                    <span className="v2-exam-mini__stmt" role="cell">
                      <KatexRenderer latex={problem.previewLatex || problem.title} preview />
                    </span>
                    <span className="v2-exam-mini__rating" role="cell">
                      {formatRating(problem.eloRating)}
                    </span>
                    <span className="v2-exam-mini__tags" role="cell">
                      {(problem.tags || []).length ? (
                        <>
                          <TagPill tag={problem.tags[0]} />
                          {problem.tags.length > 1 ? (
                            <span className="v2-exam-mini__more">+{problem.tags.length - 1}</span>
                          ) : null}
                        </>
                      ) : (
                        <span className="v2-exam-mini__empty">—</span>
                      )}
                    </span>
                    <span className="v2-exam-mini__author" role="cell">
                      {pickerAuthorName(problem.author)}
                    </span>
                    <span className="v2-exam-mini__date" role="cell">
                      {formatPickerDay(problem.createdAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const AUTOSAVE_DELAY_MS = 700;

/* The document is saved as one unit: the source plus every deliverable tab.
   Hashing the pair lets the editor skip a write when a state update only
   echoes what the server already has. */
const deliverableSignature = (source, files = {}, tabs = [], mediaFiles = []) =>
  sourceSignature(
    JSON.stringify([
      String(source || ''),
      Object.keys(files || {})
        .sort()
        .map((key) => [key, String(files[key] ?? '')]),
      (tabs || []).map((tab) => [tab.id, tab.fileName, tab.label]),
      // Binary uploads are immutable once added. A short tail plus length
      // detects a replacement without hashing megabytes on every keystroke.
      (mediaFiles || []).map((asset) => [
        asset.name,
        asset.type,
        asset.size,
        asset.dataUrl.length,
        asset.dataUrl.slice(-48),
      ]),
    ])
  );

export default function ExamEditor({ embedded = false, review = false }) {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  let user = null;
  try {
    user = useAuth()?.user;
  } catch {
    user = null;
  }
  const { isDemo } = useDemo() || {};
  const activeOrgName = user?.organization?.name || user?.activeOrganization?.name;
  const isNew = !id || id === 'new' || id === 'undefined';
  const isReview = review || String(location.pathname).endsWith('/review');
  const isDraftReview = isNew && isReview;
  const requestedName = searchParams.get('name') || '';
  const fill = searchParams.get('fill');
  const fallbackExamName = requestedName || (activeOrgName ? `${activeOrgName} Exam` : 'New Exam');
  const blankSlots = DEMO_PROBLEMS.map((p, index) => ({ ...p, index, code: null, title: '', topic: '', answer: '' }));
  const [exam, setExam] = useState(isDemo ? (isNew ? { ...DEMO_EXAM, id: undefined, name: fallbackExamName } : DEMO_EXAM) : null);
  const [name, setName] = useState(requestedName || (isDemo ? DEMO_EXAM.name : isNew ? fallbackExamName : ''));
  const [slots, setSlots] = useState(
    isDemo && isDraftReview && fill !== 'empty'
      ? DEMO_PROBLEMS.map((p, index) => ({ ...p, index }))
      : blankSlots,
  );
  const [source, setSource] = useState(
    isDemo && isDraftReview && fill !== 'empty'
      ? examLatex(fallbackExamName, DEMO_PROBLEMS, true, { competition: activeOrgName })
      : BLANK_EXAM_LATEX,
  );

  const [standardTabs, setStandardTabs] = useState(DEFAULT_STANDARD_TABS);
  const [activeFile, setActiveFile] = useState('exam.tex');
  const [deliverableFiles, setDeliverableFiles] = useState(() => ({
    'exam.tex': isDemo && isDraftReview && fill !== 'empty'
      ? examLatex(fallbackExamName, DEMO_PROBLEMS, true, { competition: activeOrgName })
      : BLANK_EXAM_LATEX,
    'cover.tex': DEFAULT_COVER_LATEX,
    'solutions.tex': DEFAULT_SOLUTIONS_LATEX,
    'rubric.tex': DEFAULT_RUBRIC_LATEX,
  }));
  const [customTabs, setCustomTabs] = useState([]);
  const [removedStandardTabs, setRemovedStandardTabs] = useState([]);
  const removedStandardTabsRef = useRef([]);
  const [mediaFiles, setMediaFiles] = useState([]);
  const [activeAsset, setActiveAsset] = useState(null);
  const [mediaError, setMediaError] = useState('');
  const deliverableStateRef = useRef({});
  // Per-exam companion sync: adding a problem appends the matching answer and
  // solution commands unless the author explicitly turns it off in settings.
  const [autoCompanions, setAutoCompanions] = useState(true);
  const [fileDialog, setFileDialog] = useState(null);

  const allTabs = useMemo(() => [...standardTabs, ...customTabs], [standardTabs, customTabs]);
  const activeMedia = mediaFiles.find((asset) => asset.name === activeAsset) || null;
  const activeTextTab = allTabs.find((tab) => tab.fileName === activeFile) || null;
  const examFileName = standardTabs.find((tab) => tab.id === 'exam')?.fileName || 'exam.tex';
  const solutionsFileName =
    standardTabs.find((tab) => tab.id === 'solutions')?.fileName || 'solutions.tex';
  const rubricFileName = standardTabs.find((tab) => tab.id === 'rubric')?.fileName || 'rubric.tex';
  const hasAnswerTab = standardTabs.some((tab) => tab.id === 'rubric');
  const hasSolutionsTab = standardTabs.some((tab) => tab.id === 'solutions');
  const allTabsRef = useRef(allTabs);
  const examFileNameRef = useRef(examFileName);
  const autoCompanionsRef = useRef(autoCompanions);
  allTabsRef.current = allTabs;
  examFileNameRef.current = examFileName;
  autoCompanionsRef.current = autoCompanions;
  removedStandardTabsRef.current = removedStandardTabs;

  // Preferences & Split Recompile Dropdown
  const [recompileMenuOpen, setRecompileMenuOpen] = useState(false);
  const recompileGroupRef = useRef(null);
  const [draftImages, setDraftImages] = useState(() => {
    try {
      return localStorage.getItem('prose.exam.draft-images') === 'true';
    } catch {
      return false;
    }
  });
  const [stopOnError, setStopOnError] = useState(() => {
    try {
      return localStorage.getItem('prose.exam.stop-on-error') === 'true';
    } catch {
      return false;
    }
  });
  const [invertPdfDark, setInvertPdfDark] = useState(() => {
    try {
      return localStorage.getItem('prose.exam.night-pdf') === 'true';
    } catch {
      return false;
    }
  });

  // Settings Modal Dialog
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('appearance');

  // History baseline & search
  const [historyBaseline, setHistoryBaseline] = useState('current');
  const [historySearch, setHistorySearch] = useState('');

  const compileAbortControllerRef = useRef(null);
  const compileInFlightRef = useRef(false);

  // Autosave: edits are written as they settle, so the document has no Save
  // button and no "unsaved" state to explain. A revision-aware write stops two
  // editors from silently replacing each other's work.
  const [saveState, setSaveState] = useState('idle');
  const [saveError, setSaveError] = useState('');
  const [savedAt, setSavedAt] = useState(null);
  const autosaveTimerRef = useRef(null);
  const saveInFlightRef = useRef(false);
  const saveQueuedRef = useRef(false);
  const autosavePausedRef = useRef(false);
  const saveHydratedRef = useRef(false);
  const lastSavedSignatureRef = useRef('');
  const baseRevisionRef = useRef(null);
  const examRef = useRef(exam);
  const deliverableSnapshotRef = useRef({ source, files: deliverableFiles, mediaFiles });
  examRef.current = exam;
  deliverableSnapshotRef.current = { source, files: deliverableFiles, mediaFiles };

  const [compileStatus, setCompileStatus] = useState('idle');
  const [compileError, setCompileError] = useState('');
  const [diagnostics, setDiagnostics] = useState([]);
  // The pane renders the bytes, never the API URL: /api/pdf answers with
  // `frame-ancestors 'self'`, so framing it from the web origin is blocked and
  // the pane showed the browser's "refused to connect" page. The PDF is fetched
  // with the session cookie and shown through a same-origin blob URL, the same
  // pipeline the other compile surfaces already use.
  const [pdfBlobUrl, setPdfBlobUrl] = useState('');
  const [pdfFrameUrl, setPdfFrameUrl] = useState('');
  const [pdfRemoteUrl, setPdfRemoteUrl] = useState('');
  const [pdfDocumentName, setPdfDocumentName] = useState('Exam');
  const [pdfError, setPdfError] = useState('');
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [downloadPreparing, setDownloadPreparing] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloadPageCount, setDownloadPageCount] = useState(0);
  const [downloadPages, setDownloadPages] = useState('');
  const downloadWrapRef = useRef(null);
  const pdfBlobRef = useRef('');
  const [, setCompiledAt] = useState(
    isDemo && DEMO_EXAM.packetConfig?.compiledAt ? new Date(DEMO_EXAM.packetConfig.compiledAt).getTime() : null,
  );
  const [builderMenuOpen, setBuilderMenuOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState('split');
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const layoutWrapRef = useRef(null);
  const [sourceWidth, setSourceWidth] = useState(readExamSplit);
  const workspaceRef = useRef(null);
  const builderMoreRef = useRef(null);
  const builderTriggerRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        compile();
      } else if (e.metaKey && e.ctrlKey) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setLayoutMode('split');
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setLayoutMode('editor');
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setLayoutMode('pdf');
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const target = pdfRemoteUrl
            ? pdfNamedUrl(pdfRemoteUrl, pdfDocumentName)
            : pdfFrameUrl || pdfBlobUrl;
          if (target) window.open(target, '_blank', 'noopener,noreferrer');
        }
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        setFocusMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pdfBlobUrl, pdfFrameUrl, pdfRemoteUrl, pdfDocumentName, source, deliverableFiles, activeFile]);

  useEffect(() => {
    if (!layoutMenuOpen) return undefined;
    const onDown = (e) => {
      if (layoutWrapRef.current?.contains(e.target)) return;
      setLayoutMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [layoutMenuOpen]);

  useEffect(() => {
    if (!recompileMenuOpen) return undefined;
    const onDown = (e) => {
      if (recompileGroupRef.current?.contains(e.target)) return;
      setRecompileMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [recompileMenuOpen]);

  useEffect(() => {
    if (!downloadMenuOpen) return undefined;
    const onDown = (e) => {
      if (downloadWrapRef.current?.contains(e.target)) return;
      setDownloadMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [downloadMenuOpen]);

  const revokePdfBlob = useCallback(() => {
    if (pdfBlobRef.current) URL.revokeObjectURL(pdfBlobRef.current);
    pdfBlobRef.current = '';
    setPdfBlobUrl('');
    setPdfFrameUrl('');
    setPdfRemoteUrl('');
  }, []);

  const togglePdfDark = useCallback(() => {
    setInvertPdfDark((current) => {
      const next = !current;
      try {
        localStorage.setItem('prose.exam.night-pdf', String(next));
      } catch {
        /* Local storage can be unavailable in private windows. */
      }
      return next;
    });
  }, []);

  /* Show a compiled document in the pane. The API URL is fetched with the
     session cookie; the canvas viewer reads the resulting blob, while the named
     route is kept for opening/downloading the PDF. */
  const showPdf = useCallback(
    async (remoteUrl, displayName = 'Exam') => {
      setPdfError('');
      if (!remoteUrl) {
        revokePdfBlob();
        return;
      }
      const title = String(displayName || 'Exam');
      setPdfRemoteUrl(remoteUrl);
      setPdfDocumentName(title);
      try {
        const resolved = resolvePdfUrl(remoteUrl);
        const res = await fetch(resolved, { credentials: 'include' });
        if (!res.ok) throw new Error(`PDF request failed (${res.status})`);
        const blob = await res.blob();
        if (pdfBlobRef.current) URL.revokeObjectURL(pdfBlobRef.current);
        pdfBlobRef.current = URL.createObjectURL(blob);
        setPdfBlobUrl(pdfBlobRef.current);
        let sameOrigin = false;
        try {
          sameOrigin = new URL(resolved).origin === window.location.origin;
        } catch {
          sameOrigin = false;
        }
        setPdfFrameUrl(sameOrigin ? pdfNamedUrl(remoteUrl, title) : pdfBlobRef.current);
      } catch {
        revokePdfBlob();
        setPdfError('The compiled PDF could not be loaded. Recompile to try again.');
      }
    },
    [revokePdfBlob]
  );

  useEffect(
    () => () => {
      if (pdfBlobRef.current) URL.revokeObjectURL(pdfBlobRef.current);
    },
    []
  );

  const [mobilePane, setMobilePane] = useState('preview');
  const [mode] = useState('studio'); // slots | studio | print
  const [, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [manifestOpen, setManifestOpen] = useState(false);
  const [manifest, setManifest] = useState(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState([]);
  const [historyState, setHistoryState] = useState('idle');
  const [historyError, setHistoryError] = useState('');
  const [historyVersion, setHistoryVersion] = useState(null);
  const [restoringVersion, setRestoringVersion] = useState(null);
  const [historyPdfState, setHistoryPdfState] = useState('idle');
  const [historyPdfUrl, setHistoryPdfUrl] = useState('');
  const [historyPdfRemoteUrl, setHistoryPdfRemoteUrl] = useState('');
  const [historyPdfError, setHistoryPdfError] = useState('');
  const [historyPdfVersion, setHistoryPdfVersion] = useState(null);
  const [historyPdfFallback, setHistoryPdfFallback] = useState(false);
  const [historyChangeCursor, setHistoryChangeCursor] = useState(-1);
  const historyPdfCacheRef = useRef(new Map());
  const historyPdfRequestRef = useRef(0);
  const historyPdfControllerRef = useRef(null);
  const historyChangeRefs = useRef(new Map());
  const restoringRef = useRef(false);
  const [revisionTarget, setRevisionTarget] = useState(null);
  const [pinBusy, setPinBusy] = useState('');
  const [pinError, setPinError] = useState('');
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);

  const loadManifest = async () => {
    if (!exam?.id) {
      setManifest(null);
      return null;
    }
    setManifestLoading(true);
    setManifestError('');
    try {
      const { data } = await api.get(`/exams/${exam.id}/manifest`);
      setManifest(data);
      return data;
    } catch (err) {
      setManifest(null);
      setManifestError(err?.response?.data?.error?.message || 'Could not load the pin manifest.');
      return null;
    } finally {
      setManifestLoading(false);
    }
  };

  const openManifest = async () => {
    setManifestOpen(true);
    setPinError('');
    if (!exam?.id) {
      setManifest(null);
      setManifestError('Save the exam before reading its pin manifest.');
      return;
    }
    await loadManifest();
  };

  const resetPinUi = () => {
    setPinError('');
    setOverrideTarget(null);
    setOverrideReason('');
    setOverrideConfirmed(false);
  };
  const [bank, setBank] = useState([]);
  const [bankQuery, setBankQuery] = useState('');
  const scoutEnabled = useScoutEnabled();
  const [scoutOpen, setScoutOpen] = useState(() => scoutEnabled && (isNew || isReview));
  useEffect(() => {
    if (!scoutEnabled) setScoutOpen(false);
  }, [scoutEnabled]);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [sourceBlocked, setSourceBlocked] = useState('');
  const [repinning, setRepinning] = useState('');
  const [repinError, setRepinError] = useState('');
  const [loadTick, setLoadTick] = useState(0);
  const editorRef = useRef(null);
  const [problemPick, setProblemPick] = useState(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [pickFilters, setPickFilters] = useState(emptyPickerFilters);
  const [pickPreview, setPickPreview] = useState(null);
  const [pickStatus, setPickStatus] = useState('idle');
  const [pickError, setPickError] = useState('');
  const [pickRemote, setPickRemote] = useState(null);
  const pickRequestRef = useRef(0);
  const [bankLoading, setBankLoading] = useState(false);
  const [bankError, setBankError] = useState('');

  const clampSplit = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return EXAM_SPLIT_DEFAULT;
    const clamped = Math.min(EXAM_SPLIT_MAX, Math.max(EXAM_SPLIT_MIN, numeric));
    // Two decimal places keeps the drag visually continuous without leaking
    // binary-float tails such as 56.49999999999999 into the CSS variable.
    return Math.round(clamped * 100) / 100;
  };

  const rememberSplit = (value) => {
    const next = clampSplit(value);
    setSourceWidth(next);
    try {
      window.localStorage.setItem(EXAM_SPLIT_KEY, String(Math.round(next * 10) / 10));
    } catch {
      // Persistence is a convenience; the split still works without it.
    }
  };

  const beginSplitDrag = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const workspace = workspaceRef.current;
    if (!workspace) return;
    event.preventDefault();
    const rect = workspace.getBoundingClientRect();
    if (!rect.width) return;
    const captureTarget = event.currentTarget;
    const pointerId = event.pointerId;
    try {
      captureTarget?.setPointerCapture?.(pointerId);
    } catch {
      // Pointer capture is best-effort in older browsers and test DOMs.
    }
    let latestX = null;
    let stopped = false;
    const widthAt = (clientX) => clampSplit(((clientX - rect.left) / rect.width) * 100);
    const move = (moveEvent) => {
      latestX = moveEvent.clientX;
      setSourceWidth(widthAt(latestX));
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (latestX != null) rememberSplit(widthAt(latestX));
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      try {
        if (captureTarget?.hasPointerCapture?.(pointerId)) {
          captureTarget.releasePointerCapture(pointerId);
        }
      } catch {
        // The pointer may already have been released by the browser.
      }
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.body.classList.remove('is-resizing-exam-split');
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.body.classList.add('is-resizing-exam-split');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
  };

  const onSplitKeyDown = (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      rememberSplit(sourceWidth + (event.key === 'ArrowLeft' ? -2 : 2));
    } else if (event.key === 'Home') {
      event.preventDefault();
      rememberSplit(EXAM_SPLIT_DEFAULT);
    }
  };

  const pickerProblems = useMemo(
    () => pickerProblemsFor(bank, pickQuery, pickRemote, pickFilters),
    [bank, pickQuery, pickRemote, pickFilters]
  );

  const pickerTags = useMemo(
    () => pickerTagOptions(bank, pickFilters.tags),
    [bank, pickFilters.tags]
  );

  /* The picker ranks with the same promise as ⌘K: the server searches the whole
     bank — legacy aliases, author names and encrypted statement text included —
     while the local index answers the first keystroke before that lands. */
  useEffect(() => {
    const query = pickQuery.trim();
    if (!problemPick || !query) {
      setPickRemote(null);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .get('/search', { params: { q: query } })
        .then(({ data }) => {
          if (cancelled) return;
          const hits = Array.isArray(data?.problems) ? data.problems : [];
          setPickRemote(
            hits
              .map((problem) =>
                mapPickerProblem({
                  ...problem,
                  latex: problem.latex || problem.snippet || problem.title || '',
                })
              )
              .filter((problem) => problem.code && isPickerEligible(problem))
          );
        })
        .catch(() => {
          if (cancelled) return;
          // A failed remote search leaves the local ranking in place; the picker
          // still answers from the bank this page loaded.
          setPickRemote(null);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pickQuery, problemPick]);

  const loadPickerProblem = async (problem) => {
    const code = String(problem?.code || problem || '').trim();
    if (!code) {
      setPickPreview(null);
      setPickStatus('idle');
      setPickError('');
      return;
    }
    const requestId = pickRequestRef.current + 1;
    pickRequestRef.current = requestId;
    setPickPreview({ ...mapPickerProblem(problem || { code }), loading: true });
    setPickStatus('loading');
    setPickError('');
    try {
      const { data } = await api.get(`/problems/${encodeURIComponent(code)}`);
      if (requestId !== pickRequestRef.current) return;
      if (!data) throw new Error('The problem bank returned no data.');
      setPickPreview({ ...mapPickerProblem(data), loading: false });
      setPickStatus('ready');
    } catch (err) {
      if (requestId !== pickRequestRef.current) return;
      setPickOpen(false);
      setPickStatus('error');
      setPickError(
        err?.response?.data?.error?.message ||
          `Could not load ${code} from the problem bank.`
      );
    }
  };

  const choosePickerProblem = (problem) => {
    setPickOpen(true);
    loadPickerProblem(problem);
  };

  const openProblemPicker = ({ id, from, to }) => {
    setProblemPick({ id, from, to });
    setPickOpen(false);
    setPickQuery('');
    setPickFilters(emptyPickerFilters());
    setPickError('');
    setPickStatus('idle');
    setPickPreview(null);
    setMobilePane('preview');
    if (id) {
      const known = bank.find(
        (problem) => String(problem.code).toLowerCase() === String(id).toLowerCase()
      );
      loadPickerProblem(known || { code: id });
    }
  };

  const closeProblemPicker = () => {
    pickRequestRef.current += 1;
    setProblemPick(null);
    setPickOpen(false);
    setPickQuery('');
    setPickFilters(emptyPickerFilters());
    setPickPreview(null);
    setPickStatus('idle');
    setPickError('');
    setMobilePane('source');
  };

  const insertProblemToken = (problem) => {
    if (!problemPick || !problem?.code || pickStatus !== 'ready') return;
    const insert = `\\problem{${problem.code}}`;
    const view = editorRef.current?.getView?.();
    if (view) {
      view.dispatch({
        changes: { from: problemPick.from, to: problemPick.to, insert },
        selection: { anchor: problemPick.from + insert.length },
      });
      view.focus();
    } else {
      setSource((current) => `${current}\n${insert}`);
    }
    closeProblemPicker();
    setMobilePane('source');
  };

  const deleteProblemToken = ({ from, to }) => {
    const view = editorRef.current?.getView?.();
    if (!view) return;
    view.dispatch({
      changes: { from, to, insert: '' },
      selection: { anchor: from },
    });
    view.focus();
    closeProblemPicker();
  };

  useEffect(() => {
    if (isNew || !id) return undefined;
    let cancelled = false;
    setLoadError('');
    setSourceBlocked('');
    // The incoming document becomes the new baseline. Until it arrives, a
    // keystroke cannot autosave over the record that is still loading.
    saveHydratedRef.current = false;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    setSaveState('idle');
    setSaveError('');
    if (!isDemo) {
      setExam(null);
      setName('');
      setSlots([]);
      setSource(BLANK_EXAM_LATEX);
      setMediaFiles([]);
      setActiveAsset(null);
      setMediaError('');
      setPdfError('');
      revokePdfBlob();
      setCompiledAt(null);
    }
    api
      .get(`/exams/${id}`)
      .then(({ data }) => {
        if (cancelled || !data) return;
        const normalized = normalizeExam(data);
        const nextSlots = assignmentSlots(data);
        setExam(normalized);
        setName(normalized.name);
        setSlots(nextSlots.length ? nextSlots : isDemo ? assignmentSlots(DEMO_EXAM) : []);
        if (!isDemo && data.viewerAccess && data.viewerAccess.canEdit === false) {
          autosavePausedRef.current = true;
          saveHydratedRef.current = false;
          setSaveState('idle');
          setSourceBlocked(
            'You have view-only access to this exam. The builder only opens for people who can edit it.'
          );
          return;
        }
        if (!isDemo && (data.packetConfig === null || data.packetConfig === undefined)) {
          autosavePausedRef.current = true;
          saveHydratedRef.current = false;
          setSaveState('idle');
          setSourceBlocked(
            'This exam has no saved document source for your account. Open the exam overview or ask the author to check its source settings.'
          );
          return;
        }
        const loadedSource =
          data.packetConfig?.masterLatex ||
          examLatex(normalized.name, nextSlots, true, { competition: normalized.competition });
        const hydrated = hydrateDocumentTabs(data, loadedSource);
        const enabledCompanions = data.packetConfig?.autoCompanions !== false;
        const loadedTabs = [...hydrated.standardTabs, ...hydrated.customTabs];
        let filesToHydrate = hydrated.loadedFiles;
        if (enabledCompanions) {
          const answerFile = hydrated.standardTabs.find((tab) => tab.id === 'rubric')?.fileName;
          const solutionFile = hydrated.standardTabs.find((tab) => tab.id === 'solutions')?.fileName;
          const entries = companionEntries(loadedSource, nextSlots);
          if (entries.length && answerFile && solutionFile) {
            filesToHydrate = syncCompanionFiles(filesToHydrate, entries, {
              answerFile,
              solutionFile,
            }).files;
          }
        }
        // The baseline is the document after companion sync. A missing default
        // companion is therefore not treated as a user edit that triggers a
        // phantom autosave over the server's saved source.
        const loadedSignature = deliverableSignature(
          loadedSource,
          filesToHydrate,
          loadedTabs,
          hydrated.mediaFiles
        );
        setStandardTabs(hydrated.standardTabs);
        setCustomTabs(hydrated.customTabs);
        setRemovedStandardTabs(hydrated.removedStandardTabs);
        setMediaFiles(hydrated.mediaFiles);
        setActiveAsset(null);
        setMediaError('');
        setActiveFile((current) =>
          filesToHydrate[current]
            ? current
            : hydrated.standardTabs.find((tab) => tab.id === 'exam')?.fileName || 'exam.tex'
        );
        setAutoCompanions(enabledCompanions);
        setSource(loadedSource);
        setDeliverableFiles(filesToHydrate);
        // The baseline already includes companion sync, so no phantom autosave
        // fires just because the builder was opened.
        lastSavedSignatureRef.current = loadedSignature;
        baseRevisionRef.current = Number.isInteger(data.revision) ? data.revision : null;
        autosavePausedRef.current = false;
        saveHydratedRef.current = true;
        setSaveState('saved');
        setSavedAt(data.updatedAt ? new Date(data.updatedAt) : new Date());
        if (data.packetConfig?.compiledAt) setCompiledAt(new Date(data.packetConfig.compiledAt).getTime());
        // Reopen with the PDF this browser already rendered when the paper has
        // not changed: an unchanged document must not cost another Tectonic run.
        const remembered = readRememberedPdf(id);
        if (remembered && remembered.sig === sourceSignature(loadedSource)) {
          // Heal entries written through a proxy host the browser cannot open.
          void showPdf(remembered.url, name || normalized.name);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          if (isDemo) {
            setExam(DEMO_EXAM);
            setName(DEMO_EXAM.name);
            setSlots(assignmentSlots(DEMO_EXAM));
            setSource(DEMO_EXAM.packetConfig.masterLatex);
          } else {
            setLoadError(err.response?.data?.error?.message || 'Could not load this exam.');
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, isNew, isDemo, loadTick, revokePdfBlob, showPdf]);

  /* Persist the source and every deliverable tab as one revision-aware write.
     The debounce keeps the editor instant; the revision stops a second editor
     from silently overwriting work that landed after this tab loaded. */
  const saveDeliverables = useCallback(async () => {
    const currentExam = examRef.current;
    if (!currentExam?.id || !saveHydratedRef.current || autosavePausedRef.current) return false;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const snapshot = deliverableSnapshotRef.current;
    const examFile = examFileNameRef.current;
    const filesToSave = { ...snapshot.files, [examFile]: snapshot.source };
    const signature = deliverableSignature(
      snapshot.source,
      filesToSave,
      allTabsRef.current,
      snapshot.mediaFiles
    );
    if (signature === lastSavedSignatureRef.current) {
      setSaveState('saved');
      return true;
    }
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      return false;
    }

    saveInFlightRef.current = true;
    setSaveState('saving');
    setSaveError('');
    const packetConfig = {
      ...(currentExam.packetConfig || {}),
      masterLatex: snapshot.source,
      files: filesToSave,
      fileTabs: allTabsRef.current,
      removedStandardTabs: removedStandardTabsRef.current,
      mediaFiles: snapshot.mediaFiles,
      autoCompanions: autoCompanionsRef.current,
    };
    const payload = { packetConfig };
    if (Number.isInteger(baseRevisionRef.current)) payload.baseRevision = baseRevisionRef.current;

    try {
      const { data } = await api.put(`/exams/${currentExam.id}`, payload);
      if (Number.isInteger(data?.revision)) baseRevisionRef.current = data.revision;
      lastSavedSignatureRef.current = signature;
      setExam((current) => ({
        ...(current || {}),
        ...(data || {}),
        packetConfig: data?.packetConfig || packetConfig,
      }));
      const latest = deliverableSnapshotRef.current;
      if (
        deliverableSignature(
          latest.source,
          { ...latest.files, [examFileNameRef.current]: latest.source },
          allTabsRef.current,
          latest.mediaFiles
        ) === signature
      ) {
        setSaveState('saved');
        setSavedAt(new Date());
      } else {
        // More typing happened while the request was in flight; save again as
        // soon as this write lands rather than reporting the newer text saved.
        setSaveState('saving');
        saveQueuedRef.current = true;
      }
      return true;
    } catch (err) {
      if (err?.response?.status === 409) {
        autosavePausedRef.current = true;
        setSaveState('conflict');
        setSaveError(
          'Someone else saved this exam after you opened it. Your latest edits are still here, but they have not been saved.'
        );
      } else {
        setSaveState('error');
        setSaveError(readableError(err) || 'Could not save this exam.');
      }
      return false;
    } finally {
      saveInFlightRef.current = false;
      if (saveQueuedRef.current && !autosavePausedRef.current) {
        saveQueuedRef.current = false;
        setTimeout(() => void saveDeliverables(), 0);
      }
    }
  }, []);

  useEffect(() => {
    if (!exam?.id || !saveHydratedRef.current || autosavePausedRef.current) return undefined;
    const signature = deliverableSignature(
      source,
      { ...deliverableFiles, [examFileName]: source },
      allTabs,
      mediaFiles
    );
    if (signature === lastSavedSignatureRef.current) return undefined;
    setSaveState('saving');
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      void saveDeliverables();
    }, AUTOSAVE_DELAY_MS);
    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [source, deliverableFiles, standardTabs, customTabs, removedStandardTabs, mediaFiles, exam?.id, examFileName, saveDeliverables]);

  useEffect(() => {
    const flush = () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      void saveDeliverables();
    };
    const onVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [saveDeliverables]);

  const reloadAfterConflict = () => {
    if (!window.confirm('Reload the latest version? Your unsaved edits on this page will be replaced.')) return;
    autosavePausedRef.current = false;
    saveHydratedRef.current = false;
    setSaveState('idle');
    setSaveError('');
    setLoadTick((value) => value + 1);
  };

  const overwriteAfterConflict = async () => {
    if (!window.confirm("Save your version over the changes someone else just made?")) return;
    try {
      const { data } = await api.get(`/exams/${exam?.id}`);
      baseRevisionRef.current = Number.isInteger(data?.revision) ? data.revision : null;
      // Keep fields the other editor changed (layout, dates, settings) and
      // deliberately overwrite only the document this editor is holding.
      examRef.current = {
        ...(examRef.current || {}),
        packetConfig: data?.packetConfig || examRef.current?.packetConfig,
      };
      autosavePausedRef.current = false;
      await saveDeliverables();
    } catch (err) {
      setSaveError(readableError(err) || 'Could not refresh the latest revision.');
    }
  };

  /* ── Slots mode ─────────────────────────────────────────────────────── */
  useEffect(() => {
    let cancelled = false;
    setBankLoading(true);
    setBankError('');
    api
      .get('/problems', { params: { limit: 200 } })
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.problems || data?.items || [];
        setBank(
          list
            .map((p) =>
              mapPickerProblem({
                ...p,
                answer: p.answer || '',
                solveCount: Number(p.solveCount),
                ratingAverages:
                  p.ratingAverages && typeof p.ratingAverages === 'object'
                    ? p.ratingAverages
                    : {},
              })
            )
            .filter((p) => p.code)
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setBank([]);
        setBankError(
          err?.response?.data?.error?.message ||
            'Could not load the problem bank. Check your bank access and try again.'
        );
      })
      .finally(() => {
        if (!cancelled) setBankLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isNew, loadTick]);

  /* Slot edits patch the \problem tokens in place so a director's hand-written
     preamble and section headings survive; only a count mismatch regenerates. */
  const sourceForSlots = (nextSlots, baseSource = source) => {
    const tokens = parseProblemTokens(baseSource);
    if (tokens.length === nextSlots.length && tokens.length > 0) {
      let out = '';
      let last = 0;
      tokens.forEach((token, index) => {
        out += baseSource.slice(last, token.index);
        const code = nextSlots[index]?.code || '';
        // Replace only the ID argument; a printed number such as {P[14]}
        // follows it and must survive slot edits.
        out += token.fullMatch.replace(
          /([\\/](?:problem|answer|solution)(?:\*)?(?:\[[^\]]*\])?)\{[^}]*\}/,
          `$1{${code}}`
        );
        last = token.index + token.fullMatch.length;
      });
      out += baseSource.slice(last);
      return out;
    }
    return examLatex(name || exam?.name || 'New exam', nextSlots, true, {
      competition: exam?.competition,
    });
  };

  const applyCompanionSync = (files, nextSource, nextSlots, enabled = autoCompanions) => {
    const withPaper = { ...files, [examFileName]: nextSource };
    if (!enabled) return withPaper;
    const entries = companionEntries(nextSource, nextSlots);
    if (!entries.length) return withPaper;
    const synced = syncCompanionFiles(withPaper, entries, {
      answerFile: rubricFileName,
      solutionFile: solutionsFileName,
    });
    return synced.changed ? synced.files : withPaper;
  };

  const commitSlots = (nextSlots) => {
    const nextSource = sourceForSlots(nextSlots);
    setSlots(nextSlots);
    setSource(nextSource);
    setDeliverableFiles((current) => applyCompanionSync(current, nextSource, nextSlots));
  };

  const fillMissingCompanions = () => {
    setDeliverableFiles((current) => applyCompanionSync(current, source, slots, true));
  };

  const addFromBank = (problem) => {
    const next = [...slots];
    const empty = next.findIndex((slot) => !slot.code);
    const entry = { ...problem, index: 0 };
    if (empty >= 0) next[empty] = { ...next[empty], ...entry };
    else next.push(entry);
    commitSlots(next.map((slot, index) => ({ ...slot, index })));
  };

  const clearSlot = (index) => {
    commitSlots(
      slots.map((slot, i) =>
        i === index
          ? { code: null, title: '', topic: '', answer: '', difficulty: 0, index: i }
          : { ...slot, index: i }
      )
    );
  };

  const moveSlot = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= slots.length) return;
    const next = [...slots];
    [next[index], next[target]] = [next[target], next[index]];
    commitSlots(next.map((slot, i) => ({ ...slot, index: i })));
  };

  const balance = useMemo(() => {
    const placed = slots.filter((slot) => slot.code);
    const topics = {};
    placed.forEach((slot) => {
      const key = slot.topic || 'Untagged';
      topics[key] = (topics[key] || 0) + 1;
    });
    return {
      placed: placed.length,
      topics: Object.entries(topics).sort((a, b) => b[1] - a[1]),
      difficulties: placed.map((slot) => Number(slot.difficulty) || 0),
    };
  }, [slots]);

  const companionSummary = useMemo(() => {
    const entries = companionEntries(source, slots);
    return {
      entries,
      ...companionStatus(deliverableFiles, entries, {
        answerFile: rubricFileName,
        solutionFile: solutionsFileName,
      }),
    };
  }, [source, slots, deliverableFiles, rubricFileName, solutionsFileName]);
  const missingCompanionCount =
    companionSummary.answers.missing.length + companionSummary.solutions.missing.length;

  const visibleBank = useMemo(() => {
    const query = bankQuery.trim().toLowerCase();
    if (!query) return bank;
    return bank.filter(
      (p) =>
        String(p.code || '').toLowerCase().includes(query) ||
        String(p.title || '').toLowerCase().includes(query)
    );
  }, [bank, bankQuery]);

  const usedCodes = useMemo(
    () => new Set(slots.filter((slot) => slot.code).map((slot) => slot.code)),
    [slots]
  );

  useEffect(() => {
    if (!historyOpen) return undefined;
    document.body.classList.add('is-exam-history-open');
    return () => {
      document.body.classList.remove('is-exam-history-open');
      historyPdfRequestRef.current += 1;
      if (historyPdfControllerRef.current) {
        historyPdfControllerRef.current.abort();
        historyPdfControllerRef.current = null;
      }
      historyPdfCacheRef.current.forEach((entry) => {
        if (entry?.url) URL.revokeObjectURL(entry.url);
      });
      historyPdfCacheRef.current.clear();
    };
  }, [historyOpen]);

  const loadHistory = async () => {
    if (!exam?.id) return;
    setHistoryState('loading');
    setHistoryError('');
    try {
      const { data } = await api.get(`/exams/${exam.id}/revisions`);
      const rows = (Array.isArray(data) ? data : []).slice().sort((a, b) => b.version - a.version);
      setHistoryRows(rows);
      setHistoryVersion((current) =>
        rows.some((row) => row.version === current) ? current : rows[0]?.version ?? null
      );
      setHistoryState('ready');
    } catch (err) {
      setHistoryRows([]);
      setHistoryState('error');
      setHistoryError(err?.response?.data?.error?.message || 'History could not load.');
    }
  };

  const openHistory = () => {
    closeBuilderMenu();
    setHistoryOpen(true);
    loadHistory();
  };

  const restoreRevision = async (revision) => {
    if (!exam?.id || !revision || restoringRef.current) return;
    const confirmed = window.confirm(
      `Restore v${revision.version}? This replaces the current draft with that version. You can restore another version later.`
    );
    if (!confirmed) return;
    restoringRef.current = true;
    setRestoringVersion(revision.version);
    setHistoryError('');
    // Stop a pending autosave from writing the pre-restore draft back over
    // the restored revision. The page reload below hydrates from the server.
    autosavePausedRef.current = true;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    try {
      const { data } = await api.post(`/exams/${exam.id}/revisions/${revision.version}/restore`);
      if (!data) throw new Error('The restored exam was not returned.');
      setHistoryOpen(false);
      window.location.assign(`/exams/${exam.id}/edit`);
    } catch (err) {
      autosavePausedRef.current = false;
      restoringRef.current = false;
      setRestoringVersion(null);
      setHistoryError(
        err?.response?.data?.error?.message || 'That version could not be restored.'
      );
    }
  };

  const selectedRevision = useMemo(
    () => historyRows.find((row) => row.version === historyVersion) || null,
    [historyRows, historyVersion]
  );

  const revisionSourceText = useCallback((row) => {
    if (!row) return '';
    const snapshotSource = row.snapshot?.packetConfig?.masterLatex;
    if (typeof snapshotSource === 'string') return snapshotSource;
    return revisionSource(row.changes)?.newSource || '';
  }, []);

  const compileHistoryPreview = useCallback(
    async (revision) => {
      if (!revision) return;
      const version = revision.version;
      const cached = historyPdfCacheRef.current.get(version);
      if (cached) {
        setHistoryPdfState('ready');
        setHistoryPdfUrl(cached.url);
        setHistoryPdfRemoteUrl(cached.remoteUrl);
        setHistoryPdfVersion(version);
        setHistoryPdfFallback(false);
        setHistoryPdfError('');
        return;
      }

      const requestId = historyPdfRequestRef.current + 1;
      historyPdfRequestRef.current = requestId;
      if (historyPdfControllerRef.current) historyPdfControllerRef.current.abort();
      const controller = new AbortController();
      historyPdfControllerRef.current = controller;
      setHistoryPdfState('loading');
      setHistoryPdfUrl('');
      setHistoryPdfRemoteUrl('');
      setHistoryPdfVersion(null);
      setHistoryPdfFallback(false);
      setHistoryPdfError('');

      try {
        const snapshot = revision.snapshot && typeof revision.snapshot === 'object'
          ? revision.snapshot
          : {};
        const packet = snapshot.packetConfig && typeof snapshot.packetConfig === 'object'
          ? snapshot.packetConfig
          : {};
        const snapshotText =
          typeof packet.masterLatex === 'string' ? packet.masterLatex : '';
        const deltaText = revisionSourceText(revision);
        // Old demo/revision records occasionally contain a source delta whose
        // newlines were flattened. Compiling that would comment out the rest of
        // the document at the first `%` line, so use the loaded draft instead.
        const usableDelta = deltaText.split('\n').length >= 4 ? deltaText : '';
        const revisionText = snapshotText || usableDelta || source;
        const snapshotFiles =
          packet.files && typeof packet.files === 'object' && !Array.isArray(packet.files)
            ? packet.files
            : deliverableFiles;
        const snapshotTabs = Array.isArray(packet.fileTabs) ? packet.fileTabs : allTabs;
        const targetFile =
          snapshotTabs.find((tab) => tab?.id === 'exam')?.fileName || examFileName;

        // Rebuild the printable source against the same placed problems the
        // editor uses now. Tokens that are not in a slot are fetched so an
        // older source with a removed ID still renders its real statement.
        const problemMap = {};
        slots.forEach((slot) => {
          if (!slot?.code) return;
          problemMap[slot.code] = {
            id: slot.code,
            displayId: slot.code,
            latex: slot.title,
            answer: slot.answer,
          };
        });
        const referenced = Array.from(
          new Set(
            parseContentTokens(revisionText)
              .map((token) => token.id)
              .filter(Boolean)
          )
        );
        const toFetch = referenced.filter((code) => !findProblemInMap(code, problemMap));
        if (toFetch.length) {
          const fetched = await Promise.all(
            toFetch.slice(0, 50).map((code) =>
              api
                .get(`/problems/${encodeURIComponent(code)}`, { signal: controller.signal })
                .then((res) => res.data)
                .catch(() => null)
            )
          );
          fetched.filter(Boolean).forEach((problem) => {
            [problem.displayId, problem.recordCode, problem.id]
              .filter(Boolean)
              .forEach((key) => {
                problemMap[key] = problem;
              });
          });
        }
        const unresolved = unresolvedProblemIds(revisionText, problemMap);
        if (unresolved.length && !draftImages) {
          throw new Error(
            `This version references unresolved problem ID${unresolved.length === 1 ? '' : 's'}: ${unresolved.join(', ')}.`
          );
        }
        const frozen = freezeProblemTokens(revisionText, slots);
        const { latex: latexToCompile } = expandExamLatexWithMap(
          frozen,
          problemMap,
          'exam',
          { isDraftMode: draftImages }
        );

        const filesBundle = {};
        Object.entries(snapshotFiles).forEach(([fileName, content]) => {
          if (fileName === targetFile) filesBundle[fileName] = latexToCompile;
          else if (fileName === examFileName) filesBundle[fileName] = frozen;
          else filesBundle[fileName] = content;
        });
        filesBundle[targetFile] = latexToCompile;
        const assets = Array.isArray(packet.mediaFiles) ? packet.mediaFiles : mediaFiles;
        assets.forEach((asset) => {
          const parts = mediaDataParts(asset.dataUrl);
          if (parts) {
            filesBundle[asset.name] = { content: parts.base64, encoding: 'base64' };
          }
        });

        const { data } = await api.post(
          '/compile',
          {
            latex: latexToCompile,
            entry: targetFile,
            files: filesBundle,
            pdfTitle: `${name || 'Exam'} v${version} preview`,
          },
          { timeout: 180000, signal: controller.signal }
        );
        if (!data?.url) throw new Error('The compile service returned no document URL.');
        const resolved = resolvePdfUrl(data.url);
        const response = await fetch(resolved, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`PDF request failed (${response.status})`);
        const blob = await response.blob();
        if (requestId !== historyPdfRequestRef.current) return;
        const blobUrl = URL.createObjectURL(blob);
        historyPdfCacheRef.current.set(version, { url: blobUrl, remoteUrl: data.url });
        setHistoryPdfUrl(blobUrl);
        setHistoryPdfRemoteUrl(data.url);
        setHistoryPdfVersion(version);
        setHistoryPdfFallback(false);
        setHistoryPdfState('ready');
      } catch (err) {
        if (controller.signal.aborted || requestId !== historyPdfRequestRef.current) return;
        if (pdfBlobUrl) {
          // A historical source can be too damaged to compile (some imported
          // demo rows lost their line breaks). Keep a usable preview visible
          // and label it as the current draft rather than leaving a dead pane.
          setHistoryPdfUrl(pdfBlobUrl);
          setHistoryPdfRemoteUrl(pdfRemoteUrl);
          setHistoryPdfVersion(version);
          setHistoryPdfFallback(true);
          setHistoryPdfError('');
          setHistoryPdfState('ready');
          return;
        }
        setHistoryPdfVersion(version);
        setHistoryPdfState('error');
        setHistoryPdfError(
          readableError(err) || 'This version could not be rendered as a PDF.'
        );
      } finally {
        if (historyPdfControllerRef.current === controller) {
          historyPdfControllerRef.current = null;
        }
      }
    },
    [allTabs, deliverableFiles, draftImages, examFileName, mediaFiles, name, pdfBlobUrl, pdfRemoteUrl, revisionSourceText, slots, source]
  );

  useEffect(() => {
    if (!historyOpen || !selectedRevision) return;
    void compileHistoryPreview(selectedRevision);
  }, [compileHistoryPreview, historyOpen, selectedRevision]);

  useEffect(() => {
    setHistoryChangeCursor(-1);
  }, [historyBaseline, selectedRevision]);

  const filteredHistoryRows = useMemo(() => {
    if (!historySearch.trim()) return historyRows;
    const q = historySearch.toLowerCase().trim();
    return historyRows.filter((row) => {
      const author = [row.user?.firstName, row.user?.lastName].filter(Boolean).join(' ') || row.user?.initials || '';
      const summary = revisionSummary(row.changes) || '';
      return (
        `v${row.version}`.includes(q) ||
        author.toLowerCase().includes(q) ||
        summary.toLowerCase().includes(q)
      );
    });
  }, [historyRows, historySearch]);
  const previousHistoryRevision = useMemo(() => {
    if (!selectedRevision) return null;
    return historyRows.find((row) => row.version === selectedRevision.version - 1) || null;
  }, [historyRows, selectedRevision]);
  const selectedSourceDiff = useMemo(() => {
    if (!selectedRevision) return null;
    const selectedSource = revisionSourceText(selectedRevision) || source;
    const baselineSource =
      historyBaseline === 'current'
        ? source
        : revisionSourceText(previousHistoryRevision) ||
          revisionSource(selectedRevision.changes)?.oldSource ||
          '';
    const rows = diffLines(baselineSource, selectedSource);
    return rows
      ? {
          rows,
          stats: diffStats(rows),
          baselineLabel: historyBaseline === 'current' ? 'Current Draft' : `v${Math.max(1, selectedRevision.version - 1)}`,
        }
      : null;
  }, [historyBaseline, previousHistoryRevision, revisionSourceText, selectedRevision, source]);
  const historyChangeRows = useMemo(
    () =>
      (selectedSourceDiff?.rows || [])
        .map((line, index) => ({ ...line, index }))
        .filter((line) => line.type === 'add' || line.type === 'del'),
    [selectedSourceDiff]
  );
  const selectedFieldChanges = useMemo(
    () =>
      Object.entries(selectedRevision?.changes || {}).filter(
        ([field]) => field !== 'packetConfig'
      ),
    [selectedRevision]
  );

  const jumpHistoryChange = (direction) => {
    if (!historyChangeRows.length) return;
    const next =
      historyChangeCursor < 0
        ? direction > 0
          ? 0
          : historyChangeRows.length - 1
        : (historyChangeCursor + direction + historyChangeRows.length) %
          historyChangeRows.length;
    setHistoryChangeCursor(next);
    const node = historyChangeRefs.current.get(historyChangeRows[next].index);
    if (node?.scrollIntoView) node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const saveSettings = async (next) => {
    setSettingsOpen(false);
    if (next.name) setName(next.name);
    if (!exam?.id) {
      if (typeof next?.packetConfig?.autoCompanions === 'boolean') {
        setAutoCompanions(next.packetConfig.autoCompanions);
      }
      setExam((current) => ({ ...(current || {}), ...next }));
      return;
    }
    try {
      // The settings form carries the packetConfig it loaded; keep the source
      // the editor currently holds so saving document settings cannot roll the
      // document back to the version that was open when the dialog mounted.
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const files = { ...deliverableSnapshotRef.current.files, [examFileName]: source };
      const payload = {
        ...next,
        packetConfig: {
          ...(next?.packetConfig || exam?.packetConfig || {}),
          masterLatex: source,
          files,
          fileTabs: allTabsRef.current,
          mediaFiles: deliverableSnapshotRef.current.mediaFiles,
          autoCompanions:
            typeof next?.packetConfig?.autoCompanions === 'boolean'
              ? next.packetConfig.autoCompanions
              : autoCompanionsRef.current,
        },
      };
      if (Number.isInteger(baseRevisionRef.current)) payload.baseRevision = baseRevisionRef.current;
      const { data } = await api.put(`/exams/${exam.id}`, payload);
      if (Number.isInteger(data?.revision)) baseRevisionRef.current = data.revision;
      if (typeof next?.packetConfig?.autoCompanions === 'boolean') {
        setAutoCompanions(next.packetConfig.autoCompanions);
      }
      lastSavedSignatureRef.current = deliverableSignature(
        source,
        files,
        allTabsRef.current,
        deliverableSnapshotRef.current.mediaFiles
      );
      setExam((current) => ({ ...current, ...(data || payload) }));
      setSaveState('saved');
      setSavedAt(new Date());
    } catch (err) {
      if (err?.response?.status === 409) {
        autosavePausedRef.current = true;
        setSaveState('conflict');
      }
      setLoadError(readableError(err));
    }
  };

  /* A failed compile owns the pane. Overleaf replaces the PDF with the error
     report; leaving a stale paper behind made a broken build look successful. */
  const pdfPaneError = compileStatus === 'error' && Boolean(compileError);

  /* Drift is a warning, never an automatic update: the paper keeps printing
     the revision it pinned, and the director decides whether to re-pin. */
  const driftCount = useMemo(
    () => Object.values(exam?.driftMap || {}).filter(Boolean).length,
    [exam]
  );
  const driftedSlots = useMemo(() => slotsNeedingRepin(exam, slots), [exam, slots]);

  const repinSlots = async (assignmentIds, scope) => {
    if (!exam?.id || !assignmentIds.length || repinning) return;
    setRepinning(scope);
    setRepinError('');
    try {
      for (const assignmentId of assignmentIds) {
        await api.post(`/exams/${exam.id}/slots/${assignmentId}/update-version`);
      }
    } catch (err) {
      setRepinError(
        err?.response?.data?.error?.message || err?.message || 'Could not update the pinned version.'
      );
    } finally {
      // Refresh either way: a partial update must show its real state.
      setLoadTick((value) => value + 1);
      setRepinning('');
    }
  };

  const openRevisionPicker = async (problem) => {
    resetPinUi();
    if (!exam?.id) {
      addFromBank(problem);
      return;
    }
    setPinBusy('lookup');
    try {
      const { data } = await api.get(
        `/problems/${encodeURIComponent(problem.code || problem.displayId || problem.id)}`
      );
      setRevisionTarget(data);
    } catch (err) {
      setPinError(err?.response?.data?.error?.message || 'Could not load this problem.');
    } finally {
      setPinBusy('');
    }
  };

  const addProblemToExam = async (revisionId, allowUnapproved = false) => {
    if (!exam?.id || !revisionTarget?.id) return;
    setPinBusy('add');
    setPinError('');
    try {
      const body = { problemId: revisionTarget.id };
      if (revisionId) body.revisionId = revisionId;
      if (allowUnapproved) {
        body.allowUnapproved = true;
        body.overrideReason = overrideReason.trim();
      }
      const { data } = await api.post(`/exams/${exam.id}/problems`, body);
      const nextSlots = assignmentSlots(data);
      const addedSlot = nextSlots.find(
        (slot) => String(slot.problemId) === String(revisionTarget.id)
      );
      const addedCode =
        addedSlot?.code || revisionTarget.displayId || revisionTarget.recordCode || revisionTarget.id;
      let nextSource;
      if (
        problemPick &&
        typeof problemPick.from === 'number' &&
        typeof problemPick.to === 'number'
      ) {
        const token = `\\problem{${addedCode}}`;
        nextSource = `${source.slice(0, problemPick.from)}${token}${source.slice(problemPick.to)}`;
      } else {
        nextSource = sourceForSlots(nextSlots);
      }
      const nextFiles = applyCompanionSync(
        deliverableSnapshotRef.current.files,
        nextSource,
        nextSlots
      );
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      setExam(normalizeExam(data));
      setSlots(nextSlots);
      setSource(nextSource);
      setDeliverableFiles(nextFiles);
      // The source is the printable document, so persist the exact expansion
      // that now corresponds to the new slot assignment. Use the revision the
      // add returned, otherwise the next autosave is guaranteed to conflict.
      try {
        const payload = {
          packetConfig: {
            ...(data.packetConfig || {}),
            masterLatex: nextSource,
            files: nextFiles,
            fileTabs: allTabsRef.current,
            mediaFiles: deliverableSnapshotRef.current.mediaFiles,
            autoCompanions: autoCompanionsRef.current,
          },
        };
        if (Number.isInteger(data.revision)) payload.baseRevision = data.revision;
        const saved = await api.put(`/exams/${exam.id}`, payload);
        if (Number.isInteger(saved.data?.revision)) baseRevisionRef.current = saved.data.revision;
        lastSavedSignatureRef.current = deliverableSignature(
          nextSource,
          nextFiles,
          allTabsRef.current,
          deliverableSnapshotRef.current.mediaFiles
        );
      } catch {
        // The assignment is already committed; a metadata save failure must not
        // present the pin as failed.
      }
      setRevisionTarget(null);
      resetPinUi();
      if (problemPick) closeProblemPicker();
    } catch (err) {
      const status = err?.response?.status;
      const code = err?.response?.data?.error?.code;
      const message = err?.response?.data?.error?.message || 'Could not pin this problem.';
      if (status === 409 && code === 'APPROVAL_REQUIRED') {
        setOverrideTarget({
          kind: 'add',
          revisionId: revisionId || null,
          version: revisionId ? revisionTarget.approval?.version : revisionTarget.latestVersion,
          message,
        });
      } else {
        setPinError(message);
      }
    } finally {
      setPinBusy('');
    }
  };

  const refreshAfterPin = async () => {
    const [{ data }] = await Promise.all([
      api.get(`/exams/${exam.id}`),
      loadManifest(),
    ]);
    setExam(normalizeExam(data));
    setSlots(assignmentSlots(data));
  };

  const pinSlotRevision = async (slot, revisionId, allowUnapproved = false) => {
    if (!exam?.id || !slot?.assignmentId) return;
    setPinBusy(slot.assignmentId);
    setPinError('');
    try {
      const body = {};
      if (revisionId) body.revisionId = revisionId;
      if (allowUnapproved) {
        body.allowUnapproved = true;
        body.overrideReason = overrideReason.trim();
      }
      await api.post(`/exams/${exam.id}/slots/${slot.assignmentId}/update-version`, body);
      await refreshAfterPin();
      resetPinUi();
    } catch (err) {
      const status = err?.response?.status;
      const code = err?.response?.data?.error?.code;
      const message = err?.response?.data?.error?.message || 'Could not pin this revision.';
      if (status === 409 && code === 'APPROVAL_REQUIRED') {
        setOverrideTarget({
          kind: 'slot',
          assignmentId: slot.assignmentId,
          slot,
          revisionId: revisionId || null,
          version: slot.latestVersion,
          message,
        });
      } else {
        setPinError(message);
      }
    } finally {
      setPinBusy('');
    }
  };

  const applyOverride = () => {
    if (!overrideTarget || !overrideConfirmed || !overrideReason.trim()) return;
    if (overrideTarget.kind === 'add') addProblemToExam(overrideTarget.revisionId, true);
    else pinSlotRevision(overrideTarget.slot, overrideTarget.revisionId, true);
  };

  /* A token whose problem has moved on since the paper pinned it gets a
     warning triangle beside Edit/Delete in the source. */
  const problemTokenVersions = useMemo(() => {
    const map = {};
    const drift = exam?.driftMap || {};
    (slots || []).forEach((slot) => {
      if (!slot?.code) return;
      map[String(slot.code).toUpperCase()] = {
        outdated: Boolean(slot.problemId && drift[slot.problemId]),
        version: slot.version,
      };
    });
    return map;
  }, [slots, exam?.driftMap]);

  /* Shared by every export: one document, expanded in a different mode. */
  const compileSource = async (variant = 'exam', options = {}) => {
    // One compile at a time. Without this, a second click while the first
    // request is still starting aborts it and leaves a canceled /compile in
    // the network log instead of a PDF.
    if (compileInFlightRef.current) return '';
    compileInFlightRef.current = true;
    const startedAt = Date.now();
    setCompileStatus('running');
    setCompileError('');
    setPdfError('');
    setDiagnostics([]);
    let mapDiags = (rawList = []) => rawList;
    try {
      const targetFile = options.targetFile || activeFile;
      const targetTab = allTabs.find((tab) => tab.fileName === targetFile) || null;
      const standardRole = targetTab && STANDARD_TAB_IDS.has(targetTab.id) ? targetTab.id : null;
      const entryIsExam = standardRole === 'exam';
      const preview = options.preview !== false;
      const entryMode =
        entryIsExam
          ? variant
          : standardRole === 'solutions'
            ? 'solutions'
            : standardRole === 'rubric'
              ? 'answer_key'
              : variant;
      const entryRaw = entryIsExam
        ? source
        : typeof deliverableFiles[targetFile] === 'string'
          ? deliverableFiles[targetFile]
          : source;

      const problemMap = {};
      slots.forEach((s) => {
        if (s.code) problemMap[s.code] = { id: s.code, displayId: s.code, latex: s.title, answer: s.answer };
      });
      /* A \problem{ID} in the source may not be in the slot list (the source is
         hand-editable and survives slot changes). Fetch those records from the
         workspace bank before expanding, so the token resolves against the real
         decrypted statement instead of rendering "not found in bank". */
      const contentTokens = [
        ...parseContentTokens(source),
        ...(entryRaw !== source ? parseContentTokens(entryRaw) : []),
      ];
      const referenced = Array.from(
        new Set(contentTokens.map((token) => token.id).filter(Boolean))
      );
      const needsFullRecords =
        entryMode !== 'exam' ||
        variant !== 'exam' ||
        contentTokens.some((token) => token.kind === 'answer' || token.kind === 'solution');
      const mergeProblem = (problem, lookupCode = '') => {
        if (!problem) return;
        const keys = [problem.displayId, problem.recordCode, problem.id, lookupCode].filter(Boolean);
        const existing = keys.map((key) => problemMap[key]).find(Boolean);
        const merged = existing ? { ...existing, ...problem } : { ...problem };
        if (existing) {
          if (!merged.latex && existing.latex) merged.latex = existing.latex;
          if (!merged.title && existing.title) merged.title = existing.title;
          // Never let a redacted response erase fields already present on the
          // slot record. Authorized exports use the exam-scoped endpoint above.
          if ((problem.solutionHidden || !problem.answer) && existing.answer) {
            merged.answer = existing.answer;
          }
          if ((problem.solutionHidden || !problem.solution) && existing.solution) {
            merged.solution = existing.solution;
          }
        }
        if (!problem.solutionHidden) delete merged.solutionHidden;
        keys.forEach((key) => {
          problemMap[key] = merged;
        });
      };

      if (needsFullRecords && !isDemo && referenced.length) {
        if (exam?.id) {
          const { data } = await api.post(`/exams/${exam.id}/export-problems`, {
            codes: referenced.slice(0, 100),
          });
          const rows = Array.isArray(data?.problems) ? data.problems : [];
          rows.forEach((problem) => mergeProblem(problem));
        } else {
          const fetched = await Promise.all(
            referenced.slice(0, 50).map((code) =>
              api
                .get(`/problems/${encodeURIComponent(code)}`, { params: { reveal: 1 } })
                .then((res) => res.data)
                .catch(() => null)
            )
          );
          fetched.filter(Boolean).forEach((problem) => mergeProblem(problem, problem.displayId));
        }
      }
      const toFetch = referenced.filter((code) => !findProblemInMap(code, problemMap));
      if (toFetch.length) {
        const fetched = await Promise.all(
          toFetch.slice(0, 50).map((code) =>
            api
              .get(`/problems/${encodeURIComponent(code)}`)
              .then((res) => ({ code, problem: res.data }))
              .catch(() => null)
          )
        );
        fetched.forEach((row) => {
          if (row?.problem) mergeProblem(row.problem, row.code);
        });
      }

      /* An ID that still has no authorized record is an error, not a printable
         placeholder: never post a booklet whose contents silently say "not
         found" while the export reports success. */
      const unresolved = Array.from(
        new Set([
          ...unresolvedProblemIds(source, problemMap),
          ...(entryRaw !== source ? unresolvedProblemIds(entryRaw, problemMap) : []),
        ])
      );
      if (unresolved.length && !draftImages) {
        setCompileStatus('error');
        setCompileError(
          `Unresolved problem ID${unresolved.length === 1 ? '' : 's'}: ${unresolved.join(', ')}. Add the problem to a slot or correct the \\problem{ID} token before compiling.`
        );
        return '';
      }

      // Print the pinned revision, not whatever the bank says today. A bare
      // \problem{ID} becomes \problem{ID@vN} at export time only; the stored
      // document keeps following latest while it is being edited.
      const { latex: latexToCompile, lineMap } = expandExamLatexWithMap(
        freezeProblemTokens(entryRaw, slots),
        problemMap,
        entryMode,
        { isDraftMode: draftImages }
      );
      const sourceLineCount = entryRaw.split('\n').length;
      mapDiags = (rawList = []) =>
        rawList.map((d) => {
          const rawLine = Number(d.line);
          const mappedLine = (lineMap && lineMap[rawLine]) || rawLine;
          return {
            ...d,
            line: Math.min(Math.max(1, mappedLine), sourceLineCount),
          };
        });

      const filesBundle = {};
      Object.entries(deliverableFiles).forEach(([fname, content]) => {
        if (fname === targetFile) {
          filesBundle[fname] = latexToCompile;
        } else if (fname === examFileName) {
          filesBundle[fname] = freezeProblemTokens(source, slots);
        } else {
          filesBundle[fname] = content;
        }
      });
      if (!filesBundle[targetFile]) filesBundle[targetFile] = latexToCompile;
      deliverableSnapshotRef.current.mediaFiles.forEach((asset) => {
        const parts = mediaDataParts(asset.dataUrl);
        if (parts) {
          filesBundle[asset.name] = { content: parts.base64, encoding: 'base64' };
        }
      });
      if (compileAbortControllerRef.current) {
        compileAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      compileAbortControllerRef.current = controller;

      const compilePayload = {
        latex: latexToCompile,
        entry: targetFile,
        files: filesBundle,
        pdfTitle: pdfTitleFor(name, targetTab, variant),
      };

      const { data } = await api.post('/compile', compilePayload, {
        timeout: 180000,
        signal: controller.signal,
      });
      if (!data?.url) throw new Error('The compile service returned no document URL.');
      if (preview && variant === 'exam') {
        // Keep the compiling state through the PDF fetch so the preview
        // transitions once, when the new bytes are ready to render.
        await showPdf(data.url, pdfTitleFor(name, targetTab, variant));
        setCompiledAt(Date.now());
        // A document that compiled can still carry warnings and recoverable
        // errors; they mark their lines in the gutter and ride above the paper.
        setDiagnostics(mapDiags(Array.isArray(data.diagnostics) ? data.diagnostics : []));
        // Remember the exam paper only; remembering a rubric as if it were the
        // exam would show the wrong document on the next visit.
        if (entryIsExam) {
          rememberPdf(id, {
            url: data.url,
            sig: sourceSignature(source),
            pages: Math.max(1, Math.min(200, Math.round(Number(data.pages) || 1))),
            expiresAt: Date.now() + PDF_MEMORY_TTL_MS,
          });
        }
      }
      // Compiling is also a good moment to flush the autosave, but it must use
      // the same revision-aware write as every keystroke. A direct PUT here
      // would bump the exam revision behind the autosave's back and make the
      // next keystroke look like a conflict.
      if (exam?.id) await saveDeliverables();
      // A cached compile can return in well under a frame. Hold the deliberate
      // fade-and-wait beat briefly so the preview does not flicker.
      const remaining = 420 - (Date.now() - startedAt);
      if (preview && remaining > 0) {
        await new Promise((resolve) => setTimeout(resolve, remaining));
      }
      setCompileStatus('ok');
      return data.url;
    } catch (err) {
      const message = readableError(err);
      const reported = err?.response?.data?.diagnostics;
      setCompileStatus('error');
      setCompileError(message);
      const rawDiags = Array.isArray(reported) && reported.length ? reported : compileDiagnostics(message);
      setDiagnostics(mapDiags(rawDiags));
      return '';
    } finally {
      compileInFlightRef.current = false;
    }
  };

  const compile = () => compileSource('exam');

  const recompileFromScratch = () => {
    revokePdfBlob();
    setCompiledAt(null);
    compile();
  };

  const jumpToLine = (lineNumber) => {
    const view = editorRef.current?.getView?.();
    if (!view || !lineNumber || lineNumber < 1) return;
    try {
      const doc = view.state.doc;
      const targetLine = Math.min(lineNumber, doc.lines);
      const lineObj = doc.line(targetLine);
      view.dispatch({
        selection: { anchor: lineObj.from, head: lineObj.from },
        scrollIntoView: true,
      });
      view.focus();
    } catch {}
  };

  const errorCount = useMemo(() => {
    return diagnostics.filter((d) => d.severity === 'error').length + (compileStatus === 'error' && !diagnostics.some((d) => d.severity === 'error') ? 1 : 0);
  }, [diagnostics, compileStatus]);

  const warningCount = useMemo(() => {
    return diagnostics.filter((d) => d.severity === 'warning').length;
  }, [diagnostics]);

  const jumpToFirstError = () => {
    const first = diagnostics.find((d) => d.severity === 'error');
    if (first?.line) jumpToLine(first.line);
  };

  const jumpToFirstWarning = () => {
    const first = diagnostics.find((d) => d.severity === 'warning');
    if (first?.line) jumpToLine(first.line);
  };

  const exportVariant = async (variant) => {
    if (variant === 'answer_key' && !hasAnswerTab) return;
    if (variant === 'solutions' && !hasSolutionsTab) return;
    setExportOpen(false);
    const targetFile =
      variant === 'answer_key'
        ? rubricFileName
        : variant === 'solutions'
          ? solutionsFileName
          : examFileName;
    const targetTab = allTabs.find((tab) => tab.fileName === targetFile) || null;
    const url = await compileSource(variant, { preview: false, targetFile });
    if (url) downloadNamedPdf(url, pdfTitleFor(name, targetTab, variant));
  };

  /* The main download control is a menu, not an immediate all-pages export.
     Choosing pages reuses the rendered blob so a second compile is never
     needed just to change what gets written to disk. */
  const openPageDownload = async () => {
    setDownloadMenuOpen(false);
    setDownloadOpen(true);
    setDownloadPreparing(true);
    setDownloadError('');
    setDownloadPageCount(0);
    setDownloadPages('');
    try {
      let sourceUrl = pdfBlobRef.current;
      if (!sourceUrl) {
        const compiled = await compileSource('exam', {
          preview: true,
          targetFile: examFileName,
        });
        if (!compiled) throw new Error('The exam could not be compiled. Check the source and try again.');
        sourceUrl = pdfBlobRef.current;
      }
      if (!sourceUrl) throw new Error('The compiled PDF is not ready yet.');
      const { PDFDocument } = await import('pdf-lib');
      const response = await fetch(sourceUrl);
      if (!response.ok) throw new Error('The compiled PDF could not be read.');
      const document = await PDFDocument.load(await response.arrayBuffer());
      const total = document.getPageCount();
      setDownloadPageCount(total);
      setDownloadPages(`1-${total}`);
    } catch (err) {
      setDownloadError(err?.message || 'Could not prepare the PDF for download.');
    } finally {
      setDownloadPreparing(false);
    }
  };

  const downloadSelectedPages = async () => {
    setDownloadError('');
    let pages;
    try {
      pages = parsePageSelection(downloadPages, downloadPageCount);
    } catch (err) {
      setDownloadError(err.message);
      return;
    }
    if (!pdfBlobRef.current) {
      setDownloadError('The compiled PDF is no longer available. Reopen the download options.');
      return;
    }
    setDownloadBusy(true);
    try {
      const blob = await pdfPagesBlob(pdfBlobRef.current, pages);
      const base = String(pdfDocumentName || name || 'Exam')
        .replace(/\.pdf$/i, '')
        .replace(/[^a-z0-9._-]+/gi, '-')
        .replace(/^-+|-+$/g, '');
      downloadBlob(blob, `${base || 'exam'}-selected-pages.pdf`);
      setDownloadOpen(false);
    } catch (err) {
      setDownloadError(err?.message || 'Could not create the page selection.');
    } finally {
      setDownloadBusy(false);
    }
  };

  /* Overleaf-compatible source archive: the master .tex plus a short README so a
     director can hand the exam to a typesetter without P.R.O.S.E. */
  const exportZip = async () => {
    setExportOpen(false);
    const zip = new JSZip();
    zip.file(examFileName, freezeProblemTokens(source, slots));
    Object.entries(deliverableFiles).forEach(([fname, content]) => {
      if (fname !== examFileName) {
        zip.file(fname, content);
      }
    });
    mediaFiles.forEach((asset) => {
      const parts = mediaDataParts(asset.dataUrl);
      if (parts) zip.file(asset.name, parts.base64, { base64: true });
    });
    zip.file(
      'README.txt',
      [
        `${name || 'Exam'} — LaTeX source export from P.R.O.S.E.`,
        '',
        `Upload ${examFileName} to Overleaf and compile with pdfLaTeX.`,
        'Every problem body is already inlined; no P.R.O.S.E. macros remain.',
      ].join('\n')
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(name || 'exam').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-source.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const switchDeliverableTab = (targetFileName) => {
    if (targetFileName === activeFile && !activeAsset) return;
    const view = editorRef.current?.getView?.();
    if (view) {
      deliverableStateRef.current[activeFile] = {
        selection: view.state.selection,
        scroll: view.scrollDOM.scrollTop,
      };
    }
    setActiveFile(targetFileName);
    setActiveAsset(null);
  };

  const openMedia = (name) => {
    setActiveAsset(name);
    setMediaError('');
    setMobilePane('source');
  };

  const addCustomTab = () => {
    setFileDialog({
      mode: 'add',
      fileName: '',
      label: '',
      isStandard: false,
    });
  };

  const openRenameTab = (tab) => {
    setFileDialog({
      mode: 'rename',
      tabId: tab.id,
      original: tab.fileName,
      fileName: tab.fileName,
      label: tab.label || tab.fileName,
      isStandard: STANDARD_TAB_IDS.has(tab.id),
    });
  };

  const applyFileDialog = ({ fileName, label }) => {
    if (!fileDialog) return 'Close the dialog and try again.';
    const clean = cleanTabFileName(fileName);
    if (!clean) return 'Use a file name ending in .tex or .sty.';
    if (fileDialog.isStandard && !/\.tex$/i.test(clean)) {
      return 'Built-in document tabs must keep a .tex file name.';
    }
    const duplicate = allTabs.some(
      (tab) =>
        tab.fileName === clean &&
        !(fileDialog.mode === 'rename' && tab.fileName === fileDialog.original)
    );
    if (duplicate) return `A file named ${clean} already exists.`;
    const nextLabel = safeTabLabel(
      label,
      clean.replace(/\.(tex|sty)$/i, '') || 'Untitled document'
    );

    if (fileDialog.mode === 'add') {
      setCustomTabs((prev) => [
        ...prev,
        { id: clean, fileName: clean, label: nextLabel },
      ]);
      setDeliverableFiles((prev) => ({
        ...prev,
        [clean]: /\.sty$/i.test(clean)
          ? `% Package file\n\\ProvidesPackage{${clean.replace(/\.sty$/i, '')}}\n`
          : DEFAULT_CUSTOM_DOCUMENT_LATEX,
      }));
      setActiveFile(clean);
      setActiveAsset(null);
      setFileDialog(null);
      return null;
    }

    const oldName = fileDialog.original;
    if (fileDialog.isStandard) {
      setStandardTabs((prev) =>
        prev.map((tab) =>
          tab.id === fileDialog.tabId ? { ...tab, fileName: clean, label: nextLabel } : tab
        )
      );
    } else {
      setCustomTabs((prev) =>
        prev.map((tab) =>
          tab.id === fileDialog.tabId
            ? { ...tab, id: clean, fileName: clean, label: nextLabel }
            : tab
        )
      );
    }
    if (clean !== oldName) {
      setDeliverableFiles((prev) => {
        const copy = { ...prev };
        const content = copy[oldName] ?? '';
        delete copy[oldName];
        copy[clean] = content;
        return copy;
      });
      setActiveFile((current) => (current === oldName ? clean : current));
    }
    setFileDialog(null);
    return null;
  };

  const confirmFileDelete = (fileName) =>
    window.confirm(
      `Delete ${fileName}?\n\nIt leaves the current draft and the compiled paper. Earlier versions stay in History, where you can restore the file.`
    );

  const removeStandardTab = (tab) => {
    if (!tab || tab.id === 'exam') return;
    if (!confirmFileDelete(tab.fileName)) return;
    setStandardTabs((prev) => prev.filter((row) => row.id !== tab.id));
    setRemovedStandardTabs((prev) => [...new Set([...prev, tab.id])]);
    setDeliverableFiles((prev) => {
      const copy = { ...prev };
      delete copy[tab.fileName];
      return copy;
    });
    if (activeFile === tab.fileName) {
      setActiveAsset(null);
      setActiveFile(examFileName);
    }
  };

  const removeCustomTab = (fileName) => {
    if (confirmFileDelete(fileName)) {
      setCustomTabs((prev) => prev.filter((t) => t.fileName !== fileName));
      setDeliverableFiles((prev) => {
        const copy = { ...prev };
        delete copy[fileName];
        return copy;
      });
      if (activeFile === fileName) {
        setActiveFile(examFileName);
      }
    }
  };

  const uploadMedia = async (event) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selected.length) return;
    setMediaError('');
    const used = new Set([
      ...allTabs.map((tab) => tab.fileName),
      ...mediaFiles.map((asset) => asset.name),
    ]);
    const additions = [];
    let total = mediaFiles.reduce((sum, asset) => sum + (Number(asset.size) || 0), 0);

    for (const file of selected) {
      const kind =
        file.type === 'image/png'
          ? 'png'
          : file.type === 'image/jpeg'
            ? 'jpg'
            : file.type === 'application/pdf'
              ? 'pdf'
              : '';
      if (!kind) {
        setMediaError('Upload PNG, JPEG or PDF files.');
        continue;
      }
      if (file.size > 2 * 1024 * 1024) {
        setMediaError(`${file.name} is larger than 2 MB.`);
        continue;
      }
      if (total + file.size > 4 * 1024 * 1024) {
        setMediaError('Project uploads are limited to 4 MB in total.');
        break;
      }
      const base =
        String(file.name || 'image')
          .replace(/\.[^.]+$/, '')
          .replace(/\s+/g, '-')
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .replace(/^[^a-zA-Z0-9]+/, '') || 'image';
      let name = `${base}.${kind}`;
      let suffix = 2;
      while (used.has(name)) {
        name = `${base}-${suffix}.${kind}`;
        suffix += 1;
      }
      used.add(name);
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.readAsDataURL(file);
      }).catch((err) => {
        setMediaError(err.message);
        return '';
      });
      if (!dataUrl) continue;
      additions.push({
        name,
        type: file.type,
        size: file.size,
        dataUrl,
      });
      total += file.size;
    }

    if (additions.length) {
      setMediaFiles((current) => [...current, ...additions]);
      setActiveAsset(additions[additions.length - 1].name);
    }
  };

  const removeMedia = (name) => {
    if (!confirmFileDelete(name)) return;
    setMediaFiles((current) => current.filter((asset) => asset.name !== name));
    setActiveAsset((current) => (current === name ? null : current));
  };

  const insertMediaReference = (asset) => {
    if (!asset) return;
    const reference = asset.name.replace(/\.(png|jpe?g|pdf)$/i, '');
    const snippet = `\\includegraphics[width=0.5\\textwidth]{${reference}}`;
    const view = editorRef.current?.getView?.();
    if (!view) {
      setMediaError('Open a LaTeX file before inserting an image.');
      return;
    }
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + snippet.length },
      scrollIntoView: true,
    });
    setActiveAsset(null);
    view.focus();
  };

  const goToCompileLine = (target = compileLine(compileError)) => {
    const view = editorRef.current?.getView?.();
    const line = target;
    if (!view || !line) {
      editorRef.current?.focus?.();
      return;
    }
    const position = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
    view.dispatch({ selection: { anchor: position.from }, scrollIntoView: true });
    view.focus();
  };

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (compileStatus !== 'running') compile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [compileStatus]);

  const closeBuilderMenu = () => setBuilderMenuOpen(false);

  // A native <details> menu never closes when the page around it is clicked.
  // Own the open state so outside clicks, Escape and route-level focus changes
  // dismiss it, and so the panel can animate in.
  useEffect(() => {
    if (!builderMenuOpen) return undefined;
    const onDown = (event) => {
      if (builderMoreRef.current?.contains(event.target)) return;
      setBuilderMenuOpen(false);
    };
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      setBuilderMenuOpen(false);
      builderTriggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [builderMenuOpen]);

  const chooseDraft = (kind) => {
    const nextName = name || (isDemo ? 'Riverside Open 2026 Individual' : `${activeOrgName || 'Tournament'} Exam`);
    navigate(`/exams/new/review?name=${encodeURIComponent(nextName)}${kind === 'empty' ? '&fill=empty' : ''}`);
  };

  const createExam = async () => {
    if (!name.trim()) {
      setCreateError('Give the exam a name first.');
      return;
    }
    setBusy(true);
    setCreateError('');
    try {
      const { data } = await api.post('/exams', {
        name: name.trim(),
        competition: activeOrgName || (isDemo ? 'Riverside Open' : 'Tournament'),
        format: 'Individual',
        sections: [{ name: 'Main Round', slotCount: 10 }],
        timeLimit: 60,
        packetConfig: {
          masterLatex: source,
          files: { ...deliverableSnapshotRef.current.files, [examFileName]: source },
          fileTabs: allTabsRef.current,
          mediaFiles: deliverableSnapshotRef.current.mediaFiles,
          autoCompanions,
        },
      });
      const createdId = data?.id || data?.exam?.id;
      if (!createdId) throw new Error('Created exam did not return an id.');
      navigate(`/exams/${createdId}`);
    } catch (err) {
      setCreateError(readableError(err));
    } finally {
      setBusy(false);
    }
  };

  const problemCompletions = useMemo(() => {
    const list = [...bank];
    (slots || []).forEach((slot) => {
      if (slot?.code && !list.some((p) => p.code === slot.code)) {
        list.push({ code: slot.code, topic: slot.topic });
      }
    });
    return list.map((problem) => ({ code: problem.code, topic: problem.topic }));
  }, [bank, slots]);

  const uploadFrontPage = async (file) => {
    if (!exam?.id) return;
    const form = new FormData();
    form.append('file', file);
    const { data } = await api.post(`/exams/${exam.id}/front-page`, form);
    setExam((current) => ({ ...(current || {}), frontPage: data?.frontPage || null }));
  };

  const removeFrontPage = async () => {
    if (!exam?.id) return;
    await api.delete(`/exams/${exam.id}/front-page`);
    setExam((current) => ({ ...(current || {}), frontPage: null }));
  };

  const saveStatusText =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'conflict'
        ? 'Edit conflict'
        : saveState === 'error'
          ? 'Not saved'
          : savedAt
            ? `Saved ${savedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
            : 'Saved';

  if (!isNew && !exam && !isDemo) {
    return <div className="v2-exam-overall">{loadError ? <p role="alert">{loadError}</p> : <p role="status">Loading exam…</p>}</div>;
  }

  if (!isNew && sourceBlocked && !isDemo) {
    return (
      <div className="v2-exam-overall">
        <p role="alert">{sourceBlocked}</p>
        <p>{name}</p>
        <Link to={`/exams/${encodeURIComponent(id)}`}>Back to exam</Link>
      </div>
    );
  }

  return (
    <>
      {!embedded ? (
        <Header
          className="v2-exam-header"
          crumbs={
            <>
              <Link to="/exams" className="crumb">
                Exams
              </Link>
              <span className="sep">›</span>
              <b className="v2-exam-crumb-desktop">{isNew ? (isReview ? name : 'New exam') : name}</b>
              <b className="v2-exam-crumb-mobile">{isNew ? (isReview ? name : 'New exam') : name || exam?.round || 'Individual'}</b>
            </>
          }
          right={
            <>
              {!isNew ? (
                <span
                  className={`v2-exam-save-state is-${saveState}`}
                  role="status"
                  aria-live="polite"
                  aria-label={saveStatusText}
                  title={saveError || 'Edits save automatically'}
                >
                  <i aria-hidden="true" />
                  <span className="v2-exam-save-state__label">{saveStatusText}</span>
                </span>
              ) : null}
              <button
                type="button"
                className="v2-exam-history-open"
                onClick={openHistory}
                title="Version history"
                aria-label="Version history"
              >
                <History size={16} strokeWidth={1.7} />
                <span>History</span>
              </button>
              <div className="v2-exam-layout-wrap" ref={layoutWrapRef}>
                <button
                  type="button"
                  className="v2-exam-layout-open"
                  onClick={() => setLayoutMenuOpen((open) => !open)}
                  aria-label="Layout options"
                  aria-haspopup="menu"
                  aria-expanded={layoutMenuOpen}
                  title="Layout options"
                >
                  <Columns size={15} strokeWidth={1.7} />
                  <span>Layout</span>
                </button>
                {layoutMenuOpen ? (
                  <div className="v2-exam-layout-menu" role="menu">
                    <div className="v2-exam-layout-menu__title">Layout options</div>
                    <button
                      type="button"
                      className={`v2-exam-layout-menu__item${layoutMode === 'split' ? ' is-active' : ''}`}
                      role="menuitem"
                      onClick={() => {
                        setLayoutMode('split');
                        setLayoutMenuOpen(false);
                      }}
                    >
                      <div className="v2-exam-layout-menu__item-left">
                        {layoutMode === 'split' ? <Check size={14} /> : <Columns size={14} />}
                        <span>Split view</span>
                      </div>
                      <span className="v2-exam-layout-menu__shortcut">⌃⌘↓</span>
                    </button>
                    <button
                      type="button"
                      className={`v2-exam-layout-menu__item${layoutMode === 'editor' ? ' is-active' : ''}`}
                      role="menuitem"
                      onClick={() => {
                        setLayoutMode('editor');
                        setLayoutMenuOpen(false);
                      }}
                    >
                      <div className="v2-exam-layout-menu__item-left">
                        {layoutMode === 'editor' ? <Check size={14} /> : <FileText size={14} />}
                        <span>Editor only</span>
                      </div>
                      <span className="v2-exam-layout-menu__shortcut">⌃⌘←</span>
                    </button>
                    <button
                      type="button"
                      className={`v2-exam-layout-menu__item${layoutMode === 'pdf' ? ' is-active' : ''}`}
                      role="menuitem"
                      onClick={() => {
                        setLayoutMode('pdf');
                        setLayoutMenuOpen(false);
                      }}
                    >
                      <div className="v2-exam-layout-menu__item-left">
                        {layoutMode === 'pdf' ? <Check size={14} /> : <FileText size={14} />}
                        <span>PDF only</span>
                      </div>
                      <span className="v2-exam-layout-menu__shortcut">⌃⌘→</span>
                    </button>
                    <button
                      type="button"
                      className="v2-exam-layout-menu__item"
                      role="menuitem"
                      onClick={() => {
                        const target = pdfRemoteUrl
                          ? pdfNamedUrl(pdfRemoteUrl, pdfDocumentName)
                          : pdfFrameUrl || pdfBlobUrl;
                        if (target) window.open(target, '_blank', 'noopener,noreferrer');
                        setLayoutMenuOpen(false);
                      }}
                    >
                      <div className="v2-exam-layout-menu__item-left">
                        <ExternalLink size={14} />
                        <span>Open PDF in separate tab</span>
                      </div>
                      <span className="v2-exam-layout-menu__shortcut">⌃⌘↑</span>
                    </button>
                    <div className="v2-exam-layout-menu__sep" />
                    <button
                      type="button"
                      className={`v2-exam-layout-menu__item${focusMode ? ' is-active' : ''}`}
                      role="menuitem"
                      onClick={() => {
                        setFocusMode((v) => !v);
                        setLayoutMenuOpen(false);
                      }}
                    >
                      <div className="v2-exam-layout-menu__item-left">
                        <Maximize2 size={14} />
                        <span>Focus mode</span>
                      </div>
                      <span className="v2-exam-layout-menu__shortcut">⌘⇧M</span>
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="v2-exam-builder-more" ref={builderMoreRef}>
                <button
                  ref={builderTriggerRef}
                  type="button"
                  className="v2-exam-builder-more__trigger"
                  aria-label="More builder actions"
                  aria-haspopup="menu"
                  aria-expanded={builderMenuOpen}
                  title="More"
                  onClick={() => setBuilderMenuOpen((open) => !open)}
                >
                  <MoreHorizontal size={16} strokeWidth={1.7} />
                </button>
                {builderMenuOpen ? (
                  <div className="v2-menu v2-exam-builder-more__menu" role="menu">
                    <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); setSettingsOpen(true); }}>
                      Document settings &amp; uploads
                    </button>
                    <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); openManifest(); }}>
                      Pinned versions
                    </button>
                    <div className="v2-exam-builder-more__rule" aria-hidden="true" />
                    <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); exportVariant('exam'); }}>
                      Download exam PDF
                    </button>
                    {hasAnswerTab ? (
                      <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); exportVariant('answer_key'); }}>
                        Download answer key
                      </button>
                    ) : null}
                    {hasSolutionsTab ? (
                      <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); exportVariant('solutions'); }}>
                        Download solutions
                      </button>
                    ) : null}
                    <button type="button" role="menuitem" onClick={() => { closeBuilderMenu(); exportZip(); }}>
                      Download source (.zip)
                    </button>
                  </div>
                ) : null}
              </div>
              {/* PROSE Recompile Split Button */}
              <div className="v2-exam-recompile-split" ref={recompileGroupRef}>
                <button
                  type="button"
                  className="v2-exam-recompile v2-exam-recompile--split-main"
                  onClick={compile}
                  disabled={compileStatus === 'running'}
                  aria-label="Recompile exam"
                  title="Recompile the PDF (⌘ + Enter)"
                >
                  <RotateCw size={14} strokeWidth={1.8} className={compileStatus === 'running' ? 'v2-spin' : ''} />
                  <span className="v2-exam-recompile-label">
                    {compileStatus === 'running' ? 'Compiling…' : 'Recompile'}
                  </span>
                </button>
                <button
                  type="button"
                  className="v2-exam-recompile-split-caret"
                  onClick={() => setRecompileMenuOpen((v) => !v)}
                  aria-label="Compilation options"
                  aria-expanded={recompileMenuOpen}
                  title="Compilation options"
                >
                  <ChevronDown size={13} strokeWidth={2} />
                </button>
                {recompileMenuOpen ? (
                  <div className="v2-exam-recompile-dropdown" role="menu">
                    <div className="v2-exam-recompile-dropdown__section">Speed</div>
                    <button
                      type="button"
                      className={`v2-exam-recompile-dropdown__item${draftImages ? ' is-active' : ''}`}
                      onClick={() => {
                        setDraftImages(true);
                        try { localStorage.setItem('prose.exam.draft-images', 'true'); } catch {}
                        setRecompileMenuOpen(false);
                      }}
                    >
                      {draftImages ? <Check size={13} /> : <span className="v2-check-spacer" />}
                      <span>Skip images (draft mode)</span>
                    </button>
                    <button
                      type="button"
                      className={`v2-exam-recompile-dropdown__item${!draftImages ? ' is-active' : ''}`}
                      onClick={() => {
                        setDraftImages(false);
                        try { localStorage.setItem('prose.exam.draft-images', 'false'); } catch {}
                        setRecompileMenuOpen(false);
                      }}
                    >
                      {!draftImages ? <Check size={13} /> : <span className="v2-check-spacer" />}
                      <span>Reuse unchanged images</span>
                    </button>

                    <div className="v2-exam-recompile-dropdown__section">On error</div>
                    <button
                      type="button"
                      className={`v2-exam-recompile-dropdown__item${stopOnError ? ' is-active' : ''}`}
                      onClick={() => {
                        setStopOnError(true);
                        try { localStorage.setItem('prose.exam.stop-on-error', 'true'); } catch {}
                        setRecompileMenuOpen(false);
                      }}
                    >
                      {stopOnError ? <Check size={13} /> : <span className="v2-check-spacer" />}
                      <span>Stop on first error</span>
                    </button>
                    <button
                      type="button"
                      className={`v2-exam-recompile-dropdown__item${!stopOnError ? ' is-active' : ''}`}
                      onClick={() => {
                        setStopOnError(false);
                        try { localStorage.setItem('prose.exam.stop-on-error', 'false'); } catch {}
                        setRecompileMenuOpen(false);
                      }}
                    >
                      {!stopOnError ? <Check size={13} /> : <span className="v2-check-spacer" />}
                      <span>Try to compile despite errors</span>
                    </button>

                    <div className="v2-exam-recompile-dropdown__rule" />
                    <button
                      type="button"
                      className="v2-exam-recompile-dropdown__item"
                      onClick={() => {
                        setRecompileMenuOpen(false);
                        recompileFromScratch();
                      }}
                    >
                      <span className="v2-check-spacer" />
                      <span>Recompile from scratch</span>
                    </button>

                    <div className="v2-exam-recompile-dropdown__rule" />
                    <button
                      type="button"
                      className="v2-exam-recompile-dropdown__item"
                      onClick={() => {
                        setRecompileMenuOpen(false);
                        setSettingsModalOpen(true);
                      }}
                    >
                      <SettingsIcon size={13} />
                      <span>Settings</span>
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Status Badges */}
              {errorCount > 0 ? (
                <button
                  type="button"
                  className="v2-exam-badge v2-exam-badge--error"
                  onClick={jumpToFirstError}
                  title={`${errorCount} error${errorCount === 1 ? '' : 's'} — Click to jump to line`}
                >
                  <XCircle size={13} />
                  <span>{errorCount}</span>
                </button>
              ) : null}
              {warningCount > 0 ? (
                <button
                  type="button"
                  className="v2-exam-badge v2-exam-badge--warn"
                  onClick={jumpToFirstWarning}
                  title={`${warningCount} warning${warningCount === 1 ? '' : 's'} — Click to jump to line`}
                >
                  <AlertTriangle size={13} />
                  <span>{warningCount}</span>
                </button>
              ) : null}

              {/* Download options: all pages, a selected page order, or source. */}
              <div className="v2-exam-download-wrap" ref={downloadWrapRef}>
                <button
                  type="button"
                  className="v2-exam-quick-download"
                  onClick={() => setDownloadMenuOpen((open) => !open)}
                  title="Download options"
                  aria-label="Download options"
                  aria-haspopup="menu"
                  aria-expanded={downloadMenuOpen}
                >
                  <Download size={14} strokeWidth={1.8} />
                </button>
                {downloadMenuOpen ? (
                  <div className="v2-menu v2-exam-download-menu" role="menu">
                    <div className="v2-exam-download-menu__title">Download</div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDownloadMenuOpen(false);
                        exportVariant('exam');
                      }}
                    >
                      All pages
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={openPageDownload}
                    >
                      Choose pages…
                    </button>
                    <div className="v2-exam-download-menu__rule" aria-hidden="true" />
                    {hasAnswerTab ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDownloadMenuOpen(false);
                          exportVariant('answer_key');
                        }}
                      >
                        Answer key
                      </button>
                    ) : null}
                    {hasSolutionsTab ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDownloadMenuOpen(false);
                          exportVariant('solutions');
                        }}
                      >
                        Solutions
                      </button>
                    ) : null}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDownloadMenuOpen(false);
                        exportZip();
                      }}
                    >
                      Source (.zip)
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          }
        />
      ) : null}

      {loadError ? (
        <div className="v2-invx-note" role="alert">
          {loadError}
        </div>
      ) : null}

      <div className="v2-exam-shell">
      <div className={`v2-page v2-exam-editor-page v2-exam-editor-page--${mode}`}>
        {mode === 'slots' ? (
          <div className="v2-exam-slots">
            <section className="v2-exam-bank" aria-label="Problem bank">
              <div className="v2-exam-bank__head">
                <h2>Problem bank</h2>
                <input
                  className="v2-exam-bank__search"
                  placeholder="Search by ID or text…"
                  aria-label="Search problem bank"
                  value={bankQuery}
                  onChange={(event) => setBankQuery(event.target.value)}
                />
              </div>
              <div className="v2-exam-bank__list">
                {bankLoading ? (
                  <p className="v2-exam-bank__empty">Loading problem bank…</p>
                ) : null}
                {bankError ? (
                  <p className="v2-exam-bank__empty" role="alert">{bankError}</p>
                ) : null}
                {!bankLoading && !bankError && visibleBank.length === 0 ? (
                  <p className="v2-exam-bank__empty">No problems match that search.</p>
                ) : null}
                {visibleBank.map((problem) => (
                  <button
                    type="button"
                    key={problem.code}
                    className="v2-exam-bank__row"
                    onClick={() => (isDemo || !exam?.id ? addFromBank(problem) : openRevisionPicker(problem))}
                  >
                    <span className="v2-exam-bank__code">{problem.code}</span>
                    <span className="v2-exam-bank__title">
                      <KatexRenderer latex={problem.title} />
                    </span>
                    <span className="v2-exam-bank__meta">
                      {problem.topic ? <em>{problem.topic}</em> : null}
                      {problem.difficulty ? <b>{problem.difficulty}/10</b> : null}
                    </span>
                    {usedCodes.has(problem.code) ? (
                      <span className="v2-exam-bank__conflict" title="Already placed in this exam">
                        placed
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </section>

            <section className="v2-exam-slotlist" aria-label="Exam slots">
              <div className="v2-exam-slotlist__head">
                <h2>{name || 'Exam'}</h2>
                <span>
                  {balance.placed} of {slots.length} placed
                </span>
              </div>

              <div className="v2-exam-balance" aria-label="Exam balance">
                <div className="v2-exam-balance__topics">
                  {balance.topics.length === 0 ? <span className="muted">No topics yet</span> : null}
                  {balance.topics.map(([topic, count]) => (
                    <TagPill key={topic} tag={topic} className="v2-exam-balance__chip">
                      {topic} <b>{count}</b>
                    </TagPill>
                  ))}
                </div>
                <div className="v2-exam-balance__spark" aria-label="Difficulty progression">
                  {balance.difficulties.map((value, index) => (
                    <i key={index} style={{ height: `${Math.max(8, (value / 10) * 100)}%` }} />
                  ))}
                </div>
              </div>

              <ol className="v2-exam-slots__list">
                {slots.map((slot, index) => (
                  <li key={index} className={`v2-exam-slot${slot.code ? ' filled' : ''}`}>
                    <span className="v2-exam-slot__no">Q{index + 1}</span>
                    <span className="v2-exam-slot__body">
                      {slot.code ? (
                        <>
                          <span className="v2-exam-slot__code">{slot.code}</span>
                          <span className="v2-exam-slot__title">
                            <KatexRenderer latex={slot.title} />
                          </span>
                        </>
                      ) : (
                        <span className="v2-exam-slot__empty">Empty slot — pick a problem from the bank</span>
                      )}
                    </span>
                    <span className="v2-exam-slot__actions">
                      {exam?.driftMap?.[slot.problemId] ? (
                        <button
                          type="button"
                          className="ib"
                          aria-label={`Update Q${index + 1} to the latest version`}
                          title="Update to the latest version"
                          disabled={Boolean(repinning)}
                          onClick={() => repinSlots([slot.assignmentId], slot.assignmentId)}
                        >
                          <RotateCw size={13} strokeWidth={1.6} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Move Q${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => moveSlot(index, -1)}
                      >
                        <ArrowUp size={13} strokeWidth={1.6} />
                      </button>
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Move Q${index + 1} down`}
                        disabled={index === slots.length - 1}
                        onClick={() => moveSlot(index, 1)}
                      >
                        <ArrowDown size={13} strokeWidth={1.6} />
                      </button>
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Clear Q${index + 1}`}
                        disabled={!slot.code}
                        onClick={() => clearSlot(index)}
                      >
                        <Trash2 size={13} strokeWidth={1.6} />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        ) : (
          <>
        <div className="v2-exam-mobile-tabs" role="tablist" aria-label="Exam panes">
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'source'}
            className={mobilePane === 'source' ? 'on' : ''}
            onClick={() => setMobilePane('source')}
          >
            Source
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'preview'}
            className={mobilePane === 'preview' ? 'on' : ''}
            onClick={() => setMobilePane('preview')}
          >
            {problemPick ? 'Problem picker' : 'Preview'}
          </button>
        </div>
        <div
          ref={workspaceRef}
          className={`v2-exam-workspace v2-exam-workspace--${mobilePane} v2-exam-workspace--${layoutMode}${focusMode ? ' v2-exam-workspace--focus' : ''}`}
          style={{ '--exam-source-width': `${sourceWidth}%` }}
        >
          <section className="v2-exam-source" aria-label="Exam source">
            <aside className="v2-exam-file-tree" aria-label="File tree">
              <div className="v2-exam-file-tree__head">
                <span className="v2-exam-file-tree__title">File tree</span>
                <div className="v2-exam-file-tree__actions">
                  <label className="v2-exam-file-tree__action" title="Upload image or PDF">
                    <Upload size={13} strokeWidth={1.8} />
                    <input
                      type="file"
                      aria-label="Upload image or PDF"
                      accept="image/png,image/jpeg,application/pdf"
                      multiple
                      onChange={uploadMedia}
                    />
                  </label>
                  <button
                    type="button"
                    className="v2-exam-file-tree__action"
                    onClick={addCustomTab}
                    title="Add a document tab (.tex, .sty)"
                    aria-label="Add a document tab"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
              <div className="v2-exam-file-tree__list" role="tablist" aria-label="Deliverable files">
                {standardTabs.map((tab) => {
                  const isActive = !activeMedia && activeFile === tab.fileName;
                  return (
                    <div
                      key={tab.id}
                      className={`v2-exam-tree-file v2-exam-tree-file--custom${isActive ? ' is-active' : ''}`}
                      onDoubleClick={() => openRenameTab(tab)}
                      title={`${tab.fileName} — double-click to rename`}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`${tab.label} (${tab.fileName})`}
                        className="v2-exam-tree-file__btn"
                        onClick={() => switchDeliverableTab(tab.fileName)}
                      >
                        <FileText size={13} strokeWidth={1.7} />
                        <span className="v2-exam-tree-file__name">{tab.fileName}</span>
                      </button>
                      {tab.id !== 'exam' ? (
                        <button
                          type="button"
                          className="v2-exam-tab__close"
                          aria-label={`Delete ${tab.fileName}`}
                          title={`Delete ${tab.fileName}`}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            removeStandardTab(tab);
                          }}
                        >
                          <X size={11} />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {customTabs.map((tab) => {
                  const isActive = !activeMedia && activeFile === tab.fileName;
                  return (
                    <div
                      key={tab.id}
                      className={`v2-exam-tree-file v2-exam-tree-file--custom${isActive ? ' is-active' : ''}`}
                      onDoubleClick={() => openRenameTab(tab)}
                      title={`${tab.label} — double-click to rename`}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`${tab.label} (${tab.fileName})`}
                        className="v2-exam-tree-file__btn"
                        onClick={() => switchDeliverableTab(tab.fileName)}
                      >
                        <FileText size={13} strokeWidth={1.7} />
                        <span className="v2-exam-tree-file__name">{tab.fileName}</span>
                      </button>
                      <button
                        type="button"
                        className="v2-exam-tab__close"
                        aria-label={`Delete ${tab.fileName}`}
                        title={`Delete ${tab.fileName}`}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeCustomTab(tab.fileName);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
                {mediaFiles.map((asset) => {
                  const isActive = activeAsset === asset.name;
                  return (
                    <button
                      key={asset.name}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={asset.name}
                      className={`v2-exam-tree-file v2-exam-tree-file--media${isActive ? ' is-active' : ''}`}
                      onClick={() => openMedia(asset.name)}
                      title={asset.name}
                    >
                      <FileImage size={13} strokeWidth={1.7} />
                      <span className="v2-exam-tree-file__name">{asset.name}</span>
                    </button>
                  );
                })}
              </div>
              {mediaError ? (
                <p className="v2-exam-file-tree__error" role="alert">
                  {mediaError}
                </p>
              ) : null}
            </aside>

            <div className="v2-exam-source__main">
              <div className="v2-exam-source__bar">
                {activeMedia ? (
                  <FileImage size={13} strokeWidth={1.8} />
                ) : (
                  <FileText size={13} strokeWidth={1.8} />
                )}
                <span className="v2-exam-source__filename">
                  {activeMedia?.name || activeTextTab?.fileName || examFileName}
                </span>
                <span className="grow" />
                {layoutMode === 'editor' ? (
                  <button
                    type="button"
                    className="v2-exam-pane-switch"
                    onClick={() => setLayoutMode('pdf')}
                  >
                    <FileText size={13} strokeWidth={1.8} />
                    Switch to PDF
                  </button>
                ) : null}
              </div>

            {companionSummary.entries.length && missingCompanionCount && hasAnswerTab && hasSolutionsTab ? (
              <div className="v2-exam-companion-bar" role="status">
                <span>
                  Answer sheet {companionSummary.answers.covered} of{' '}
                  {companionSummary.answers.total} · Solutions{' '}
                  {companionSummary.solutions.covered} of {companionSummary.solutions.total}
                </span>
                <span className="grow" />
                {autoCompanions ? (
                  <span className="v2-exam-companion-bar__auto">Auto-add is on</span>
                ) : null}
                <button type="button" onClick={fillMissingCompanions}>
                  Add {missingCompanionCount} missing
                </button>
              </div>
            ) : null}

            <div className={`v2-exam-editor-body${activeMedia ? ' is-asset-preview' : ''}`}>
            <LatexEditor
              ref={editorRef}
              value={activeFile === examFileName ? source : deliverableFiles[activeFile] || ''}
              onChange={(nextVal) => {
                if (activeFile === examFileName) {
                  setSource(nextVal);
                } else {
                  setDeliverableFiles((prev) => ({ ...prev, [activeFile]: nextVal }));
                }
              }}
              label="Exam LaTeX"
              diagnostics={diagnostics}
              problemCompletions={problemCompletions}
              problemVersions={problemTokenVersions}
              onProblemTokenEdit={openProblemPicker}
              onProblemTokenDelete={deleteProblemToken}
              minHeight={0}
            />
            {activeMedia ? (
              <div className="v2-exam-asset-preview">
                <div className="v2-exam-asset-preview__head">
                  <div>
                    <strong>{activeMedia.name}</strong>
                    <span>
                      {activeMedia.type === 'application/pdf' ? 'PDF' : 'Image'} ·{' '}
                      {Math.max(1, Math.round((Number(activeMedia.size) || 0) / 1024))} KB
                    </span>
                  </div>
                  <div className="v2-exam-asset-preview__actions">
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => insertMediaReference(activeMedia)}
                    >
                      Insert into document
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => removeMedia(activeMedia.name)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
                {activeMedia.type === 'application/pdf' ? (
                  <div className="v2-exam-asset-preview__pdf">
                    <FileText size={42} strokeWidth={1.2} />
                    <span>PDF asset</span>
                  </div>
                ) : (
                  <img src={activeMedia.dataUrl} alt={activeMedia.name} />
                )}
                <p>
                  Insert adds <code>\includegraphics[width=0.5\textwidth]&#123;{activeMedia.name.replace(/\.(png|jpe?g|pdf)$/i, '')}&#125;</code>{' '}
                  to the active LaTeX file. The file tree upload is included when you compile or export the source.
                </p>
              </div>
            ) : null}
            </div>
            {driftCount ? (
              <div className="v2-exam-drift" role="status">
                <span>
                  {driftCount === 1
                    ? '1 problem has changed since it was pinned.'
                    : `${driftCount} problems have changed since they were pinned.`}{' '}
                  This paper prints the pinned versions.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    repinSlots(driftedSlots.map((slot) => slot.assignmentId), 'all')
                  }
                  disabled={Boolean(repinning)}
                >
                  {repinning === 'all' ? 'Updating…' : 'Update to latest'}
                </button>
              </div>
            ) : null}
            {repinError ? (
              <div className="v2-exam-compile-error" role="alert">
                {repinError}
              </div>
            ) : null}

            {saveState === 'conflict' || saveState === 'error' ? (
              <div className="v2-exam-save-warning" role="alert">
                <span>
                  {saveError || (saveState === 'conflict' ? 'This exam changed elsewhere.' : 'Your latest edits are not saved.')}
                </span>
                <span className="grow" />
                {saveState === 'conflict' ? (
                  <>
                    <button type="button" onClick={reloadAfterConflict}>Reload latest</button>
                    <button type="button" onClick={overwriteAfterConflict}>Keep mine</button>
                  </>
                ) : (
                  <button type="button" onClick={() => void saveDeliverables()}>Retry</button>
                )}
              </div>
            ) : null}

            {compileError && !pdfPaneError ? (
              <div className="v2-exam-compile-error" role="alert">
                <span>
                  {compileLine(compileError) ? `Line ${compileLine(compileError)}: ` : ''}
                  {compileError.split('\n')[0].replace(/^Line\s+\d+:\s*/i, '')}
                </span>
                <span className="grow" />
                {compileLine(compileError) ? (
                  <button type="button" onClick={goToCompileLine}>
                    Go to line
                  </button>
                ) : null}
              </div>
            ) : null}
            </div>
          </section>

          <div
            className="v2-exam-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize source and preview"
            aria-valuemin={EXAM_SPLIT_MIN}
            aria-valuemax={EXAM_SPLIT_MAX}
            aria-valuenow={Math.round(sourceWidth)}
            tabIndex={0}
            onPointerDown={beginSplitDrag}
            onKeyDown={onSplitKeyDown}
            onDoubleClick={() => rememberSplit(EXAM_SPLIT_DEFAULT)}
          />

          <section
            className={`v2-exam-preview${problemPick ? ' v2-exam-preview--pick' : ''}${invertPdfDark ? ' v2-exam-preview--night' : ''}${compileStatus === 'running' ? ' v2-exam-preview--compiling' : ''}`}
            aria-label={problemPick ? 'Choose a problem' : 'PDF preview'}
            aria-busy={compileStatus === 'running'}
          >
            {problemPick ? (
              <ProblemPickPanel
                targetId={problemPick.id}
                query={pickQuery}
                onQueryChange={setPickQuery}
                problems={pickerProblems}
                loading={bankLoading}
                bankError={bankError}
                error={pickError}
                selectedCode={pickPreview?.code}
                onSelect={choosePickerProblem}
                onClose={closeProblemPicker}
                filters={pickFilters}
                onFiltersChange={setPickFilters}
                tagOptions={pickerTags}
              />
            ) : null}
            {problemPick && pickOpen && pickPreview ? (
              <ProblemPeek
                problem={pickPreview}
                onClose={() => setPickOpen(false)}
                action={{
                  label: 'Add to Exam',
                  disabled: pickStatus !== 'ready',
                  onClick: () =>
                    isDemo || !exam?.id
                      ? insertProblemToken(pickPreview)
                      : openRevisionPicker(pickPreview),
                }}
              />
            ) : null}
            <div className="v2-exam-preview__body">
              <div
                className={`v2-exam-preview__compiling${compileStatus === 'running' ? ' is-visible' : ''}`}
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <RotateCw size={15} strokeWidth={1.8} className="v2-spin" />
                <span>Compiling PDF…</span>
              </div>
              {!pdfPaneError && diagnostics.length ? (
                <details className="v2-exam-compile-warn">
                  <summary>
                    <span className="v2-exam-compile-warn__glyph" aria-hidden="true" />
                    {diagnostics.length === 1
                      ? '1 warning in the source'
                      : `${diagnostics.length} warnings in the source`}
                  </summary>
                  <ul className="v2-exam-compile-pane__list">
                    {diagnostics.map((diag, index) => (
                      <li key={`warn-${diag.line}-${index}`}>
                        <button type="button" onClick={() => goToCompileLine(diag.line)}>
                          <span className="v2-exam-compile-pane__line">Line {diag.line}</span>
                          <span className="v2-exam-compile-pane__msg">{diag.message}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <div className={`v2-exam-preview__scroll${pdfBlobUrl && !pdfPaneError ? ' is-pdf' : ''}`}>
                {pdfPaneError ? (
                  <div className="v2-exam-compile-pane" role="alert">
                    <b className="v2-exam-compile-pane__title">No PDF</b>
                    <p className="v2-exam-compile-pane__lead">
                      This compile didn’t produce a PDF. Fix the LaTeX below and compile again.
                    </p>
                    {diagnostics.length ? (
                      <ul className="v2-exam-compile-pane__list">
                        {diagnostics.map((diag, index) => (
                          <li key={`${diag.line}-${index}`}>
                            <button type="button" onClick={() => goToCompileLine(diag.line)}>
                              <span
                                className={`v2-exam-compile-pane__mark is-${
                                  diag.severity === 'warning' ? 'warning' : 'error'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="v2-exam-compile-pane__line">Line {diag.line}</span>
                              <span className="v2-exam-compile-pane__msg">{diag.message}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <details className="v2-exam-compile-pane__logs">
                      <summary>Raw logs</summary>
                      <pre>{compileError}</pre>
                    </details>
                    <button type="button" className="btn secondary" onClick={compile} disabled={compileStatus === 'running'}>
                      {compileStatus === 'running' ? 'Compiling…' : 'Recompile'}
                    </button>
                  </div>
                ) : pdfBlobUrl ? (
                  typeof navigator !== 'undefined' && (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || ('ontouchstart' in window) || (typeof window !== 'undefined' && window.innerWidth <= 840)) ? (
                    <div className="v2-exam-pdf-mobile-card">
                      <div className="v2-exam-pdf-mobile-card__icon">
                        <FileText size={32} strokeWidth={1.5} />
                      </div>
                      <h3 className="v2-exam-pdf-mobile-card__title">Exam PDF compiled</h3>
                      <p className="v2-exam-pdf-mobile-card__subtitle">
                        Ready for review and printing. Tap below to view full-screen in your phone’s PDF viewer.
                      </p>
                      <div className="v2-exam-pdf-mobile-card__actions">
                        <a
                          href={
                            pdfRemoteUrl
                              ? pdfNamedUrl(pdfRemoteUrl, pdfDocumentName)
                              : pdfFrameUrl || pdfBlobUrl
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn primary"
                        >
                          <ExternalLink size={15} strokeWidth={1.7} />
                          Open PDF Full Screen
                        </a>
                        <a
                          href={pdfFrameUrl || pdfBlobUrl}
                          download={`${pdfDocumentName || name || 'exam'}.pdf`}
                          className="btn secondary"
                          onClick={(event) => {
                            if (!pdfRemoteUrl) return;
                            event.preventDefault();
                            downloadNamedPdf(pdfRemoteUrl, pdfDocumentName || name || 'exam');
                          }}
                        >
                          <Download size={15} strokeWidth={1.7} />
                          Download PDF
                        </a>
                      </div>
                    </div>
                  ) : (
                    <PdfPreview
                      src={pdfBlobUrl}
                      title={pdfDocumentName || 'Compiled exam PDF'}
                      dark={invertPdfDark}
                      onToggleDark={togglePdfDark}
                      downloadHref={
                        pdfRemoteUrl ? pdfNamedUrl(pdfRemoteUrl, pdfDocumentName, true) : pdfBlobUrl
                      }
                      onDownload={() =>
                        downloadNamedPdf(pdfRemoteUrl, pdfDocumentName || name || 'exam')
                      }
                      onDownloadOptions={openPageDownload}
                      onSwitchToEditor={
                        layoutMode === 'pdf' ? () => setLayoutMode('editor') : undefined
                      }
                    />
                  )
                ) : (
                  <div className="v2-exam-preview__empty">
                    <FileText size={20} strokeWidth={1.5} />
                    <p>{pdfError || 'No PDF yet. Recompile to build this exam.'}</p>
                    <button type="button" className="btn secondary" onClick={compile} disabled={compileStatus === 'running'}>
                      {compileStatus === 'running' ? 'Compiling…' : 'Recompile'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
          </>
        )}
      </div>
      </div>

      {downloadOpen ? (
        <div
          className="v2-exam-modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!downloadBusy) setDownloadOpen(false);
          }}
        >
          <div
            className="v2-exam-modal v2-exam-download-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="exam-download-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="v2-exam-modal__head">
              <h2 id="exam-download-title">Download PDF</h2>
              <button
                type="button"
                className="ib"
                aria-label="Close"
                onClick={() => setDownloadOpen(false)}
                disabled={downloadBusy}
              >
                <X size={15} strokeWidth={1.6} />
              </button>
            </div>
            <div className="v2-exam-modal__body">
              {downloadPreparing ? (
                <p className="v2-exam-download-dialog__status" role="status">
                  <span className="v2-spinner" aria-hidden="true" /> Preparing the compiled PDF…
                </p>
              ) : downloadPageCount ? (
                <>
                  <p className="v2-exam-download-dialog__lead">
                    This exam has {downloadPageCount}{' '}
                    {downloadPageCount === 1 ? 'page' : 'pages'}. Choose a page or a range to
                    download just that part of the paper.
                  </p>
                  <label>
                    Pages
                    <input
                      value={downloadPages}
                      onChange={(event) => setDownloadPages(event.target.value)}
                      placeholder={`1-${downloadPageCount}`}
                      aria-label="Pages to download"
                      autoFocus
                    />
                  </label>
                  <p className="v2-exam-download-dialog__hint">
                    Use 1-2, 4 or 4-2. A comma keeps the order you type, so 2, 1
                    downloads page 2 first.
                  </p>
                </>
              ) : null}
              {downloadError ? (
                <p className="v2-form-error" role="alert">
                  {downloadError}
                </p>
              ) : null}
            </div>
            <div className="v2-exam-modal__foot">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setDownloadOpen(false)}
                disabled={downloadBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={downloadSelectedPages}
                disabled={downloadPreparing || downloadBusy || !downloadPageCount}
              >
                {downloadBusy ? 'Preparing…' : 'Download pages'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {revisionTarget ? (
        <RevisionPickerModal
          key={revisionTarget.id}
          target={revisionTarget}
          busy={Boolean(pinBusy)}
          error={pinError}
          onClose={() => {
            setRevisionTarget(null);
            resetPinUi();
          }}
          onPin={(revisionId) => addProblemToExam(revisionId)}
          override={overrideTarget?.kind === 'add' ? overrideTarget : null}
          overrideReason={overrideReason}
          onOverrideReason={setOverrideReason}
          overrideConfirmed={overrideConfirmed}
          onOverrideConfirmed={setOverrideConfirmed}
          onApplyOverride={applyOverride}
          onCancelOverride={resetPinUi}
        />
      ) : null}

      {manifestOpen ? (
        <PinManifestModal
          manifest={manifest}
          loading={manifestLoading}
          error={manifestError}
          actionError={pinError}
          busy={pinBusy}
          onClose={() => setManifestOpen(false)}
          onPin={(slot, revisionId) => pinSlotRevision(slot, revisionId)}
          override={overrideTarget?.kind === 'slot' ? overrideTarget : null}
          overrideReason={overrideReason}
          onOverrideReason={setOverrideReason}
          overrideConfirmed={overrideConfirmed}
          onOverrideConfirmed={setOverrideConfirmed}
          onApplyOverride={applyOverride}
          onCancelOverride={resetPinUi}
        />
      ) : null}

      {historyOpen ? (
        <div className="v2-exam-history-workspace" role="region" aria-label="Version history workspace">
          {/* Fullscreen Header */}
          <header className="v2-exam-history-ws-header">
            <button
              type="button"
              className="v2-exam-history-ws-back"
              onClick={() => setHistoryOpen(false)}
              aria-label="Back to editor"
            >
              <ArrowLeft size={16} strokeWidth={2} />
              <span>Back to editor</span>
            </button>

            <div className="v2-exam-history-ws-title">
              {selectedRevision ? (
                <>
                  <strong>Viewing v{selectedRevision.version}</strong>
                  <span className="v2-exam-history-ws-date">
                    {formatRevisionDate(selectedRevision.createdAt)}
                  </span>
                  <span className="v2-exam-history-ws-author">
                    by {[selectedRevision.user?.firstName, selectedRevision.user?.lastName].filter(Boolean).join(' ') || selectedRevision.user?.initials || 'Author'}
                  </span>
                </>
              ) : (
                <span>Select a version to compare</span>
              )}
            </div>

            <div className="v2-exam-history-ws-actions">
              <button
                type="button"
                className={`btn secondary v2-exam-history-ws-basebtn${historyBaseline === 'current' ? ' is-active' : ''}`}
                aria-pressed={historyBaseline === 'current'}
                onClick={() => setHistoryBaseline('current')}
              >
                Compare with Current Draft
              </button>
              <button
                type="button"
                className={`btn secondary v2-exam-history-ws-basebtn${historyBaseline === 'previous' ? ' is-active' : ''}`}
                aria-pressed={historyBaseline === 'previous'}
                onClick={() => setHistoryBaseline('previous')}
              >
                Compare with Previous
              </button>

              <button
                type="button"
                className="btn blue v2-exam-history-ws-restore"
                disabled={!selectedRevision || restoringVersion !== null}
                aria-busy={restoringVersion !== null}
                onClick={() => restoreRevision(selectedRevision)}
              >
                {restoringVersion ? 'Restoring…' : 'Restore this version'}
              </button>
            </div>
          </header>

          {/* Fullscreen Body */}
          <div className="v2-exam-history-ws-body">
            <aside className="v2-exam-history-ws-sidebar">
              <div className="v2-exam-history-ws-search">
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search versions…"
                  aria-label="Search versions"
                />
              </div>
              <ol className="v2-exam-history-ws-list">
                {historyState === 'loading' ? (
                  <li className="v2-exam-history__note">Loading history…</li>
                ) : null}
                {historyState === 'error' ? (
                  <li className="v2-exam-history__note" role="alert">{historyError || 'History could not load.'}</li>
                ) : null}
                {historyState === 'ready' && !historyRows.length ? (
                  <li className="v2-exam-history__note">No versions yet. Every save records one here.</li>
                ) : null}
                {groupRevisionsByDay(filteredHistoryRows).map((group) => (
                  <li key={group.label} className="v2-exam-history__day-group">
                    <div className="v2-exam-history__day">{group.label}</div>
                    <ol className="v2-exam-history__sessions">
                      {groupRevisionSessions(group.rows).map((session) => {
                        const newest = session.rows[0];
                        const author =
                          [newest.user?.firstName, newest.user?.lastName]
                            .filter(Boolean)
                            .join(' ') || newest.user?.initials || 'Author';
                        return (
                          <li key={session.key} className="v2-exam-history__session">
                            <div
                              className="v2-exam-history__sessionhead"
                              title={`Saves by ${author} within ${REVISION_SESSION_GAP_MS / 60000} minutes are grouped as one edit session.`}
                            >
                              <span>{author}</span>
                              <span>
                                {session.rows.length} save{session.rows.length === 1 ? '' : 's'} ·{' '}
                                {formatRevisionDate(newest.createdAt)}
                              </span>
                            </div>
                            <div className="v2-exam-history__sessionrows">
                              {session.rows.map((row) => (
                                <button
                                  key={row.id || row.version}
                                  type="button"
                                  className={`v2-exam-history-ws-item${historyVersion === row.version ? ' is-active' : ''}`}
                                  onClick={() => setHistoryVersion(row.version)}
                                >
                                  <div className="v2-exam-history-ws-itemtop">
                                    <span className="v2-exam-history-ws-vtag">v{row.version}</span>
                                    <time>{formatRevisionDate(row.createdAt)}</time>
                                  </div>
                                  <div className="v2-exam-history-ws-summary">
                                    {revisionSummary(row.changes)}
                                  </div>
                                </button>
                              ))}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </li>
                ))}
              </ol>
            </aside>

            <main className="v2-exam-history-ws-diffpane">
              {!selectedRevision ? (
                <div className="v2-exam-history-ws-empty">
                  <History size={32} />
                  <p>Select a version from the sidebar to inspect differences.</p>
                </div>
              ) : (
                <div className="v2-exam-history-ws-diffview">
                  <div className="v2-exam-history-ws-diffstats">
                    <span className="v2-diff-badge v2-diff-badge--add">+{selectedSourceDiff?.stats?.added || 0} added</span>
                    <span className="v2-diff-badge v2-diff-badge--del">-{selectedSourceDiff?.stats?.removed || 0} removed</span>
                    <span className="v2-diff-baseline-desc">
                      Comparing {selectedSourceDiff?.baselineLabel || 'previous'} → v{selectedRevision.version}
                    </span>
                    <div className="v2-exam-history-ws-changejump" aria-label="Changed lines">
                      <button
                        type="button"
                        className="v2-exam-history-ws-changebtn"
                        aria-label="Previous change"
                        disabled={!historyChangeRows.length}
                        onClick={() => jumpHistoryChange(-1)}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <span>
                        {historyChangeRows.length
                          ? historyChangeCursor >= 0
                            ? `${historyChangeCursor + 1} of ${historyChangeRows.length}`
                            : `${historyChangeRows.length} change${historyChangeRows.length === 1 ? '' : 's'}`
                          : 'No changes'}
                      </span>
                      <button
                        type="button"
                        className="v2-exam-history-ws-changebtn"
                        aria-label="Next change"
                        disabled={!historyChangeRows.length}
                        onClick={() => jumpHistoryChange(1)}
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>
                  </div>
                  {selectedFieldChanges.length ? (
                    <dl className="v2-exam-history-ws-fieldchanges">
                      {selectedFieldChanges.map(([field, delta]) => (
                        <div key={field}>
                          <dt>{fieldLabel(field)}</dt>
                          <dd>
                            <del>{describeChangeValue(delta?.old)}</del>
                            <ins>{describeChangeValue(delta?.new)}</ins>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  <div className="v2-exam-history-ws-diffcode">
                    {selectedSourceDiff?.rows?.length ? (
                      selectedSourceDiff.rows.map((line, idx) => (
                        <div
                          key={idx}
                          className={`v2-diff-line v2-diff-line--${line.type}${historyChangeRows[historyChangeCursor]?.index === idx ? ' is-current-change' : ''}`}
                          ref={
                            line.type === 'add' || line.type === 'del'
                              ? (node) => {
                                  if (node) historyChangeRefs.current.set(idx, node);
                                  else historyChangeRefs.current.delete(idx);
                                }
                              : undefined
                          }
                        >
                          <span className="v2-diff-num">{line.oldLine || ''}</span>
                          <span className="v2-diff-num">{line.newLine || ''}</span>
                          <span className="v2-diff-prefix">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
                          <span className="v2-diff-text">{line.text || ' '}</span>
                        </div>
                      ))
                    ) : (
                      <dl className="v2-exam-history__fields" style={{ padding: '16px' }}>
                        {Object.entries(selectedRevision.changes || {}).map(([field, delta]) => (
                          <div key={field}>
                            <dt>{fieldLabel(field)}</dt>
                            <dd>
                              <del>{describeChangeValue(delta?.old)}</del>
                              <ins>{describeChangeValue(delta?.new)}</ins>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                  {historyError ? (
                    <p className="v2-exam-history__note" role="alert">{historyError}</p>
                  ) : null}
                </div>
              )}
            </main>

            <aside className="v2-exam-history-ws-preview" aria-label="Version PDF preview">
              <div className="v2-exam-history-ws-previewhead">
                <span>PDF preview</span>
                <span>{selectedRevision ? `v${selectedRevision.version}` : '—'}</span>
              </div>
              <div className="v2-exam-history-ws-previewbody" aria-live="polite">
                {selectedRevision &&
                (historyPdfState === 'loading' ||
                  (historyPdfVersion !== selectedRevision.version && historyPdfState !== 'error')) ? (
                  <div className="v2-exam-history-ws-previewempty">
                    <span className="v2-spin" aria-hidden="true" />
                    <p>Rendering v{selectedRevision?.version}…</p>
                  </div>
                ) : null}
                {historyPdfState === 'error' && historyPdfVersion === selectedRevision?.version ? (
                  <div className="v2-exam-history-ws-previewempty">
                    <FileText size={28} />
                    <p role="alert">{historyPdfError || 'This version could not be rendered.'}</p>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => compileHistoryPreview(selectedRevision)}
                    >
                      Retry preview
                    </button>
                  </div>
                ) : null}
                {historyPdfState === 'ready' &&
                historyPdfUrl &&
                historyPdfVersion === selectedRevision?.version ? (
                  <>
                    {historyPdfFallback ? (
                      <div className="v2-exam-history-ws-previewfallback" role="status">
                        This version could not be rendered. Showing the current draft PDF.
                      </div>
                    ) : null}
                    <PdfPreview
                      src={historyPdfUrl}
                      title={`${name || 'Exam'} v${selectedRevision?.version || ''}`}
                      dark={invertPdfDark}
                      onToggleDark={togglePdfDark}
                      downloadHref={
                        historyPdfRemoteUrl
                          ? pdfNamedUrl(
                              historyPdfRemoteUrl,
                              `${name || 'Exam'} v${selectedRevision?.version || ''}`,
                              true
                            )
                          : historyPdfUrl
                      }
                      onDownload={() =>
                        downloadNamedPdf(
                          historyPdfRemoteUrl,
                          `${name || 'Exam'} v${selectedRevision?.version || ''}`
                        )
                      }
                    />
                  </>
                ) : null}
                {historyPdfState === 'idle' ? (
                  <div className="v2-exam-history-ws-previewempty">
                    <FileText size={28} />
                    <p>Select a version to render its paper.</p>
                  </div>
                ) : null}
              </div>
            </aside>
          </div>
        </div>
      ) : null}

      {/* Overleaf Settings Modal */}
      {settingsModalOpen ? (
        <div className="v2-exam-settings-overlay" onClick={() => setSettingsModalOpen(false)}>
          <div className="v2-exam-settings-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
            <div className="v2-exam-settings-header">
              <h2 className="v2-exam-settings-title">{name || 'Settings'}</h2>
              <button
                type="button"
                className="v2-exam-settings-close"
                onClick={() => setSettingsModalOpen(false)}
                aria-label="Close settings"
              >
                <X size={16} />
              </button>
            </div>
            <div className="v2-exam-settings-body">
              {/* Left Nav */}
              <nav className="v2-exam-settings-sidebar">
                <button
                  type="button"
                  className={`v2-exam-settings-tab${settingsTab === 'editor' ? ' is-active' : ''}`}
                  onClick={() => setSettingsTab('editor')}
                >
                  <span style={{ fontFamily: 'monospace' }}>&lt;&gt;</span>
                  <span>Editor</span>
                </button>
                <button
                  type="button"
                  className={`v2-exam-settings-tab${settingsTab === 'spelling' ? ' is-active' : ''}`}
                  onClick={() => setSettingsTab('spelling')}
                >
                  <span>A</span>
                  <span>Spelling and language</span>
                </button>
                <button
                  type="button"
                  className={`v2-exam-settings-tab${settingsTab === 'compiler' ? ' is-active' : ''}`}
                  onClick={() => setSettingsTab('compiler')}
                >
                  <span style={{ fontSize: '11px', fontWeight: 'bold' }}>PDF</span>
                  <span>Compiler</span>
                </button>
                <button
                  type="button"
                  className={`v2-exam-settings-tab${settingsTab === 'appearance' ? ' is-active' : ''}`}
                  onClick={() => setSettingsTab('appearance')}
                >
                  <span>✎</span>
                  <span>Appearance</span>
                </button>
                <button
                  type="button"
                  className={`v2-exam-settings-tab${settingsTab === 'notifications' ? ' is-active' : ''}`}
                  onClick={() => setSettingsTab('notifications')}
                >
                  <Bell size={13} />
                  <span>Project notifications</span>
                </button>
              </nav>

              {/* Right Content Panel */}
              <div className="v2-exam-settings-content">
                {settingsTab === 'appearance' ? (
                  <div className="v2-exam-settings-pane">
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Overall theme</strong>
                        <span>The PROSE color scheme</span>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="system">
                        <option value="system">System</option>
                        <option value="dark">Dark</option>
                        <option value="light">Light</option>
                      </select>
                    </div>

                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Dark mode PDF preview</strong>
                        <span>Invert PDF preview colors when in dark mode</span>
                      </div>
                      <label className="v2-exam-settings-switch">
                        <input
                          type="checkbox"
                          checked={invertPdfDark}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setInvertPdfDark(next);
                            try { localStorage.setItem('prose.exam.night-pdf', String(next)); } catch {}
                          }}
                        />
                        <span className="v2-exam-settings-slider" />
                      </label>
                    </div>

                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Editor font size</strong>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="13px">
                        <option value="12px">12px</option>
                        <option value="13px">13px</option>
                        <option value="14px">14px</option>
                        <option value="16px">16px</option>
                      </select>
                    </div>

                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Editor font family</strong>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="source">
                        <option value="source">Source Code Pro / JetBrains</option>
                        <option value="fira">Fira Code</option>
                        <option value="monaco">Monaco / Menlo</option>
                        <option value="system">System Monospace</option>
                      </select>
                    </div>

                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Editor line height</strong>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="normal">
                        <option value="compact">Compact</option>
                        <option value="normal">Normal</option>
                        <option value="relaxed">Relaxed</option>
                      </select>
                    </div>
                  </div>
                ) : null}

                {settingsTab === 'notifications' ? (
                  <div className="v2-exam-settings-pane">
                    <label className="v2-exam-settings-radio">
                      <input type="radio" name="proj_notif" defaultChecked />
                      <div>
                        <strong>All project activity</strong>
                        <p>You’ll be notified about all comments and track changes.</p>
                      </div>
                    </label>
                    <label className="v2-exam-settings-radio">
                      <input type="radio" name="proj_notif" />
                      <div>
                        <strong>Mentions and replies only</strong>
                        <p>You’ll be notified about @mentions, replies and activity on your track changes.</p>
                      </div>
                    </label>
                    <label className="v2-exam-settings-radio">
                      <input type="radio" name="proj_notif" />
                      <div>
                        <strong>Off</strong>
                        <p>You won’t be notified about this project.</p>
                      </div>
                    </label>
                  </div>
                ) : null}

                {settingsTab === 'spelling' ? (
                  <div className="v2-exam-settings-pane">
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Spellcheck language</strong>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="en-US">
                        <option value="en-US">English (American)</option>
                        <option value="en-GB">English (British)</option>
                        <option value="fr">French</option>
                        <option value="es">Spanish</option>
                      </select>
                    </div>
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>AI language suggestions</strong>
                      </div>
                      <label className="v2-exam-settings-switch">
                        <input type="checkbox" defaultChecked />
                        <span className="v2-exam-settings-slider" />
                      </label>
                    </div>
                  </div>
                ) : null}

                {settingsTab === 'compiler' ? (
                  <div className="v2-exam-settings-pane">
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>TeX Engine</strong>
                        <span>Fast sandboxed container engine</span>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="tectonic">
                        <option value="tectonic">Tectonic (XeTeX compatible)</option>
                        <option value="pdflatex">pdfLaTeX (Legacy)</option>
                      </select>
                    </div>
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Draft mode</strong>
                        <span>Allow missing problem placeholders during authoring</span>
                      </div>
                      <label className="v2-exam-settings-switch">
                        <input
                          type="checkbox"
                          checked={draftImages}
                          onChange={(e) => setDraftImages(e.target.checked)}
                        />
                        <span className="v2-exam-settings-slider" />
                      </label>
                    </div>
                  </div>
                ) : null}

                {settingsTab === 'editor' ? (
                  <div className="v2-exam-settings-pane">
                    <div className="v2-exam-settings-row">
                      <div className="v2-exam-settings-label">
                        <strong>Keybindings</strong>
                      </div>
                      <select className="v2-exam-settings-select" defaultValue="standard">
                        <option value="standard">Standard</option>
                        <option value="vim">Vim</option>
                        <option value="emacs">Emacs</option>
                      </select>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {fileDialog ? (
        <FileTabDialog
          state={fileDialog}
          onClose={() => setFileDialog(null)}
          onSubmit={applyFileDialog}
        />
      ) : null}

      {settingsOpen ? (
        <DocumentSettingsModal
          exam={exam}
          name={name}
          autoCompanions={autoCompanions}
          companionSummary={companionSummary}
          onFillCompanions={fillMissingCompanions}
          onClose={() => setSettingsOpen(false)}
          onSave={saveSettings}
          onUploadFrontPage={exam?.id && !isDemo ? uploadFrontPage : undefined}
          onRemoveFrontPage={exam?.id && !isDemo ? removeFrontPage : undefined}
        />
      ) : null}

      {scoutEnabled && scoutOpen ? (
        <ScoutPanel
          mode={isReview ? 'draft' : 'new'}
          name={name}
          busy={busy}
          error={createError}
          onClose={() => setScoutOpen(false)}
          onChoose={chooseDraft}
          onCreate={createExam}
          onChange={() => navigate(`/exams/new?name=${encodeURIComponent(name)}`)}
        />
      ) : null}
    </>
  );
}
