// Central LaTeX & TikZ security definitions and validators.
// Protects server-side TeX compilation against arbitrary file read,
// write, execution, and data exfiltration vulnerabilities.

export const FORBIDDEN_LATEX_COMMANDS_RE =
  /\\(?:input|include|@@input|@input|InputIfFileExists|@iinput|newread|newwrite|subfile|subfileinclude|import|subimport|lstinputlisting|verbatim[a-zA-Z]*input|includegraphics|includepdf|includestandalone|includemedia|includemovie|embedfile|attachfile|pgfimage|epsfbox|epsffile|animategraphics|movie|sound|CatchFileDef|CatchFileEdef|inputminted|tcbinputlisting|openin|read|readline|readfile|closein|openout|write|immediate|ifeof|everyeof|endinput|filecontents|endfilecontents|IfFileExists|XeTeXpicfile|XeTeXpdffile|XeTeXpdfpagecount|pdfximage|pdfximagebbox|pdffilemoddate|ExplSyntaxOn|ExplSyntaxOff|file_[a-zA-Z0-9_:]+|ior_[a-zA-Z0-9_:]+|iow_[a-zA-Z0-9_:]+|sys_[a-zA-Z0-9_:]+|errmessage|errhelp|message|typeout|show|showthe|showtokens|showbox|showlists|meaning|csname|scantokens|catcode|special|directlua|luaexec|luadirect|usepackage|RequirePackage|makeatletter)\b/i;

export const SUSPICIOUS_PATH_RE =
  /(?:\.\.[/\\]|[/\\]\.\.|\/(?:etc|proc|sys|app|home|Users|root)(?:[/\\]|\b)|\/var\/|\.env\b|[A-Za-z]:[/\\](?:[a-zA-Z0-9_.-]+[/\\]|[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]+|Users\b|Windows\b|Program\b|app\b))/i;

// TeX can spell a command with `^^` character codes (for example `^^5c` is a
// backslash). The source is untrusted, so reject the encoding rather than
// trying to enumerate every encoded spelling of every file primitive.
const ENCODED_TEX_TOKEN_RE = /\^\^/;

const rejectEncodedTex = (source) => {
  if (!ENCODED_TEX_TOKEN_RE.test(source)) return;
  const err = new Error('Security error: Encoded TeX tokens are not allowed.');
  err.status = 400;
  err.code = 'ENCODED_TEX_TOKEN';
  throw err;
};

const SIMPLE_FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const assertSimpleFileName = (value, label) => {
  const name = String(value || '').trim();
  if (!name || name.includes('..') || !SIMPLE_FILE_NAME_RE.test(name)) {
    const err = new Error(
      `Security error: Path traversal or unauthorized ${label} reference detected.`
    );
    err.status = 400;
    err.code = 'PATH_TRAVERSAL_DETECTED';
    throw err;
  }
};

// File and macro primitives allowed in a full exam document. Package loading
// is handled separately so ordinary `\usepackage{...}` lists keep working.
const FORBIDDEN_EXAM_COMMANDS_RE =
  /\\(?:input|include|@@input|@input|InputIfFileExists|@iinput|newread|newwrite|subfile|subfileinclude|import|subimport|lstinputlisting|verbatim[a-zA-Z]*input|includepdf|includestandalone|includemedia|includemovie|embedfile|attachfile|pgfimage|epsfbox|epsffile|animategraphics|movie|sound|CatchFileDef|CatchFileEdef|inputminted|tcbinputlisting|openin|read|readline|readfile|closein|openout|write|write18|immediate|ifeof|everyeof|endinput|filecontents|endfilecontents|IfFileExists|XeTeXpicfile|XeTeXpdffile|XeTeXpdfpagecount|pdfximage|pdfximagebbox|pdffilemoddate|ExplSyntaxOn|ExplSyntaxOff|file_[a-zA-Z0-9_:]+|ior_[a-zA-Z0-9_:]+|iow_[a-zA-Z0-9_:]+|sys_[a-zA-Z0-9_:]+|errmessage|errhelp|message|typeout|show|showthe|showtokens|showbox|showlists|meaning|csname|scantokens|catcode|special|directlua|luaexec|luadirect|ShellEscape|graphicspath|DeclareGraphicsRule)\b/i;

