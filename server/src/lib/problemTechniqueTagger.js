// Hidden technique tagging for workspace problems and external corpus rows.
//
// The deterministic inference in mathTechniqueTags.js works offline. When a
// model caller is supplied, the tagger asks for a strict JSON object and merges
// the model's canonical tags with the inferred tags. It never writes to the
// database; scripts/tag-problem-techniques.ts and the ingestion scripts own
// persistence.

import {
  inferTechniqueTagsFromText,
  normalizeHiddenTags,
  techniqueTaxonomyPrompt,
} from './mathTechniqueTags.js';

const clampText = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const clampInt = (value, min, max) => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(min, Math.min(max, Math.round(number)));
};

const DIFFICULTY_ELO_ANCHORS = [900, 1050, 1200, 1325, 1450, 1575, 1725, 1900, 2100, 2350];

/** Approximate Elo anchor from a 1-10 difficulty when the model gives no Elo. */
export function eloAnchorFromDifficulty(difficulty) {
  const d = clampInt(difficulty, 1, 10);
  return d == null ? null : DIFFICULTY_ELO_ANCHORS[d - 1];
}

/** Rough step count from solution paragraphs/sentences when no model runs. */
export function estimateSolutionStepCount(solution) {
  const text = String(solution ?? '').trim();
  if (!text) return null;
  const paragraphs = text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  const sentences = text.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  return Math.max(1, Math.min(20, Math.max(paragraphs.length, Math.ceil(sentences.length / 2))));
}

/** Rough computational heaviness from solution length when no model runs. */
export function estimateComputationalHeaviness(record = {}) {
  const solution = String(record.solution ?? '').trim();
  if (!solution) return null;
  if (solution.length < 320) return 'low';
  if (solution.length < 900) return 'medium';
  return 'high';
}

/** Approximate 1-10 difficulty from solution length, steps and tag count. */
export function estimateApproxDifficulty(record = {}) {
  const statement = String(record.statement ?? record.latex ?? '');
  const solution = String(record.solution ?? '');
  const steps = record.solutionStepCount ?? estimateSolutionStepCount(solution);
  const tags = normalizeHiddenTags(record.techniqueTags ?? record.hiddenTags);
  let score = 3;
  if (steps != null && steps >= 2) score += 1;
  if (steps != null && steps >= 4) score += 1;
  if (steps != null && steps >= 6) score += 1;
  if (statement.length > 350) score += 1;
  if (solution.length > 900) score += 1;
  if (tags.length >= 3) score += 1;
  return Math.max(1, Math.min(10, score));
}

