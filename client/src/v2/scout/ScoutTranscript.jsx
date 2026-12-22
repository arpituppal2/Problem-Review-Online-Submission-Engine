import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronRight, Copy, FileCode2, FileText, Flag, Pencil, RotateCw, Trash2 } from 'lucide-react';
import { Message, MessageAction, MessageActions, MessageContent } from '@/components/ai-elements/message';
import { MessageScroller } from '@/components/ai-elements/scroller';
import Orb from './ThinkingOrb.jsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/shadcn/collapsible';
import { Trace } from '@/components/ui/shadcn/trace';
import { Button } from '@/components/ui/shadcn/button';
import { Textarea } from '@/components/ui/shadcn/textarea';
import { formatDiscussionMarkdown } from '../../lib/discussionMarkdown.js';
import { useCopyFeedback } from '../../lib/useCopyFeedback.js';
import ActionBar from './ActionBar.jsx';
import SourcesFold from './SourcesFold.jsx';
import ScoutTask from './ScoutTaskRow.jsx';
import { buildTaskModel, messageText } from './scoutToolTrace.js';
import { extractLatex } from './scoutClipboard.js';
import { fetchTikzPreview, tikzFailureCopy } from '../../components/KatexRenderer.jsx';
import { splitScoutReply } from './scoutReplyParts.js';
import { ProseHtml } from './ScoutCitations.jsx';
import ScoutCharCount from './ScoutCharCount.jsx';
import { SCOUT_MESSAGE_LIMIT_ERROR, scoutMessageLimitState } from './scoutMessageLimit.js';
import { cleanLegacyScoutTrace, repairLegacyScoutReply } from './legacyScoutReply.js';
import { originContextLabel, originContextPath, originContextPeekToken, originContextState } from './suggestionsFor.js';
import api from '../../utils/api.js';
import { computeWordDiff } from './scoutWordDiff.js';

// Saved chats created before display codes were stored only carry the internal
// id. Resolve it once per token and cache the human-readable display code.
const originDisplayIdCache = new Map();
const originDisplayIdRequests = new Map();
const resolveOriginDisplayId = (token) => {
  if (originDisplayIdCache.has(token)) return Promise.resolve(originDisplayIdCache.get(token));
  if (originDisplayIdRequests.has(token)) return originDisplayIdRequests.get(token);
  const request = api.get(`/problems/${encodeURIComponent(token)}`)
    .then((res) => {
      const displayId = String(res?.data?.displayId || '').trim();
      if (displayId) originDisplayIdCache.set(token, displayId);
      return displayId;
    })
    .catch(() => '')
    .finally(() => originDisplayIdRequests.delete(token));
  originDisplayIdRequests.set(token, request);
  return request;
};

const labelForProblemPath = (path, sourceByPath) => {
  const normalized = String(path || '').replace(/\/+$/, '');
  const source = sourceByPath.get(normalized);
  const code = String(
    source?.label || source?.code || source?.displayId ||
    normalized.match(/^\/problem\/([^/]+)/i)?.[1] || ''
  ).replace(/\s+/g, ' ').trim().slice(0, 40);
  return /\/fix$/i.test(normalized) ? `Fix ${code}` : code;
};

/** Turn a bare internal problem path into a normal Markdown link before rendering. */
export const linkifyProblemPaths = (text, sources = null) => {
  const sourceByPath = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    const path = String(source?.path || source?.url || '').trim().replace(/\/+$/, '');
    if (path) sourceByPath.set(path, source);
  }
  const rewrite = (chunk) => {
    let next = String(chunk || '');
    next = next.replace(
      /\bFix\s+([A-Za-z]{1,4}-\d+)\s+here:\s*(\/problem\/[A-Za-z0-9_-]+\/fix)(?=[\s.,;:!?)]|$)/gi,
      (match, code, path) => `[Fix ${code}](${path})`
    );
    next = next.replace(
      /\bhere:\s*(\/problem\/[A-Za-z0-9_-]+\/fix)(?=[\s.,;:!?)]|$)/gi,
      (match, path) => `[${labelForProblemPath(path, sourceByPath)}](${path})`
    );
    next = next.replace(
      /(^|[\s(])(\/problem\/[A-Za-z0-9_-]+(?:\/fix)?)(?=[\s.,;:!?)]|$)/g,
      (match, lead, path, offset, whole) => {
        const before = whole[offset - 1] || '';
        if ((lead === '(' && before === ']') || before === '=' || before === '"' || before === "'") return match;
        return `${lead}[${labelForProblemPath(path, sourceByPath)}](${path})`;
      }
    );
    return next;
  };
  return String(text || '')
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((chunk, index) => (index % 2 ? chunk : rewrite(chunk)))
    .join('');
};