// Forbidden exam commands when multi-file deliverable bundle is active.
// In bundle mode, \input and \include are permitted strictly when targeting
// validated sibling files in the bundle.
const FORBIDDEN_EXAM_COMMANDS_EXCEPT_INPUT_RE =
  /\\(?:@@input|@input|InputIfFileExists|@iinput|newread|newwrite|subfileinclude|import|subimport|lstinputlisting|verbatim[a-zA-Z]*input|includepdf|includestandalone|includemedia|includemovie|embedfile|attachfile|pgfimage|epsfbox|epsffile|animategraphics|movie|sound|CatchFileDef|CatchFileEdef|inputminted|tcbinputlisting|openin|read|readline|readfile|closein|openout|write|write18|immediate|ifeof|everyeof|endinput|filecontents|endfilecontents|IfFileExists|XeTeXpicfile|XeTeXpdffile|XeTeXpdfpagecount|pdfximage|pdfximagebbox|pdffilemoddate|ExplSyntaxOn|ExplSyntaxOff|file_[a-zA-Z0-9_:]+|ior_[a-zA-Z0-9_:]+|iow_[a-zA-Z0-9_:]+|sys_[a-zA-Z0-9_:]+|errmessage|errhelp|message|typeout|show|showthe|showtokens|showbox|showlists|meaning|csname|scantokens|catcode|special|directlua|luaexec|luadirect|ShellEscape|graphicspath|DeclareGraphicsRule)\b/i;

export const BUNDLE_FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(tex|sty)$/i;
export const BUNDLE_ASSET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|pdf)$/i;

export const validateBundleFileName = (filename) => {
  const name = String(filename || '').trim();
  if (!name || name.includes('..') || !BUNDLE_FILE_NAME_RE.test(name)) {
    const err = new Error(
      `Security error: Invalid auxiliary file name "${filename}". Must be alphanumeric and end with .tex or .sty.`
    );
    err.status = 400;
    err.code = 'INVALID_BUNDLE_FILE_NAME';
    throw err;
  }
  return name;
};

/* Images and PDFs travel through the same bundle map as text files. Their
   names are restricted to the formats XeTeX can consume; the route also checks
   the bytes themselves, so a renamed executable cannot masquerade as a logo. */
export const validateBundleAssetName = (filename) => {
  const name = String(filename || '').trim();
  if (!name || name.includes('..') || !BUNDLE_ASSET_NAME_RE.test(name)) {
    const err = new Error(
      `Security error: Invalid image file name "${filename}". Must be alphanumeric and end with .png, .jpg, .jpeg or .pdf.`
    );
    err.status = 400;
    err.code = 'INVALID_BUNDLE_ASSET_NAME';
    throw err;
  }
  return name;
};

export const STRICT_TIKZ_RE =
  /^\\begin\{(tikzpicture\*?|tikzcd\*?)\}[\s\S]*?\\end\{\1\}$/;

export const stripLatexComments = (code) =>
  String(code || '').replace(/(^|[^\\])%.*$/gm, '$1').trim();

const skipTikzWhitespace = (text, start) => {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
};

/* Read a balanced `{...}` or `[...]` group, honouring escaped delimiters. */
const readTikzGroup = (text, start, open, close) => {
  if (text[start] !== open) return -1;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
};

const PREAMBLE_ARG_RE = /^[A-Za-z0-9_.,\s*-]+$/;

/* Parse the optional [..] and required {..} arguments of a preamble command.
   Only simple package/class/library names are accepted here; anything else is
   left for validation to reject with a clear preamble message. */
