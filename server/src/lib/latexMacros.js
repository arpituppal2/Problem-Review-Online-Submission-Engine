/*
  Server-side half of the Workspace LaTeX Macro Registry.

  The client registry (client/src/lib/katexMacros.js) typesets previews; this
  module produces the same `\\newcommand` block for the Tectonic booklet so a
  macro used in a statement renders identically in the PDF. Both parsers accept
  exactly `\\newcommand{\\name}[n]{body}` and reject the same command families,
  so a macro either works in both places or in neither.
*/

const MAX_DEFINITIONS = 120;
const MAX_DEFINITION_LENGTH = 240;
const MAX_EXPANSION_LENGTH = 400;

const FORBIDDEN_SOURCE_RE =
  /\\(?:input|include|openin|openout|read|write|immediate|catcode|csname|scantokens|directlua|luaexec|special|usepackage|RequirePackage|def|edef|gdef|xdef|let|futurelet|newenvironment|renewcommand|providecommand|DeclareMathOperator|raisebox)(?![A-Za-z])/i;

const NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,23}$/;
const NEWCOMMAND_RE = /^\\newcommand\s*\{\s*\\([A-Za-z][A-Za-z0-9]{0,23})\s*\}\s*(?:\[([0-9])\])?\s*\{([\s\S]*)\}$/;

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

const collapse = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseMacroDefinition(raw) {
  const source = collapse(raw);
  if (!source) return { error: 'Empty macro definition.' };
  if (source.length > MAX_DEFINITION_LENGTH) {
    return { error: `Definition is longer than ${MAX_DEFINITION_LENGTH} characters.` };
  }
  const match = NEWCOMMAND_RE.exec(source);
  if (!match) return { error: 'Use \\newcommand{\\name}[1]{…} — one definition per line.' };
  const [, name, , rawBody] = match;
  if (!NAME_RE.test(name)) return { error: `\`${name}\` is not a usable macro name.` };
  if (FORBIDDEN_SOURCE_RE.test(source)) {
    return { error: `\`${name}\` uses a command the workspace registry does not allow.` };
  }
  const body = String(rawBody || '').trim();
  if (!body) return { error: `\`${name}\` has an empty body.` };
  if (body.length > MAX_EXPANSION_LENGTH) {
    return { error: `\`${name}\` expands to more than ${MAX_EXPANSION_LENGTH} characters.` };
  }
  if (new RegExp(`\\\\${name}(?![A-Za-z])`).test(body)) {
    return { error: `\`${name}\` refers to itself.` };
  }
  return { name, key: `\\${name}`, body };
}

/** Validates a registry and returns only the definitions safe to compile.
    Accepts an array of lines, one newline-separated blob, or a settings object. */
export function parseMacroRegistry(input) {
  const lines = Array.isArray(input)
    ? input
    : input && typeof input === 'object'
      ? macrosFromSettings(input)
      : String(input ?? '').split('\n');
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
    definitions.push(trimmed);
  }
  return { definitions, errors };
}

/** Reads the registry the way it is stored on Organization.settings. */
export function macrosFromSettings(settings) {
  const raw = settings?.latexMacros;
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.split('\n');
  return [];
}

/** The defaults plus the workspace registry, as one preamble block. */
export function buildMacroPreamble(settingsOrDefinitions) {
  const workspace = Array.isArray(settingsOrDefinitions) || typeof settingsOrDefinitions === 'string'
    ? settingsOrDefinitions
    : macrosFromSettings(settingsOrDefinitions);
  const { definitions } = parseMacroRegistry([...DEFAULT_MACRO_DEFINITIONS, ...workspace]);
  // A workspace redefinition of a default must win, not duplicate: keep the
  // last definition per macro name, in first-seen order.
  const seen = new Map();
  const order = [];
  for (const definition of definitions) {
    const parsed = parseMacroDefinition(definition);
    if (parsed.error) continue;
    if (!seen.has(parsed.name)) order.push(parsed.name);
    seen.set(parsed.name, definition);
  }
  return order.map((name) => seen.get(name)).join('\n');
}

/**
 * Injects the registry into a complete TeX document.
 * Preamble-only: inserting `\\newcommand` after `\\begin{document}` is legal TeX
 * but breaks when the macro is used in a moving argument, so we place it before
 * the document starts whenever one is present.
 */
export function injectMacroPreamble(latex, settingsOrDefinitions) {
  const source = String(latex ?? '');
  const preamble = buildMacroPreamble(settingsOrDefinitions);
  if (!preamble) return source;
  const marker = '\\begin{document}';
  const at = source.indexOf(marker);
  if (at === -1) return `${preamble}\n${source}`;
  return `${source.slice(0, at)}${preamble}\n${source.slice(at)}`;
}
