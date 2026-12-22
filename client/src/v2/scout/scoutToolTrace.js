// Human labels and one-line details for Scout's inline tool rows.
// Labels must describe what the tool actually did: open_* and navigate only
// offer a destination, and draft_problem only prepares a draft card.

const MEMORY_LABEL_ACRONYMS = {
  nt: 'NT', elo: 'Elo', latex: 'LaTeX', tex: 'TeX', aops: 'AoPS',
  url: 'URL', pdf: 'PDF', gcd: 'GCD', lcm: 'LCM',
};
const MEMORY_LABEL_WORDS = { geom: 'geometry', geo: 'geometry' };

/** Turn a raw snake_case memory key into a short readable label. */
export const humanizeMemoryLabel = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (!words.length) return '';
  return words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (MEMORY_LABEL_ACRONYMS[lower]) return MEMORY_LABEL_ACRONYMS[lower];
      if (MEMORY_LABEL_WORDS[lower]) return MEMORY_LABEL_WORDS[lower];
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
};

export const TOOL_LABELS = {
  search_problems: 'Searched the workspace inventory',
  search_external_problems: 'Searched the external problem corpus',
  find_similar_problems: 'Ran the collision checker',
  score_problem_quality: 'Scored problem quality',
  get_problem: 'Read problem',
  get_problems: 'Read problems',
  open_problem: 'Offered problem',
  open_review: 'Offered review page',
  navigate: 'Offered page',
  get_exam: 'Read exam',
  list_exams: 'Listed exams',
  leaderboard: 'Read leaderboard',
  inbox_overview: 'Read inbox overview',
  workspace_overview: 'Read workspace overview',
  review_state: 'Read review state',
  workspace_priorities: 'Read workspace priorities',
  web_search: 'Searched the web',
  toggle_sidebar: 'Toggled the sidebar',
  open_live_chat: 'Opened live chat',
  set_ui_theme: 'Changed the theme',
  draft_problem: 'Prepared a draft',
  propose_problem_edit: 'Proposed a draft edit',
  ask_questions: 'Asked questions',
  save_memory: 'Saved a memory note',
  list_memory: 'Listed memory notes',
  delete_memory: 'Deleted a memory note',
};

// Present-tense labels for a task that is still running. AI Elements Task
// titles say what the agent is doing, then what it did.
export const TOOL_RUNNING_LABELS = {
  search_problems: 'Searching the workspace inventory',
  search_external_problems: 'Searching the external problem corpus',
  find_similar_problems: 'Running the collision checker',
  score_problem_quality: 'Scoring problem quality',
  get_problem: 'Reading problem',
  get_problems: 'Reading active inventory...',
  open_problem: 'Offering problem',
  open_review: 'Offering review page',
  navigate: 'Offering page',
  get_exam: 'Reading exam',
  list_exams: 'Listing exams',
  leaderboard: 'Reading leaderboard',
  inbox_overview: 'Reading inbox overview',
  workspace_overview: 'Reading workspace overview',
  review_state: 'Reading review state',
  workspace_priorities: 'Reading workspace priorities',
  web_search: 'Searching the web',
  toggle_sidebar: 'Toggling the sidebar',
  open_live_chat: 'Opening live chat',
  set_ui_theme: 'Changing the theme',
  draft_problem: 'Preparing a draft',
  propose_problem_edit: 'Proposing a draft edit',
  ask_questions: 'Asking questions',
  save_memory: 'Saving a memory note',
  list_memory: 'Listing memory notes',
  delete_memory: 'Deleting a memory note',
};

const countOf = (call) => {
  if (Number.isFinite(Number(call?.resultCount))) return Number(call.resultCount);
  const output = call?.output;
  for (const key of ['results', 'matches', 'rows', 'notes', 'exams', 'problems', 'entries', 'items', 'threads', 'top']) {
    if (Array.isArray(output?.[key])) return output[key].length;
  }
  if (Number.isFinite(Number(output?.count))) return Number(output.count);
  return null;
};

const countLabel = (count, noun = 'result') => {
  if (count == null) return '';
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
};

// The visible reply is its text segments interleaved with tool rows, then the
// final reply. Copy and LaTeX extraction use the whole visible text.
export const messageText = (trace, content = '') => {
  const parts = (Array.isArray(trace?.timeline) ? trace.timeline : [])
    .filter((item) => item?.kind === 'text' && item.text)
    .map((item) => item.text);
  if (content) parts.push(content);
  return parts.join('\n\n');
};

