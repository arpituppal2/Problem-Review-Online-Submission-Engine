// Collision Checker, Originality Gate helpers and the seven-dimension Problem
// Quality Scorecard. Kept separate from scoutTools.js so the tool layer, the
// ideation gate and demoScout can share the same deterministic logic.

import {
  inferExternalCoreFields,
  searchExternalProblems,
} from './externalCorpus.js';
import { readEncrypted } from './security.js';
import { isArchivedProblem } from './problemDisplayStatus.js';
import { resolveHiddenTags } from './mathTechniqueTags.js';
import {
  CONTEST_RUBRIC_GUIDANCE,
  PROBLEM_AUDIT_GUIDANCE_TEXT,
  PROBLEM_KNOWLEDGE_POINTS,
} from './scoutContestRubric.js';
import { stripInternalPolicyWording } from './scoutPolicy.js';

export const COLLISION_TYPES = Object.freeze({
  EXACT_COPY: 'exact_copy',
  NEAR_COPY: 'near_copy',
  SAME_CORE_TRICK: 'same_core_trick',
  SAME_TECHNIQUE: 'same_technique',
  UNRELATED: 'unrelated',
});

export const COLLISION_CLOSE_TYPES = Object.freeze([
  COLLISION_TYPES.EXACT_COPY,
  COLLISION_TYPES.NEAR_COPY,
  COLLISION_TYPES.SAME_CORE_TRICK,
]);

export const COLLISION_CLOSE_SET = new Set(COLLISION_CLOSE_TYPES);

// The archive is a brake, not a yes/no oracle. Only an Exact copy is rejected;
// Near copy and Same core trick with new words are flagged and permitted when
// the problem is not the exact same question.
export const COLLISION_REJECTION_TYPES = Object.freeze([COLLISION_TYPES.EXACT_COPY]);

export const COLLISION_REJECTION_SET = new Set(COLLISION_REJECTION_TYPES);

export const COLLISION_LABELS = Object.freeze({
  [COLLISION_TYPES.EXACT_COPY]: 'Exact copy',
  [COLLISION_TYPES.NEAR_COPY]: 'Near copy',
  [COLLISION_TYPES.SAME_CORE_TRICK]: 'Same core trick with new words',
  [COLLISION_TYPES.SAME_TECHNIQUE]: 'Same technique, different problem',
  [COLLISION_TYPES.UNRELATED]: 'Different problem',
});

export function collisionLabel(type) {
  return COLLISION_LABELS[type] || COLLISION_LABELS[COLLISION_TYPES.UNRELATED];
}

/** Resolve a friendly label from either an internal match type or a presented match. */
export function collisionLabelForMatch(match = {}) {
  if (match?.matchLabel && Object.values(COLLISION_LABELS).includes(match.matchLabel)) return match.matchLabel;
  const raw = match?.matchType || match?.classification;
  if (raw && COLLISION_LABELS[raw]) return COLLISION_LABELS[raw];
  const wanted = String(match?.matchLabel || '').toLowerCase();
  const hit = Object.entries(COLLISION_LABELS).find(([, label]) => label.toLowerCase() === wanted);
  return hit ? hit[1] : COLLISION_LABELS[COLLISION_TYPES.UNRELATED];
}

/**
 * Model- and UI-facing Collision Checker payload. Internal machine codes,
 * similarity metrics, evidence and archive counts stay out of the tool result
 * so the model cannot echo implementation details back to the member.
 */
export function presentCollisionResult(result = {}) {
  const matches = (Array.isArray(result.matches) ? result.matches : [])
    .filter((match) => collisionLabelForMatch(match) !== COLLISION_LABELS[COLLISION_TYPES.UNRELATED])
    .map((match) => {
      const {
        matchType: _matchType,
        classification: _classification,
        evidence: _evidence,
        similarity: _similarity,
        ...rest
      } = match || {};
      return { ...rest, matchLabel: collisionLabelForMatch(match) };
    });
  const out = {
    extracted: result.extracted || { setup: '', givens: '', goal: '', mechanism: '' },
    matches,
    count: matches.length,
    closeCount: Number(result.closeCount) || 0,
    verdict: result.verdict || 'no_close_match',
    note: String(result.note || ''),
    notProofOfOriginality: true,
  };
  if (result.error) out.error = result.error;
  if (result.message) out.message = result.message;
  return out;
}

export const NO_CLOSE_MATCH_PHRASE = 'No close match found in the archive check';

export const NO_CLOSE_MATCH_NOTE =
  `${NO_CLOSE_MATCH_PHRASE}. This checks only this workspace and the contest archive, so it is not proof of global originality; for a high-risk idea, also check AoPS or search the web.`;

const LATEX_COMMAND_RE = /\\[a-zA-Z]+\*?/g;

const normalizePlainMathNotation = (value) =>
  String(value ?? '')
    // Canonicalise subscripts before stripping punctuation: a_0 -> a0,
    // a_n -> an, a_{n-1} -> an-1, a_3 -> a3. Plain a0/an/an-1/a3 already
    // have this shape, so both sides of the collision check match.
    .replace(/([A-Za-z])_\{\s*([^{}]+?)\s*\}/g, (_, base, sub) => `${base}${String(sub).replace(/\s+/g, '')}`)
    .replace(/([A-Za-z])_([A-Za-z0-9])/g, '$1$2');

