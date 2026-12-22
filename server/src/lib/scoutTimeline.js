import { humanizeMemoryKey } from './scoutMemories.js';

/**
 * Compact, ordered record of what Scout did in one turn.
 *
 * The reply is shown between the tool calls that produced it, so the order of
 * text and tool items matters. Only display-safe tool inputs are kept: never a
 * problem statement, solution, answer, memory value or rationale.
 */

const TIMELINE_MAX_ITEMS = 24;
const TIMELINE_TEXT_MAX = 2000;
const TIMELINE_TOTAL_TEXT_MAX = 12000;
const TIMELINE_LINKS_MAX = 8;

const SAFE_INPUT_KEYS = Object.freeze([
  'query', 'reference', 'page', 'preference', 'topic', 'stage',
  'elo_min', 'elo_max', 'difficulty_min', 'difficulty_max', 'offset',
  'limit', 'kind', 'key', 'id', 'name', 'difficulty',
]);

const EDIT_FIELD_NAMES = new Set(['statement', 'answer', 'solution', 'tags', 'difficulty']);

const cleanString = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

const cleanTimelineLink = (row) => {
  const path = String(row?.path || row?.url || row?.href || '').trim().slice(0, 200);
  if (!/^(?:https?:\/\/|\/(?:problem|inventory|review)(?:\/|$))/i.test(path)) return null;
  const label = cleanString(row?.label, 40);
  const title = cleanString(row?.title, 160);
  if (!label && !title) return null;
  return { label, title, path };
};

/** Keep only the fields a tool row needs to explain itself. */
export function compactToolInput(toolName, input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const key of SAFE_INPUT_KEYS) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string') {
      const text = cleanString(value, 200);
      if (text) out[key] = text;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }
  if ((toolName === 'save_memory' || toolName === 'delete_memory') && typeof out.key === 'string' && /[_-]/.test(out.key)) {
    out.key = humanizeMemoryKey(out.key).slice(0, 80);
  }
  if (toolName === 'propose_problem_edit') {
    const fields = (Array.isArray(source.fields) ? source.fields : Object.keys(source))
      .map((field) => cleanString(field, 40))
      .filter((field) => EDIT_FIELD_NAMES.has(field))
      .slice(0, 8);
    if (fields.length) out.fields = fields;
  }
  return out;
}

/**
 * The model sometimes says a step was skipped and then still ends with "all
 * steps completed". When any visible text admits a skipped or failed step,
 * replace that unsupported completion claim with the honest wording.
 */
export function softenFalseCompletion(reply, timeline = []) {
  const text = String(reply || '');
  if (!text) return text;
  const visible = [
    ...(Array.isArray(timeline) ? timeline.filter((item) => item?.kind === 'text').map((item) => item.text) : []),
    text,
  ].join('\n');
  const incomplete = /\b(?:not done|wasn[\u2019']?t done|was not done|can[\u2019']?t|cannot|couldn[\u2019']?t|could not|unable|failed|skipped|didn[\u2019']?t|did not|no tool|not available|missing)\b/i.test(visible);
  if (!incomplete) return text;
  const allDone = /\b(?:all|every|everything)\b[^.!?\n]{0,60}\b(?:complete|completed|done)\b/i;
  if (!allDone.test(text)) return text;
  const claim = /(?:\b(?:Done|Finished)\s*[\u2014\u2013-]\s*)?\b(?:all|every|everything)\b[^.!?\n]{0,60}\b(?:complete|completed|done)\b[.!]?/gi;
  return text
    .replace(claim, (match) => {
      const prefix = match.match(/^(?:Done|Finished)\s*[\u2014\u2013-]\s*/i)?.[0] || '';
      const end = /[.!]$/.test(match) ? '.' : '';
      return `${prefix}not all steps were completed${end}`;
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Keep the bounded seven-dimension scorecard so the UI can render it after reload. */
export function compactScorecard(payload) {
  const source = payload && typeof payload === 'object' ? payload : null;
  if (!source) return null;
  const rows = Array.isArray(source.dimensions)
    ? source.dimensions
    : Array.isArray(source.dimensionList)
      ? source.dimensionList
      : [];
  const dimensions = rows.slice(0, 8).map((row) => ({
    id: cleanString(row?.id, 40),
    name: cleanString(row?.name, 60),
    score: Math.max(0, Math.min(5, Number(row?.score) || 0)),
    maxScore: Math.max(1, Math.min(5, Number(row?.maxScore) || 5)),
    evidence: cleanString(row?.evidence, 420),
  })).filter((row) => row.name && row.evidence);
  if (!dimensions.length) return null;
  const overallScore = Number(source.overallScore);
  const overallMaxScore = Number(source.overallMaxScore);
  const overallBand = cleanString(source.overallBand, 80);
  const humanTestSolversNote = cleanString(source.humanTestSolversNote || source.scoringNote, 300);
  return {
    ...(Number.isFinite(overallScore) ? { overallScore } : {}),
    ...(Number.isFinite(overallMaxScore) ? { overallMaxScore } : {}),
    ...(overallBand ? { overallBand } : {}),
    ...(humanTestSolversNote ? { humanTestSolversNote } : {}),
    dimensions,
  };
}

/** Bound and sanitise a timeline before it is sent or stored. */
export function sanitizeTimeline(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  let textTotal = 0;
  for (const item of items) {
    if (out.length >= TIMELINE_MAX_ITEMS) break;
    if (!item || typeof item !== 'object') continue;
    if (item.kind === 'text') {
      const text = String(item.text || '').trim().slice(0, TIMELINE_TEXT_MAX);
      if (!text) continue;
      if (textTotal + text.length > TIMELINE_TOTAL_TEXT_MAX) break;
      textTotal += text.length;
      out.push({ kind: 'text', text });
      continue;
    }
    if (item.kind === 'tool') {
      const toolName = cleanString(item.toolName, 40);
      if (!toolName) continue;
      const entry = {
        kind: 'tool',
        toolCallId: cleanString(item.toolCallId, 64),
        toolName,
        input: compactToolInput(toolName, item.input),
        phase: item.phase === 'start' ? 'start' : 'end',
      };
      if (item.error) entry.error = cleanString(item.error, 160);
      if (Number.isFinite(Number(item.resultCount))) {
        entry.resultCount = Math.max(0, Math.min(999, Math.round(Number(item.resultCount))));
      }
      if (Array.isArray(item.fields) && item.fields.length) {
        const fields = item.fields
          .map((field) => cleanString(field, 40))
          .filter((field) => EDIT_FIELD_NAMES.has(field))
          .slice(0, 8);
        if (fields.length) entry.fields = fields;
      }
      if (Array.isArray(item.links) && item.links.length) {
        // Keep the full match list (not just the first three) so a collision
        // check trace and the remaining-source list cannot show disjoint sets.
        const links = item.links.map(cleanTimelineLink).filter(Boolean).slice(0, TIMELINE_LINKS_MAX);
        if (links.length) entry.links = links;
      }
      if (toolName === 'score_problem_quality') {
        const scorecard = compactScorecard(item.scorecard || item.output);
        if (scorecard) entry.scorecard = scorecard;
      }
      out.push(entry);
    }
  }
  return out;
}

