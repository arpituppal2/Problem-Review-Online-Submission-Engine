import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from '@/components/ui/shadcn/code-block';

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'terminal']);
const JS_LANGS = new Set(['js', 'javascript', 'jsx', 'ts', 'typescript', 'tsx', 'json']);
const PY_LANGS = new Set(['py', 'python']);
const SHELL_COMMANDS = new Set([
  'npx', 'npm', 'pnpm', 'yarn', 'bun', 'node', 'deno', 'git', 'cd', 'ls', 'cat',
  'curl', 'wget', 'echo', 'export', 'sudo', 'python', 'python3', 'pip', 'pip3',
  'docker', 'make', 'bash', 'sh', 'rm', 'cp', 'mv', 'mkdir', 'touch', 'grep',
  'find', 'sed', 'awk', 'tar', 'zip', 'unzip', 'pytest', 'uvicorn',
]);
const KEYWORDS = {
  shell: new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'in', 'case', 'esac', 'function', 'return', 'export', 'local']),
  js: new Set(['const', 'let', 'var', 'function', 'return', 'import', 'from', 'export', 'default', 'class', 'extends', 'new', 'async', 'await', 'if', 'else', 'for', 'while', 'switch', 'case', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'null', 'undefined', 'true', 'false', 'this']),
  python: new Set(['def', 'return', 'import', 'from', 'as', 'class', 'if', 'elif', 'else', 'for', 'while', 'in', 'not', 'and', 'or', 'try', 'except', 'finally', 'with', 'lambda', 'yield', 'None', 'True', 'False', 'pass', 'break', 'continue']),
  generic: new Set(['if', 'else', 'for', 'while', 'return', 'function', 'class', 'const', 'let', 'var', 'import', 'export', 'def', 'true', 'false', 'null', 'None', 'True', 'False']),
};

const languageKind = (lang) => {
  const value = String(lang || '').toLowerCase();
  if (SHELL_LANGS.has(value)) return 'shell';
  if (JS_LANGS.has(value)) return 'js';
  if (PY_LANGS.has(value)) return 'python';
  return 'generic';
};

/** Tokenise one code line into plain text and safe React spans. */
export function highlightCodeLine(line, lang = '') {
  const text = String(line || '');
  if (!text) return '';
  const kind = languageKind(lang);
  const keywords = KEYWORDS[kind] || KEYWORDS.generic;
  const tokens = [];
  let buffer = '';
  let index = 0;
  let key = 0;
  let commandPosition = true;

  const flush = () => {
    if (buffer) {
      tokens.push(buffer);
      buffer = '';
    }
  };
  const pushToken = (className, value) => {
    flush();
    tokens.push(<span key={key} className={className}>{value}</span>);
    key += 1;
  };

  while (index < text.length) {
    const rest = text.slice(index);
    const char = text[index];

    if (((kind === 'shell' || kind === 'python') && char === '#' && (index === 0 || /\s/.test(text[index - 1])))
      || ((kind === 'js' || kind === 'python') && rest.startsWith('//'))) {
      pushToken('scout-code__comment', rest);
      break;
    }
    if (char === '"' || char === "'" || char === '`') {
      let end = index + 1;
      while (end < text.length && text[end] !== char) {
        end += text[end] === '\\' ? 2 : 1;
      }
      const value = text.slice(index, Math.min(end + 1, text.length));
      pushToken('scout-code__string', value);
      index += value.length;
      commandPosition = false;
      continue;
    }
    const numberMatch = /^\d+(?:\.\d+)?/.exec(rest);
    if (numberMatch) {
      pushToken('scout-code__number', numberMatch[0]);
      index += numberMatch[0].length;
      commandPosition = false;
      continue;
    }
    const wordMatch = /^[A-Za-z_$][\w$-]*/.exec(rest);
    if (wordMatch) {
      const word = wordMatch[0];
      if (kind === 'shell' && commandPosition && SHELL_COMMANDS.has(word)) {
        pushToken('scout-code__command', word);
      } else if (keywords.has(word)) {
        pushToken('scout-code__keyword', word);
      } else {
        buffer += word;
      }
      index += word.length;
      commandPosition = false;
      continue;
    }
    if (/\s/.test(char)) {
      buffer += char;
      index += 1;
      continue;
    }
    if ('|;&('.includes(char)) commandPosition = true;
    buffer += char;
    index += 1;
  }
  flush();
  return tokens.length ? tokens : text;
}

export default function ScoutCodeBlock({ code = '', lang = '' }) {
  const raw = String(code || '');
  const label = String(lang || '').trim();
  const lines = raw.replace(/\n$/, '').split('\n');
  return (
    <CodeBlock className="scout-code-block" data-lang={label || 'text'}>
      <CodeBlockHeader className="scout-code-block__header">
        <CodeBlockTitle className="scout-code-block__title">{label || 'text'}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={raw} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent lineNumbers className="scout-code-block__content">
        {lines.map((line, index) => (
          <CodeBlockLine key={index} number={index + 1}>
            {highlightCodeLine(line, label)}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}