const RichText = memo(function RichText({ text, sources = null, className = '' }) {
  const parts = useMemo(() => splitScoutReply(text), [text]);
  const renderText = (value) => formatDiscussionMarkdown(
    linkifyProblemPaths(
      String(value || '').replace(/\\{1,2}\[\s*\d+(?:\.\d+)?\s*(?:mm|cm|pt|em|ex|in)\s*\]/g, ''),
      sources
    ),
    { includeCodeLanguage: true }
  );
  if (!parts.some((part) => part.type === 'tikz')) {
    return <ProseHtml html={renderText(text)} sources={sources} className={className} />;
  }
  return (
    <div className={`scout-prose msg${className ? ` ${className}` : ''}`}>
      {parts.map((part, index) => part.type === 'tikz'
        ? <TikzFigure key={`tikz-${index}`} code={part.value} source={part.source} label="Diagram from Scout's reply" />
        : <ProseHtml key={`text-${index}`} html={renderText(part.value)} sources={sources} bare />)}
    </div>
  );
});

const TIKZ_WAIT_TIMEOUT_MS = 25_000;

function TikzFigure({ code, label, source = '' }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ loading: true, image: '', error: '', failure: null });
  useEffect(() => {
    let cancelled = false;
    let settled = false;
    if (!code || typeof code !== 'string') {
      setState({ loading: false, image: '', error: '', failure: null });
      return undefined;
    }
    setState({ loading: true, image: '', error: '', failure: null });
    // The transport has its own long timeout for the editor preview; a reply
    // must never sit on "Rendering diagram…" forever when a request stalls.
    // Abort the request on timeout so queued previews do not keep a dead slot.
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      controller?.abort();
      if (cancelled || settled) return;
      settled = true;
      setState({
        loading: false,
        image: '',
        error: 'Diagram preview timed out. The server did not answer in time.',
        failure: { kind: 'timeout' },
      });
    }, TIKZ_WAIT_TIMEOUT_MS);
    Promise.resolve(fetchTikzPreview(code, {
      force: attempt > 0,
      ...(controller ? { signal: controller.signal } : {}),
    }))
      .then((result) => {
        if (cancelled || settled) return;
        settled = true;
        clearTimeout(timer);
        if (result?.ok && result.image) {
          setState({ loading: false, image: result.image, error: '', failure: null });
        } else {
          setState({
            loading: false,
            image: '',
            error: result?.error || 'This diagram could not be rendered.',
            failure: result || { kind: 'unknown' },
          });
        }
      })
      .catch((error) => {
        if (cancelled || settled) return;
        settled = true;
        clearTimeout(timer);
        setState({
          loading: false,
          image: '',
          error: error?.message || 'This diagram could not be rendered.',
          failure: { kind: 'unknown' },
        });
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [code, attempt]);
  if (state.loading) {
    return <div className="scout-tikz-preview is-loading" role="status"><Orb state="working" size={14} label="Rendering diagram" /><span>Rendering diagram…</span></div>;
  }
  if (state.image) {
    return <figure className="scout-tikz-preview"><img src={state.image} alt={label || 'TikZ diagram preview'} className="scout-tikz-image" /></figure>;
  }
  const copy = tikzFailureCopy(state.failure || {});
  return (
    <div className="scout-tikz-preview is-error" role="note">
      <div className="scout-tikz-error__title"><AlertCircle size={14} aria-hidden /><span>{copy.title}</span></div>
      <p className="scout-tikz-error__detail">{state.error || copy.explanation}</p>
      <details className="scout-tikz-source">
        <summary>View TikZ source</summary>
        <pre className="v2-disc-pre"><code>{source || code}</code></pre>
      </details>
      <Button type="button" variant="ghost" size="sm" className="scout-tikz-retry" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
    </div>
  );
}

const EDIT_TEX_FIELDS = new Set(['statement', 'solution', 'answer', 'elo']);

function FieldDiff({ field, oldText, newText }) {
  const [showFull, setShowFull] = useState(false);
  const diff = useMemo(() => computeWordDiff(oldText, newText), [oldText, newText]);
  const compact = diff.useCompact && !showFull;
  const newLines = newText ? newText.split('\n') : [];
  const oldLines = oldText ? oldText.split('\n') : [];
  if (compact) {
    return (
      <>
        <div className="scout-edit-worddiff" data-scout="edit-worddiff">
          {diff.segments.map((segment, index) => (
            <Fragment key={`${field}-${segment.type}-${index}`}>
              {index > 0 ? ' ' : null}
              <span className={`scout-edit-worddiff__${segment.type}`}>{segment.text}</span>
            </Fragment>
          ))}
        </div>
        <button
          type="button"
          className="scout-edit-diff-toggle"
          onClick={() => setShowFull(true)}
        >
          Show full diff
        </button>
      </>
    );
  }
  return (
    <>
      {oldLines.map((line, index) => (
        <div className="scout-edit-line is-removed" key={`old-${field}-${index}`}>- {line}</div>
      ))}
      {newLines.map((line, index) => (
        <div className="scout-edit-line is-added" key={`new-${field}-${index}`}>+ {line}</div>
      ))}
      {diff.useCompact ? (
        <button
          type="button"
          className="scout-edit-diff-toggle"
          onClick={() => setShowFull(false)}
        >
          Show compact diff
        </button>
      ) : null}
    </>
  );
}