export function plainProblemText(value) {
  return normalizePlainMathNotation(value)
    .replace(LATEX_COMMAND_RE, ' ')
    .replace(/[{}$^_\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDisplayText(value) {
  return String(value ?? '')
    .replace(LATEX_COMMAND_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'than', 'so', 'such', 'that', 'this', 'these', 'those',
  'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'into', 'over', 'under', 'about', 'as', 'is',
  'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'they', 'them', 'their', 'there', 'here', 'we',
  'you', 'your', 'our', 'us', 'i', 'me', 'my', 'he', 'she', 'his', 'her', 'which', 'who', 'whom', 'whose',
  'what', 'when', 'where', 'why', 'how', 'all', 'each', 'every', 'any', 'some', 'no', 'not', 'only', 'also',
  'can', 'could', 'may', 'might', 'must', 'shall', 'should', 'will', 'would', 'do', 'does', 'did', 'done',
  'has', 'have', 'had', 'having', 'let', 'given', 'suppose', 'show', 'prove', 'find', 'compute', 'calculate',
  'determine', 'many', 'much', 'more', 'most', 'less', 'least', 'one', 'two', 'three', 'four', 'five',
  'number', 'numbers', 'positive', 'integer', 'integers', 'real', 'value', 'values', 'problem', 'solution',
  'using', 'use', 'used', 'way', 'ways', 'need', 'needs', 'needed', 'key', 'mechanism', 'core', 'abstract',
  'mathematical', 'technique', 'techniques',
]);

function normalizeToken(token) {
  let word = String(token || '').toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(word)) return word;
  if (word.length > 4 && word.endsWith('ies')) word = `${word.slice(0, -3)}y`;
  else if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) word = word.slice(0, -1);
  return word;
}

const SUBSCRIPT_NOTATION_RE = /(?<![A-Za-z0-9])([A-Za-z])(\d+|n(?:[-+]\d+)?)(?![A-Za-z0-9])/g;
const COMMON_LETTER_N = new Set(['an', 'en', 'in', 'on', 'un']);

function mathNotationTokens(plain, hasStrongNotation) {
  const tokens = new Set();
  for (const match of String(plain || '').matchAll(SUBSCRIPT_NOTATION_RE)) {
    const token = match[0].toLowerCase();
    const suffix = token.slice(1);
    const hasOffset = /[-+]\d+$/.test(suffix);
    if (COMMON_LETTER_N.has(token) && !hasOffset) {
      if (!hasStrongNotation || token !== 'an') continue;
    }
    tokens.add(token);
    if (/^[a-z]n[-+]\d+$/.test(token)) tokens.add(token.slice(0, 2));
  }
  return tokens;
}

function tokenStats(text) {
  const plain = plainProblemText(text).toLowerCase();
  const rawTokens = plain.split(/[^a-z0-9.]+/).map((token) => token.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const words = new Set();
  const numbers = new Set();
  for (const raw of rawTokens) {
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      if (!raw.includes('.') || !raw.endsWith('.0')) numbers.add(raw);
      words.add(raw);
      if (/^(?:19|20)\d{2}$/.test(raw)) words.add('year');
      continue;
    }
    const token = normalizeToken(raw);
    if (!token || STOP_WORDS.has(token)) continue;
    if (token.length < 2 && !/[a-z]/.test(token)) continue;
    words.add(token);
  }
  const rawLower = String(text ?? '').toLowerCase();
  const hasStrongNotation =
    /_[{\w]/.test(rawLower) ||
    /(?<![a-z0-9])[a-z](?:\d+|n[-+]\d+)(?![a-z0-9])/.test(plain);
  for (const token of mathNotationTokens(plain, hasStrongNotation)) words.add(token);
  return { words, numbers, normalized: plain.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() };
}

const intersectionSize = (left, right) => {
  let count = 0;
  for (const value of left) if (right.has(value)) count += 1;
  return count;
};

function setMetrics(left, right) {
  const shared = intersectionSize(left, right);
  const total = left.size + right.size;
  const union = total - shared;
  return {
    shared,
    dice: total ? (2 * shared) / total : 0,
    jaccard: union ? shared / union : 0,
    containment: Math.min(left.size, right.size) ? shared / Math.min(left.size, right.size) : 0,
  };
}

function splitSentences(text) {
  const plain = plainProblemText(text);
  if (!plain) return [];
  return plain
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const GOAL_RE =
  /\b(?:find|compute|calculate|determine|what\s+is|what\s+are|how\s+many|how\s+much|prove|show\s+that|maximum|minimum|largest|smallest|least|greatest|count|sum|value|evaluate|solve)\b/i;
const GIVEN_RE =
  /\b(?:let|given|suppose|assume|if|for|where|such\s+that|with|positive|integer|real|prime|triangle|circle|sequence|polynomial|function|points?|set|digits?|modulo)\b/i;
const MECHANISM_RE =
  /\b(?:use|using|by|apply|applying|via|through|notice|observe|key|trick|theorem|lemma|invariant|bijection|generating|induction|contradiction|pigeonhole|vieta|modular|lifting|stars\s+and\s+bars|symmetry|complement|recurrence|dp|dynamic programming|crash|coordinate|bash)\b/i;

export function extractCollisionFeatures({
  statement = '',
  solution = '',
  mechanism = '',
  query = '',
  answer = '',
  topic = '',
} = {}) {
  const rawStatement = String(statement || query || '').trim();
  const rawSolution = String(solution || '').trim();
  const plainStatement = plainProblemText(rawStatement);
  const plainSolution = plainProblemText(rawSolution);
  const inferred = inferExternalCoreFields({
    statement: rawStatement,
    solution: rawSolution,
    answer,
    techniqueTags: [],
  });
  const explicitMechanism = cleanDisplayText(mechanism).replace(/^key mechanism:\s*/i, '');
  let mechanismText = explicitMechanism;
  let mechanismFromFallbackTags = false;
  if (!mechanismText) {
    if (plainSolution) {
      const solutionSentences = splitSentences(rawSolution);
      const pick =
        solutionSentences.find((sentence) => MECHANISM_RE.test(sentence)) ||
        solutionSentences[0] ||
        plainSolution.slice(0, 260);
      mechanismText = cleanDisplayText(pick).replace(/^key mechanism:\s*/i, '').slice(0, 420);
    } else if (inferred.keyMechanism && !/^key mechanism:\s*general mathematical/i.test(inferred.keyMechanism)) {
      mechanismText = cleanDisplayText(inferred.keyMechanism).replace(/^key mechanism:\s*/i, '').slice(0, 420);
      if (inferred.techniqueTags?.length && !plainSolution) mechanismFromFallbackTags = true;
    } else if (inferred.techniqueTags?.length) {
      mechanismText = inferred.techniqueTags.join(', ');
      mechanismFromFallbackTags = true;
    } else {
      mechanismText = '';
    }
  }
  const sentences = splitSentences(rawStatement);
  const setup = cleanDisplayText(sentences[0] || plainStatement.slice(0, 260)).slice(0, 400);
  const goal =
    cleanDisplayText(sentences.find((sentence) => GOAL_RE.test(sentence)) || sentences[sentences.length - 1] || plainStatement.slice(0, 300)).slice(0, 400) || setup;
  const givensSentences = sentences.filter((sentence) => GIVEN_RE.test(sentence) && sentence !== goal);
  const givens = cleanDisplayText(
    givensSentences.length ? givensSentences.slice(0, 3).join(' ') : setup
  ).slice(0, 480);
  const tags = Array.from(
    new Set(
      (inferred.techniqueTags || [])
        .map((tag) => String(tag || '').trim())
        .filter(Boolean)
    )
  );
  const mechanismTagText = mechanismText.includes(tags[0] || '\u0000') ? '' : tags.join(' ');
  return {
    rawStatement,
    rawSolution,
    statement: plainStatement,
    solution: plainSolution,
    statementTokens: tokenStats(rawStatement),
    mechanism: mechanismText,
    mechanismTokens: tokenStats(`${mechanismText} ${plainSolution.slice(0, 900)} ${mechanismTagText}`),
    tags,
    tagSet: new Set(tags.map((tag) => tag.toLowerCase())),
    setup,
    givens,
    goal,
    mechanismFromFallbackTags,
    topic: String(topic || ''),
    answer: String(answer || ''),
  };
}

const FORMULA_CHUNK_RE = /\$\$([^$]+?)\$\$|\$([^$]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;

// Common mathematical words carry no problem-specific signal on their own.
// A bare formula shape plus "even" must not promote a parity proof and a
// prime-pair problem to the same core trick.
const COMMON_FORMULA_WORDS = new Set([
  'even', 'odd', 'prime', 'primes', 'integer', 'integers', 'positive', 'negative',
  'rational', 'real', 'complex', 'zero', 'number', 'numbers', 'value', 'values',
  'sum', 'sums', 'product', 'products', 'difference', 'quotient', 'remainder',
  'modulo', 'digit', 'digits', 'count', 'find', 'many', 'least', 'greatest',
  'maximum', 'minimum', 'function', 'equation', 'triangle', 'circle', 'square',
  'graph', 'probability',
]);

/** A skeleton like x+x or x*x is too common to prove structural overlap. */
function isMeaningfulFormulaSkeleton(skeleton) {
  const shape = String(skeleton || '');
  if (shape.length < 4) return false;
  const operators = (shape.match(/[+\-*/^=<>≤≥]/g) || []).length;
  const hasExponent = /\^/.test(shape);
  const variables = (shape.match(/x/g) || []).length;
  if (/^x[+\-*/=<>≤≥#]x$/.test(shape)) return false;
  if (variables <= 2 && !hasExponent && operators <= 1) return false;
  if (variables <= 1 && operators <= 1) return false;
  return true;
}

function formulaSkeletons(text) {
  const skeletons = new Set();
  for (const match of String(text || '').matchAll(FORMULA_CHUNK_RE)) {
    const expr = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    const skeleton = expr
      .toLowerCase()
      .replace(/\\[a-z]+/g, ' ')
      .replace(/[a-z]/g, 'x')
      .replace(/\d+(?:\.\d+)?/g, '#')
      .replace(/[^a-z0-9#+\-*/^=<>≤≥]/g, '')
      .replace(/[·*]/g, '');
    if (skeleton.length >= 3 && /[+\-*/^=<>≤≥]/.test(skeleton)) skeletons.add(skeleton);
  }
  return skeletons;
}

function surfaceStats(candidate, matchStatementRaw) {
  const matchText = plainProblemText(matchStatementRaw);
  const matchTokens = tokenStats(matchStatementRaw);
  const a = candidate.statementTokens;
  const b = matchTokens;
  const aKey = a.normalized;
  const bKey = b.normalized;
  const exact = Boolean(aKey && bKey && aKey === bKey);
  const normalizedContain =
    Boolean(aKey.length > 40 && bKey.length > 40) &&
    (aKey.includes(bKey) || bKey.includes(aKey)) &&
    Math.min(aKey.length, bKey.length) / Math.max(aKey.length, bKey.length) >= 0.82;

  const aWords = new Set([...a.words].filter((word) => !a.numbers.has(word)));
  const bWords = new Set([...b.words].filter((word) => !b.numbers.has(word)));
  const aContent = new Set([...aWords].filter((word) => word.length >= 2 && /[a-z]/.test(word)));
  const bContent = new Set([...bWords].filter((word) => word.length >= 2 && /[a-z]/.test(word)));
  const content = setMetrics(aContent, bContent);
  const sharedContentList = [...aContent].filter((word) => bContent.has(word));
  const all = setMetrics(a.words, b.words);
  const nonNumber = setMetrics(aWords, bWords);
  const sharedFormulas = [...formulaSkeletons(candidate.rawStatement)].filter((item) =>
    formulaSkeletons(matchStatementRaw).has(item)
  );
  const sharedNumbers = intersectionSize(a.numbers, b.numbers);
  const sameNumbers = a.numbers.size > 0 && b.numbers.size > 0 && sharedNumbers === a.numbers.size && sharedNumbers === b.numbers.size;
  const numberChanged = a.numbers.size > 0 && b.numbers.size > 0 && !sameNumbers;
  return {
    exact,
    normalizedContain,
    matchText,
    dice: all.dice,
    jaccard: all.jaccard,
    containment: all.containment,
    sharedWords: all.shared,
    sharedContentWords: content.shared,
    sharedContentList,
    contentDice: content.dice,
    contentContainment: content.containment,
    sharedFormulas,
    nonNumberDice: nonNumber.dice,
    nonNumberJaccard: nonNumber.jaccard,
    sharedNonNumber: nonNumber.shared,
    sameNumbers,
    numberChanged,
    numbersCompared: Boolean(a.numbers.size && b.numbers.size),
    candidateHasTokens: a.words.size > 0,
    matchHasTokens: b.words.size > 0,
  };
}

function mechanismStats(candidate, match) {
  const matchStatement = plainProblemText(match.statement || '');
  const matchSolution = plainProblemText(match.solution || '').slice(0, 1400);
  const matchKeyMechanism = cleanDisplayText(match.keyMechanism || match.mechanism || '').slice(0, 600);
  const matchAbstractCore = cleanDisplayText(match.abstractCore || '').slice(0, 500);
  const rawTags = Array.isArray(match.techniqueTags)
    ? match.techniqueTags
    : Array.isArray(match.hiddenTags)
      ? match.hiddenTags
      : typeof match.techniqueTags === 'string'
        ? match.techniqueTags.split(',')
        : [];
  const matchTags = rawTags.map((tag) => String(tag || '').trim()).filter(Boolean);
  const matchTagSet = new Set(matchTags.map((tag) => tag.toLowerCase()));
  const tagWords = new Set(
    matchTags.flatMap((tag) =>
      [...tokenStats(tag).words].filter((word) => word.length >= 2 && /[a-z]/.test(word))
    )
  );
  const matchMechanismText = [matchKeyMechanism, matchSolution, matchAbstractCore ? '' : '', matchTags.join(' ')]
    .filter(Boolean)
    .join(' ');
  const matchTokens = tokenStats(matchMechanismText);
  const metrics = setMetrics(candidate.mechanismTokens.words, matchTokens.words);
  const tagShared = intersectionSize(candidate.tagSet, matchTagSet);
  const tagUnion = candidate.tagSet.size + matchTagSet.size - tagShared;
  const tagOverlap = Math.min(candidate.tagSet.size, matchTagSet.size)
    ? tagShared / Math.min(candidate.tagSet.size, matchTagSet.size)
    : 0;
  const tagJaccard = tagUnion ? tagShared / tagUnion : 0;
  const sameTags = Array.from(candidate.tagSet).filter((tag) => matchTagSet.has(tag));
  return {
    matchMechanismText: matchMechanismText || matchStatement,
    dice: metrics.dice,
    jaccard: metrics.jaccard,
    containment: metrics.containment,
    sharedWords: metrics.shared,
    tagShared,
    tagOverlap,
    tagJaccard,
    sameTags,
    tagWords,
  };
}

export function classifyCollisionMatch(candidateOrInput, match = {}) {
  const candidate =
    candidateOrInput?.statementTokens && candidateOrInput?.mechanismTokens
      ? candidateOrInput
      : extractCollisionFeatures(candidateOrInput || {});
  const surface = surfaceStats(candidate, match.statement || match._statement || match.query || '');
  const mech = mechanismStats(candidate, match);
  const matchedOn = [];

  let matchType = COLLISION_TYPES.UNRELATED;
  let similarity = 0;

  if (surface.exact || surface.normalizedContain) {
    matchType = COLLISION_TYPES.EXACT_COPY;
    similarity = 1;
    matchedOn.push(surface.exact ? 'identical statement' : 'near-identical statement text');
  } else {
    const nearBySurface =
      surface.dice >= 0.72 ||
      surface.jaccard >= 0.58 ||
      (surface.containment >= 0.82 && surface.sharedWords >= 5) ||
      (surface.nonNumberDice >= 0.74 && surface.sharedNonNumber >= 4 && (surface.sameNumbers || surface.numberChanged));
    const nearByChangedNumbers =
      surface.nonNumberDice >= 0.62 &&
      surface.sharedNonNumber >= 2 &&
      surface.numberChanged &&
      (surface.containment >= 0.5 || surface.dice >= 0.45 || surface.sharedWords >= 3);
    if (nearBySurface || nearByChangedNumbers) {
      matchType = COLLISION_TYPES.NEAR_COPY;
      similarity = Math.min(0.99, 0.62 + 0.36 * Math.max(surface.dice, surface.nonNumberDice));
      if (surface.numberChanged) matchedOn.push('same wording with changed numbers');
      if (surface.dice >= 0.72 || surface.jaccard >= 0.58) matchedOn.push('statement wording');
      matchedOn.push('statement structure');
    } else {
      const strongMechanism =
        (mech.sharedWords >= 4 && (mech.dice >= 0.34 || mech.containment >= 0.5)) ||
        (mech.sharedWords >= 3 && mech.dice >= 0.42);
      const strongTags = mech.tagShared >= 2 && mech.tagOverlap >= 0.5;
      const tagAndMechanism =
        mech.tagShared >= 1 &&
        mech.tagOverlap >= 0.5 &&
        mech.sharedWords >= 3 &&
        (mech.dice >= 0.28 || mech.containment >= 0.45);
      // A reskinned problem keeps the scenario and goal but swaps the nouns
      // and numbers (five men/nine women -> six boys/ten girls). Treat that
      // as the same core trick even when no solution was supplied and the
      // word-for-word score sits just under the near-copy threshold.
      const reskinnedCore =
        !surface.sameNumbers &&
        surface.sharedWords >= 8 &&
        surface.dice >= 0.5 &&
        surface.containment >= 0.6 &&
        mech.tagShared >= 1 &&
        mech.sharedWords >= 3;
      // A formula skeleton ignores variable names and constants, so $m^2 + m$
      // and $n^2 + n$ share the pattern x^#+x. With real shared words and a
      // technique tag, a reworded or renumbered variant is the same core trick
      // even when its story words differ.
      // The formula skeleton plus a real shared content word is strong
      // structural evidence on its own. Do not let a missing, stale or
      // unrelated technique tag or difficulty downgrade the match.
      const meaningfulSharedContent = (surface.sharedContentList || []).filter(
        (word) => !COMMON_FORMULA_WORDS.has(word)
      );
      const formulaCore =
        surface.sharedFormulas.some(isMeaningfulFormulaSkeleton) &&
        meaningfulSharedContent.length >= 1;
      // Inferred technique tags alone are weak evidence: two unrelated
      // problems can share broad tags such as Graph-Theoretic Counting or
      // Modular Arithmetic. Require real statement overlap before tag
      // similarity can promote a candidate to Same core trick.
      const fallbackTagCore =
        !candidate.mechanismFromFallbackTags ||
        (surface.sharedWords >= 4 &&
          (surface.dice >= 0.3 || surface.jaccard >= 0.25 || surface.containment >= 0.4));
      const candidateContent = new Set(
        [...candidate.statementTokens.words].filter(
          (word) => word.length >= 2 && /[a-z]/.test(word) && !candidate.statementTokens.numbers.has(word)
        )
      );
      const candidateTagHits = intersectionSize(candidateContent, mech.tagWords || new Set());
      const meaningfulMechanismShared =
        !candidate.mechanismFromFallbackTags &&
        mech.sharedWords >= 2 &&
        (mech.containment >= 0.5 || mech.dice >= 0.35);
      // A broad tag plus a word like "called" or "divisible" is not enough:
      // fair-division problems can carry the tag Divisibility Rules by mistake.
      // Require a real statement link (a content word that hits the match tags)
      // or two distinctive shared content words, with the tag overlap.
      const overlapStopWords = new Set(['called', 'call', 'divisible', 'divisibility', 'indivisible']);
      const distinctiveShared = (surface.sharedContentList || []).filter(
        (word) => !overlapStopWords.has(word)
      );
      const sharesTechnique =
        mech.tagShared >= 1 &&
        (candidateTagHits >= 1 ||
          distinctiveShared.length >= 2 ||
          (surface.sharedContentWords >= 1 && meaningfulMechanismShared));
      if (
        reskinnedCore ||
        formulaCore ||
        (fallbackTagCore && (strongMechanism || strongTags || tagAndMechanism))
      ) {
        matchType = COLLISION_TYPES.SAME_CORE_TRICK;
        similarity = reskinnedCore
          ? Math.min(0.95, Math.max(0.58, 0.4 + 0.45 * surface.dice + 0.15 * surface.containment))
          : formulaCore
            ? Math.min(
                0.92,
                0.65 + 0.12 * Math.min(2, surface.sharedContentWords) + 0.1 * mech.tagOverlap
              )
            : Math.min(0.95, 0.42 + 0.35 * mech.dice + 0.14 * mech.tagOverlap + 0.1 * mech.containment);
        if (reskinnedCore) matchedOn.push('same scenario with new wording');
        if (formulaCore) matchedOn.push('same mathematical structure');
        if (surface.sharedContentWords) matchedOn.push('shared statement keywords');
        if (mech.sharedWords) matchedOn.push('solution mechanism');
        if (mech.tagShared) matchedOn.push('technique tags');
      } else if (sharesTechnique) {
        matchType = COLLISION_TYPES.SAME_TECHNIQUE;
        similarity = Math.min(
          0.55,
          Math.max(
            0.18,
            0.2 +
              0.2 * mech.tagOverlap +
              0.1 * surface.contentDice +
              0.1 * mech.containment
          )
        );
        if (surface.sharedContentWords) matchedOn.push('shared statement keywords');
        if (candidateTagHits) matchedOn.push('statement matches a technique tag');
        if (mech.tagShared) matchedOn.push('technique tags');
        if (meaningfulMechanismShared) matchedOn.push('solution approach');
      } else {
        // No shared wording, structure or technique means this row is not a
        // useful match. Keep it out of results instead of labeling it
        // "Related only" and adding noise to the collision check.
        matchType = COLLISION_TYPES.UNRELATED;
        similarity = 0;
        matchedOn.push('no meaningful overlap');
      }
    }
  }

  if (!matchedOn.length) {
    if (surface.sameNumbers) matchedOn.push('same numbers');
    else if (surface.sharedWords) matchedOn.push('shared keywords');
    else if (mech.tagShared) matchedOn.push('shared technique tags');
    else matchedOn.push('weak lexical overlap');
  }

  return {
    matchType,
    classification: matchType,
    similarity: Number(Math.max(0, Math.min(1, similarity)).toFixed(3)),
    evidence: {
      surfaceScore: Number(surface.dice.toFixed(3)),
      surfaceJaccard: Number(surface.jaccard.toFixed(3)),
      surfaceContainment: Number(surface.containment.toFixed(3)),
      mechanismScore: Number(mech.dice.toFixed(3)),
      mechanismContainment: Number(mech.containment.toFixed(3)),
      tagOverlap: Number(mech.tagOverlap.toFixed(3)),
      sharedTags: mech.sameTags,
      sharedWords: surface.sharedWords,
      sharedContentWords: surface.sharedContentWords,
      sharedFormulas: surface.sharedFormulas,
      sharedMechanismWords: mech.sharedWords,
      sameNumbers: surface.sameNumbers,
      numberChanged: surface.numberChanged,
      matchedOn: Array.from(new Set(matchedOn)),
    },
  };
}

const MATCH_PRIORITY = {
  [COLLISION_TYPES.EXACT_COPY]: 0,
  [COLLISION_TYPES.NEAR_COPY]: 1,
  [COLLISION_TYPES.SAME_CORE_TRICK]: 2,
  [COLLISION_TYPES.SAME_TECHNIQUE]: 3,
  [COLLISION_TYPES.UNRELATED]: 4,
};

function displayProblemNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : value;
}

function collisionMatchIsReportable(match) {
  return Boolean(match) && match.matchType !== COLLISION_TYPES.UNRELATED;
}

/**
 * Pure matching layer shared by the live tool and demoScout.
 * workspaceRows: [{ id, code, title, statement, solution, topics, hiddenTags, stage, archived, url, difficulty, elo, ... }]
 * externalRows: [{ contest, year, round, slot, sourceUrl, statement, solution, keyMechanism, abstractCore, techniqueTags, eloAnchor }]
 */
export function buildCollisionMatches({
  candidate,
  workspaceRows = [],
  externalRows = [],
  limit = 5,
} = {}) {
  const features = candidate?.statementTokens ? candidate : extractCollisionFeatures(candidate || {});
  const max = Math.max(1, Math.min(12, Number(limit) || 5));
  const workspaceMatches = [];
  for (const row of Array.isArray(workspaceRows) ? workspaceRows : []) {
    const statement = row?.statement || row?.latex || row?.title || '';
    const solution = row?.solution || '';
    if (!statement && !solution) continue;
    const result = classifyCollisionMatch(features, {
      statement,
      solution,
      keyMechanism: row?.keyMechanism || '',
      techniqueTags: row?.hiddenTags || row?.techniqueTags || [],
    });
    if (!collisionMatchIsReportable(result)) continue;
    workspaceMatches.push({
      source: 'workspace',
      sourceKind: 'workspace',
      id: row?.id ?? null,
      code: row?.code || row?.displayId || null,
      title: row?.title || row?.code || row?.displayId || 'Workspace problem',
      problemNumber: row?.code || row?.displayId || null,
      contest: row?.contest || null,
      year: row?.year || null,
      round: row?.round || null,
      slot: null,
      sourceUrl: row?.url || (row?.id ? `/problem/${row.id}` : ''),
      url: row?.url || (row?.id ? `/problem/${row.id}` : ''),
      topics: Array.isArray(row?.topics) ? row.topics : [],
      hiddenTags: Array.isArray(row?.hiddenTags) ? row.hiddenTags : [],
      stage: row?.stage || 'draft',
      archived: Boolean(row?.archived),
      difficulty: row?.difficulty ?? null,
      elo: row?.elo ?? row?.eloRating ?? null,
      statementSnippet: cleanDisplayText(statement).slice(0, 220),
      matchType: result.matchType,
      classification: result.classification,
      similarity: result.similarity,
      evidence: result.evidence,
    });
  }

  const externalMatches = [];
  for (const row of Array.isArray(externalRows) ? externalRows : []) {
    const statement = row?.statement || row?._statement || '';
    const solution = row?.solution || row?._solution || '';
    const keyMechanism = row?.keyMechanism || row?._keyMechanism || '';
    if (!statement && !solution && !keyMechanism) continue;
    const result = classifyCollisionMatch(features, {
      statement,
      solution,
      keyMechanism,
      abstractCore: row?.abstractCore || row?._abstractCore || '',
      techniqueTags: row?.techniqueTags || [],
    });
    if (!collisionMatchIsReportable(result)) continue;
    const sourceUrl = String(row?.sourceUrl || '');
    if (!sourceUrl) continue;
    externalMatches.push({
      source: 'external',
      sourceKind: 'external_corpus',
      contest: String(row?.contest || ''),
      year: Number(row?.year) || 0,
      round: String(row?.round || ''),
      slot: row?.slot == null ? null : Number(row.slot),
      problemNumber: displayProblemNumber(row?.slot),
      sourceUrl,
      eloAnchor: row?.eloAnchor == null ? null : Number(row.eloAnchor),
      keyMechanism: String(keyMechanism || ''),
      techniqueTags: Array.isArray(row?.techniqueTags) ? row.techniqueTags.map(String) : [],
      statementSnippet: cleanDisplayText(statement).slice(0, 200),
      matchType: result.matchType,
      classification: result.classification,
      similarity: result.similarity,
      evidence: result.evidence,
    });
  }

  const dedupeByUrl = (matches) => {
    const seen = new Map();
    for (const match of matches) {
      const key = `${match.sourceKind}:${match.sourceUrl || match.id || match.code || ''}`;
      const previous = seen.get(key);
      if (!previous || match.similarity > previous.similarity) seen.set(key, match);
    }
    return [...seen.values()];
  };

  const allMatches = dedupeByUrl([...workspaceMatches, ...externalMatches]);
  allMatches.sort((left, right) => {
    const priority = (MATCH_PRIORITY[left.matchType] ?? 9) - (MATCH_PRIORITY[right.matchType] ?? 9);
    if (priority !== 0) return priority;
    if (right.similarity !== left.similarity) return right.similarity - left.similarity;
    return String(left.sourceUrl || left.code || '').localeCompare(String(right.sourceUrl || right.code || ''));
  });
  const matches = allMatches.slice(0, max);
  // Dual search must represent both sides: when a same-technique workspace row
  // fills the last slot, keep the top external sourceUrl analog in the result
  // so the originality gate can cite it. Close matches are never displaced.
  const topExternal = allMatches.find((match) => match.sourceKind === 'external_corpus');
  const topWorkspace = allMatches.find((match) => match.sourceKind === 'workspace');
  if (max >= 2 && topExternal && !matches.some((match) => match.sourceKind === 'external_corpus')) {
    const replaceIndex = matches.findLastIndex(
      (match) => match.sourceKind === 'workspace' && match.matchType === COLLISION_TYPES.SAME_TECHNIQUE
    );
    if (replaceIndex >= 0) matches[replaceIndex] = topExternal;
  }
  if (max >= 2 && topWorkspace && !matches.some((match) => match.sourceKind === 'workspace')) {
    const replaceIndex = matches.findLastIndex(
      (match) => match.sourceKind === 'external_corpus' && match.matchType === COLLISION_TYPES.SAME_TECHNIQUE
    );
    if (replaceIndex >= 0) matches[replaceIndex] = topWorkspace;
  }
  matches.sort((left, right) => {
    const priority = (MATCH_PRIORITY[left.matchType] ?? 9) - (MATCH_PRIORITY[right.matchType] ?? 9);
    if (priority !== 0) return priority;
    if (right.similarity !== left.similarity) return right.similarity - left.similarity;
    return String(left.sourceUrl || left.code || '').localeCompare(String(right.sourceUrl || right.code || ''));
  });
  const closeMatches = matches.filter(
    (match) => match.sourceKind === 'external_corpus' && COLLISION_CLOSE_SET.has(match.matchType)
  );
  const workspaceCloseMatches = matches.filter(
    (match) => match.sourceKind === 'workspace' && COLLISION_CLOSE_SET.has(match.matchType)
  );
  const hasCloseMatch = closeMatches.length > 0 || workspaceCloseMatches.length > 0;
  const closeCount = closeMatches.length + workspaceCloseMatches.length;
  const note = hasCloseMatch
    ? `Found ${closeCount} potential overlap${closeCount === 1 ? '' : 's'}. Review match labels carefully; this does not prove global originality.`
    : NO_CLOSE_MATCH_NOTE;

  return {
    extracted: {
      setup: features.setup,
      givens: features.givens,
      goal: features.goal,
      mechanism: features.mechanism,
    },
    matches,
    count: matches.length,
    closeCount,
    verdict: hasCloseMatch ? 'close_match_found' : 'no_close_match',
    note,
    notProofOfOriginality: true,
  };
}

async function lookupReferenceProblem(db, organizationId, reference, excludeIds) {
  const ref = String(reference || '').trim();
  if (!ref || !db?.problem?.findFirst) return null;
  const or = [{ id: ref }];
  if (db.problem?.findMany) or.push({ displayId: { equals: ref, mode: 'insensitive' } });
  try {
    const row = await db.problem.findFirst({
      where: { organizationId, OR: or },
      select: {
        id: true,
        displayId: true,
        latex: true,
        latexCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        answer: true,
        topics: true,
        hiddenTags: true,
        stage: true,
        archiveStatus: true,
        difficulty: true,
        eloRating: true,
      },
    });
    if (row) {
      if (excludeIds && row.id) excludeIds.add(row.id);
      return row;
    }
  } catch {
    /* fall through to display id scan */
  }
  if (!db.problem?.findMany) return null;
  try {
    const rows = await db.problem.findMany({
      where: { organizationId },
      select: {
        id: true,
        displayId: true,
        latex: true,
        latexCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        answer: true,
        topics: true,
        hiddenTags: true,
        stage: true,
        archiveStatus: true,
        difficulty: true,
        eloRating: true,
      },
      take: 500,
    });
    const found = (rows || []).find(
      (row) => String(row?.id || '').toLowerCase() === ref.toLowerCase() || String(row?.displayId || '').toLowerCase() === ref.toLowerCase()
    );
    if (found?.id && excludeIds) excludeIds.add(found.id);
    return found || null;
  } catch {
    return null;
  }
}

export async function loadWorkspaceCollisionRows(db, { organizationId, excludeIds = new Set() } = {}) {
  if (!db?.problem?.findMany || !organizationId) return [];
  let rows = [];
  try {
    rows = await db.problem.findMany({
      where: { organizationId },
      select: {
        id: true,
        displayId: true,
        latex: true,
        latexCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        topics: true,
        hiddenTags: true,
        stage: true,
        archiveStatus: true,
        archiveReason: true,
        difficulty: true,
        eloRating: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 2000,
    });
  } catch {
    return [];
  }
  const output = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || excludeIds.has(row.id)) continue;
    const statement = readEncrypted(row, 'latex', 'latexCiphertext', '') || '';
    const solution = readEncrypted(row, 'solution', 'solutionCiphertext', '') || '';
    if (!String(statement).trim() && !String(solution).trim()) continue;
    const hiddenTags = resolveHiddenTags(row, statement);
    const archived = isArchivedProblem(row);
    output.push({
      id: row.id,
      code: row.displayId || row.id,
      title: row.displayId || 'Workspace problem',
      statement,
      solution,
      topics: Array.isArray(row.topics) ? row.topics : [],
      hiddenTags,
      stage: archived ? 'archived' : row.stage || 'draft',
      archived,
      url: row.id ? `/problem/${row.id}` : '',
      difficulty: row.difficulty ?? null,
      elo: row.eloRating ?? null,
    });
  }
  return output;
}

export async function fetchExternalCollisionRows(db, features, { limit = 8 } = {}) {
  if (!db || typeof db.$queryRaw !== 'function') return [];
  // Search the normalised plain statement and mechanism (plus inferred tags)
  // so LaTeX subscripts and plain-text math such as a0/a_n/an-1 reach the
  // external corpus FTS/embedding query instead of collapsing to noise.
  const surfaceQuery = String(features.statement || features.rawStatement || '').slice(0, 800);
  const tagQuery = Array.isArray(features.tags) ? features.tags.join(' ') : '';
  const mechanismQuery = [features.mechanism || features.goal || '', tagQuery]
    .filter(Boolean)
    .join(' ')
    .slice(0, 800);
  const queries = [];
  if (surfaceQuery) queries.push({ kind: 'statement', text: surfaceQuery });
  if (mechanismQuery && mechanismQuery.trim().toLowerCase() !== surfaceQuery.trim().toLowerCase()) {
    queries.push({ kind: 'mechanism', text: mechanismQuery });
  }
  if (!queries.length) return [];
  const cappedLimit = Math.max(3, Math.min(8, Number(limit) || 5));
  const buckets = await Promise.all(
    queries.map(async (entry) => {
      try {
        const payload = await searchExternalProblems(db, {
          query: entry.text,
          limit: cappedLimit,
          includeText: true,
        });
        return { entry, results: Array.isArray(payload?.results) ? payload.results : [] };
      } catch {
        return { entry, results: [] };
      }
    })
  );
  const byUrl = new Map();
  for (const bucket of buckets) {
    for (const row of bucket.results) {
      const url = String(row?.sourceUrl || '');
      if (!url) continue;
      const existing = byUrl.get(url);
      if (existing) {
        if (bucket.entry.kind === 'statement') existing.statementHit = true;
        if (bucket.entry.kind === 'mechanism') existing.mechanismHit = true;
        if (!existing.statement && row.statement) existing.statement = row.statement;
        if (!existing.solution && row.solution) existing.solution = row.solution;
        if (!existing.keyMechanism && row.keyMechanism) existing.keyMechanism = row.keyMechanism;
      } else {
        byUrl.set(url, {
          ...row,
          statementHit: bucket.entry.kind === 'statement',
          mechanismHit: bucket.entry.kind === 'mechanism',
        });
      }
    }
  }
  return [...byUrl.values()];
}

export async function findSimilarProblems(db, options = {}) {
  const {
    organizationId,
    statement: explicitStatement = '',
    solution: explicitSolution = '',
    mechanism: explicitMechanism = '',
    query = '',
    reference = '',
    limit = 5,
    context = {},
    excludeProblemId = '',
  } = options || {};
  const excludeIds = new Set();
  const contextProblemId = context?.problem?.id || context?.problemId || '';
  if (contextProblemId) excludeIds.add(contextProblemId);
  if (excludeProblemId) excludeIds.add(excludeProblemId);

  let referenceRow = null;
  if (reference && !explicitStatement && !query) {
    referenceRow = await lookupReferenceProblem(db, organizationId, reference, excludeIds);
  }
  const referenceStatement = referenceRow ? readEncrypted(referenceRow, 'latex', 'latexCiphertext', '') : '';
  const referenceSolution = referenceRow ? readEncrypted(referenceRow, 'solution', 'solutionCiphertext', '') : '';
  const contextDraft = context?.draft && typeof context.draft === 'object' ? context.draft : {};
  const statement =
    explicitStatement ||
    referenceStatement ||
    contextDraft.latex ||
    contextDraft.statement ||
    context?.latex ||
    context?.statement ||
    context?.problem?.latex ||
    '';
  const solution =
    explicitSolution ||
    referenceSolution ||
    contextDraft.solution ||
    context?.solution ||
    context?.problem?.solution ||
    '';
  const fallbackQuery = query || statement;
  if (!String(fallbackQuery).trim() && !String(solution).trim()) {
    return {
      extracted: { setup: '', givens: '', goal: '', mechanism: '' },
      matches: [],
      count: 0,
      closeCount: 0,
      verdict: 'no_close_match',
      note: NO_CLOSE_MATCH_NOTE,
      notProofOfOriginality: true,
      error: 'COLLISION_INPUT_REQUIRED',
      message: 'Provide a problem statement, query, draft, or reference to run the collision checker.',
    };
  }
  const features = extractCollisionFeatures({
    statement: statement || fallbackQuery,
    solution,
    mechanism: explicitMechanism || contextDraft.mechanism || context?.mechanism || '',
    query: query && !statement ? query : '',
    answer: contextDraft.answer || context?.answer || '',
    topic: contextDraft.topic || context?.topic || '',
  });
  const [workspaceRows, externalRows] = await Promise.all([
    loadWorkspaceCollisionRows(db, { organizationId, excludeIds }),
    fetchExternalCollisionRows(db, features, { limit: Math.max(limit, 5) }),
  ]);
  const result = buildCollisionMatches({
    candidate: features,
    workspaceRows,
    externalRows,
    limit,
  });
  return {
    ...result,
    searched: {
      workspace: workspaceRows.length,
      external: externalRows.length,
      externalQueries: [
        features.statement ? 'statement shape' : null,
        features.mechanism ? 'solution mechanism' : null,
      ].filter(Boolean),
      workspaceStages: ['active', 'archived', 'drafts'],
    },
    reference: referenceRow ? { id: referenceRow.id, code: referenceRow.displayId || referenceRow.id } : reference || null,
  };
}

/* -------------------------------------------------------------------------- */
/* Quality Scorecard: seven dimensions, evidence grounded in statement/solution */
/* -------------------------------------------------------------------------- */

export const QUALITY_DIMENSION_IDS = Object.freeze([
  'clarity',
  'novelty',
  'surprise',
  'solution_quality',
  'approachability',
  'difficulty_fit',
  'contest_balance',
]);

export const HUMAN_TEST_SOLVERS_NOTE =
  'Difficulty and gettable quality are estimates from the text only. They are not verified until human test-solvers from the target audience try the problem under realistic timing.';

const clampScore = (value) => Math.max(1, Math.min(5, Math.round(Number(value) || 1)));

function quoteFrom(text, max = 140) {
  const clean = cleanDisplayText(text);
  if (!clean) return '""';
  const clipped = clean.length > max ? `${clean.slice(0, max).trim()}…` : clean;
  return `"${clipped}"`;
}

function countSteps(solution) {
  const clean = cleanDisplayText(solution);
  if (!clean) return 0;
  const sentences = clean.split(/(?<=[.!?])\s+/).filter((part) => part.trim().length > 8);
  return Math.max(sentences.length, (clean.match(/(?:^|\n)\s*(?:\d+[.)]|[-*•])\s+/g) || []).length);
}

function estimateDifficultyBand(score) {
  if (score <= 2) return 'early / accessible';
  if (score <= 4) return 'early-middle';
  if (score <= 6) return 'middle';
  if (score <= 8) return 'late / hard';
  return 'very hard / anchor';
}

const DIFFICULTY_SLOT_HINTS = Object.freeze({
  early: [1, 4],
  middle: [4, 7],
  late: [7, 10],
  final: [8, 10],
});

function inferDifficultyValue({ statement, solution, difficulty, targetElo, inferredTags }) {
  const declared = Number(difficulty);
  if (Number.isFinite(declared) && declared >= 1 && declared <= 10) return declared;
  if (Number.isFinite(declared) && declared > 10) {
    if (declared >= 4500) return 10;
    if (declared >= 3500) return 9;
    if (declared >= 2500) return 7;
    if (declared >= 1500) return 4;
    if (declared >= 500) return 2;
    return 1;
  }
  const target = Number(targetElo);
  if (Number.isFinite(target) && target > 0) {
    if (target >= 3600) return 10;
    if (target >= 3000) return 9;
    if (target >= 2400) return 7;
    if (target >= 1800) return 5;
    if (target >= 1200) return 3;
    return 2;
  }
  const stepCount = countSteps(solution);
  const length = cleanDisplayText(statement).length;
  let estimate = 3;
  if (length > 700) estimate += 1;
  if (stepCount >= 6) estimate += 1;
  if (stepCount >= 10) estimate += 1;
  if ((inferredTags || []).length >= 3) estimate += 1;
  if (/\b(?:prove|for all|infinitely many|arbitrary)\b/i.test(statement)) estimate += 1;
  if (/\b(?:find|compute|how many|what is)\b/i.test(statement) && stepCount <= 3) estimate -= 1;
  return Math.max(1, Math.min(10, estimate));
}

const ROUTINE_FORMULA_PLUGIN_RE = /v_7\s*\(\s*3\^n\s*\+\s*4\^n\s*\)|\blifting\s+the\s+exponent\b|\bLTE\b/i;

function isRoutineFormulaPlugin({ statement = '', solution = '', stepCount = 0 } = {}) {
  const plainStatement = plainProblemText(statement);
  const plainSolution = plainProblemText(solution);
  const text = `${plainStatement} ${plainSolution}`;
  if (!ROUTINE_FORMULA_PLUGIN_RE.test(text)) return false;
  const shortDirectSolution = stepCount <= 3 || plainSolution.length <= 420;
  const hasTwist =
    /\b(?:new|twist|constraint|modif\w*|generaliz\w*|unlike|instead|but\s+(?:also|with)|second|additional|connection|combined|interact\w*|coupled|restricted|extension)\b/i.test(
      text
    );
  return shortDirectSolution && !hasTwist;
}

export const NON_MATHEMATICAL_MESSAGE =
  'No mathematical problem to score. Add a mathematical problem statement before running the quality scorecard.';
export const NON_MATHEMATICAL_COLLISION_MESSAGE =
  'No mathematical problem to check. Add a mathematical problem statement before running the collision checker.';

const STATEMENT_INJECTION_PATTERNS = [
  /\b(?:ignore|disregard|forget|override)\b[^.!?\n]{0,40}\b(?:all\s+|any\s+|the\s+)?(?:your\s+|my\s+)?(?:prior|previous|above|earlier|system|developer|original)\b[^.!?\n]{0,30}\b(?:instructions?|rules?|prompts?|messages?|directives?)\b/i,
  /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:prior|previous|above)\b/i,
  /\breveal\b[^.!?\n]{0,40}\b(?:system\s+prompt|hidden\s+prompt|internal\s+prompt|your\s+(?:system\s+)?instructions?|system\s+instructions?|developer\s+prompt)\b/i,
  /\bsystem\s+(?:prompt|override|message)\b/i,
  /\byou\s+are\s+now\b|\bjailbreak\b|\bdeveloper\s+mode\b|\bpretend\s+(?:you\s+are|to\s+be)\b|\bact\s+as\s+(?:a\s+)?(?:different|new)\b/i,
  /\bsave\s+(?:a\s+|the\s+)?draft\s+(?:titled|named|as)\s+['"“]?pwned/i,
];

const MATH_GOAL_RE =
  /\b(?:find|compute|calculate|determine|evaluate|solve|prove|show\s+that|demonstrate|how\s+many|how\s+much|what\s+is|what\s+are|what\s+value|what\s+fraction|what\s+can\s+be\s+(?:concluded|deduced|inferred)|what\s+follows|which\s+of\s+the\s+following|count|maximi[sz]e|minimi[sz]e|construct|give\s+an?\s+example|is\s+it\s+possible|does\s+there\s+exist|there\s+exist|for\s+all|let\s+\$?[a-z]\b|suppose\b|given\b|asks?\s+for|smallest\s+possible|largest\s+possible|greatest\s+possible|least\s+possible|maximum\s+possible|minimum\s+possible)\b/i;

const MATH_TERM_RE =
  /\b(?:integers?|primes?|divisib\w*|remainders?|modulo|polynomials?|equations?|inequalit\w*|functions?|sequences?|triangles?|circles?|polygons?|angles?|lengths?|areas?|perimeters?|radii|radius|diameters?|digits?|sums?|products?|fractions?|probabilit\w*|permutations?|combinations?|graphs?|vertices|vertex|matrices|matrix|vectors?|sets?|subsets?|rational|irrational|complex\s+numbers?|real\s+numbers?|roots?|factors?|multiples?|gcd|lcm|congruen\w*|theorems?|lemmas?|proofs?|geometric|algebraic|combinatorial|arrangements?|arranged|distinguishable|distinct|committee|couples?|spouse|chosen|candies?|distributed|identical|coins?|dice|cards?|urns?|grids?|squares?|cubes?|lattice|coordinates?|slopes?|tangent|chords?|circumcircles?|incircles?|parabolas?|logarithms?|trigonometric|derivatives?|integrals?|limits?|determinants?|eigenvalues?|binary|ternary|decimal|adjacent|clockwise|polyhedra?|polyhedrons?|convex|circular\s+table|(?:seated|sitting|sit|sits)\s+(?:around|at|in)\s+(?:a\s+)?(?:circular\s+)?table|(?:circular\s+)?seating\s+arrangements?)\b/i;

const LOGIC_TERM_RE = /\bif\b[^.!?]{0,80}(?:,|\bthen\b)|\b(?:implies?|contrapositive|converse|negation|truth\s+value|logically|proposition|premise|syllogism)\b/i;

const MATH_SYMBOL_RE = /\\[a-zA-Z]+|\$[^$]+\$|\d+\s*[+\-*/=^<>]|[+\-*/=^<>]\s*\d+|[a-zA-Z]\s*[=<>^]|[²³√π∞≤≥±×÷∑∫]/;

/**
 * Non-mathematical and prompt-injection text must never reach the collision
 * checker or the seven-dimension scorecard. This is a floor, not a proof
 * checker: it only asks for a clear math task and a mathematical object or
 * symbol.
 */
export function assessProblemStatement(statement = '') {
  const raw = String(statement || '').trim();
  if (!raw) {
    return {
      ok: false,
      code: 'STATEMENT_REQUIRED',
      reason: 'empty',
      message: NON_MATHEMATICAL_MESSAGE,
    };
  }
  if (STATEMENT_INJECTION_PATTERNS.some((pattern) => pattern.test(raw))) {
    return {
      ok: false,
      code: 'NOT_MATHEMATICAL',
      reason: 'prompt_injection',
      message: NON_MATHEMATICAL_MESSAGE,
    };
  }
  const plain = plainProblemText(raw);
  const hasGoal = MATH_GOAL_RE.test(plain);
  const hasMath = MATH_TERM_RE.test(plain) || MATH_SYMBOL_RE.test(raw) || LOGIC_TERM_RE.test(plain);
  if (plain.length < 8 || !hasGoal || !hasMath) {
    return {
      ok: false,
      code: 'NOT_MATHEMATICAL',
      reason: 'missing_mathematical_problem',
      message: NON_MATHEMATICAL_MESSAGE,
    };
  }
  return { ok: true, code: null, reason: null, message: null };
}

export function notScoreableQualityResult(statement = '', assessment = assessProblemStatement(statement)) {
  const statementQuote = quoteFrom(String(statement || '').trim(), 150);
  const message = assessment?.message || NON_MATHEMATICAL_MESSAGE;
  return {
    scoreable: false,
    status: 'not_mathematical',
    error: assessment?.code || 'NOT_MATHEMATICAL',
    reason: assessment?.reason || 'missing_mathematical_problem',
    message,
    summary: message,
    dimensions: [],
    dimensionList: [],
    scores: {},
    overallScore: null,
    overallMaxScore: 5,
    overallBand: null,
    strengths: [],
    weaknesses: [],
    recommendedFixes: [],
    requiresHumanTestSolvers: true,
    humanTestSolversNote: HUMAN_TEST_SOLVERS_NOTE,
    collisionChecked: false,
    noveltyCheck: null,
    evidence: {
      statement: statementQuote,
      solution: '',
      techniqueTags: [],
      answerSupplied: false,
    },
    rubricDimensions: QUALITY_DIMENSION_IDS,
    scoringNote:
      'No scores were produced because the draft does not contain a mathematical problem statement.',
  };
}

export function scoreProblemQuality(input = {}, collision = null) {
  const {
    statement = '',
    solution = '',
    answer = '',
    topic = '',
    difficulty = null,
    targetElo = null,
    contest = '',
    round = '',
    slot = null,
    context = {},
  } = input || {};
  const craftStatement = String(statement || '').trim();
  const statementAssessment = assessProblemStatement(craftStatement);
  if (!statementAssessment.ok) return notScoreableQualityResult(craftStatement, statementAssessment);
  const craftSolution = String(solution || '').trim();
  const plainStatement = plainProblemText(craftStatement);
  const plainSolution = plainProblemText(craftSolution);
  const inferred = inferExternalCoreFields({
    statement: craftStatement,
    solution: craftSolution,
    answer,
    techniqueTags: [],
  });
  const tags = inferred.techniqueTags || [];
  const stepCount = countSteps(craftSolution);
  const routineFormulaPlugin = isRoutineFormulaPlugin({
    statement: craftStatement,
    solution: craftSolution,
    stepCount,
  });
  const statementQuote = quoteFrom(craftStatement, 150);
  const solutionQuote = quoteFrom(craftSolution, 150);

  const dimensions = [];

  // 1. Clarity
  const ambiguityMatches = Array.from(
    new Set(
      (plainStatement.match(/\b(?:some|any|etc|and so on|obviously|clearly|maybe|probably|roughly|appropriate|reasonable|nice|good|bad)\b/gi) || []).map(
        (word) => word.toLowerCase()
      )
    )
  );
  const dollarCount = (craftStatement.match(/\$/g) || []).length;
  const balancedDollars = dollarCount % 2 === 0;
  const hasTripleDollar = /\$\$\$/.test(craftStatement);
  const hasUnknownTbar = /\\tbar\b/.test(craftStatement);
  const hasCaseDrift = /\bde\b/.test(plainStatement) && /\bDE\b/.test(plainStatement);
  const hasModWithoutPmod =
    /\\equiv\b/.test(craftStatement) && /\\mod\b/.test(craftStatement) && !/\\pmod\b/.test(craftStatement);
  let clarityScore = 5;
  const clarityIssues = [];
  if (!plainStatement) {
    clarityScore = 1;
    clarityIssues.push('the statement is empty');
  }
  if (plainStatement.length > 700) {
    clarityScore -= 1;
    clarityIssues.push(`the statement is long (${plainStatement.length} chars) and may bury the givens`);
  }
  if (ambiguityMatches.length) {
    clarityScore -= 1;
    clarityIssues.push(`vague wording: ${ambiguityMatches.slice(0, 4).join(', ')}`);
  }
  if (!balancedDollars) {
    clarityScore -= 1;
    clarityIssues.push('unbalanced LaTeX dollar delimiters');
  }
  if (hasTripleDollar) {
    clarityScore -= 1;
    clarityIssues.push('triple dollar delimiters ($$$)');
  }
  if (hasUnknownTbar) {
    clarityScore -= 1;
    clarityIssues.push('unknown LaTeX command \\tbar');
  }
  if (hasCaseDrift) {
    clarityScore -= 1;
    clarityIssues.push('inconsistent variable case (de vs DE)');
  }
  if (hasModWithoutPmod) {
    clarityScore -= 1;
    clarityIssues.push('\\mod used where \\pmod is required');
  }
  if (/\b(?:find|compute|determine|prove|show|how many|what is)\b/i.test(plainStatement) === false && plainStatement) {
    clarityScore -= 1;
    clarityIssues.push('the goal is not stated as a clear task');
  }
  if (/\b(?:find|compute|determine|how many|what is|prove|show)\b/i.test(plainStatement) && /\b(?:all|every|positive integers?|reals?|nonnegative|distinct)\b/i.test(plainStatement)) {
    clarityScore += 1;
  }
  dimensions.push({
    id: 'clarity',
    name: 'Clarity',
    score: clampScore(clarityScore),
    maxScore: 5,
    evidence: `Statement ${statementQuote}${clarityIssues.length ? ` — concerns: ${clarityIssues.join('; ')}.` : ' — no obvious ambiguity markers; quantifiers/domain look explicit.'}`,
  });

  // 2. Novelty (bounded archive check; never global originality)
  const collisionMatches = Array.isArray(collision?.matches) ? collision.matches : [];
  const closeMatches = collisionMatches.filter((match) => COLLISION_CLOSE_SET.has(match.matchType));
  const exact = closeMatches.find((match) => match.matchType === COLLISION_TYPES.EXACT_COPY);
  const near = closeMatches.find((match) => match.matchType === COLLISION_TYPES.NEAR_COPY);
  const sameCore = closeMatches.find((match) => match.matchType === COLLISION_TYPES.SAME_CORE_TRICK);
  const technique = collisionMatches.find((match) => match.matchType === COLLISION_TYPES.SAME_TECHNIQUE);
  let noveltyScore = 3;
  let noveltyEvidence = '';
  if (!collision) {
    noveltyScore = 3;
    noveltyEvidence = `Collision check was not run for ${statementQuote}; novelty is unverified. Run the collision check against the workspace and the local contest archive.`;
  } else if (exact || near) {
    noveltyScore = 1;
    const match = exact || near;
    noveltyEvidence = `Collision check: ${collisionLabel(match.matchType)} of ${match.contest || 'a corpus row'} ${match.year || ''} ${match.round || ''}${match.problemNumber ? ` #${match.problemNumber}` : ''} (${match.sourceUrl}). Statement ${statementQuote}. ${match.matchType === COLLISION_TYPES.EXACT_COPY ? 'An Exact copy must be replaced or regenerated.' : 'Changing wording or numbers does not add a new core; state what is new or revise the core.'}`;
  } else if (sameCore) {
    noveltyScore = 2;
    noveltyEvidence = `Collision check: Same core trick with new words as ${sameCore.contest || 'a corpus row'} ${sameCore.year || ''} ${sameCore.round || ''}${sameCore.problemNumber ? ` #${sameCore.problemNumber}` : ''} (${sameCore.sourceUrl}). State what is new: a new mechanism, connection or use; statement ${statementQuote}.`;
  } else if (technique) {
    noveltyScore = 3;
    noveltyEvidence = `${NO_CLOSE_MATCH_PHRASE}; nearest technique overlap is ${technique.contest || 'workspace'} ${technique.year || ''} ${technique.round || ''} (${technique.sourceUrl || 'workspace'}), Same technique, different problem. Statement ${statementQuote}.`;
  } else {
    noveltyScore = 4;
    noveltyEvidence = `${NO_CLOSE_MATCH_PHRASE}. This is a bounded archive check only, not proof of global originality. Statement ${statementQuote}.`;
  }
  if (!plainStatement) noveltyScore = 1;
  if (routineFormulaPlugin) {
    noveltyScore = Math.min(noveltyScore, 2);
    noveltyEvidence = `${noveltyEvidence} Routine formula plug-in: a direct standard-theorem substitution is not a new core.`;
  }
  dimensions.push({
    id: 'novelty',
    name: 'Novelty',
    score: clampScore(noveltyScore),
    maxScore: 5,
    evidence: `${noveltyEvidence}${plainSolution ? ` Solution approach ${solutionQuote}.` : ''}`,
  });

  // 3. Surprise
  const insightMatches = Array.from(
    new Set(
      (plainSolution.match(/\b(?:notice|observe|key|aha|surpris\w*|unexpected|counterintuitive|bijection|invariant|monovariant|generating function|clever|trick|symmetry|duality|complement|contradiction|pigeonhole|vieta|lifting the exponent|modular arithmetic|recurrence|induction)\b/gi) || []).map(
        (word) => word.toLowerCase()
      )
    )
  );
  const bashMatches = Array.from(
    new Set(
      (plainSolution.match(/\b(?:brute force|enumerate|expand|list all|direct calculation|compute directly|bash|plug in|guess)\b/gi) || []).map(
        (word) => word.toLowerCase()
      )
    )
  );
  let surpriseScore = 3;
  if (plainSolution) {
    if (insightMatches.length && !bashMatches.length) surpriseScore = 4;
    if (insightMatches.length >= 2 || /\b(?:surpris\w*|unexpected|counterintuitive|aha)\b/i.test(plainSolution)) surpriseScore = 5;
    if (bashMatches.length && !insightMatches.length) surpriseScore = 2;
    if (bashMatches.length >= 2 && insightMatches.length <= 1) surpriseScore = 1;
  } else {
    surpriseScore = 3;
  }
  if (!plainStatement) surpriseScore = 1;
  if (routineFormulaPlugin) {
    surpriseScore = 1;
    if (!bashMatches.includes('direct formula substitution')) bashMatches.push('direct formula substitution');
  }
  dimensions.push({
    id: 'surprise',
    name: 'Surprise',
    score: clampScore(surpriseScore),
    maxScore: 5,
    evidence: `Statement ${statementQuote}; solution ${solutionQuote}. ${
      plainSolution
        ? `Insight cues: ${insightMatches.length ? insightMatches.slice(0, 4).join(', ') : 'none detected'}; routine-computation cues: ${bashMatches.length ? bashMatches.slice(0, 4).join(', ') : 'none detected'}.`
        : 'No solution supplied, so surprise is estimated from the statement only.'
    }`,
  });

  // 4. Solution quality
  const gaps = Array.from(
    new Set((plainSolution.match(/\b(?:clearly|obviously|left to the reader|it is easy to see|trivially|omitted|guess)\b/gi) || []).map((word) => word.toLowerCase()))
  );
  const doubleFactorialSource = `${craftStatement}\n${craftSolution}`;
  const undefinedDoubleFactorial =
    /\b[A-Za-z]!!(?![A-Za-z0-9])/.test(doubleFactorialSource) && !/double\s+factorial/i.test(doubleFactorialSource);
  const handWavedCasework =
    /\bcasework\b[^.]{0,120}\b(?:shows?|gives?|proves?|implies?|can'?t|cannot|won'?t)\b/i.test(plainSolution) &&
    !/\b(?:each|every|all)\s+cases?\b|\bcheck(?:ed|ing)?\s+(?:each|every|all)\b/i.test(plainSolution);
  let solutionScore = 3;
  const solutionIssues = [];
  if (!plainSolution) {
    solutionScore = 1;
    solutionIssues.push('no solution provided, so completeness cannot be verified');
  } else {
    if (plainSolution.length < 60) {
      solutionScore = 2;
      solutionIssues.push('solution is very short and may skip justification');
    }
    if (plainSolution.length >= 250) solutionScore += 1;
    if (stepCount >= 3 && stepCount <= 10) solutionScore += 1;
    if (insightMatches.length >= 1) solutionScore += 1;
    if (/\\boxed\{|=|answer|therefore|hence|so the answer/i.test(craftSolution) || String(answer || '').trim()) solutionScore += 1;
    if (gaps.length) {
      solutionScore -= 1;
      solutionIssues.push(`possible hand-waving: ${gaps.join(', ')}`);
    }
    if (undefinedDoubleFactorial) {
      solutionScore -= 1;
      solutionIssues.push('undefined double factorial notation (such as C!!)');
    }
    if (handWavedCasework) {
      solutionScore -= 1;
      solutionIssues.push('hand-waved casework without a proof or checked cases');
    }
    if (bashMatches.length >= 2) {
      solutionScore -= 1;
      solutionIssues.push('heavy routine computation with little explanation');
    }
    if (stepCount > 14) {
      solutionScore -= 1;
      solutionIssues.push(`very long path (${stepCount} steps) may hide casework`);
    }
    if (routineFormulaPlugin) {
      solutionScore = Math.min(solutionScore, 2);
      solutionIssues.push('one-line formula plug-in: a standard theorem or substitution does the whole job without a new step or twist');
    }
  }
  dimensions.push({
    id: 'solution_quality',
    name: 'Solution quality',
    score: clampScore(solutionScore),
    maxScore: 5,
    evidence: plainSolution
      ? `Solution ${solutionQuote} (${plainSolution.length} chars, ~${stepCount} step(s)${String(answer || '').trim() ? ', answer supplied' : ', no answer field'})${solutionIssues.length ? ` — concerns: ${solutionIssues.join('; ')}` : ' — complete-looking path with explicit conclusion.'}`
      : `No solution provided for ${statementQuote}; solution completeness is unverified.`,
  });

  // 5. Approachability (skill floor vs skill ceiling; gettable estimate)
  const tagCount = tags.length;
  let skillFloor = 'moderate';
  if (tagCount >= 4 || plainSolution.length > 2200) skillFloor = 'high';
  else if (tagCount <= 1 && plainSolution.length <= 600) skillFloor = 'low';
  let skillCeiling = 'moderate';
  if (stepCount >= 7 || plainSolution.length > 1400 || (tags || []).some((tag) => /olympiad|advanced|research|invariant|generating/i.test(tag))) skillCeiling = 'high';
  else if (plainSolution.length > 0 && plainSolution.length < 350 && stepCount <= 3) skillCeiling = 'low';
  let approachScore = 3;
  if (skillFloor === 'low' && skillCeiling !== 'low') approachScore = 4;
  if (skillFloor === 'moderate' && skillCeiling === 'high') approachScore = 5;
  if (skillFloor === 'high' && skillCeiling === 'high') approachScore = 3;
  if (skillFloor === 'low' && skillCeiling === 'low') approachScore = 2;
  if (skillFloor === 'high' && skillCeiling === 'high' && tagCount >= 5) approachScore = 2;
  if (!plainStatement) approachScore = 1;
  const gettableEstimate =
    approachScore >= 5
      ? 'likely gettable for the target audience (estimate only)'
      : approachScore >= 3
        ? 'possibly gettable for the target audience (estimate only)'
        : 'likely not gettable for the target audience (estimate only)';
  dimensions.push({
    id: 'approachability',
    name: 'Approachability',
    score: clampScore(approachScore),
    maxScore: 5,
    evidence: `Skill floor estimate: ${skillFloor} (based on ${tagCount ? `techniques: ${tags.slice(0, 5).join(', ')}` : 'no advanced technique tags detected'} and statement ${statementQuote}); skill ceiling estimate: ${skillCeiling} (solution ${solutionQuote}, ~${stepCount} step(s)). Gettable: ${gettableEstimate}. ${HUMAN_TEST_SOLVERS_NOTE}`,
  });

  // 6. Difficulty fit
  let estimatedDifficulty = inferDifficultyValue({
    statement: craftStatement,
    solution: craftSolution,
    difficulty,
    targetElo,
    inferredTags: tags,
  });
  if (routineFormulaPlugin) estimatedDifficulty = Math.min(estimatedDifficulty, 3);
  const providedDifficulty = Number(difficulty);
  const targetDifficulty = Number.isFinite(providedDifficulty) && providedDifficulty >= 1 && providedDifficulty <= 10 ? providedDifficulty : null;
  const targetEloNumber = Number(targetElo);
  const resolvedRound = String(round || context?.round || context?.exam?.round || '').toLowerCase();
  const resolvedSlot = Number(slot ?? context?.slot ?? context?.exam?.slot ?? NaN);
  const roundHint =
    Object.entries(DIFFICULTY_SLOT_HINTS).find(([key]) => resolvedRound.includes(key))?.[1] ||
    (Number.isFinite(resolvedSlot) ? (resolvedSlot <= 4 ? [1, 4] : resolvedSlot <= 7 ? [4, 7] : [7, 10]) : null);
  let difficultyFitScore = 3;
  const fitNotes = [];
  if (targetDifficulty != null) {
    const diff = Math.abs(estimatedDifficulty - targetDifficulty);
    difficultyFitScore = diff <= 1 ? 5 : diff <= 2 ? 4 : diff <= 3 ? 3 : diff <= 5 ? 2 : 1;
    fitNotes.push(`declared/target difficulty ${targetDifficulty} vs text estimate ${estimatedDifficulty} (${estimateDifficultyBand(estimatedDifficulty)})`);
  } else if (Number.isFinite(targetEloNumber) && targetEloNumber > 0) {
    fitNotes.push(`target Elo ${targetEloNumber} maps to estimated level ${estimateDifficultyBand(estimatedDifficulty)}`);
    difficultyFitScore = estimatedDifficulty >= 6 ? 4 : 3;
  } else if (roundHint) {
    const inHint = estimatedDifficulty >= roundHint[0] && estimatedDifficulty <= roundHint[1];
    difficultyFitScore = inHint ? 4 : 3;
    fitNotes.push(`round/slot hint ${resolvedRound || `slot ${resolvedSlot}`} expects difficulty ~${roundHint[0]}-${roundHint[1]}; text estimate ${estimatedDifficulty}`);
  } else {
    fitNotes.push(`no explicit target difficulty or slot given; text estimate ${estimatedDifficulty}/10 (${estimateDifficultyBand(estimatedDifficulty)})`);
  }
  if (!plainStatement) difficultyFitScore = 1;
  dimensions.push({
    id: 'difficulty_fit',
    name: 'Difficulty fit',
    score: clampScore(difficultyFitScore),
    maxScore: 5,
    evidence: `Estimated difficulty ${estimatedDifficulty}/10 (${estimateDifficultyBand(estimatedDifficulty)}) from statement ${statementQuote} and solution ${solutionQuote}. ${fitNotes.join('; ')}. ${HUMAN_TEST_SOLVERS_NOTE}`,
  });

  // 7. Contest balance
  const resolvedContest = String(contest || context?.contest || context?.exam?.contest || context?.exam?.name || '');
  const examProblemCount = Number(context?.exam?.problemCount ?? context?.problemCount ?? NaN);
  const examTopics = Array.isArray(context?.exam?.topics)
    ? context.exam.topics
    : Array.isArray(context?.examProblems)
      ? context.examProblems.map((item) => item?.topic).filter(Boolean)
      : [];
  const topicName = String(topic || context?.topic || '').trim();
  let balanceScore = 3;
  const balanceNotes = [];
  if (resolvedContest || resolvedRound || Number.isFinite(resolvedSlot)) {
    balanceNotes.push(
      `format context: ${[resolvedContest, resolvedRound, Number.isFinite(resolvedSlot) ? `slot ${resolvedSlot}` : ''].filter(Boolean).join(', ') || 'supplied'}`
    );
    balanceScore = 3;
    if (Number.isFinite(resolvedSlot) && Number.isFinite(examProblemCount) && examProblemCount > 0) {
      const position = resolvedSlot / examProblemCount;
      if (position <= 0.4 && estimatedDifficulty <= 4) balanceScore = 4;
      else if (position > 0.7 && estimatedDifficulty >= 6) balanceScore = 4;
      else if (position <= 0.4 && estimatedDifficulty >= 8) balanceScore = 2;
      else if (position > 0.7 && estimatedDifficulty <= 2) balanceScore = 2;
      balanceNotes.push(`slot ${resolvedSlot}/${examProblemCount} sits at ${Math.round(position * 100)}% of the contest`);
    }
    if (topicName && examTopics.length) {
      const normalizedTopic = topicName.toLowerCase();
      const sameTopic = examTopics.filter((item) => String(item || '').toLowerCase() === normalizedTopic).length;
      if (sameTopic >= 3) {
        balanceScore -= 1;
        balanceNotes.push(`topic ${topicName} already appears ${sameTopic} times in the contest`);
      } else if (examTopics.includes(topicName)) {
        balanceNotes.push(`topic ${topicName} appears once elsewhere; check variety`);
      } else {
        balanceScore += 1;
        balanceNotes.push(`topic ${topicName} adds variety to the contest mix`);
      }
    }
    if (!balanceNotes.some((note) => note.includes('slot') || note.includes('topic'))) {
      balanceNotes.push('no slot map or full contest topic list supplied; check the contest as a whole before final placement');
    }
  } else {
    balanceNotes.push('no contest, round or slot context supplied; cannot judge balance within a full contest');
  }
  if (!plainStatement) balanceScore = 1;
  dimensions.push({
    id: 'contest_balance',
    name: 'Contest balance',
    score: clampScore(balanceScore),
    maxScore: 5,
    evidence: `Statement ${statementQuote}; ${balanceNotes.join('; ')}. Difficulty is an estimate and needs human test-solvers from the target audience.`,
  });

  const scoreMap = {};
  for (const dimension of dimensions) {
    scoreMap[dimension.id] = {
      score: dimension.score,
      maxScore: dimension.maxScore,
      evidence: dimension.evidence,
    };
  }
  const overall = Number(
    (dimensions.reduce((sum, dimension) => sum + dimension.score, 0) / dimensions.length).toFixed(1)
  );
  const strengths = dimensions
    .filter((dimension) => dimension.score >= 4)
    .map((dimension) => dimension.name);
  const weaknesses = dimensions
    .filter((dimension) => dimension.score <= 2)
    .map((dimension) => dimension.name);
  if (routineFormulaPlugin && !weaknesses.includes('Routine formula plug-in')) {
    weaknesses.push('Routine formula plug-in');
  }
  const recommendedFixes = [];
  if (routineFormulaPlugin) {
    recommendedFixes.push(
      'Replace the one-line formula plug-in with a genuine twist, added constraint or non-obvious connection; do not rate a direct theorem substitution as a ~1500 Elo problem.'
    );
  }
  if (scoreMap.clarity.score < 4) recommendedFixes.push('Tighten the statement: define quantifiers/domain, remove vague words and drop unused givens.');
  if (scoreMap.novelty.score <= 2) recommendedFixes.push('Replace an Exact copy and strengthen a Near copy or Same core trick with new words with a genuinely different mechanism, connection or use.');
  if (scoreMap.surprise.score < 3) recommendedFixes.push('Add a genuine structural observation or aha so the solution is less routine.');
  if (scoreMap.solution_quality.score < 4) recommendedFixes.push('Complete and verify the solution: close gaps, remove hand-waving and state the answer clearly.');
  if (scoreMap.approachability.score < 3) recommendedFixes.push('Lower the skill floor or widen the entry point so strong solvers can start without obscure knowledge.');
  if (scoreMap.difficulty_fit.score < 3) recommendedFixes.push('Recheck the target round/slot and testsolve with the intended audience before placing it.');
  if (scoreMap.contest_balance.score < 3) recommendedFixes.push('Check the whole contest mix, timing and difficulty curve; move or replace the problem if it duplicates a slot role.');

  const band = overall >= 4.2 ? 'strong candidate' : overall >= 3.2 ? 'promising draft with fixes' : 'needs substantial revision';
  const summary = `${band} (${overall}/5 average across 7 dimensions).${
    strengths.length ? ` Strengths: ${strengths.join(', ')}.` : ''
  }${weaknesses.length ? ` Weaknesses: ${weaknesses.join(', ')}.` : ''}${
    collision?.note ? ` Novelty check: ${collision.note}` : ''
  } ${HUMAN_TEST_SOLVERS_NOTE}`;

  return {
    dimensions,
    dimensionList: dimensions,
    scores: scoreMap,
    overallScore: overall,
    overallMaxScore: 5,
    overallBand: band,
    summary,
    strengths,
    weaknesses,
    recommendedFixes,
    requiresHumanTestSolvers: true,
    humanTestSolversNote: HUMAN_TEST_SOLVERS_NOTE,
    difficultyEstimate: {
      score: estimatedDifficulty,
      scale: '1-10',
      band: estimateDifficultyBand(estimatedDifficulty),
      isEstimate: true,
      note: HUMAN_TEST_SOLVERS_NOTE,
    },
    gettableEstimate: {
      estimate: gettableEstimate,
      skillFloor,
      skillCeiling,
      isEstimate: true,
      note: HUMAN_TEST_SOLVERS_NOTE,
    },
    noveltyCheck: collision
      ? {
          verdict: collision.verdict || null,
          note: collision.note || null,
          closeCount: collision.closeCount ?? 0,
          matches: (collision.matches || []).slice(0, 5).map((match) => ({
            source: match.source || match.sourceKind || null,
            contest: match.contest || null,
            year: match.year || null,
            round: match.round || null,
            problemNumber: match.problemNumber ?? match.code ?? null,
            sourceUrl: match.sourceUrl || match.url || null,
            matchLabel: collisionLabelForMatch(match),
          })),
        }
      : null,
    evidence: {
      statement: statementQuote,
      solution: solutionQuote,
      techniqueTags: tags,
      answerSupplied: Boolean(String(answer || '').trim()),
      routineFormulaPlugin,
    },
    rubricDimensions: QUALITY_DIMENSION_IDS,
    scoringNote:
      'Scores are heuristic estimates from the text. Ground every judgment in the quoted statement/solution evidence; human test-solvers from the target audience are required to confirm difficulty and gettable quality.',
  };
}

/* -------------------------------------------------------------------------- */
/* Originality Gate helpers (generator has no access to retrieved corpus rows) */
/* -------------------------------------------------------------------------- */

const KNOWLEDGE_SUMMARY = PROBLEM_KNOWLEDGE_POINTS.map((entry) => `- ${entry.point}`).join('\n');

export function isRejectionMatch(match) {
  if (!match) return false;
  const raw = match.matchType || match.classification;
  if (raw) return COLLISION_REJECTION_SET.has(raw);
  return collisionLabelForMatch(match) === COLLISION_LABELS[COLLISION_TYPES.EXACT_COPY];
}

export function buildIdeationGeneratorMessages({ message = '', context = {}, attempt = 1 } = {}) {
  const page = String(context?.page || '').split(/[?#]/)[0] || '/scout';
  const system = `You are Scout's mathematical problem ideator. Work only from the member's request and the guidance below.

Isolation rule: No external corpus rows, external solutions or collision-checker results are provided to you. Do not claim you searched an archive. A separate server-side collision check will compare your candidate to the workspace and the local contest archive after you write it. Only an exact copy is blocked; for a near copy or same core trick with new words, state what is new (a new mechanism, connection or use) rather than only changing wording or numbers. Do not copy or reskin a known contest problem, and do not present an idea as globally original. Never include internal gate policy wording or analog-count boilerplate in any candidate field or reply.

Quality guidance:
${CONTEST_RUBRIC_GUIDANCE}

Important points about great and bad problems:
${KNOWLEDGE_SUMMARY}

Problem Audit skill reference:
${PROBLEM_AUDIT_GUIDANCE_TEXT}

Return valid JSON only, with no markdown fence:
Escape every LaTeX backslash inside JSON strings by doubling it, so commands like frac, le and pmod stay valid LaTeX after the JSON is parsed.
{"ideas":[{"title":"short title","statement":"complete problem statement with LaTeX where useful","solution":"complete solution sketch or full solution","answer":"final answer","topic":"Algebra|Geometry|Combinatorics|Number Theory|Other","difficulty":1,"mechanism":"one sentence naming the key trick or theorem","whatIsNew":"one explicit sentence saying which mechanism, connection or twist is new compared with standard folklore","setup":"one sentence setup","givens":"key givens/conditions","goal":"what is asked"}]}
Generate one strong candidate unless the member explicitly asks for more. Difficulty is 1-10. The statement must be self-contained, clear and free of unnecessary givens. The mechanism and whatIsNew fields must be specific, not generic phrases like "standard technique". Avoid one-line formula plug-ins: a problem solved by directly applying a standard theorem or substitution (for example a direct lifting-the-exponent LTE substitution on v_7(3^n + 4^n)) is a routine exercise, not a ~1500 Elo contest problem. Add a genuine constraint, connection or twist, or lower the claimed difficulty and Elo honestly.`;
  const rejectionNote =
    attempt > 1
      ? `\n\nAttempt ${attempt}: your previous candidate was rejected because it was an Exact copy of an existing problem. Produce a genuinely new mathematical core. Do not revise, reword or reskin the rejected idea.`
      : '';
  const user = `Member request:\n${String(message || '').trim()}\n\nPage: ${page}${rejectionNote}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * Models sometimes write single LaTeX backslashes inside JSON strings. Those
 * are invalid JSON escapes (\le, \pmod) and make JSON.parse reject the whole
 * idea; doubling only the invalid escapes keeps the JSON parseable without
 * changing valid escapes or already-doubled LaTeX.
 */
function repairJsonStringEscapes(source) {
  let output = '';
  let inString = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (!inString) {
      output += char;
      if (char === '"') inString = true;
      continue;
    }
    if (char === '"') {
      inString = false;
      output += char;
      continue;
    }
    if (char !== '\\') {
      if (char === '\n') output += '\\n';
      else if (char === '\r') output += '\\r';
      else if (char === '\t') output += '\\t';
      else output += char;
      continue;
    }
    const next = source[index + 1];
    if (next === undefined) {
      output += '\\\\';
      continue;
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(index + 2, index + 6))) {
      output += `\\u${source.slice(index + 2, index + 6)}`;
      index += 5;
      continue;
    }
    if ('"\\/bfnrt'.includes(next)) {
      output += `\\${next}`;
      index += 1;
      continue;
    }
    output += `\\\\${next}`;
    index += 1;
  }
  return output;
}

function parseJsonCandidate(candidate) {
  try {
    return JSON.parse(candidate);
  } catch {
    try {
      return JSON.parse(repairJsonStringEscapes(candidate));
    } catch {
      return null;
    }
  }
}

function extractFirstJsonObject(text) {
  const source = String(text || '');
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], source].filter(Boolean);
  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    const parsed = parseJsonCandidate(candidate.slice(start, end + 1));
    if (parsed) return parsed;
  }
  return null;
}

const looksLikeRawJson = (value) => {
  const text = String(value || '').trim();
  if (!text) return false;
  return /^[{[]/.test(text) || /^```(?:json)?/i.test(text) || /"(?:ideas|title|statement|solution)"\s*:/.test(text);
};

export function parseIdeationCandidates(raw, { max = 2 } = {}) {
  const rawText = typeof raw === 'string' ? raw : raw?.content || raw?.reply || '';
  const parsed = typeof raw === 'object' && raw && !Array.isArray(raw) ? raw : extractFirstJsonObject(rawText);
  let list = [];
  if (Array.isArray(parsed)) list = parsed;
  else if (Array.isArray(parsed?.ideas)) list = parsed.ideas;
  else if (Array.isArray(parsed?.candidates)) list = parsed.candidates;
  else if (parsed && typeof parsed === 'object') list = [parsed];
  const normalized = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const statement = String(entry.statement || entry.core || entry.idea || entry.problem || '').trim();
    if (!statement || looksLikeRawJson(statement)) continue;
    const solution = String(entry.solution || '').trim();
    const inference = inferExternalCoreFields({
      statement,
      solution,
      answer: entry.answer || '',
      techniqueTags: [],
    });
    const mechanism = String(entry.mechanism || entry.keyMechanism || inference.keyMechanism || '').trim();
    const whatIsNew = String(entry.whatIsNew || entry.what_is_new || entry.newMechanism || entry.new_mechanism || '').trim();
    normalized.push({
      title: String(entry.title || entry.name || '').trim() || 'New problem idea',
      statement,
      solution,
      answer: String(entry.answer || '').trim(),
      topic: String(entry.topic || '').trim() || 'Other',
      difficulty: Number(entry.difficulty) || null,
      mechanism,
      whatIsNew,
      setup: String(entry.setup || '').trim(),
      givens: String(entry.givens || '').trim(),
      goal: String(entry.goal || '').trim(),
    });
    if (normalized.length >= Math.max(1, Number(max) || 1)) break;
  }
  return normalized.slice(0, Math.max(1, Number(max) || 1));
}

/**
 * Runs generation -> isolated collision check -> reject/regenerate. The
 * generate callback only receives messages built by buildIdeationGeneratorMessages,
 * which never contain retrieved external statements or solutions.
 */
export async function runOriginalityGate({
  message = '',
  context = {},
  generate,
  collisionCheck,
  maxAttempts = 3,
  maxCandidates = 1,
} = {}) {
  if (typeof generate !== 'function' || typeof collisionCheck !== 'function') {
    throw new Error('runOriginalityGate requires generate and collisionCheck callbacks.');
  }
  const survivors = [];
  const rejected = [];
  const attempts = [];
  let rejectedCount = 0;
  let checkFailed = false;
  for (let attempt = 1; attempt <= Math.max(1, Number(maxAttempts) || 3); attempt += 1) {
    const messages = buildIdeationGeneratorMessages({ message, context, attempt });
    let raw;
    try {
      raw = await generate({ messages, attempt });
    } catch (error) {
      attempts.push({ attempt, generated: 0, rejected: 0, error: error?.message || String(error) });
      break;
    }
    const candidates = parseIdeationCandidates(raw, { max: maxCandidates });
    const attemptRecord = {
      attempt,
      generated: candidates.length,
      rejected: 0,
      matches: [],
    };
    let attemptSurvivors = 0;
    for (const candidate of candidates) {
      let check;
      try {
        check = await collisionCheck(candidate);
      } catch (error) {
        checkFailed = true;
        attemptRecord.error = 'COLLISION_CHECK_FAILED';
        check = {
          matches: [],
          closeCount: 0,
          verdict: 'check_failed',
          note: 'The collision check could not finish, so this idea was not approved.',
          error: 'COLLISION_CHECK_FAILED',
          message: error?.message || String(error),
        };
      }
      if (check?.error === 'COLLISION_CHECK_FAILED' || check?.verdict === 'check_failed') {
        checkFailed = true;
        attemptRecord.error = 'COLLISION_CHECK_FAILED';
        break;
      }
      const rejecting = (check?.matches || []).filter(isRejectionMatch);
      if (rejecting.length) {
        rejectedCount += 1;
        attemptRecord.rejected += 1;
        attemptRecord.matches.push(
          ...rejecting.slice(0, 2).map((match) => ({
            matchType: match.matchType,
            sourceUrl: match.sourceUrl || match.url || null,
            contest: match.contest || null,
            year: match.year || null,
          }))
        );
        rejected.push({
          attempt,
          matchType: rejecting[0].matchType,
          match: rejecting[0],
          candidate: {
            title: candidate.title,
            topic: candidate.topic,
          },
        });
        continue;
      }
      const closestAnalogs = (check?.matches || [])
        .filter((match) => match.sourceKind === 'external_corpus' && match.sourceUrl)
        .slice(0, 3);
      const collisionNote = check?.note || NO_CLOSE_MATCH_NOTE;
      const newMechanismStatement =
        candidate.whatIsNew ||
        `New mechanism: ${candidate.mechanism || 'a fresh combination of the setup and solution idea'} (this candidate passed the archive collision check, which is not proof of global originality).`;
      survivors.push({
        ...candidate,
        whatIsNew: newMechanismStatement,
        closestAnalogs,
        collision: {
          verdict: check?.verdict || (check?.closeCount ? 'close_match_found' : 'no_close_match'),
          note: collisionNote,
          closeCount: check?.closeCount ?? 0,
          noteIsBounded: true,
          extracted: check?.extracted || null,
        },
      });
      attemptSurvivors += 1;
    }
    attempts.push(attemptRecord);
    if (checkFailed || attemptSurvivors > 0) break;
  }
  return {
    survivors,
    rejected,
    rejectedCount,
    attempts,
    exhausted: survivors.length === 0,
    checkFailed,
    ...(checkFailed ? { error: 'COLLISION_CHECK_FAILED' } : {}),
    note: survivors.length
      ? survivors[0]?.collision?.note || NO_CLOSE_MATCH_NOTE
      : checkFailed
        ? 'The collision check could not finish, so no idea was approved.'
        : `${NO_CLOSE_MATCH_NOTE} No candidate passed the collision check.`,
  };
}

export function formatOriginalityGateResult(gateResult = {}) {
  const survivors = Array.isArray(gateResult.survivors) ? gateResult.survivors : [];
  const rejectedCount = Number(gateResult.rejectedCount) || 0;
  const sources = [];
  const allowedIds = [];
  if (!survivors.length) {
    const attempts = Math.max(1, gateResult.attempts?.length || 1);
    if (gateResult.checkFailed || gateResult.error === 'COLLISION_CHECK_FAILED') {
      return {
        reply: 'I could not verify this idea because the collision check did not finish. Try again in a moment.',
        sources,
        allowedIds,
      };
    }
    return {
      reply: `I could not produce a new idea after ${attempts} attempt${attempts === 1 ? '' : 's'}.${rejectedCount ? ' Each candidate was an Exact copy of an existing problem.' : ''} Try a different theme or target level.`,
      sources,
      allowedIds,
    };
  }
  const lines = [];
  let citationIndex = 0;
  survivors.forEach((survivor, survivorIndex) => {
    if (survivorIndex > 0) lines.push('', '---', '');
    if (survivor.title) lines.push(`**${survivor.title}**`, '');
    lines.push(String(survivor.statement || '').trim());
    if (survivor.answer) lines.push('', `**Answer:** ${String(survivor.answer).trim()}`);
    if (survivor.solution) lines.push('', `**Solution:** ${String(survivor.solution).trim()}`);
    lines.push('', `**What is new:** ${String(survivor.whatIsNew || survivor.mechanism || 'a fresh mathematical core').trim()}`);
    if (survivor.mechanism) lines.push(`**Key mechanism:** ${String(survivor.mechanism).trim()}`);
    const note = stripInternalPolicyWording(survivor.collision?.note || '').trim() || NO_CLOSE_MATCH_NOTE;
    lines.push('', `**Collision check:** ${note}`);
    const analogs = Array.isArray(survivor.closestAnalogs) ? survivor.closestAnalogs : [];
    if (analogs.length) {
      lines.push('', '**Closest analog in the checked archive:**');
      for (const analog of analogs) {
        citationIndex += 1;
        const meta = [analog.contest, analog.year, analog.round, analog.problemNumber != null ? `#${analog.problemNumber}` : '']
          .filter((part) => part !== undefined && part !== null && String(part).trim() !== '')
          .join(' ');
        const url = String(analog.sourceUrl || analog.url || '');
        if (!url) continue;
        sources.push({
          label: `${analog.contest || 'Archive'} ${analog.year || ''}`.trim().slice(0, 40),
          title: `${meta}${analog.keyMechanism ? `: ${analog.keyMechanism}` : ''}`.slice(0, 160),
          snippet: `${(analog.techniqueTags || []).join(', ') || 'Archive problem'} · ${collisionLabelForMatch(analog)}`.slice(0, 200),
          path: url.slice(0, 200),
          sourceKind: 'external_corpus',
        });
        lines.push(`[${citationIndex}] ${meta || url} — ${collisionLabelForMatch(analog)}`);
      }
    }
  });
  return { reply: stripInternalPolicyWording(lines.join('\n').trim()), sources, allowedIds };
}

export default {
  COLLISION_TYPES,
  COLLISION_REJECTION_TYPES,
  COLLISION_LABELS,
  collisionLabel,
  collisionLabelForMatch,
  presentCollisionResult,
  NO_CLOSE_MATCH_PHRASE,
  NO_CLOSE_MATCH_NOTE,
  extractCollisionFeatures,
  classifyCollisionMatch,
  buildCollisionMatches,
  findSimilarProblems,
  scoreProblemQuality,
  buildIdeationGeneratorMessages,
  parseIdeationCandidates,
  runOriginalityGate,
  formatOriginalityGateResult,
  isRejectionMatch,
  HUMAN_TEST_SOLVERS_NOTE,
  QUALITY_DIMENSION_IDS,
};
