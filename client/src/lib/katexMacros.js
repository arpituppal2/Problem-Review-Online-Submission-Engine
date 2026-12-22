/*
  Workspace LaTeX macro registry.

  Directors define shared notation once (\\RR, \\floor, \\ord …) and every
  KaTeX render in the app picks it up, so a statement typed by one author and
  reviewed by another typesets the same way. The server builds the identical
  preamble for the Tectonic booklet — see server/src/lib/latexMacros.js, which
  must stay behaviourally in sync with this file.

  Parsing is deliberately narrow: `\\newcommand{\\name}[n]{body}` only. That is
  exactly what KaTeX's `macros` option accepts, and it keeps the registry from
  becoming a second, silent TeX engine.
*/

/* The notation almost every competition desk already assumes. Always present,
   so a statement written before a workspace ever opened Settings still renders. */
export const DEFAULT_MACRO_DEFINITIONS = [
  '\\newcommand{\\RR}{\\mathbb{R}}',
  '\\newcommand{\\ZZ}{\\mathbb{Z}}',
  '\\newcommand{\\CC}{\\mathbb{C}}',
  '\\newcommand{\\QQ}{\\mathbb{Q}}',
  '\\newcommand{\\NN}{\\mathbb{N}}',
  '\\newcommand{\\floor}[1]{\\lfloor #1 \\rfloor}',
  '\\newcommand{\\ceil}[1]{\\lceil #1 \\rceil}',
  '\\newcommand{\\ord}{\\operatorname{ord}}',
  '\\newcommand{\\lcm}{\\operatorname{lcm}}',
  '\\newcommand{\\gcd}{\\operatorname{gcd}}',
];

const MAX_DEFINITIONS = 120;
const MAX_DEFINITION_LENGTH = 240;
const MAX_EXPANSION_LENGTH = 400;

/* Anything that could reach outside typesetting. These are the same families
   the compiler blocks; a macro registry is author-supplied text that lands in
   a preamble, so it gets the same treatment as any other untrusted source. */
const FORBIDDEN_SOURCE_RE =
  /\\(?:input|include|openin|openout|read|write|immediate|catcode|csname|scantokens|directlua|luaexec|special|usepackage|RequirePackage|def|edef|gdef|xdef|let|futurelet|newenvironment|renewcommand|providecommand|DeclareMathOperator|raisebox)(?![A-Za-z])/i;

const NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,23}$/;
const NEWCOMMAND_RE = /^\\newcommand\s*\{\s*\\([A-Za-z][A-Za-z0-9]{0,23})\s*\}\s*(?:\[([0-9])\])?\s*\{([\s\S]*)\}$/;

const collapse = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Parses one `\\newcommand` line.
 * @returns {{ name: string, key: string, body: string, arity: number } | { error: string }}
 */
export function parseMacroDefinition(raw) {
  const source = collapse(raw);
  if (!source) return { error: 'Empty macro definition.' };
  if (source.length > MAX_DEFINITION_LENGTH) {
    return { error: `Definition is longer than ${MAX_DEFINITION_LENGTH} characters.` };
  }
  const match = NEWCOMMAND_RE.exec(source);
  if (!match) {
    return { error: 'Use \\newcommand{\\name}[1]{…} — one definition per line.' };
  }
  const [, name, arityRaw, rawBody] = match;
  if (!NAME_RE.test(name)) return { error: `\`${name}\` is not a usable macro name.` };
  if (FORBIDDEN_SOURCE_RE.test(source)) {
    return { error: `\`${name}\` uses a command the workspace registry does not allow.` };
  }
  const body = String(rawBody || '').trim();
  if (!body) return { error: `\`${name}\` has an empty body.` };
  if (body.length > MAX_EXPANSION_LENGTH) {
    return { error: `\`${name}\` expands to more than ${MAX_EXPANSION_LENGTH} characters.` };
  }
  // A macro may not name itself: KaTeX would expand until maxExpand trips, and
  // Tectonic would abort the whole booklet with "TeX capacity exceeded".
  if (new RegExp(`\\\\${name}(?![A-Za-z])`).test(body)) {
    return { error: `\`${name}\` refers to itself.` };
  }
  const arity = arityRaw ? Number.parseInt(arityRaw, 10) : 0;
  return { name, key: `\\${name}`, body, arity };
}

/**
 * Parses a whole registry (array of raw lines, or one newline-separated blob).
 * Later definitions win, matching `\newcommand` overriding a default.
 * @returns {{ macros: Record<string,string>, definitions: string[], errors: Array<{ line: string, error: string }> }}
 */
export function parseMacroRegistry(input) {
  const lines = Array.isArray(input)
    ? input
    : String(input ?? '').split('\n');
  const macros = {};
  const definitions = [];
  const errors = [];
  for (const line of lines) {
    const trimmed = String(line ?? '').trim();
    if (!trimmed || trimmed.startsWith('%')) continue;
    const parsed = parseMacroDefinition(trimmed);
    if (parsed.error) {
      errors.push({ line: trimmed, error: parsed.error });
      continue;
    }
    if (definitions.length >= MAX_DEFINITIONS) {
      errors.push({ line: trimmed, error: `Registry is limited to ${MAX_DEFINITIONS} macros.` });
      continue;
    }
    macros[parsed.key] = parsed.body;
    definitions.push(trimmed);
  }
  return { macros, definitions, errors };
}

/** Default registry, parsed the same way as workspace input. */
export const DEFAULT_MACROS = parseMacroRegistry(DEFAULT_MACRO_DEFINITIONS).macros;

let workspaceMacros = {};

/**
 * Installs the workspace registry for every subsequent render. ConfigContext
 * calls this once per /config load; KaTeX reads it on each render, so a
 * macro saved in Settings shows up without a reload.
 */
export function setWorkspaceMacros(input) {
  const { macros } = parseMacroRegistry(input || []);
  workspaceMacros = macros;
  return macros;
}

export function getWorkspaceMacros() {
  return workspaceMacros;
}

/** What every KaTeX call should pass as its `macros` option. */
export function getKatexMacros(definitions) {
  const workspace = definitions === undefined
    ? workspaceMacros
    : parseMacroRegistry(definitions).macros;
  return { ...DEFAULT_MACROS, ...workspace };
}

/** The registry as a TeX preamble block, for the server-side booklet. */
export function buildMacroPreamble(definitions) {
  const { definitions: valid } = parseMacroRegistry(definitions || []);
  return valid.join('\n');
}