function DifficultyDiff({ oldText, newText }) {
  return (
    <div className="scout-edit-scalar" data-scout="edit-difficulty">
      <span className="scout-edit-scalar__old" aria-hidden="true">{oldText || '—'}</span>
      <span className="scout-edit-scalar__arrow" aria-hidden="true">→</span>
      <span className="scout-edit-scalar__new" aria-hidden="true">{newText || '—'}</span>
      <span className="sr-only">Difficulty changed from {oldText || 'unset'} to {newText || 'unset'}</span>
    </div>
  );
}

function ProblemEditCard({ proposal, unanswered = false }) {
  const fields = proposal?.fields && typeof proposal.fields === 'object' ? proposal.fields : {};
  const before = proposal?.before && typeof proposal.before === 'object' ? proposal.before : {};
  const labels = { statement: 'Statement', answer: 'Answer', solution: 'Solution', tags: 'Tags', elo: 'Elo', difficulty: 'Difficulty' };
  const asText = (value) => (Array.isArray(value) ? value.join(', ') : value == null ? '' : String(value));
  const entries = Object.entries(fields);
  const changedEntries = entries.filter(([field, after]) => asText(before[field]) !== asText(after));
  const [view, setView] = useState('raw');
  if (!entries.length) return null;
  return (
    <div className={`scout-edit-card${unanswered ? ' is-unanswered' : ''}`} data-scout="problem-edit-card" data-unanswered={unanswered ? 'true' : undefined}>
      <div className="scout-edit-card__head">
        <div className="scout-edit-card__heading">
          <div className="scout-edit-card__title">Draft edit proposal</div>
          {unanswered ? <span className="scout-edit-card__status" data-scout="edit-unanswered">Unanswered</span> : null}
        </div>
        <div className="scout-edit-toggle" role="group" aria-label="Proposal view">
          <button
            type="button"
            className={`scout-edit-toggle__btn${view === 'raw' ? ' is-active' : ''}`}
            aria-pressed={view === 'raw'}
            onClick={() => setView('raw')}
          >
            Raw TeX
          </button>
          <button
            type="button"
            className={`scout-edit-toggle__btn${view === 'preview' ? ' is-active' : ''}`}
            aria-pressed={view === 'preview'}
            onClick={() => setView('preview')}
          >
            Preview
          </button>
        </div>
      </div>
      {view === 'preview' ? entries.map(([field, after]) => {
        const newText = asText(after);
        return (
          <div className="scout-edit-field is-preview" data-field={field} key={field}>
            <div className="scout-edit-field__label">{labels[field] || field}</div>
            <div className="scout-edit-preview" data-scout="edit-preview">
              {EDIT_TEX_FIELDS.has(field) && newText.trim()
                ? <RichText text={newText} />
                : <span className="scout-edit-preview__plain">{newText.trim() || '—'}</span>}
            </div>
          </div>
        );
      }) : changedEntries.map(([field, after]) => {
        const oldText = asText(before[field]);
        const newText = asText(after);
        return (
          <div className="scout-edit-field" data-field={field} key={field}>
            <div className="scout-edit-field__label">{labels[field] || field}</div>
            {field === 'difficulty'
              ? <DifficultyDiff oldText={oldText} newText={newText} />
              : <FieldDiff field={field} oldText={oldText} newText={newText} />}
          </div>
        );
      })}
      {proposal.rationale ? <p className="scout-edit-rationale">{proposal.rationale}</p> : null}
    </div>
  );
}