const readPreambleArguments = (text, cursor, { optional = true, required = true } = {}) => {
  let i = skipTikzWhitespace(text, cursor);
  if (optional && text[i] === '[') {
    const end = readTikzGroup(text, i, '[', ']');
    if (end === -1 || !PREAMBLE_ARG_RE.test(text.slice(i + 1, end - 1))) return -1;
    i = skipTikzWhitespace(text, end);
  }
  if (required) {
    if (text[i] !== '{') return -1;
    const end = readTikzGroup(text, i, '{', '}');
    if (end === -1 || !PREAMBLE_ARG_RE.test(text.slice(i + 1, end - 1))) return -1;
    i = end;
  }
  return i;
};

const tikzPreambleError = (detail = '') => {
  const err = new Error(
    `Preamble commands such as \\usepackage and \\usetikzlibrary are managed automatically; include only the diagram body inside tikzpicture or tikzcd.${detail ? ` ${detail}` : ''}`
  );
  err.status = 400;
  err.code = 'TIKZ_PREAMBLE_MANAGED';
  return err;
};

const invalidTikzStructureError = () => {
  const err = new Error(
    'Security error: Diagram snippet must be enclosed entirely within a single tikzpicture or tikzcd environment. Preamble commands such as \\usepackage and \\usetikzlibrary are added automatically, so include only the diagram body; \\tikzset definitions above the picture are allowed.'
  );
  err.status = 400;
  err.code = 'INVALID_TIKZ_STRUCTURE';
  return err;
};

/**
 * Split a pasted TikZ snippet into its managed preamble and body.
 *
 * `\documentclass`, `\usepackage`, `\usetikzlibrary` and document wrappers
 * are managed by the sandbox and stripped so authors can paste a full
 * standalone file. `\tikzset{...}` definitions above the picture are kept and
 * emitted before the environment. Any other prefix/suffix text is returned as
 * leftover so validation can reject it.
 */
const parseTikzSnippet = (rawCode) => {
  const source = stripLatexComments(rawCode);
  const envMatch = /\\begin\{(tikzpicture\*?|tikzcd\*?)\}/.exec(source);
  if (!envMatch) {
    return {
      envFound: false,
      envBlock: '',
      defs: [],
      leftoverPrefix: source,
      leftoverSuffix: '',
      normalized: source,
    };
  }
  const envName = envMatch[1];
  const endToken = `\\end{${envName}}`;
  const endAt = source.indexOf(endToken, envMatch.index + envMatch[0].length);
  if (endAt === -1) {
    return {
      envFound: false,
      envBlock: '',
      defs: [],
      leftoverPrefix: source,
      leftoverSuffix: '',
      normalized: source,
    };
  }
  const envBlock = source.slice(envMatch.index, endAt + endToken.length);
  const prefix = source.slice(0, envMatch.index);
  let suffix = source.slice(endAt + endToken.length);
  const defs = [];
  let leftoverPrefix = '';
  let i = 0;
  while (i < prefix.length) {
    i = skipTikzWhitespace(prefix, i);
    if (i >= prefix.length) break;
    const rest = prefix.slice(i);
    let consumed = -1;
    let match;
    if ((match = /^\\(?:usepackage|usetikzlibrary)\b/.exec(rest))) {
      consumed = readPreambleArguments(prefix, i + match[0].length, { optional: true, required: true });
    } else if ((match = /^\\documentclass\b/.exec(rest))) {
      consumed = readPreambleArguments(prefix, i + match[0].length, { optional: true, required: true });
    } else if ((match = /^\\(?:begin|end)\s*\{document\}/.exec(rest))) {
      consumed = i + match[0].length;
    } else if ((match = /^\\tikzset\b/.exec(rest))) {
      const braceAt = skipTikzWhitespace(prefix, i + match[0].length);
      if (prefix[braceAt] === '{') {
        const end = readTikzGroup(prefix, braceAt, '{', '}');
        if (end !== -1) {
          defs.push(prefix.slice(i, end).trim());
          consumed = end;
        }
      }
    }
    if (consumed === -1) {
      // Unknown or malformed prefix content stays in the normalised string so
      // the security/structure checks below reject it instead of dropping it.
      leftoverPrefix = prefix.slice(i).trim();
      break;
    }
    i = consumed;
  }

  suffix = suffix.trim();
  if (/\\end\s*\{document\}\s*$/.test(suffix)) {
    suffix = suffix.replace(/\\end\s*\{document\}\s*$/, '').trim();
  }
  const leftoverSuffix = suffix;
  const normalized = [defs.join('\n'), leftoverPrefix, envBlock.trim(), leftoverSuffix]
    .filter(Boolean)
    .join('\n');
  return { envFound: true, envBlock, defs, leftoverPrefix, leftoverSuffix, normalized };
};