export const toolLabel = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  if (name === 'set_ui_theme') {
    const preference = String(input.preference || '').toLowerCase();
    if (preference === 'dark') return 'Changed the theme to dark';
    if (preference === 'light') return 'Changed the theme to light';
    if (preference === 'system') return 'Changed the theme to system';
    if (preference === 'toggle') return 'Toggled the theme';
    return TOOL_LABELS.set_ui_theme;
  }
  if (name === 'get_problems') {
    const count = countOf(call);
    return count == null ? TOOL_LABELS.get_problems : `Read ${count} problem${count === 1 ? '' : 's'}`;
  }
  if (name === 'get_problem' || name === 'open_problem' || name === 'open_review') {
    const reference = String(input.reference || '').trim();
    return reference ? `${TOOL_LABELS[name]} ${reference.slice(0, 40)}` : TOOL_LABELS[name];
  }
  if (name === 'ask_questions') {
    const count = countOf(call);
    return count == null ? TOOL_LABELS.ask_questions : `Asked ${count} question${count === 1 ? '' : 's'}`;
  }
  if (name === 'navigate') {
    const page = String(input.page || '').trim();
    return page ? `Offered page: ${page.slice(0, 60)}` : TOOL_LABELS.navigate;
  }
  return TOOL_LABELS[name] || name || 'Used a tool';
};

export const toolRunningLabel = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  const base = TOOL_RUNNING_LABELS[name] || name || 'Using a tool';
  if (name === 'set_ui_theme') {
    const preference = String(input.preference || '').toLowerCase();
    if (preference === 'dark') return 'Changing the theme to dark';
    if (preference === 'light') return 'Changing the theme to light';
    if (preference === 'system') return 'Changing the theme to system';
    if (preference === 'toggle') return 'Toggling the theme';
    return base;
  }
  if (name === 'get_problems') {
    const scope = String(input.scope || 'active').trim().toLowerCase();
    if (scope === 'archived') return 'Reading archived problems...';
    if (scope === 'all') return 'Reading all problems...';
    return TOOL_RUNNING_LABELS.get_problems;
  }
  if (name === 'get_problem' || name === 'open_problem' || name === 'open_review') {
    const reference = String(input.reference || '').trim();
    return reference ? `${base} ${reference.slice(0, 40)}` : base;
  }
  if (name === 'navigate') {
    const page = String(input.page || '').trim();
    return page ? `Offering page: ${page.slice(0, 60)}` : base;
  }
  return base;
};

const sourceHref = (source) => String(source?.path || source?.url || source?.href || '').trim();
const sourceKey = (source) => `${sourceHref(source)}|${String(source?.label || '')}|${String(source?.title || '')}`;

/** Task title: present tense while running, past tense with the target when done. */
export const toolStepTitle = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  const running = call?.phase === 'start';
  const base = running ? toolRunningLabel(call) : toolLabel(call);
  if (running) return base;
  if (call?.error && /No mathematical problem/i.test(String(call.error))) {
    return String(call.error).split('.')[0].trim() || base;
  }
  if (name === 'web_search') {
    const query = String(input.query || '').trim();
    return query ? `${base} for ${query}` : base;
  }
  if (name === 'search_problems' || name === 'find_similar_problems' || name === 'search_external_problems') {
    const target = String(input.query || input.topic || '').trim();
    return target ? `${base} for ${target}` : base;
  }
  return base;
};

/** Return a failed tool's reason only when it is plain user-facing text. */
export const toolErrorDetail = (call) => {
  const raw = String(call?.error || '').trim();
  if (!raw || /^[A-Z][A-Z0-9_]+(?:\s*:.*)?$/.test(raw)) return '';
  return raw;
};

/** Current nested step shown under a search task while it is running. */
export const toolActiveStep = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  if (name === 'web_search') {
    const query = String(input.query || '').trim();
    return query ? `Searching for ${query}` : 'Searching for sources';
  }
  if (name === 'search_problems') {
    const target = String(input.query || input.topic || '').trim();
    return target ? `Searching for ${target}` : 'Searching for matching problems';
  }
  if (name === 'find_similar_problems') {
    const target = String(input.query || input.topic || '').trim();
    return target ? `Looking for problems like ${target}` : 'Looking for similar problems';
  }
  if (name === 'search_external_problems') {
    const target = String(input.query || input.topic || '').trim();
    return target ? `Searching external corpus for ${target}` : 'Searching the external problem corpus';
  }
  return '';
};

const EDIT_FIELD_NAMES = ['statement', 'answer', 'solution', 'tags', 'difficulty'];

const editFieldNames = (call) => {
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  const outputFields = call?.output?.fields && typeof call.output.fields === 'object' && !Array.isArray(call.output.fields)
    ? Object.keys(call.output.fields)
    : [];
  const raw = Array.isArray(call?.fields)
    ? call.fields
    : outputFields.length
      ? outputFields
      : Array.isArray(input.fields)
        ? input.fields
        : Object.keys(input);
  const seen = new Set();
  return raw
    .map((field) => String(field || '').trim())
    .filter((field) => {
      if (!EDIT_FIELD_NAMES.includes(field) || seen.has(field)) return false;
      seen.add(field);
      return true;
    });
};

