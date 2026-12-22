import { previewStatement, stripStatementMedia } from '../../lib/latexPreview.js';
import { toUiStage } from '../domain/stages.js';
import { rankProblemMatches } from './problemSearch.js';

/* The exam builder's picker is a mini Inventory: one row per problem, the
   same stage language, and no published or Hall of Fame records. */
export const isPickerEligible = (problem) => {
  const raw = problem?._displayStatus || problem?.stage || problem?.status || '';
  return toUiStage(raw) !== 'Published';
};

/* The mini-inventory filters are the three a test builder actually reaches
   for: the topics the test covers, the difficulty it should sit at, and
   whether only endorsed problems are allowed. Tags compare without case and
   follow the same any/all rule as the full Inventory. */
export const emptyPickerFilters = () => ({
  tags: [],
  tagMode: 'any',
  difficulty: 'any',
  endorsedOnly: false,
});

export const PICKER_DIFFICULTY_BANDS = [
  { value: 'easy', label: 'Easy · 1–3', min: 1, max: 3 },
  { value: 'medium', label: 'Medium · 4–6', min: 4, max: 6 },
  { value: 'hard', label: 'Hard · 7–8', min: 7, max: 8 },
  { value: 'expert', label: 'Expert · 9–10', min: 9, max: 10 },
  { value: 'unrated', label: 'Unrated', min: null, max: null },
];

const normalizedTags = (problem) =>
  (Array.isArray(problem?.tags) ? problem.tags : [])
    .map((tag) => String(tag || '').trim().toLowerCase())
    .filter(Boolean);

export function matchesPickerFilters(problem, filters = {}) {
  const wanted = (Array.isArray(filters.tags) ? filters.tags : [])
    .map((tag) => String(tag || '').trim().toLowerCase())
    .filter(Boolean);
  if (wanted.length) {
    const own = new Set(normalizedTags(problem));
    const hit =
      filters.tagMode === 'all'
        ? wanted.every((tag) => own.has(tag))
        : wanted.some((tag) => own.has(tag));
    if (!hit) return false;
  }

  const difficulty = filters.difficulty || 'any';
  if (difficulty !== 'any') {
    const value = Number(problem?.difficulty);
    const rated = Number.isFinite(value) && value > 0;
    if (difficulty === 'unrated') {
      if (rated) return false;
    } else {
      const band = PICKER_DIFFICULTY_BANDS.find((item) => item.value === difficulty);
      if (band && (!rated || value < band.min || value > band.max)) return false;
    }
  }

  if (filters.endorsedOnly && !(Number(problem?.endorsements) > 0)) return false;
  return true;
}

export function pickerTagOptions(bank = [], selected = []) {
  const options = new Map();
  const add = (tag) => {
    const label = String(tag || '').trim();
    if (label && !options.has(label.toLowerCase())) options.set(label.toLowerCase(), label);
  };
  bank
    .filter((problem) => problem?.code && isPickerEligible(problem))
    .forEach((problem) => {
      (Array.isArray(problem.tags) ? problem.tags : []).forEach(add);
    });
  (Array.isArray(selected) ? selected : []).forEach(add);
  return [...options.values()].sort((a, b) => a.localeCompare(b));
}

export function pickerProblemsFor(bank = [], query = '', remote = [], filters = {}) {
  const matches = (problem) => matchesPickerFilters(problem, filters);
  const list = bank.filter(
    (problem) => problem?.code && isPickerEligible(problem) && matches(problem)
  );
  const trimmed = String(query || '').trim();
  if (!trimmed) return list.slice(0, 40);
  const local = rankProblemMatches(list, trimmed);
  if (!remote?.length) return local;
  const localByCode = new Map(list.map((problem) => [problem.code, problem]));
  const eligibleRemote = remote.filter(
    (problem) => problem?.code && isPickerEligible(problem)
  );
  const seen = new Set(eligibleRemote.map((problem) => problem.code));
  const remoteHits = eligibleRemote.map((problem) => ({
    ...localByCode.get(problem.code),
    ...problem,
    eloRating: problem.eloRating || localByCode.get(problem.code)?.eloRating || 0,
    author: problem.author || localByCode.get(problem.code)?.author,
    createdAt: problem.createdAt || localByCode.get(problem.code)?.createdAt,
  }));
  return [...remoteHits, ...local.filter((problem) => !seen.has(problem.code))]
    .filter(matches)
    .slice(0, 40);
}

export function mapPickerProblem(problem = {}) {
  const code = problem.displayId || problem.recordCode || problem.code || problem.id || '';
  const latex = stripStatementMedia(problem.latex || problem.statement || problem.title || '');
  const tags = Array.isArray(problem.tags)
    ? problem.tags
    : Array.isArray(problem.topics)
      ? problem.topics
      : problem.topic
        ? [problem.topic]
        : [];
  const rawStage = problem._displayStatus || problem.stage || problem.status || 'Draft';
  const stage = toUiStage(rawStage);
  const rating = Number(problem.rating ?? problem.eloRating);
  const rawEndorsements = problem.endorsements;
  const endorsements = Array.isArray(rawEndorsements)
    ? rawEndorsements.length
    : Math.max(0, Number(rawEndorsements) || 0);

  return {
    ...problem,
    id: problem.id,
    problemId: problem.id,
    recordId: problem.id,
    displayId: problem.displayId || problem.recordCode || problem.id || code,
    code,
    latex,
    previewLatex: previewStatement(latex),
    title: latex || problem.title || '',
    tags,
    topics: tags,
    topic: tags[0] || '',
    stage,
    _displayStatus: stage,
    difficulty: problem.difficulty ?? problem.quality,
    endorsements,
    eloRating: Number.isFinite(rating) ? rating : 0,
    rating: Number.isFinite(rating) ? rating : 0,
    author: problem.author || null,
    authorId: problem.authorId || problem.author?.id || null,
    createdAt: problem.createdAt || problem.updatedAt || null,
  };
}
