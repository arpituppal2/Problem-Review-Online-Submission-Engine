// The table names db-setup.js must find in the database after `prisma db push`.
//
// Pure so the boot-time tripwire in db-setup.js is unit-testable without a
// database: if this parser ever drifts from how Prisma names tables (default
// = model name; @@map overrides it), the tripwire would either fail-boot on a
// healthy database or — worse — pass one that is missing tables. The test
// suite pins both directions, including parity against the live schema.
//
// The two traps this tokenizer walks around:
//   * `@@map("tests")` is itself a string literal — a parser that strips
//     string contents globally cannot see its own rename directive.
//   * a string literal may contain `model Fake {` or `}` — a parser that
//     ignores strings invents models or truncates bodies at @default values.
// Comments are blanked first (string-aware, so `@default("http://…")`
// survives), then a single token pass consumes whole string literals so
// nothing inside one is ever mistaken for structure.

const blankComments = (source) => {
  const out = source.split('');
  let inString = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (ch === '\\') {
        i += 1; // skip the escaped character
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') out[i++] = ' ';
      i -= 1;
    } else if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      for (let j = i; j < stop; j += 1) out[j] = ' ';
      i = stop - 1;
    }
  }
  return out.join('');
};

// Alternation order matters: @@map first (so its string is captured, not
// consumed as a plain literal), then whole string literals (so `model X {`
// inside a default value is swallowed before the model keyword can match),
// then `model Name {`, then bare braces.
const TOKEN_RE =
  /@@map\s*\(\s*("(?:[^"\\]|\\.)*")\s*\)|"(?:[^"\\]|\\.)*"|\bmodel\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{|([{}])/g;

export const parseExpectedTables = (schemaSource) => {
  const source = blankComments(String(schemaSource || ''));
  const tables = [];
  let depth = 0;
  let match;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(source)) !== null) {
    const [, mapName, modelName, brace] = match;
    if (mapName !== undefined) {
      // @@map sits inside the current model's body and renames its table.
      if (depth > 0 && tables.length > 0) {
        tables[tables.length - 1] = JSON.parse(mapName);
      }
      continue;
    }
    if (modelName !== undefined) {
      depth = 1; // the model's own opening brace was part of this token
      tables.push(modelName);
      continue;
    }
    if (brace === '{') {
      depth += 1;
    } else if (brace === '}') {
      depth -= 1;
    }
  }
  return tables.sort();
};