/** Normalise a TikZ snippet by stripping only the managed preamble commands. */
export const normalizeTikzSnippet = (code) => {
  if (typeof code !== 'string') return '';
  rejectEncodedTex(code);
  return parseTikzSnippet(code).normalized;
};

/**
 * Validates untrusted TikZ snippet before compiler invocation and returns the
 * normalised body (managed preamble stripped, `\tikzset` definitions kept).
 * Rejects any non-TikZ environments, arbitrary text outside the environment,
 * forbidden I/O / exfiltration commands, or filesystem path traversals.
 */
export const validateTikzSnippet = (code) => {
  if (typeof code !== 'string' || !code.trim()) {
    const err = new Error('Missing diagram snippet.');
    err.status = 400;
    throw err;
  }

  rejectEncodedTex(code);
  const parsed = parseTikzSnippet(code);
  const normalized = parsed.normalized;

  // Leftover preamble commands (inside the picture, malformed or wrapped in
  // unknown syntax) get a helpful message instead of the generic security one.
  if (/(?:\\usepackage\b|\\usetikzlibrary\b)/i.test(normalized)) {
    throw tikzPreambleError('Remove preamble commands from inside the diagram.');
  }
  if (/(?:\\documentclass\b|\\(?:begin|end)\s*\{document\})/i.test(normalized)) {
    throw tikzPreambleError('Remove the document wrapper and paste only the diagram body.');
  }

  if (FORBIDDEN_LATEX_COMMANDS_RE.test(normalized)) {
    const err = new Error(
      'Security error: Forbidden LaTeX command detected in diagram snippet.'
    );
    err.status = 400;
    err.code = 'FORBIDDEN_LATEX_COMMAND';
    throw err;
  }

  if (/\\begin\s*\{filecontents\*?\}/i.test(normalized)) {
    const err = new Error(
      'Security error: Forbidden LaTeX command detected in diagram snippet.'
    );
    err.status = 400;
    err.code = 'FORBIDDEN_LATEX_COMMAND';
    throw err;
  }

  if (SUSPICIOUS_PATH_RE.test(normalized)) {
    const err = new Error(
      'Security error: Unauthorized filesystem path or sensitive file reference detected.'
    );
    err.status = 400;
    err.code = 'PATH_TRAVERSAL_DETECTED';
    throw err;
  }

  if (!parsed.envFound || parsed.leftoverPrefix || parsed.leftoverSuffix) {
    throw invalidTikzStructureError();
  }

  const begins = parsed.envBlock.match(/\\begin\{(?:tikzpicture\*?|tikzcd\*?)\}/g) || [];
  const ends = parsed.envBlock.match(/\\end\{(?:tikzpicture\*?|tikzcd\*?)\}/g) || [];
  if (begins.length !== 1 || ends.length !== 1 || !STRICT_TIKZ_RE.test(parsed.envBlock)) {
    throw invalidTikzStructureError();
  }

  return normalized;
};

/**
 * Validates full LaTeX document for PDF compilation (/api/compile).
 * Blocks file-reading primitives and path traversal attempts.
 */
