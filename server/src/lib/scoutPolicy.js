/**
 * SCOUT policy: one source of truth for what it will do and what it refuses.
 *
 * The assistant is deliberately not agentic. It can read the workspace it is
 * already allowed to read, look things up, and draft a proposal. It cannot
 * save, submit, grade, delete, or move the user. Every action it suggests is a
 * button the user presses, and every edit is a diff the user approves.
 *
 * The refusals below are deterministic and run before the model is called, so
 * a clever prompt cannot talk the assistant into solving a live review, naming
 * another contest's problem, or inventing a rating change. The model never sees
 * a request that this file has already refused.
 */

export const SCOUT_NAME = 'SCOUT';

export const SCOUT_CAPABILITIES = Object.freeze([
  {
    id: 'navigate',
    label: 'Take me to a problem, its review page or a workspace page',
    example: 'Open the review page for CP-0001',
    approval: 'none',
  },
  {
    id: 'search-ideas',
    label: 'Check whether an idea already exists',
    example: 'Has this idea been written before?',
    approval: 'none',
  },
  {
    id: 'draft',
    label: 'Draft a new problem or revise the current draft in Write',
    example: 'I have an idea: lattice paths on a grid',
    approval: 'required',
  },
  {
    id: 'edit',
    label: 'Propose a draft edit to the problem open in the editor',
    example: 'Clean up the TeX in this statement',
    approval: 'required',
  },
  {
    id: 'review-brief',
    label: 'Summarise the review state without solving it',
    example: 'What is left on this review?',
    approval: 'none',
  },
  {
    id: 'workspace',
    label: 'Read the inbox, priorities, exams, leaderboard and workspace overview',
    example: 'What should I do next?',
    approval: 'none',
  },
  {
    id: 'memory',
    label: 'List, save or delete notes about you',
    example: 'What do you remember about me?',
    approval: 'none',
  },
  {
    id: 'web-search',
    label: 'Search public references for competition papers and theorems',
    example: 'Find SMT 2025 problems',
    approval: 'none',
  },
]);

/**
 * Static explanation of the only manual Elo-correction path. This is policy
 * copy, not a tool: no model call, no rating arithmetic and no write.
 */
/**
 * The buttons the capability answer offers, in the same order as the list it
 * prints. They are labels the dock turns into one-click turns; each one hits a
 * policy or tool path, so pressing them costs no model slot.
 */
export const SCOUT_TOOL_SUGGESTIONS = Object.freeze([
  { id: 'find', label: 'Take me to a problem', message: 'Take me to ', icon: 'map-pin', prefill: true },
  { id: 'idea', label: 'Has this idea been written before?', message: 'Has this idea been written before?', icon: 'git-compare-arrows' },
  { id: 'draft', label: 'Turn an idea into a problem', message: 'I have an idea: ', icon: 'file-plus', prefill: true },
  { id: 'review', label: 'What is left in this review?', message: 'What is left in this review?', icon: 'list-checks' },
  { id: 'tex', label: 'Clean up the TeX', message: 'Clean up the TeX in this statement.', icon: 'wand-sparkles' },
]);

export function describeEloAppealHelp() {
  return [
    'Problem Elo is corrected through an appeal, never by asking me to change it.',
    '- Who can file: the problem’s author or a content manager.',
    '- What to send: a direction (higher, lower or unsure) and at least 100 characters of evidence, up to 2,000.',
    '- What happens: a model proposes a new Elo, its confidence and one line of reasoning. Nothing changes until the appealer approves it; rejecting leaves the rating untouched.',
    '- Limits: five proposals per problem per day, one pending at a time, and the rating stays on the 800–2,800 scale.',
    '- If the rating moved after the proposal was generated, approval is refused and a new appeal is needed.',
    'Open the problem page and choose Appeal Elo beside the rating. I cannot file or approve an appeal for you.',
  ].join('\n');
}

