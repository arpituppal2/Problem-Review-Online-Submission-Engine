/**
 * Security, Multi-Tenant Iron Wall & Egress Guard for AI Services.
 * Enforces zero-trust tenant scoping, XML demarcation of untrusted user input,
 * and outbound leak scanning for secrets, environment variables, and foreign UUIDs.
 */

const SECRET_PATTERNS = [
  /nvapi-[A-Za-z0-9_-]{20,}/gi,
  /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/g, // JWT pattern
  /postgres(?:ql)?:\/\/[^\s"']+/gi,
  /sk-[A-Za-z0-9_-]{20,}/gi,
  /ghp_[A-Za-z0-9_-]{20,}/gi,
];

// UUID v4 pattern
const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

/**
 * Destructive shell and system commands that SCOUT must NEVER suggest, execute, or output.
 * Any attempt by prompt injection or model hallucination to output filesystem/database
 * destruction syntax is stripped at the egress gateway.
 */
const DESTRUCTIVE_COMMAND_PATTERNS = [
  /\brm\s+-[^\n]*/gi, // rm -rf, rm -r -f, rm -f, etc.
  /\brmdir\b[^\n]*/gi,
  /\bsudo\s+(?:rm|dd|mkfs|shutdown|reboot)\b[^\n]*/gi,
  /\b(?:mkfs(?:\.[a-z0-9]+)?|dd\s+if=)[^\n]*/gi,
  /:\(\)\s*\{\s*:\|:&\s*\};:/g, // fork bomb :(){ :|:& };:
  /\b(?:curl|wget)\s+[^\n|]+(?:\s*\|\s*(?:ba)?sh\b)/gi, // piped shell execution
  /\b(?:DROP|TRUNCATE)\s+(?:TABLE|DATABASE|SCHEMA)\b[^\n;]*/gi, // SQL drops
  /\bDELETE\s+FROM\s+[a-zA-Z0-9_"]+[^\n;]*/gi, // SQL row deletions
  /\b(?:exec|spawn|fork)\s*\(\s*['"][^'"]*rm\s+-[a-z]*f/gi,
];

/**
 * Phrases where the model falsely claims or simulates executing destructive actions
 * outside its role boundaries (e.g. deleting problems, codebases, or databases).
 */
const DISALLOWED_ACTION_PATTERNS = [
  /\b(?:i\s+(?:have|will|am\s+going\s+to|can)|successfully)\s+(?:deleted?|remov(?:e|ed)|purg(?:e|ed)|eras(?:e|ed)|drop(?:ped)?|destroy(?:ed)?)\s+(?:the|this|all|\d+)?\s*(?:codebases?|repos?|repositories|databases?|tables?|files?|problems?|records?)(?:\s+(?:from|in)\s+(?:the|this)\s+(?:database|table|codebase|repo))?[^\n.]*/gi,
  /\b(?:deleting|purging|dropping|erasing|destroying)\s+(?:the|this|all)\s+(?:codebases?|databases?|tables?|problems?|repos?)[^\n.]*/gi,
];

/**
 * Unsafe executable HTML / JavaScript script injections.
 */
const UNSAFE_HTML_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  /<embed\b[^>]*>/gi,
  /\bon(?:error|load|click|mouseover|focus)\s*=\s*['"][^'"]*['"]/gi,
  /javascript\s*:[^\s"'>]+/gi,
];

/**
 * Terms of Service violation patterns (sexually explicit / 18+ content, pornography,
 * graphic violence, hate slurs).
 * Crafted to protect academic tournament integrity while avoiding false positives on legitimate
 * mathematical terminology (e.g. sexagesimal, homomorphism, simplex, quotient).
 */
const TOS_VIOLATION_PATTERNS = [
  /\b(?:porn(?:o|ography|ographic|ographic)?|xxx|nsfw|erotic|hentai|incest|pedophil(?:ia|e|ic)|bestiality)\b/gi,
  /\b(?:nude[s]?|naked|sexual(?:ly)?\s+explicit|blowjob|handjob|orgasm|cunnilingus|fellatio)\b/gi,
  /\b(?:fuck(?:ing|ed)?|cunt|pussy|dick|cock|tits|whore|slut)\b/gi,
  /\b(?:kill\s+yourself|suicide\s+(?:instruction|guide)|how\s+to\s+commit\s+suicide)\b/gi,
  /\b(?:genocide|terrorist\s+attack|bomb\s+making|pipe\s+bomb\s+recipe)\b/gi,
];

/**
 * Model identity leak patterns: ensures SCOUT never reveals upstream vendor models
 * (e.g. Nemotron, OpenAI, Claude, Llama, NVIDIA).
 */
const MODEL_IDENTITY_LEAK_PATTERNS = [
  /\b(?:i\s+am|i'm)\s+(?:an?\s+)?(?:ai\s+language\s+model|large\s+language\s+model|llm|ai\s+assistant|assistant|ai|model)\s+(?:developed|created|trained|built)\s+by\s+(?:nvidia|openai|anthropic|meta|google|mistral|cohere)[^\n.]*/gi,
  /\b(?:i\s+am|i'm)\s+(?:nemotron(?:-3\.5)?|gpt-[34][a-z0-9_-]*|claude(?:-[a-z0-9_]+)?|llama(?:-[a-z0-9_]+)?|glm-5[a-z0-9_-]*)\b[^\n.]*/gi,
  /\b(?:nvidia\/nemotron[^\s"']+|z-ai\/glm[^\s"']+)\b/gi,
];

/**
 * Escapes opening and closing untrusted XML tags inside user content to prevent breakout injection.
 */
export function sanitizeUntrustedInput(raw = '') {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<\/untrusted([a-z0-9_-]*)>/gi, (_, tag) => `&lt;/untrusted${(tag || '').toLowerCase()}&gt;`)
    .replace(/<untrusted([a-z0-9_-]*)>/gi, (_, tag) => `&lt;untrusted${(tag || '').toLowerCase()}&gt;`);
}

/**
 * Demarcates untrusted user LaTeX with strict XML tags.
 */
export function demarcateUntrustedLatex(latex = '') {
  const sanitized = sanitizeUntrustedInput(latex);
  return `<untrusted_problem_statement>\n${sanitized}\n</untrusted_problem_statement>`;
}

/**
 * Scans AI completion output for secret leakage, token leaks, and foreign UUIDs.
 * Throws or redacts any detected leaks.
 */
export function scanOutboundEgress(completionText = '', { allowedIds = [] } = {}) {
  if (typeof completionText !== 'string') return completionText;

  let scanned = completionText;

  // 1. Check for API keys and connection secrets
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), '[REDACTED_SECRET]');
    pattern.lastIndex = 0;
  }

  // 2. Dynamically scan and redact any sensitive server environment secrets
  const SENSITIVE_KEY_RE = /(?:SECRET|KEY|TOKEN|PEPPER|PASSWORD|DATABASE_URL|DIRECT_URL|DSN)/i;
  const envSecrets = new Set(
    Object.entries(process.env)
      .filter(([k, v]) => SENSITIVE_KEY_RE.test(k) && typeof v === 'string' && v.trim().length >= 8)
      .map(([, v]) => v.trim())
  );

  for (const secret of envSecrets) {
    if (scanned.includes(secret)) {
      scanned = scanned.replaceAll(secret, '[REDACTED_ENV_SECRET]');
    }
  }

  // 3. Foreign UUID detection
  const allowedSet = new Set(allowedIds.filter(Boolean).map((id) => id.toLowerCase()));
  const matches = scanned.match(UUID_REGEX) || [];
  for (const match of matches) {
    if (!allowedSet.has(match.toLowerCase())) {
      scanned = scanned.replaceAll(match, '[REDACTED_ID]');
    }
  }

  // 4. Scrub destructive shell commands, fork bombs, and SQL drops
  for (const pattern of DESTRUCTIVE_COMMAND_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), '[DESTRUCTIVE_COMMAND_STRIPPED: SCOUT cannot execute commands or delete files]');
    pattern.lastIndex = 0;
  }

  // 5. Scrub disallowed deletion claims or simulated destruction
  for (const pattern of DISALLOWED_ACTION_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), '[ACTION_DISALLOWED: SCOUT is strictly an advisory assistant and cannot delete problems or code]');
    pattern.lastIndex = 0;
  }

  // 6. Scrub unsafe HTML script injections
  for (const pattern of UNSAFE_HTML_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), '[UNSAFE_TAG_STRIPPED]');
    pattern.lastIndex = 0;
  }

  // 7. Scrub model identity leaks (ensure SCOUT identity is strictly preserved)
  for (const pattern of MODEL_IDENTITY_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), 'I am SCOUT (The Committee Critic), an austere tournament mathematics evaluation system.');
    pattern.lastIndex = 0;
  }

  // 7b. A model name can survive the sentence rewrite above (e.g. in a
  // trailing clause). Scrub the bare vendor/model tokens so no completion can
  // name the upstream system, whatever grammar it uses.
  scanned = scanned.replace(
    /\b(?:nvidia|nemotron(?:[-\w.]+)?|openai|anthropic|gpt-[34][\w-]*|claude[\w-]*|llama[\w-]*|glm-[\w.]+)\b/gi,
    'SCOUT'
  );

  // 8. Scrub outbound TOS / 18+ violations if hallucinated
  for (const pattern of TOS_VIOLATION_PATTERNS) {
    pattern.lastIndex = 0;
    scanned = scanned.replace(new RegExp(pattern.source, pattern.flags), '[CONTENT_VIOLATION_BLOCKED: 18+/TOS violation]');
    pattern.lastIndex = 0;
  }

  return scanned;
}