export const toolStepChips = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  if (name === 'propose_problem_edit') {
    if (call?.phase === 'start') return [];
    return editFieldNames(call);
  }
  if (name === 'draft_problem') {
    return [
      String(input.topic || '').trim(),
      input.difficulty != null ? `difficulty ${input.difficulty}/10` : '',
    ].filter(Boolean);
  }
  if (name === 'search_problems') {
    return [
      String(input.topic || '').trim(),
      String(input.stage || '').trim(),
      input.elo_min != null ? `Elo ≥ ${input.elo_min}` : '',
      input.elo_max != null ? `Elo ≤ ${input.elo_max}` : '',
      input.difficulty_min != null ? `Difficulty ≥ ${input.difficulty_min}/10` : '',
      input.difficulty_max != null ? `Difficulty ≤ ${input.difficulty_max}/10` : '',
    ].filter(Boolean);
  }
  if (name === 'search_external_problems') {
    return [
      String(input.topic || '').trim(),
      (input.eloMin ?? input.elo_min) != null ? `Elo ≥ ${input.eloMin ?? input.elo_min}` : '',
      (input.eloMax ?? input.elo_max) != null ? `Elo ≤ ${input.eloMax ?? input.elo_max}` : '',
    ].filter(Boolean);
  }
  if (name === 'save_memory' || name === 'delete_memory') {
    return [humanizeMemoryLabel(input.key)].filter(Boolean);
  }
  return [];
};

export const toolStepMeta = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  const count = countOf(call);
  if (name === 'list_memory') return [countLabel(count, 'note')].filter(Boolean);
  if (name === 'web_search' || name === 'search_problems' || name === 'search_external_problems' || name === 'find_similar_problems') {
    return [countLabel(count)].filter(Boolean);
  }
  if (name === 'get_exam' || name === 'review_state') return [String(input.reference || '').trim()].filter(Boolean);
  return [];
};