/** Extract the first JSON object from a model reply, including fenced JSON. */
export function extractJsonObject(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], text].filter(Boolean);
  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      const parsed = JSON.parse(candidate.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/** Parse and normalize the model's JSON tagging reply. */
export function parseTechniqueTaggingResponse(raw) {
  const parsed = extractJsonObject(raw) || {};
  const tags = normalizeHiddenTags(
    parsed.techniqueTags ?? parsed.hiddenTags ?? parsed.technique_tags ?? parsed.tags,
    { limit: 12 }
  );
  const difficulty = clampInt(parsed.difficulty, 1, 10);
  const eloAnchor =
    clampInt(parsed.eloAnchor ?? parsed.elo_anchor, 800, 2800) ??
    eloAnchorFromDifficulty(difficulty);
  const steps = clampInt(
    parsed.solutionStepCount ?? parsed.solution_step_count ?? parsed.steps,
    0,
    60
  );
  const heavinessRaw = String(
    parsed.computationalHeaviness ?? parsed.computational_heaviness ?? parsed.heaviness ?? ''
  )
    .toLowerCase()
    .trim();
  const computationalHeaviness = ['low', 'medium', 'high'].includes(heavinessRaw)
    ? heavinessRaw
    : null;
  return {
    techniqueTags: tags,
    difficulty,
    eloAnchor,
    abstractCore: clampText(parsed.abstractCore ?? parsed.abstract_core ?? parsed.abstract, 4000),
    keyMechanism: clampText(parsed.keyMechanism ?? parsed.key_mechanism ?? parsed.mechanism, 2000),
    solutionStepCount: steps,
    computationalHeaviness,
  };
}

/** Build the strict JSON tagging prompt for one problem. */
export function buildTechniqueTaggingMessages(problem = {}) {
  const statement = String(problem.statement ?? problem.latex ?? '').slice(0, 12000);
  const solution = String(problem.solution ?? '').slice(0, 12000);
  const answer = String(problem.answer ?? '').slice(0, 1000);
  const topics = Array.isArray(problem.topics)
    ? problem.topics.join(', ')
    : String(problem.topics ?? '');
  const header = [
    problem.contest ? `Contest: ${problem.contest}` : '',
    problem.year ? `Year: ${problem.year}` : '',
    problem.round ? `Round: ${problem.round}` : '',
    topics ? `Public topics: ${topics}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return [
    {
      role: 'system',
      content: `You tag math contest problems for an internal search index.
Return JSON only with this shape:
{"techniqueTags":["..."],"difficulty":1,"eloAnchor":1500,"abstractCore":"one sentence","keyMechanism":"one sentence","solutionStepCount":3,"computationalHeaviness":"low"}
Rules:
- techniqueTags must name the formulas, theorems and methods needed to solve the problem. Prefer canonical tags from the taxonomy below. Add at most 8 tags. Do not use broad public topics such as Algebra or Geometry as technique tags.
- difficulty is an integer from 1 to 10. eloAnchor is an approximate Elo rating from 800 to 2800.
- abstractCore states the mathematical core in one sentence. keyMechanism states the key trick or theorem in one sentence.
- solutionStepCount is the number of main solution steps. computationalHeaviness is low, medium or high.
- Use only facts supported by the statement and solution. Do not invent a contest, answer or theorem.
Taxonomy:
${techniqueTaxonomyPrompt()}`,
    },
    {
      role: 'user',
      content: [
        header,
        `Statement:\n${statement}`,
        solution ? `Solution:\n${solution}` : '',
        answer ? `Answer:\n${answer}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

const mergeTags = (...lists) =>
  normalizeHiddenTags(lists.flatMap((list) => (Array.isArray(list) ? list : [])), { limit: 30 });

const modelReplyText = (response) => {
  if (typeof response === 'string') return response;
  if (typeof response?.content === 'string') return response.content;
  if (typeof response?.choices?.[0]?.message?.content === 'string') {
    return response.choices[0].message.content;
  }
  return '';
};

/**
 * Tag one external corpus record. Existing techniqueTags and deterministic
 * inference are always kept; a model reply can add canonical tags and fill
 * abstractCore, keyMechanism, Elo and solution metadata.
 */
export async function tagExternalProblemRecord(record = {}, { callModel = null, useModel = false } = {}) {
  const sourceText = [
    record.statement,
    record.solution,
    record.answer,
    Array.isArray(record.topics) ? record.topics.join(' ') : record.topics,
  ]
    .filter(Boolean)
    .join('\n');
  const inferred = inferTechniqueTagsFromText(sourceText);
  const existing = normalizeHiddenTags(record.techniqueTags ?? record.hiddenTags);
  let model = null;
  let warning = '';
  if (useModel && typeof callModel === 'function') {
    try {
      const response = await callModel({
        messages: buildTechniqueTaggingMessages(record),
        temperature: 0.1,
        maxTokens: 500,
        thinking: false,
      });
      model = parseTechniqueTaggingResponse(modelReplyText(response));
    } catch (error) {
      warning = `Model tagging failed: ${error?.message || error}`;
    }
  }
  const techniqueTags = mergeTags(model?.techniqueTags, existing, inferred);
  const solutionStepCount =
    record.solutionStepCount ??
    model?.solutionStepCount ??
    estimateSolutionStepCount(record.solution);
  const difficulty =
    clampInt(record.difficulty, 1, 10) ??
    model?.difficulty ??
    estimateApproxDifficulty({ ...record, techniqueTags, solutionStepCount });
  const eloAnchor =
    record.eloAnchor ?? model?.eloAnchor ?? eloAnchorFromDifficulty(difficulty);
  return {
    ...record,
    techniqueTags,
    difficulty,
    eloAnchor,
    abstractCore:
      clampText(record.abstractCore, 4000) ||
      model?.abstractCore ||
      clampText(record.statement, 600),
    keyMechanism: clampText(record.keyMechanism, 2000) || model?.keyMechanism || '',
    solutionStepCount,
    computationalHeaviness:
      record.computationalHeaviness ??
      model?.computationalHeaviness ??
      estimateComputationalHeaviness(record),
    taggingSource: model ? 'model' : 'heuristic',
    ...(warning ? { taggingWarning: warning } : {}),
  };
}

/**
 * Tag one workspace Problem row. Only hiddenTags are returned for persistence;
 * the author's public topics and difficulty are never overwritten.
 */
export async function tagTenantProblemRecord(problem = {}, { callModel = null, useModel = false } = {}) {
  const sourceText = [
    problem.statement ?? problem.latex,
    problem.solution,
    problem.answer,
    Array.isArray(problem.topics) ? problem.topics.join(' ') : problem.topics,
  ]
    .filter(Boolean)
    .join('\n');
  const inferred = inferTechniqueTagsFromText(sourceText);
  const existing = normalizeHiddenTags(problem.hiddenTags);
  let model = null;
  let warning = '';
  if (useModel && typeof callModel === 'function') {
    try {
      const response = await callModel({
        messages: buildTechniqueTaggingMessages(problem),
        temperature: 0.1,
        maxTokens: 500,
        thinking: false,
      });
      model = parseTechniqueTaggingResponse(modelReplyText(response));
    } catch (error) {
      warning = `Model tagging failed: ${error?.message || error}`;
    }
  }
  return {
    hiddenTags: mergeTags(model?.techniqueTags, existing, inferred),
    taggingSource: model ? 'model' : 'heuristic',
    suggestedDifficulty:
      model?.difficulty ??
      estimateApproxDifficulty({ ...problem, hiddenTags: mergeTags(model?.techniqueTags, existing, inferred) }),
    ...(warning ? { taggingWarning: warning } : {}),
  };
}

export default {
  eloAnchorFromDifficulty,
  extractJsonObject,
  parseTechniqueTaggingResponse,
  buildTechniqueTaggingMessages,
  tagExternalProblemRecord,
  tagTenantProblemRecord,
};