export const validateExamLatex = (latex, options = {}) => {
  if (typeof latex !== 'string' || !latex.trim()) {
    const err = new Error('Missing "latex" field.');
    err.status = 400;
    throw err;
  }

  rejectEncodedTex(latex);

  const stripped = stripLatexComments(latex);

  const allowedBundleFiles = options.allowedBundleFiles
    ? new Set(
        [...options.allowedBundleFiles].flatMap((f) => [
          String(f || '').trim(),
          String(f || '').trim().replace(/\.tex$/i, ''),
        ])
      )
    : null;

  if (allowedBundleFiles) {
    // In bundle mode, verify all \input, \include, \subfile point strictly to allowed sibling files
    const inputMatches = stripped.matchAll(
      /\\(?:input|include|subfile)(?![A-Za-z])\s*(?:\{([^}]+)\}|([A-Za-z0-9_.-]+))/gi
    );
    for (const match of inputMatches) {
      const target = (match[1] || match[2] || '').trim();
      assertSimpleFileName(target, 'included file');
      if (!allowedBundleFiles.has(target)) {
        const err = new Error(
          `Security error: Included file "${target}" is not present in the deliverable bundle.`
        );
        err.status = 400;
        err.code = 'UNAUTHORIZED_FILE_INCLUDE';
        throw err;
      }
    }

    if (FORBIDDEN_EXAM_COMMANDS_EXCEPT_INPUT_RE.test(stripped)) {
      const err = new Error(
        'Security error: Forbidden LaTeX command detected in document.'
      );
      err.status = 400;
      err.code = 'FORBIDDEN_LATEX_COMMAND';
      throw err;
    }
  } else {
    if (FORBIDDEN_EXAM_COMMANDS_RE.test(stripped)) {
      const err = new Error(
        'Security error: Forbidden LaTeX command detected in document.'
      );
      err.status = 400;
      err.code = 'FORBIDDEN_LATEX_COMMAND';
      throw err;
    }
  }

  if (/\\begin\s*\{filecontents\*?\}/i.test(stripped)) {
    const err = new Error(
      'Security error: Forbidden LaTeX command detected in document.'
    );
    err.status = 400;
    err.code = 'FORBIDDEN_LATEX_COMMAND';
    throw err;
  }

  // Image and package/class names are resolved by TeX inside its working
  // directory. Do not let a macro, traversal, or absolute path select a file
  // outside it.
  for (const match of stripped.matchAll(/\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/gi)) {
    assertSimpleFileName(match[1], 'image');
  }
  for (const match of stripped.matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/gi)) {
    for (const packageName of String(match[1] || '').split(',')) {
      assertSimpleFileName(packageName, 'package');
    }
  }
  for (const match of stripped.matchAll(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/gi)) {
    assertSimpleFileName(match[1], 'document class');
  }
};

/**
 * TeX preamble security block injected right before \begin{document}.
 * Neutralizes file I/O primitives at the TeX engine level.
 */
export const TIKZ_SECURITY_PREAMBLE = `\\makeatletter
\\AtBeginDocument{
  \\let\\read\\relax
  \\let\\openout\\relax
  \\let\\ExplSyntaxOn\\relax
  \\let\\ExplSyntaxOff\\relax
  \\let\\show\\relax
  \\let\\showthe\\relax
}
\\makeatother`;

/**
 * Sensitive environment variables that must never leak to subprocesses.
 */
export const SENSITIVE_ENV_KEYS = [
  'DATABASE_URL',
  'DIRECT_URL',
  'RLS_DATABASE_URL',
  'JWT_SECRET',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  'PROSE_FIELD_ENCRYPTION_KEY',
  'PROSE_EMAIL_INDEX_KEY',
  'PROSE_TOURNAMENT_CODE_KEY',
  'PROSE_PASSWORD_PEPPER',
  'PROSE_HELCIM_API_TOKEN',
];

export const buildSafeTectonicEnv = (baseEnv = {}, extra = {}) => {
  const safe = { ...baseEnv };
  for (const key of SENSITIVE_ENV_KEYS) {
    delete safe[key];
  }
  return { ...safe, ...extra };
};

/**
 * Sanitizes compiler stderr to prevent information leakage
 * (file paths, environment variables, hex-dumped data) and maps
 * cryptic compiler line numbers to user snippet lines.
 */