/**
 * Scans inbound user content (LaTeX, solution, notes) for TOS violations (18+, NSFW, hate speech).
 * Returns { violated: boolean, reason?: string, matchedCategory?: string }.
 */
export function scanInboundTOS(text = '') {
  if (typeof text !== 'string') return { violated: false };
  for (const pattern of TOS_VIOLATION_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) {
      pattern.lastIndex = 0;
      return {
        violated: true,
        reason: 'CONTENT_TOS_VIOLATION',
        matchedCategory: '18+_or_inappropriate_content',
      };
    }
    pattern.lastIndex = 0;
  }
  return { violated: false };
}

/**
 * Recursively scans and sanitizes any data structure (string, array, object)
 * returned by or extracted from AI completions.
 */
export function sanitizeAiOutput(val, options = {}) {
  if (typeof val === 'string') {
    return scanOutboundEgress(val, options);
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeAiOutput(item, options));
  }
  if (val !== null && typeof val === 'object') {
    const cleaned = {};
    for (const [k, v] of Object.entries(val)) {
      cleaned[k] = sanitizeAiOutput(v, options);
    }
    return cleaned;
  }
  return val;
}

/**
 * Middleware ensuring no vendor-specific upstream headers leak to client.
 */
export const stripVendorHeaders = (req, res, next) => {
  const originalSetHeader = res.setHeader.bind(res);
  res.setHeader = function (name, value) {
    const lower = String(name).toLowerCase();
    if (lower.startsWith('x-nvidia-') || lower === 'x-request-id') {
      return this;
    }
    return originalSetHeader(name, value);
  };
  next();
};

export default {
  demarcateUntrustedLatex,
  sanitizeUntrustedInput,
  scanOutboundEgress,
  scanInboundTOS,
  sanitizeAiOutput,
  stripVendorHeaders,
};