function QuestionCard({ messageId = '', proposal, decisionRecord = null, locked = false, unanswered = false, onAnswer }) {
  const questions = Array.isArray(proposal?.questions)
    ? proposal.questions.slice(0, 5).filter((question) => question && typeof question === 'object' && String(question.question || '').trim())
    : [];
  const savedAnswers = Array.isArray(decisionRecord?.answers) ? decisionRecord.answers : [];
  const answered = decisionRecord?.decision === 'answered';
  const [selections, setSelections] = useState({});
  if (!questions.length) return null;
  const baseId = String(messageId || 'scout-question').replace(/[^a-zA-Z0-9_-]/g, '-');
  const title = questions.length === 1 ? 'Scout has a question' : 'Scout has questions';
  const answers = questions.map((question, index) => {
    const state = selections[index] || {};
    const isOther = state.otherSelected === true;
    return {
      questionId: question.id || `q${index + 1}`,
      question: String(question.question || ''),
      answer: isOther ? String(state.other || '').trim().slice(0, 300) : String(state.choice || '').slice(0, 300),
      other: isOther,
    };
  });
  const complete = answers.length > 0 && answers.every((answer) => answer.answer);
  const update = (index, patch) => setSelections((previous) => ({
    ...previous,
    [index]: { ...(previous[index] || {}), ...patch },
  }));
  const submit = (event) => {
    event.preventDefault();
    if (!complete || locked) return;
    onAnswer?.(answers);
  };
  if (answered) {
    return (
      <div className="scout-question-card" data-scout="question-card" data-answered="true">
        <div className="scout-question-card__head">
          <div className="scout-question-card__title">{title}</div>
          <span className="scout-edit-card__status">Answered</span>
        </div>
        <div className="scout-question-card__answers">
          {questions.map((question, index) => {
            const saved = savedAnswers.find((item) => item && item.questionId === (question.id || `q${index + 1}`)) || savedAnswers[index] || {};
            const text = String(saved.answer || '');
            return (
              <div className="scout-question-card__saved" key={question.id || index}>
                <div className="scout-question-card__question"><RichText text={String(question.question || '')} /></div>
                <div className="scout-question-card__saved-answer">{saved.other ? `Other: ${text}` : text || '—'}</div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  if (unanswered) {
    return (
      <div className="scout-question-card is-unanswered" data-scout="question-card" data-unanswered="true">
        <div className="scout-question-card__head">
          <div className="scout-question-card__title">{title}</div>
          <span className="scout-edit-card__status">Unanswered</span>
        </div>
        <div className="scout-question-card__answers">
          {questions.map((question, index) => (
            <div className="scout-question-card__saved" key={question.id || index}>
              <div className="scout-question-card__question"><RichText text={String(question.question || '')} /></div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="scout-question-card" data-scout="question-card">
      <div className="scout-question-card__head">
        <div className="scout-question-card__title">{title}</div>
        <span className="scout-question-card__count">{questions.length} {questions.length === 1 ? 'question' : 'questions'}</span>
      </div>
      <p className="scout-question-card__hint">Choose an option or type your own answer for each question.</p>
      <form className="scout-question-card__form" onSubmit={submit}>
        {questions.map((question, index) => {
          const options = Array.isArray(question.options) ? question.options.slice(0, 6) : [];
          const state = selections[index] || {};
          const isOther = state.otherSelected === true;
          const groupName = `${baseId}-q-${index + 1}`;
          const labelId = `${baseId}-question-${index + 1}`;
          return (
            <div className="scout-question-card__item" key={question.id || index}>
              <div className="scout-question-card__question" id={labelId}><RichText text={String(question.question || '')} /></div>
              <div className="scout-question-card__options" role="radiogroup" aria-labelledby={labelId}>
                {options.map((option, optionIndex) => {
                  const checked = !isOther && state.choice === option;
                  return (
                    <label className={`scout-question-card__option${checked ? ' is-selected' : ''}`} key={`${option}-${optionIndex}`}>
                      <input type="radio" name={groupName} value={option} checked={checked} disabled={locked}
                        onChange={() => update(index, { choice: option, otherSelected: false })} />
                      <span className="scout-question-card__option-text">{String(option)}</span>
                    </label>
                  );
                })}
                <div className={`scout-question-card__other${isOther ? ' is-selected' : ''}`}>
                  <label className="scout-question-card__option scout-question-card__option--other">
                    <input type="radio" name={groupName} value="other" checked={isOther} disabled={locked}
                      onChange={() => update(index, { otherSelected: true })} />
                    <span className="scout-question-card__option-text">Other</span>
                  </label>
                  <input type="text" className="scout-question-card__other-input" maxLength={300}
                    aria-label={`Other answer for question ${index + 1}`}
                    placeholder="Type your answer"
                    value={state.other || ''}
                    disabled={locked}
                    onFocus={() => update(index, { otherSelected: true })}
                    onChange={(event) => update(index, { otherSelected: true, other: event.target.value })} />
                </div>
              </div>
            </div>
          );
        })}
        <div className="scout-question-card__foot">
          <Button type="submit" size="sm" disabled={locked || !complete}>Send answers</Button>
        </div>
      </form>
    </div>
  );
}

function Reply({ row, onCopy, onRetry, onReport, reported, decide, locked, navigate, superseded = false }) {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const { copied, markCopied, clearTimer } = useCopyFeedback();
  const copyAction = async (key, value) => {
    if (!onCopy) return;
    clearTimer();
    try {
      const ok = await onCopy(value);
      if (ok !== false) markCopied(key);
    } catch {
      // The page handler shows the copy error; keep the copy label on failure.
    }
  };
  const legacy = useMemo(() => repairLegacyScoutReply(row.content), [row.content]);
  const content = legacy ? legacy.content : row.content;
  const trace = legacy ? cleanLegacyScoutTrace(row.trace || {}) : (row.trace || {});
  const proposal = trace.payload;
  const proposalId = row.id ? `${row.id}:0` : '';
  const decisionRecord = proposalId ? row.actions?.[proposalId] : null;
  const explicitlyAnswered = Boolean(decisionRecord?.decision && decisionRecord.decision !== 'unanswered' && decisionRecord?.implicit !== true);
  const unansweredEdit = Boolean(proposal?.type === 'problem-edit' && !explicitlyAnswered && (superseded || decisionRecord?.decision === 'unanswered' || decisionRecord?.implicit === true));
  const unansweredQuestion = Boolean(proposal?.type === 'questions' && !explicitlyAnswered && !locked && (superseded || decisionRecord?.decision === 'unanswered' || decisionRecord?.implicit === true));
  const copyText = messageText(trace, content);
  const latex = useMemo(() => [...new Set([
    extractLatex(copyText), extractLatex(proposal?.statement), extractLatex(proposal?.solution),
  ].filter(Boolean))].join('\n\n'), [copyText, proposal?.statement, proposal?.solution]);
  const draftMeta = ['draft', 'draft-problem'].includes(proposal?.type)
    ? [
      [proposal.topic && String(proposal.topic).slice(0, 40),
        proposal.difficulty != null && Number.isFinite(Number(proposal.difficulty)) ? `difficulty ${Math.min(10, Math.max(1, Math.round(Number(proposal.difficulty))))}/10` : null]
        .filter(Boolean).join(' · '),
      proposal.answer && `Answer: ${String(proposal.answer).slice(0, 200)}`,
    ].filter(Boolean).join('\n\n')
    : '';
  const action = trace.action === 'navigate' && trace.actionPath
    ? { type: 'navigate', path: trace.actionPath, label: trace.actionLabel } : null;
  const taskModel = useMemo(
    () => buildTaskModel(Array.isArray(trace.timeline) ? trace.timeline : [], trace.sources),
    [trace.timeline, trace.sources]
  );
  return (
    <Message className="reply">
      <MessageContent>
        <TurnTimeline model={taskModel} sources={trace.sources} trailing={<RichText text={content} sources={trace.sources} />} />
        {proposal?.type === 'problem-edit' ? <ProblemEditCard proposal={proposal} unanswered={unansweredEdit} /> : null}
        {proposal?.type === 'questions' ? (
          <QuestionCard messageId={row.id} proposal={proposal} decisionRecord={decisionRecord} locked={locked}
            unanswered={unansweredQuestion}
            onAnswer={(answers) => decide?.(row, { proposalId, decision: 'answered', proposal, answers })} />
        ) : null}
        {proposal?.statement ? <div className="scout-artifact"><RichText text={proposal.statement} />{draftMeta ? <RichText text={draftMeta} className="scout-draft-meta" /> : null}</div> : null}
        {proposal?.type === 'tikz' && proposal.code ? <TikzFigure code={proposal.code} label={proposal.label} /> : null}
        {proposal || action ? (
          <ActionBar messageId={row.id} proposal={proposal?.type === 'questions' ? null : proposal} action={action} decisions={row.actions}
            busy={locked} onDecide={(payload) => decide(row, payload)} onNavigate={(target) => navigate(target.path)} />
        ) : null}
        <SourcesFold sources={taskModel.remainingSources} open={sourcesOpen} onToggle={setSourcesOpen} />
        <MessageActions className="scout-reply-controls">
          <MessageAction label="Copy reply" tooltip="Copy Markdown" className="scout-icon" onClick={() => copyAction('reply', copyText)}>
            {copied === 'reply' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          </MessageAction>
          {latex ? (
            <MessageAction label="Copy LaTeX" tooltip="Copy LaTeX" className="scout-icon" onClick={() => copyAction('latex', latex)}>
              {copied === 'latex' ? <Check size={14} aria-hidden /> : <FileCode2 size={14} aria-hidden />}
            </MessageAction>
          ) : null}
          {onRetry ? <MessageAction label="Retry" tooltip="Retry reply" className="scout-icon" disabled={locked} onClick={onRetry}><RotateCw size={14} aria-hidden /></MessageAction> : null}
          {trace.turnId ? (
            <MessageAction label={reported ? 'Reply reported' : 'Report reply'} tooltip={reported ? 'Reported' : 'Report reply'} className="scout-icon" data-scout="report" disabled={reported} onClick={() => onReport(trace.turnId)}>
              <Flag size={14} aria-hidden />
            </MessageAction>
          ) : null}
          <span aria-live="polite" className="sr-only">
            {copied === 'reply' ? 'Reply copied' : copied === 'latex' ? 'LaTeX copied' : ''}
          </span>
        </MessageActions>
      </MessageContent>
    </Message>
  );
}

function UserMessage({ text, attachments = [], originContext = null, onSave, onDelete, onCopy, canDelete = false, discardLater = false, locked, navigate }) {
  const images = Array.isArray(attachments) ? attachments.filter((item) => item?.dataUrl) : [];
  const initialOriginLabel = originContextLabel(originContext);
  const originHasDisplayId = Boolean(
    String(originContext?.problemDisplayId || originContext?.problem?.displayId || originContext?.displayId || '').trim()
  );
  const originPeekToken = originContextPeekToken(originContext);
  const [resolvedOriginCode, setResolvedOriginCode] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setResolvedOriginCode('');
    if (!originContext || originHasDisplayId) return undefined;
    const page = String(originContext.page || '');
    const isProblemContext =
      /^\/problem\//i.test(page) || Boolean(originContext.problemId || originContext.problem?.id);
    if (!isProblemContext || !originPeekToken || /^[A-Za-z]{2,4}-\d{4}$/.test(originPeekToken)) return undefined;
    let cancelled = false;
    resolveOriginDisplayId(originPeekToken).then((displayId) => {
      if (!cancelled && displayId) setResolvedOriginCode(displayId);
    });
    return () => { cancelled = true; };
  }, [originContext, originHasDisplayId, originPeekToken]);
  const originLabel = resolvedOriginCode || initialOriginLabel;
  const originPath = originContextPath(originContext);
  const originState = originContextState(originContext);
  const originNode = originLabel ? (
    originPath ? (
      <button
        type="button"
        className="scout-user-context"
        data-scout="origin-context"
        title={`Open ${originLabel}`}
        onClick={() => navigate?.(originPath, originState ? { state: originState } : undefined)}
      >
        <FileText size={12} strokeWidth={1.7} aria-hidden="true" />
        <span>{originLabel}</span>
      </button>
    ) : (
      <span className="scout-user-context" data-scout="origin-context">{originLabel}</span>
    )
  ) : null;
  const [value, setValue] = useState(text);
  const editLimit = scoutMessageLimitState(value.length);
  const editRef = useRef(null);
  const { copied, markCopied, clearTimer } = useCopyFeedback();
  useLayoutEffect(() => {
    if (!editing) return undefined;
    const field = editRef.current;
    if (!field) return undefined;
    const resize = () => {
      field.style.height = 'auto';
      if (field.scrollHeight > 0) field.style.height = `${field.scrollHeight}px`;
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return undefined;
    let width = field.clientWidth;
    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect?.width ?? field.clientWidth;
      if (Math.abs(nextWidth - width) < 0.5) return;
      width = nextWidth;
      resize();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [editing, value]);
  const copyMessage = async () => {
    if (!onCopy) return;
    clearTimer();
    try {
      const ok = await onCopy(text);
      if (ok !== false) markCopied(true);
    } catch {
      // The page handler shows the copy error; keep the copy label on failure.
    }
  };
  const startEdit = () => {
    setValue(text);
    setEditing(true);
  };
  const submit = (event) => {
    event.preventDefault();
    const next = value.trim();
    if (!next || editLimit.over) return;
    // Close the inline editor at once; the new turn takes its place when the
    // server answers, and a failure keeps the old turn with the error visible.
    setEditing(false);
    onSave?.(next);
  };
  if (editing) {
    return (
      <div className="scout-user-turn">
        {originNode}
        <Message from="user">
          <MessageContent from="user" className="scout-inline-edit" bubbleClassName="scout-user-message">
            <form onSubmit={submit} className="grid min-w-0 gap-2">
              <Textarea ref={editRef} aria-label="Message" autoFocus rows={2} value={value}
                aria-invalid={editLimit.over || undefined}
                className="scout-inline-edit__field"
                onChange={(event) => setValue(event.target.value)} />
              {discardLater ? <p className="text-[11.5px] text-muted-foreground">This replaces the reply and removes all later messages.</p> : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">
                  <ScoutCharCount length={value.length} />
                  {editLimit.over ? <span className="text-[11.5px] text-bad" role="alert">{SCOUT_MESSAGE_LIMIT_ERROR}</span> : null}
                </div>
                <Button type="button" variant="ghost" size="sm" disabled={locked} onClick={() => setEditing(false)}>Cancel</Button>
                <Button type="submit" size="sm" disabled={locked || !value.trim() || editLimit.over}>Save and resend</Button>
              </div>
            </form>
          </MessageContent>
        </Message>
      </div>
    );
  }
  const copyAction = text && onCopy ? (
    <MessageAction label="Copy message" tooltip="Copy message" className="scout-icon" onClick={copyMessage}>
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
    </MessageAction>
  ) : null;
  const editAction = onSave ? (
    <MessageAction label="Edit message" tooltip="Edit message" className="scout-icon" disabled={locked} onClick={startEdit}>
      <Pencil size={14} aria-hidden />
    </MessageAction>
  ) : null;
  const deleteAction = canDelete ? (
    <MessageAction label="Delete last message" tooltip="Delete last message" className="scout-icon" disabled={locked} onClick={onDelete}>
      <Trash2 size={14} aria-hidden />
    </MessageAction>
  ) : null;
  return (
    <div className="scout-user-turn">
      {originNode}
      <Message from="user">
        <MessageContent from="user" bubbleClassName="scout-user-message">
          {images.length ? (
            <div className="scout-user-images">
              {images.map((item) => (
                <img key={item.id || item.name} src={item.dataUrl} alt={item.name || 'Attached image'} className="scout-user-image" />
              ))}
            </div>
          ) : null}
          {text ? <RichText text={text} /> : null}
          {copyAction || editAction || deleteAction ? (
            <MessageActions className="scout-user-actions">
              {copyAction}
              {editAction}
              {deleteAction}
              <span aria-live="polite" className="sr-only">{copied ? 'Message copied' : ''}</span>
            </MessageActions>
          ) : null}
        </MessageContent>
      </Message>
    </div>
  );
}

function ScoutTasks({ model, sources = null }) {
  const list = Array.isArray(model?.items) ? model.items : [];
  if (!list.some((item) => item?.kind === 'tool')) return null;
  // Consecutive tool calls share one Trace. Reply text between steps keeps its
  // place in the timeline between two traces.
  const groups = [];
  list.forEach((item, index) => {
    if (item?.kind === 'text' && item.text) {
      groups.push({ kind: 'text', key: item.id || `task-text-${index}`, text: item.text });
      return;
    }
    if (item?.kind !== 'tool') return;
    const task = { key: item.id || item.toolCallId || `task-tool-${index}`, call: item };
    const last = groups[groups.length - 1];
    if (last?.kind === 'trace') last.tasks.push(task);
    else groups.push({ kind: 'trace', key: `trace-${index}`, tasks: [task] });
  });
  return (
    <div className="scout-tasks" data-scout="tasks">
      {groups.map((group) => group.kind === 'text'
        ? <div className="scout-task-note" key={group.key}><RichText text={group.text} sources={sources} /></div>
        : (
          <Trace key={group.key}>
            {group.tasks.map((task) => <ScoutTask key={task.key} call={task.call} />)}
          </Trace>
        ))}
    </div>
  );
}

function TurnTimeline({ model = null, items = null, sources = null, trailing = null }) {
  const taskModel = model || buildTaskModel(Array.isArray(items) ? items : [], sources);
  const list = Array.isArray(taskModel?.items) ? taskModel.items : [];
  if (!list.length) return trailing;
  if (!list.some((item) => item?.kind === 'tool')) {
    return (
      <div className="scout-turn-flow">
        {list.map((item, index) => item?.kind === 'text' && item.text
          ? <RichText key={item.id || `text-${index}`} text={item.text} sources={sources} />
          : null)}
        {trailing}
      </div>
    );
  }
  return (
    <div className="scout-turn-flow">
      <ScoutTasks model={taskModel} sources={sources} />
      {trailing}
    </div>
  );
}

export default function ScoutTranscript({ chat, onSaveEdit, onSaveStopped, onDeleteMessage, onRetry, onCopy, onReport, reported, decide, locked, navigate }) {
  const [expanded, setExpanded] = useState(false);
  const rows = chat.thread?.messages || [];
  const liveTimeline = Array.isArray(chat.timeline) ? chat.timeline : [];
  const streamingText = String(chat.streaming || '');
  const trimStreamedTail = (items, text) => {
    if (!text || !items.length) return items;
    const last = items[items.length - 1];
    return last?.kind === 'text' && String(last.text || '') === text
      ? items.slice(0, -1)
      : items;
  };
  const liveItems = trimStreamedTail(liveTimeline, streamingText);
  const stopped = chat.stopped || null;
  const stoppedTimeline = Array.isArray(stopped?.timeline) ? stopped.timeline : [];
  const stoppedText = String(stopped?.content || '');
  const stoppedItems = trimStreamedTail(stoppedTimeline, stoppedText);
  const activeTool = liveTimeline.some((item) => item?.kind === 'tool' && item.phase === 'start');
  const folded = Math.min(rows.length, Math.max(0, Number(chat.thread?.summaryThroughTurn) || 0));
  const lastUser = [...rows].reverse().find((row) => row.role === 'user');
  const lastUserIndex = lastUser ? rows.lastIndexOf(lastUser) : -1;
  const hasNewUserMessage = Boolean(stopped || chat.pending?.text || chat.pending?.attachments?.length);
  const renderRow = (row, index) => {
    const saved = chat.thread?.id && row.id && !row.id.startsWith('local-');
    const discardLater = index + 2 < rows.length;
    return row.role === 'user'
      ? <UserMessage key={row.id} text={row.content} attachments={row.trace?.attachments} originContext={row.trace?.context} locked={locked}
          navigate={navigate}
          discardLater={discardLater}
          onSave={saved && onSaveEdit ? (text) => onSaveEdit(row, text) : null}
          onCopy={onCopy}
          canDelete={Boolean(saved && onDeleteMessage && lastUser?.id === row.id)}
          onDelete={() => onDeleteMessage?.(row)} />
      : <Reply key={row.id} row={row} locked={locked} onCopy={onCopy} onReport={onReport} reported={reported.has(row.trace?.turnId)}
          onRetry={saved && rows[index - 1]?.role === 'user' ? () => onRetry(row) : null} decide={decide} navigate={navigate}
          superseded={index < lastUserIndex || hasNewUserMessage} />;
  };
  return (
    <MessageScroller key={chat.thread?.id || 'new'} className="scout-log" followKey={rows.at(-1)?.id || chat.pending?.text || chat.streaming?.length || liveTimeline.length || 0} ariaBusy={Boolean(chat.loading || chat.pending)}>
      <div className="scout-transcript">
        {folded ? (
          <Collapsible open={expanded} onOpenChange={setExpanded}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="scout-compaction gap-1 px-1 font-normal">
                <ChevronRight size={13} className={expanded ? 'rotate-90' : ''} aria-hidden /> Earlier messages compacted
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="scout-earlier">{rows.slice(0, folded).map(renderRow)}</CollapsibleContent>
          </Collapsible>
        ) : null}
        {rows.slice(folded).map((row, index) => renderRow(row, index + folded))}
        {chat.thread?.id && rows.length === 0 && !chat.pending && !chat.loading && !liveTimeline.length && !streamingText ? (
          <p className="scout-wait" role="status">This chat has no saved messages yet. Ask below to continue it.</p>
        ) : null}
        {chat.pending?.text || chat.pending?.attachments?.length
          ? <UserMessage text={chat.pending.text} attachments={chat.pending.attachments} onCopy={onCopy} />
          : null}
        {liveTimeline.length || chat.streaming ? (
          <Message className="reply">
            <MessageContent>
              {liveTimeline.length
                ? <TurnTimeline items={liveItems} trailing={streamingText ? <RichText text={streamingText} /> : null} />
                : <RichText text={chat.streaming} />}
            </MessageContent>
          </Message>
        ) : null}
        {stopped ? (
          <div className="scout-stopped-turn" data-scout="stopped">
            <UserMessage text={stopped.text} attachments={stopped.attachments} onCopy={onCopy} locked={locked}
              onSave={onSaveStopped || null} />
            <Message className="reply scout-stopped-reply">
              <MessageContent>
                {stoppedTimeline.length || stoppedText ? (
                  stoppedTimeline.length
                    ? <TurnTimeline items={stoppedItems} trailing={stoppedText ? <RichText text={stoppedText} /> : null} />
                    : <RichText text={stoppedText} />
                ) : null}
                <p className="scout-stopped-note" role="status">You stopped this response.</p>
              </MessageContent>
            </Message>
          </div>
        ) : null}
        {(chat.loading || chat.pending) && !chat.streaming && !activeTool ? (
          <p className="scout-wait flex items-center gap-1.5" role="status" data-scout="thinking">
            <span className="scout-thinking-orb" data-scout="thinking-orb">
              <Orb state={chat.pending?.wait ? 'waiting' : 'working'} size={28} label={chat.pending?.wait ? 'Waiting' : 'Working'} />
            </span>
            <span>{chat.loading ? 'Loading…' : chat.pending.wait ? `Retrying in ${chat.pending.wait}s…` : 'Thinking…'}</span>
          </p>
        ) : null}
      </div>
    </MessageScroller>
  );
}