export const sanitizeCompilerStderr = (stderr, userSnippet = '', preambleLineCount = 0) => {
  if (!stderr || typeof stderr !== 'string') return 'Compilation failed.';

  const snippetLines = typeof userSnippet === 'string' ? userSnippet.split('\n') : [];
  const lines = stderr.split('\n');
  const sanitizedLines = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Filter out internal filesystem access warnings and tectonic engine internals
    if (/warning:\s*accessing\s*(?:absolute|relative)\s*path/i.test(line)) continue;
    if (/something bad happened inside XeTeX/i.test(line)) continue;
    if (/halted on potentially-recoverable error/i.test(line)) continue;
    if (/Transcript written on/i.test(line)) continue;
    if (/Output written on/i.test(line)) continue;
    if (/Package shellesc Warning/i.test(line)) continue;
    if (/Document Class:/i.test(line)) continue;
    if (/L3 programming layer/i.test(line)) continue;
    if (/LaTeX2e </i.test(line)) continue;
    if (/Type\s+H\s+<return>/i.test(line)) continue;
    if (/See the .* package documentation/i.test(line)) continue;
    if (/For additional information on/i.test(line)) continue;
    if (/\.(?:sty|cls|fd|def|code\.tex)\b|\b(?:standalone|shellesc|ifluatex|xkeyval|xkvutils|keyval|amsmath|pgfsys|pgfmath)\b/i.test(line)) continue;
    if (/^[()/\s.,;:'"a-zA-Z0-9_-]+\.(?:def|tex|sty)\)?/i.test(line)) continue;
    if (/^\([a-zA-Z0-9_.-]+\.?tex\b/i.test(line)) continue;
    if (/^[()]+$/.test(line)) continue;
    if (/^={10,}$/.test(line)) continue;

    // Map document.tex:N: to Line M: in user snippet
    let cleaned = line.replace(/(?:error:\s*)?(?:document\.tex|\[file\]):(\d+):\s*(.*)/gi, (match, lineStr, rest) => {
      const docLine = parseInt(lineStr, 10);
      if (preambleLineCount && docLine > preambleLineCount) {
        const userLine = docLine - preambleLineCount;
        const codeAtLine = snippetLines[userLine - 1] ? ` (\`${snippetLines[userLine - 1].trim()}\`)` : '';
        return `Line ${userLine}${codeAtLine}: ${rest}`;
      }
      return `Line ${docLine}: ${rest}`;
    });

    // Also map TeX l.N ... notation
    cleaned = cleaned.replace(/^l\.(\d+)\s*(.*)/i, (match, lineStr, rest) => {
      const docLine = parseInt(lineStr, 10);
      if (preambleLineCount && docLine > preambleLineCount) {
        const userLine = docLine - preambleLineCount;
        return `Line ${userLine}: ${rest}`;
      }
      return match;
    });

    // Redact absolute paths (Windows C:/..., Unix /...)
    cleaned = cleaned
      .replace(/[A-Za-z]:[/\\][^\s'"`,;)]+/g, '[file]')
      .replace(/(?:\/[a-zA-Z0-9_.-]+){2,}/g, '[file]');

    // Redact potential hex dump data (hex tokens with 8 or more characters)
    cleaned = cleaned.replace(/\b[0-9a-fA-F]{8,}\b/g, '[data]');

    // Strip sensitive names
    cleaned = cleaned.replace(/\.env(?:\.[a-zA-Z0-9_-]+)?\b/gi, '[config]');

    sanitizedLines.push(cleaned);
  }

  // Find the primary TeX error line (starts with '!' or 'Line' or 'error:')
  const primaryError = sanitizedLines.find((l) => l.startsWith('!') || l.startsWith('Line') || l.startsWith('error:'));
  if (primaryError) {
    const errorIdx = sanitizedLines.indexOf(primaryError);
    return sanitizedLines.slice(errorIdx, errorIdx + 4).join('\n').slice(0, 1000);
  }

  return sanitizedLines.slice(0, 5).join('\n').slice(0, 1000) || 'LaTeX compilation failed.';
};