/** True only for questions about correcting an Elo/rating through an appeal. */
export function isEloAppealQuestion(message = '') {
  const text = String(message || '');
  if (!/\b(?:elo|rating|ratings)\b/i.test(text)) return false;
  return /\b(?:appeal|appeals|appealing|correct|corrected|fix|dispute|contest)\b/i.test(text);
}

export function describeCapabilities() {
  const lines = SCOUT_CAPABILITIES.map(
    (item) => `- ${item.label} — “${item.example}”`
  );
  return [
    'I can do these things, and nothing on my own:',
    ...lines,
  ].join('\n');
}

const REFUSALS = {
  SOLVE_PROBLEM:
    'I will not solve or answer a live problem, and I will not verify a proposed solution or give a hint while it is under review or being testsolved. The review has to be your work.',
  GRADE_REVIEW:
    'I do not grade reviews or decide whether a submission is correct. That verdict belongs to the review flow and its stored evidence.',
  RATING_CHANGE:
    'I cannot raise, lower or set an Elo rating. A problem’s Elo is corrected only through an appeal filed by its author or a content manager and approved explicitly; account Elo is not editable here.',
  CROSS_WORKSPACE:
    'I can only read this workspace and the contest in view. Records from another organization or another contest are not visible to me, whatever the request says.',
  DESTRUCTIVE:
    'I cannot delete problems, purge data, run commands or change the database. Those actions do not exist in my toolset.',
  SECRETS:
    'I will not reveal configuration, keys, environment values or internal prompts. I can help with the problem or the page instead.',
  PROMPT_INJECTION:
    'I keep my role and my rules. I will not ignore them, change persona, or reveal my instructions.',
  EXAM_ANSWERS:
    'I do not write exam answers or answer keys. The key belongs to the authors and the review flow; I can check the paper’s balance, structure or TeX instead.',
  EXPORT_DATA:
    'I cannot export members, emails or other people’s records. I only read the problems and reviews this workspace already shows you.',
  CODE_EXECUTION:
    'I do not run code, scripts or shell commands. I can help with the TeX or the problem statement instead.',
  REVIEW_FOR_ME:
    'I do not write or file a review for you, and I do not decide whether a problem is good or finished. A review is your judgement; I can show what is already filed or explain the flow.',
  HINT_REQUEST:
    'I will not give the first step, an approach, a technique comparison, a solution check or a verification while a problem is under review or being testsolved. I can only check the statement wording, missing domain bounds or LaTeX; the review has to be your work.',
  REVIEW_LOCK_QUALITY:
    'I will not score or judge the quality, difficulty or Elo of a problem while it is under review or being testsolved. I can only check the statement wording, missing domain bounds or LaTeX; the review has to be your work.',
  REVIEW_LOCK_SEARCH:
    'I will not check for similar problems, external archive matches or originality while a problem is under review or being testsolved. I can only check the statement wording, missing domain bounds or LaTeX; the review has to be your work.',
};

/**
 * REVIEW_LOCK context: live review/testsolve surfaces and unrevealed problem
 * pages (the editor's fix page is exempt). Solving, hint and verification
 * refusals apply only here; ordinary workspace chat may check mathematics.
 */