const linkFromRow = (row) => {
  const href = String(row?.sourceUrl || row?.url || row?.path || row?.link || (row?.id ? `/problem/${row.id}` : '')).trim();
  if (!href) return null;
  let label = String(
    row?.label || row?.code || row?.displayId || (row?.contest ? `${row.contest} ${row.year || ''}`.trim() : '')
  ).trim();
  if (!label && /^https?:\/\//i.test(href)) {
    try { label = new URL(href).hostname.replace(/^www\./, ''); } catch { /* keep empty label */ }
  }
  const corpusTitle = row?.contest
    ? `${row.contest} ${row.year || ''} ${row.round || ''}${row.slot != null ? ` #${row.slot}` : ''}${
        row.keyMechanism ? ` — ${row.keyMechanism}` : ''
      }`
    : '';
  const title = String(row?.title || row?.reason || row?.snippet || row?.statement || corpusTitle).trim();
  return { href, label, title };
};

const stepLinks = (call, sources, used) => {
  const name = call?.toolName || '';
  const output = call?.output;
  const liveRows = Array.isArray(output?.results)
    ? output.results
    : Array.isArray(output?.rows)
      ? output.rows
      : Array.isArray(output?.priorities)
        ? output.priorities
        : Array.isArray(output?.matches)
          ? output.matches
          : [];
  const storedRows = Array.isArray(call?.links) ? call.links : [];
  let rows = storedRows.map(linkFromRow).filter(Boolean);
  if (!rows.length) rows = liveRows.map(linkFromRow).filter(Boolean);
  if (!rows.length) {
    const list = Array.isArray(sources) ? sources : [];
    const external = (source) => /^https?:\/\//i.test(sourceHref(source));
    const internal = (source) => /^\/(?:problem|review)\//i.test(sourceHref(source));
    let matched = [];
    if (name === 'web_search' || name === 'search_external_problems') matched = list.filter(external);
    else if (['search_problems', 'find_similar_problems', 'workspace_priorities'].includes(name)) matched = list.filter(internal);
    else if (['get_problem', 'open_problem', 'open_review'].includes(name)) matched = list.filter(internal).slice(0, 1);
    rows = matched.map((source) => ({
      href: sourceHref(source),
      label: String(source.label || '').trim(),
      title: String(source.title || '').trim(),
    })).filter((link) => link.href);
  }
  const links = [];
  for (const link of rows) {
    const key = sourceKey(link);
    if (used.has(key) || used.has(link.href)) continue;
    used.add(key);
    used.add(link.href);
    links.push(link);
    if (links.length >= 8) break;
  }
  return links;
};

/** Enrich stored or live timeline items for the task list. */
export const buildTaskModel = (items = [], sources = []) => {
  const list = Array.isArray(items) ? items : [];
  const allSources = Array.isArray(sources) ? sources : [];
  const used = new Set();
  const enriched = list.map((item) => {
    if (item?.kind !== 'tool') return item;
    const title = toolStepTitle(item);
    if (item?.phase !== 'start' && item?.error) {
      return { ...item, stepTitle: title, links: [], chips: [], meta: [], detail: '', errorDetail: toolErrorDetail(item) };
    }
    const links = stepLinks(item, allSources, used);
    const chips = toolStepChips(item);
    const meta = toolStepMeta(item);
    const rawDetail = toolDetail(item);
    const detail = rawDetail && !links.length && !chips.length && !meta.length && !title.includes(rawDetail)
      ? rawDetail
      : '';
    const scorecard = toolScorecard(item);
    return { ...item, stepTitle: title, links, chips, meta, detail, errorDetail: '', ...(scorecard ? { scorecard } : {}) };
  });
  const remainingSources = allSources.filter((source) => {
    const href = sourceHref(source);
    return !used.has(sourceKey(source)) && (!href || !used.has(href));
  });
  return { items: enriched, remainingSources };
};

const cleanText = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Read the compact seven-dimension scorecard from a live or stored tool row. */
export const toolScorecard = (call) => {
  const source = call?.scorecard || call?.output;
  if (!source || typeof source !== 'object') return null;
  const rows = Array.isArray(source.dimensions)
    ? source.dimensions
    : Array.isArray(source.dimensionList)
      ? source.dimensionList
      : [];
  const dimensions = rows.slice(0, 8).map((row) => ({
    id: cleanText(row?.id, 40),
    name: cleanText(row?.name, 60),
    score: Math.max(0, Math.min(5, Number(row?.score) || 0)),
    maxScore: Math.max(1, Math.min(5, Number(row?.maxScore) || 5)),
    evidence: cleanText(row?.evidence, 420),
  })).filter((row) => row.name && row.evidence);
  if (!dimensions.length) return null;
  const overallScore = Number(source.overallScore);
  const overallMaxScore = Number(source.overallMaxScore);
  const overallBand = cleanText(source.overallBand, 80);
  const humanTestSolversNote = cleanText(source.humanTestSolversNote || source.scoringNote, 300);
  return {
    ...(Number.isFinite(overallScore) ? { overallScore } : {}),
    ...(Number.isFinite(overallMaxScore) ? { overallMaxScore } : {}),
    ...(overallBand ? { overallBand } : {}),
    ...(humanTestSolversNote ? { humanTestSolversNote } : {}),
    dimensions,
  };
};

export const toolDetail = (call) => {
  const name = call?.toolName || '';
  const input = call?.input && typeof call.input === 'object' ? call.input : {};
  const count = countOf(call);
  if (name === 'web_search') {
    return [String(input.query || '').trim(), countLabel(count)].filter(Boolean).join(' · ');
  }
  if (name === 'search_problems') {
    return [
      input.query,
      input.topic,
      input.stage,
      input.elo_min != null ? `Elo ≥ ${input.elo_min}` : '',
      input.elo_max != null ? `Elo ≤ ${input.elo_max}` : '',
      countLabel(count),
    ].filter(Boolean).join(' · ');
  }
  if (name === 'search_external_problems') {
    return [
      String(input.query || '').trim(),
      input.topic,
      (input.eloMin ?? input.elo_min) != null ? `Elo ≥ ${input.eloMin ?? input.elo_min}` : '',
      (input.eloMax ?? input.elo_max) != null ? `Elo ≤ ${input.eloMax ?? input.elo_max}` : '',
      countLabel(count),
    ].filter(Boolean).join(' · ');
  }
  if (name === 'find_similar_problems') {
    return [String(input.query || '').trim(), countLabel(count)].filter(Boolean).join(' · ');
  }
  if (name === 'get_exam' || name === 'review_state') return String(input.reference || '').trim();
  if (name === 'propose_problem_edit') {
    const fields = call?.phase === 'start' ? [] : editFieldNames(call);
    return fields.length ? `Fields: ${fields.join(', ')}` : '';
  }
  if (name === 'draft_problem') {
    return [input.topic, input.difficulty != null ? `difficulty ${input.difficulty}/10` : ''].filter(Boolean).join(' · ');
  }
  if (name === 'save_memory' || name === 'delete_memory') return humanizeMemoryLabel(input.key);
  if (name === 'list_memory') return countLabel(count, 'note');
  if (count != null) return countLabel(count);
  return '';
};