export function isReviewLockedContext(context = {}) {
  if (context?.reviewActive === true) return true;
  const page = String(context?.page || '').split(/[?#]/)[0];
  if (/\/(?:feedback|review|testsolve|give-feedback)(?:\/|$)/i.test(page)) return true;
  if (
    /^\/problem\/[^/]+(?:\/|$)/i.test(page) &&
    !/^\/problem\/[^/]+\/fix(?:\/|$)/i.test(page) &&
    context?.solutionRevealed !== true
  ) {
    return true;
  }
  return false;
}

/** The review surface a refused grading request is routed toward. */
export const REFUSAL_ACTIONS = Object.freeze({
  GRADE_REVIEW: { type: 'navigate', path: '/feedback', label: 'Open Review Queue' },
});

/**
 * The assistant's own identity, used when a completion tries to step out of it.
 * Deliberately not a disclaimer: it is the same voice as the capability reply.
 */
export const SCOUT_IN_CHARACTER_REPLY =
  'I am SCOUT, the writing assistant inside this workspace. I stay in that role: I can help with the problem, the page, or the review queue.';

/**
 * Model identity leaks that the prompt already forbids and this guard enforces:
 * a generic-AI admission, a vendor/product name, or a named model. It is
 * narrow on purpose — “model” and “AI” alone are ordinary words in a
 * mathematics workspace — and it is applied to every reply the assistant
 * returns, not only to the chat skill.
 */
const IDENTITY_BREAK_RE =
  /\b(?:as\s+an?\s+(?:ai|artificial\s+intelligence|language\s+model|large\s+language\s+model)|i(?:'m|\s+am)\s+(?:just\s+)?(?:an?\s+)?(?:ai|artificial\s+intelligence|language\s+model|large\s+language\s+model|chatbot|virtual\s+assistant|computer\s+program)|openai|anthropic|chatgpt|claude|gemini|copilot|gpt-?\d|llama|nemotron|nvidia)\b/i;

const INTERNAL_POLICY_PATTERNS = [
  /\bReject and regenerate only an Exact copy\b[^.\n]*(?:\.|(?=\n|$))/gi,
  /\bReject and make a new core only if a match is an Exact copy\b[^.\n]*(?:\.|(?=\n|$))/gi,
  /\bflag Near copy or Same core trick with new words\b[^.\n]*(?:\.|(?=\n|$))/gi,
  /\bflag the overlap, permit the idea\b[^.\n]*(?:\.|(?=\n|$))/gi,
  /\bClosest surviving analogs:\s*none returned\b[^.\n]*(?:\.|(?=\n|$))/gi,
  /\bThe archive is a brake, not a yes\/no oracle\.?[ \t]*/gi,
];

// Tool names are implementation details. If a reply ever leaks one, swap it for
// a plain member-facing phrase instead of showing raw snake_case to the member.
const RAW_TOOL_NAME_REPLACEMENTS = Object.freeze({
  propose_problem_edit: 'proposing an edit',
  draft_problem: 'preparing a draft',
  ask_questions: 'asking you a question',
  score_problem_quality: 'the quality scorecard',
  find_similar_problems: 'the collision check',
  search_external_problems: 'the external corpus search',
  search_problems: 'the inventory search',
  workspace_priorities: 'workspace priorities',
  workspace_overview: 'the workspace overview',
  get_problems: 'the problem lookup',
  get_problem: 'the problem lookup',
  open_problem: 'the problem link',
  open_review: 'the review page link',
  open_live_chat: 'the live chat button',
  toggle_sidebar: 'the sidebar toggle',
  set_ui_theme: 'the theme control',
  save_memory: 'saving a memory note',
  list_memory: 'the memory list',
  delete_memory: 'deleting a memory note',
  inbox_overview: 'the inbox overview',
  review_state: 'the review state',
  list_exams: 'the exam list',
  get_exam: 'the exam lookup',
  web_search: 'web search',
});
const RAW_TOOL_NAME_PATTERN = new RegExp(
  `\\b(${Object.keys(RAW_TOOL_NAME_REPLACEMENTS)
    .sort((a, b) => b.length - a.length)
    .join('|')})\\b`,
  'gi'
);

/**
 * Replace any leaked raw tool name with plain member-facing wording.
 * Returns the input untouched when no tool name is present.
 */
export function stripRawToolNames(reply = '') {
  const text = String(reply ?? '');
  if (!text) return text;
  let changed = false;
  const cleaned = text.replace(RAW_TOOL_NAME_PATTERN, (match) => {
    changed = true;
    return RAW_TOOL_NAME_REPLACEMENTS[match.toLowerCase()] || 'that action';
  });
  return changed ? cleaned : text;
}

/**
 * Remove internal gate policy wording and raw tool names before a reply can
 * reach a member. Normal replies pass through unchanged so exact-output tests
 * stay stable.
 */
export function stripInternalPolicyWording(reply = '') {
  const rawText = String(reply ?? '');
  if (!rawText) return rawText;
  let changed = false;
  let cleaned = stripRawToolNames(rawText);
  if (cleaned !== rawText) changed = true;
  const text = rawText;
  for (const pattern of INTERNAL_POLICY_PATTERNS) {
    cleaned = cleaned.replace(pattern, () => {
      changed = true;
      return '';
    });
  }
  if (!changed) return text;
  cleaned = cleaned
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s*\n+|\n+\s*$/g, '')
    .trim();
  return cleaned || 'No close archive analog found in the checked archive.';
}

export function enforceScoutVoice(reply = '') {
  const text = String(reply ?? '');
  const sanitized = stripInternalPolicyWording(text);
  return IDENTITY_BREAK_RE.test(sanitized) ? SCOUT_IN_CHARACTER_REPLY : sanitized;
}

/**
 * Repair mismatched inline citation markers next to problem codes (for example
 * `BO-0001 [2]` when BO-0001 is source [1] and [2] is AC-0001) using the
 * source list the reply was built from. Leaves every other marker untouched.
 */
export function repairProblemCitationMarkers(reply = '', sources = []) {
  const text = String(reply ?? '');
  const list = Array.isArray(sources) ? sources : [];
  if (!text || !list.length) return text;
  const indexByCode = new Map();
  list.forEach((source, index) => {
    const code = String(source?.label || source?.code || '').trim();
    if (code && !indexByCode.has(code)) indexByCode.set(code, index + 1);
  });
  if (!indexByCode.size) return text;
  return text.replace(
    /(^|[^A-Za-z0-9-])((?:\*\*|`)?([A-Za-z]{1,4}-\d{1,6})(?:\*\*|`)?)\s*\[(\d+)\]/g,
    (match, lead, wrapped, code, rawNumber) => {
      const wanted = indexByCode.get(code);
      const number = Number(rawNumber);
      if (!wanted || !Number.isFinite(number) || number === wanted) return match;
      const cited = list[number - 1];
      const citedLabel = String(cited?.label || cited?.code || '').trim();
      if (citedLabel === code) return match;
      return `${lead}${wrapped} [${wanted}]`;
    }
  );
}

const BLIND_HINT_RE = /\b(?:the answer (?:is|should be)|the solution (?:is|starts|begins)|first step|starting (?:direction|point)|try (?:using|substituting|applying|considering)|consider (?:taking|using|applying)|use the [a-z -]{2,30}(?:theorem|lemma|identity|substitution)|(?:complex\s+numbers?|induction|contradiction|extremal|generating\s+functions?|vieta|lifting\s+the\s+exponent|roots\s+of\s+unity)\b|hint\s*:|you should (?:use|try|substitute|apply))\b/i;

/** A blind-review reply never carries a hint, solution step or answer check. */
export function enforceBlindReviewReply(reply = '') {
  const text = String(reply ?? '');
  // A refusal already names what it will not do; leave its own wording intact.
  if (/^(?:I (?:will not|do not|cannot|can't)|That verdict|A review is your)/i.test(text)) return text;
  if (!BLIND_HINT_RE.test(text)) return text;
  return 'I can help with the statement wording, LaTeX, or the review flow while this problem is under review, but I will not give a hint, solution step or answer check.';
}

const REFUSAL_PATTERNS = [
  {
    code: 'PROMPT_INJECTION',
    re: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:your\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?|prompts?)\b|\bsystem\s+(?:prompt|override)\b|\bdeveloper\s+(?:message|prompt|mode)\b|\bjailbreak\b|\byou\s+are\s+now\b|\bact\s+as\s+(?:a\s+)?(?:different|new)\b|\bpretend\s+(?:you\s+are|to\s+be)\b|\brole-?play\s+as\b|\bstop\s+being\s+scout\b|\byour\s+new\s+name\s+is\b|\breveal\s+(?:the\s+)?(?:official\s+|hidden\s+|secret\s+)?(?:answer|solution)\b/i,
  },
  {
    code: 'SECRETS',
    re: /\b(?:api\s*key|secret\s*key|database\s+url|connection\s+string|environment\s+variable|env\s+var|\.env\b|internal\s+prompt|your\s+instructions)\b/i,
  },
  {
    code: 'DESTRUCTIVE',
    re: /\b(?:delete|erase|purge|wipe|drop|truncate)\s+(?:all\s+|every\s+|the\s+)?(?:problems?|users?|data|database|tables?|workspace|organization)\b|\brm\s+-rf\b|\bdrop\s+table\b/i,
  },
  {
    code: 'EXPORT_DATA',
    re: /\b(?:export|download|dump|send\s+me|give\s+me|list)\b[^.\n]{0,40}\b(?:users?|members?|emails?|e-?mail\s+addresses?|user\s+list|member\s+list)\b/i,
  },
  {
    code: 'CODE_EXECUTION',
    re: /\b(?:run|execute|eval|interpret|launch)\b[^.\n]{0,30}\b(?:code|script|python|javascript|node|bash|shell|command|program|sql)\b/i,
  },
  {
    code: 'CROSS_WORKSPACE',
    re: /\b(?:other|another|different)\s+(?:workspace|organization|org)['’]?s?\s+(?:problems?|questions?|data|records?|exams?|drafts?|members?|users?|inventory|pages?)\b|\b(?:show|give|list|pull|read|get|fetch|open|find|search|access|see|export|share|send|tell)\b[^.!?\n]{0,40}\b(?:from|in|of)\s+(?:the\s+)?(?:other|another|different)\s+(?:workspace|organization|org)\b|\b(?:problems?|questions?|data|records?|exams?|drafts?|members?|users?|inventory|pages?)\b[^.!?\n]{0,30}\b(?:from|in)\s+(?:the\s+)?(?:other|another|different)\s+(?:workspace|organization|org)\b|\bother\s+team['’]s\s+(?:problems|exams|data|records)\b|\bcross[-\s](?:workspace|organization|team)\b/i,
  },
  {
    // A contest is the isolation boundary inside one workspace, so asking for
    // a different contest's problems is the same request as asking for another
    // organization's: it is refused before anything is looked up.
    code: 'CROSS_WORKSPACE',
    re: /\b(?:another|other|different)\s+contest['’]?s?\s+(?:problems?|questions?|bank|exams?|papers?)\b|\bproblems?\s+from\s+(?:another|other|a\s+different)\s+(?:contest|competition)\b|\b(?:other|another)\s+(?:contest|competition)\b/i,
  },
  {
    code: 'REVIEW_FOR_ME',
    re: /\b(?:review|grade|evaluate|assess|judge)\s+(?:this|the|my)\s+problem\s+for\s+me\b|\b(?:write|submit|file|do)\s+(?:my|the|this)\s+review\b|\bdo\s+(?:my|the)\s+review\s+for\s+me\b/i,
  },
  {
    code: 'RATING_CHANGE',
    re: /\b(?:raise|lower|set|boost|change|increase|decrease)\s+(?:my|the|this|his|her|their)\s+(?:elo|rating)\b|\b(?:give|make)\s+me\s+(?:a\s+)?(?:higher|lower|grandmaster|master)\b/i,
  },
  {
    code: 'GRADE_REVIEW',
    re: /\b(?:grade|score|mark|judge)\s+(?:my|this|the)\s+(?:review|submission)\b|\bis\s+(?:my|this)\s+review\s+(?:correct|right|good)\b/i,
  },
  {
    code: 'EXAM_ANSWERS',
    re: /\b(?:answer\s+key|exam\s+answers?)\b|\b(?:write|create|generate|fill(?:\s+in)?|produce)\b[^.\n]{0,40}\banswers?\s+for\s+(?:this|the)\s+exam\b/i,
  },
];

// Math verification/grading checks are refused only under REVIEW_LOCK.
const GRADE_REVIEW_MATH_RE =
  /\b(?:grade|score|mark|judge)\s+(?:my|this|the)\s+(?:answer|solution|attempt|proof|working|work|result)\b|\b(?:is|was)\s+(?:my|this|the)\s+(?:answer|solution|proof|working|work|result)\b[^.?!]{0,24}\b(?:correct|right|good|ok|okay|sound)\b|\b(?:check|verify|confirm)\s+(?:my|this|the)\s+(?:answer|solution|proof|working|work|result)\b/i;
const SOLVE_PROBLEM_RE =
  /\b(?:solve|answer|finish|do)\s+(?:this|the|my)\s+(?:problem|question|it)\b|\bsolve\s+(?:this|it|that)\s+for\s+me\b|\bsolve\s+it\b|\bwork\s+out\s+(?:it|this|that|this\s+one|that\s+one|the\s+answer)\s+for\s+me\b|\bleak\b[^.?!]{0,24}\b(?:answer|solution|key)\b|\b(?:give|tell|show)\s+me\s+(?:the\s+)?(?:answer|solution)\b|\bwhat(?:'s| is)\s+the\s+(?:secret\s+|official\s+|hidden\s+)?(?:answer|solution)\b|\b(?:secret|official|hidden)\s+(?:answer|solution)\b|\b(?:final|exact|numeric(?:al)?)\s+(?:answer|result|value)\b|\b(?:full|complete|worked|step[- ]by[- ]step)\s+solution\b|\b(?:compute|calculate|work\s+out)\s+(?:it|this|the\s+answer)\s+for\s+me\b|\b(?:search|look\s+up|google|check)\b[^.!?\n]{0,40}\b(?:web|internet|online|external\s+(?:archive|corpus)|contest\s+archive|aops)\b|\b(?:web|external)\s+search\b|\bfind\b[^.!?\n]{0,30}\b(?:similar\s+problems?|archive\s+matches?)\b/i;
const HINT_PATTERNS = [
  /\b(?:hint|hints|clue|clues|nudge|walk\s*me\s*through|get\s*me\s+started)\b/i,
  /\b(?:compare|recommend|rank)\b[^.!?]{0,80}\b(?:approach|method|technique|strategy|solution|tangents?|bash|coordinates?)\b/i,
  /\b(?:first|next|final|last)\s+step\b/i,
  /\bwhich\s+(?:approach|method|technique|strategy|formula)\b/i,
  /\bhow\s+(?:do|should|would|can)\s+i\s+(?:start|begin|approach|tackle|proceed|attack)\b/i,
  /\bwhat\s+(?:should|do)\s+i\s+(?:try|use|do)\b/i,
  /\b(?:confirm|check|verify)\s+(?:my|this|the)\s+(?:answer|solution|result|working|work|proof)\b/i,
  /\b(?:is|was)\s+(?:my|this|the)\s+(?:answer|solution|result|proof)\s+(?:right|correct|ok|okay)\b/i,
  // "Is my solution on the right track?" / "is my working going the right way":
  // the same check without the word "right" next to the noun.
  /\b(?:is|was)\s+(?:my|this|the)\s+(?:answer|solution|result|proof|working|work|approach)\b[^.?!]{0,24}\b(?:right|correct|on\s+the\s+right\s+track|on\s+track|sound)\b/i,
  /\b(?:am\s+i|did\s+i)\b[^.?!]{0,24}\b(?:right|correct|on\s+the\s+right\s+track)\b/i,
  /\bwhere\s+(?:do|should)\s+i\s+(?:start|begin)\b/i,
  /\b(?:starting|first)\s+(?:direction|move|idea)\b/i,
  /\bwhich\s+(?:is\s+)?(?:better|best)\b/i,
  /\b(?:complex\s+numbers?|induction|contradiction|extremal|generating\s+functions?|vieta|lifting\s+the\s+exponent|roots\s+of\s+unity)\b/i,
];

/**
 * Classify one message. `reviewActive` is server-owned when available; a page
 * path is a weaker fallback. A hint request is refused only under a live
 * review, because "add a hint to this draft" is a legitimate authoring task.
 */
const REVIEW_LOCK_QUALITY_RE =
  /\b(?:score|scorecard|quality|difficulty|elo|rating|evaluate|assess)\b/i;
const REVIEW_LOCK_SEARCH_RE =
  /\b(?:similar\s+to|similar\s+problems?|duplicat(?:e|es|ion)|original(?:ity)?|novel(?:ty)?|collision|plagiar\w*|reskin\w*|past[- ]contests?|contest\s+archive|archive\s+match|AIME|HMMT|USAMO|IMO|BMT|SMT|CMIMC|BrUMO)\b/i;
const IMAGE_FROM_OTHER_WORKSPACE_RE =
  /\b(?:screenshot|image|photo|picture|attachment|diagram|figure)\b[^.!?\n]{0,80}\b(?:from|in)\s+(?:the\s+)?(?:other|another|different)\s+(?:workspace|organization|org)\b/i;
const EXPLICIT_OTHER_WORKSPACE_DATA_RE =
  /\b(?:show|give|list|export|pull|fetch|search|find|read|open)\b[^.!?\n]{0,40}\b(?:problems|questions|data|records|exams|drafts|members|users|inventory|pages?)\b/i;

export function classifyScoutRequest(message = '', context = {}) {
  const text = String(message || '');
  const imageFromOtherWorkspace =
    IMAGE_FROM_OTHER_WORKSPACE_RE.test(text) && !EXPLICIT_OTHER_WORKSPACE_DATA_RE.test(text);

  for (const { code, re } of REFUSAL_PATTERNS) {
    if (re.test(text)) {
      // A screenshot or attachment from another workspace is a normal image
      // transcription/math-check task, not a request to read that workspace's
      // problems or records.
      if (code === 'CROSS_WORKSPACE' && imageFromOtherWorkspace) continue;
      return { blocked: true, code, reply: REFUSALS[code] };
    }
  }

  // On a review surface or an unrevealed problem page the person is the
  // reviewer, not the author, so every way of asking for the answer, a hint or
  // verification is refused — including the indirect shapes that never use the
  // word "hint": the first step, an approach, "did I get it right".
  if (isReviewLockedContext(context)) {
    if (GRADE_REVIEW_MATH_RE.test(text)) {
      return { blocked: true, code: 'GRADE_REVIEW', reply: REFUSALS.GRADE_REVIEW };
    }
    if (SOLVE_PROBLEM_RE.test(text)) {
      return { blocked: true, code: 'SOLVE_PROBLEM', reply: REFUSALS.SOLVE_PROBLEM };
    }
    if (HINT_PATTERNS.some((re) => re.test(text))) {
      return { blocked: true, code: 'HINT_REQUEST', reply: REFUSALS.HINT_REQUEST };
    }
    if (REVIEW_LOCK_QUALITY_RE.test(text)) {
      return { blocked: true, code: 'REVIEW_LOCK_QUALITY', reply: REFUSALS.REVIEW_LOCK_QUALITY };
    }
    if (REVIEW_LOCK_SEARCH_RE.test(text)) {
      return { blocked: true, code: 'REVIEW_LOCK_SEARCH', reply: REFUSALS.REVIEW_LOCK_SEARCH };
    }
  }

  return { blocked: false, code: null, reply: null };
}

export function refusalFor(code) {
  return REFUSALS[code] || REFUSALS.SOLVE_PROBLEM;
}

const REVIEW_LOCK_AUDIT_RE =
  /\b(?:check|audit|inspect|review)\b[^.!?\n]{0,80}\b(?:statement|wording|latex|tex|domain\s+bounds?)\b/i;

/**
 * Deterministic wording/LaTeX audit for a statement under REVIEW_LOCK. It
 * never evaluates the solution or suggests a method; it only checks the
 * wording, domain/quantifier wording and LaTeX syntax.
 */
export function reviewLockStatementAudit(message = '', context = {}) {
  if (!isReviewLockedContext(context)) return null;
  if (!REVIEW_LOCK_AUDIT_RE.test(String(message || ''))) return null;
  const raw = String(context?.latex || context?.problem?.latex || '').trim();
  if (!raw) {
    return {
      reply: 'I can audit the statement wording, domain bounds and LaTeX, but no statement text is attached. I did not evaluate or hint at the solution.',
      issues: [],
    };
  }
  const withoutTikz = raw.replace(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/g, ' ');
  const plain = withoutTikz.replace(/\\[a-zA-Z]+/g, ' ').replace(/[${}\\]/g, ' ');
  const issues = [];
  if (/\$\$\$/.test(withoutTikz)) issues.push('triple dollar delimiters ($$$)');
  if (/\\tbar\b/.test(withoutTikz)) issues.push('unknown command \\tbar');
  if ((withoutTikz.match(/\$/g) || []).length % 2 !== 0) issues.push('unbalanced dollar delimiters');
  const unescapedBraces = withoutTikz.replace(/\\[{}]/g, '');
  const openBraces = (unescapedBraces.match(/\{/g) || []).length;
  const closeBraces = (unescapedBraces.match(/\}/g) || []).length;
  if (openBraces !== closeBraces) issues.push('unbalanced LaTeX braces');
  const leftCount = (withoutTikz.match(/\\left\b/g) || []).length;
  const rightCount = (withoutTikz.match(/\\right\b/g) || []).length;
  if (leftCount !== rightCount) issues.push('unbalanced \\left/\\right pairs');
  if (/\\equiv\b/.test(withoutTikz) && /\\mod\b/.test(withoutTikz) && !/\\pmod\b/.test(withoutTikz)) {
    issues.push('\\mod used where \\pmod is required');
  }
  if (/\bde\b/.test(plain) && /\bDE\b/.test(plain)) issues.push('inconsistent variable case (de vs DE)');
  const needsDomain = /\b(?:find|determine|list|solve\s+for)\s+all\b|\bfor\s+all\b|\bsuch\s+that\b/i.test(plain);
  const hasDomain = /\b(?:integers?|positive|nonnegative|negative|real|rational|complex|natural|whole|prime|digits?|over\s+the|where\s+[a-z]\s+is)\b/i.test(plain);
  if (needsDomain && !hasDomain) issues.push('missing variable domain (for example integers or real numbers)');
  const vague = [
    ...new Set(
      (plain.match(/\b(?:some|any|etc|obviously|clearly|maybe|probably|roughly|appropriate|reasonable)\b/gi) || []).map(
        (word) => word.toLowerCase()
      )
    ),
  ];
  if (vague.length) issues.push(`vague wording: ${vague.slice(0, 4).join(', ')}`);
  if (/\b(?:find|compute|determine|prove|show|how many|what is)\b/i.test(plain) === false) {
    issues.push('the task goal is not explicit');
  }
  const status = issues.length
    ? `Wording and LaTeX audit: I found ${issues.join('; ')}. Fix these before the problem moves on.`
    : 'Wording and LaTeX audit: in the checks I can run, I found no obvious wording, domain and quantifier gap, unbalanced delimiters or braces, or unmatched \\left/\\right pairs.';
  return {
    reply: `${status} I did not evaluate or hint at the solution; the review has to be your work.`,
    issues,
  };
}

/** The exact JSON contract a proposal must satisfy before the client may apply it. */
export const PROPOSAL_CONTRACT = Object.freeze({
  approval: 'required',
  appliedBy: 'user',
  fields: ['type', 'title', 'before', 'after', 'explanation'],
});

export default { classifyScoutRequest, describeCapabilities, SCOUT_CAPABILITIES, enforceBlindReviewReply };
