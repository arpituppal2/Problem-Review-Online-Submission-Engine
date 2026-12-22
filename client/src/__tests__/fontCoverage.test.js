// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { parse } from '@babel/parser';
import traverseModule from '@babel/traverse';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(here, '../..');
const traverse = traverseModule.default ?? traverseModule;
const genericFamily = /^(inherit|initial|unset|revert|revert-layer|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|emoji|math|fangsong|georgia)$/i;

function walk(dir, predicate) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(file, predicate));
    else if (predicate(file)) files.push(file);
  }
  return files;
}

const cssFiles = walk(path.join(clientRoot, 'src'), (file) => file.endsWith('.css'));
const jsFiles = walk(path.join(clientRoot, 'src'), (file) => /\.(jsx?|tsx?)$/.test(file));

const variables = {};
for (const file of cssFiles) {
  const root = postcss.parse(fs.readFileSync(file, 'utf8'));
  root.walkDecls((decl) => {
    if (decl.prop.startsWith('--')) variables[decl.prop] = decl.value.replace(/!important\s*$/i, '').trim();
  });
}

function resolveVariables(value, seen = new Set()) {
  let resolved = String(value).replace(/!important\s*$/i, '').trim();
  for (let pass = 0; pass < 12 && /var\(/.test(resolved); pass += 1) {
    resolved = resolved.replace(/var\((--[\w-]+)(?:,\s*([^)]*))?\)/g, (_, name, fallback) => {
      if (seen.has(name)) return fallback ?? '';
      seen.add(name);
      return variables[name] ? resolveVariables(variables[name], seen) : (fallback ?? '');
    });
  }
  return resolved;
}

function familyParts(value) {
  const resolved = resolveVariables(value);
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < resolved.length; index += 1) {
    const char = resolved[index];
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(resolved.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(resolved.slice(start));
  return parts.map((part) => part.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

function primaryFamily(value) {
  const first = familyParts(value)[0];
  return first && !genericFamily.test(first) ? first : null;
}

function numericWeight(value) {
  const normalized = resolveVariables(value).toLowerCase().trim();
  if (normalized === 'bold' || normalized === 'bolder') return 700;
  if (normalized === 'normal' || normalized === 'lighter') return 400;
  const match = normalized.match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function weightValues(node) {
  if (!node) return [];
  if (node.type === 'NumericLiteral') return [Number(node.value)];
  if (node.type === 'StringLiteral') return [numericWeight(node.value)].filter(Number.isFinite);
  if (node.type === 'ConditionalExpression') return [...weightValues(node.consequent), ...weightValues(node.alternate)];
  if (node.type === 'LogicalExpression') return [...weightValues(node.left), ...weightValues(node.right)];
  if (node.type === 'ParenthesizedExpression') return weightValues(node.expression);
  return [];
}

function shorthand(value) {
  const resolved = resolveVariables(value);
  if (/^inherit$/i.test(resolved)) return null;
  const tokens = resolved.split(/\s+/).filter(Boolean);
  const sizeIndex = tokens.findIndex((token) => /(?:\d|var\()/.test(token) && !/^\d{3}$/.test(token));
  if (sizeIndex < 0) return null;
  const weightToken = tokens.slice(0, sizeIndex).find((token) => /^(\d{3}|bold|bolder|normal|lighter)$/i.test(token));
  let rest = tokens.slice(sizeIndex + 1);
  if (rest[0] === '/') rest = rest.slice(2);
  else if (rest[0]?.startsWith('/')) rest = rest.slice(1);
  return {
    family: primaryFamily(rest.join(' ')),
    weight: weightToken ? numericWeight(weightToken) : null,
  };
}

const requested = new Map();
function request(family, weight, source) {
  if (!family || !Number.isFinite(weight)) return;
  const key = `${family}\t${weight}`;
  if (!requested.has(key)) requested.set(key, { family, weight, sources: new Set() });
  requested.get(key).sources.add(source);
}

const declaredFaces = [];
function addFaces(css, sourceFile) {
  const root = postcss.parse(css);
  root.walkAtRules('font-face', (atRule) => {
    const declaration = (property) => atRule.nodes.find((node) => node.type === 'decl' && node.prop === property)?.value;
    const family = declaration('font-family')?.replace(/^['"]|['"]$/g, '');
    const weight = declaration('font-weight') ?? '400';
    const src = declaration('src') ?? '';
    const source = src.match(/url\((['"]?)([^)'"]+)\1\)/)?.[2];
    declaredFaces.push({
      family,
      source,
      sourceFile,
      display: declaration('font-display'),
      unicodeRange: declaration('unicode-range'),
      minWeight: numericWeight(weight.split(/\s+/)[0]),
      maxWeight: numericWeight(weight.split(/\s+/)[1] ?? weight.split(/\s+/)[0]),
    });
  });
}

for (const file of cssFiles) {
  const relative = path.relative(clientRoot, file);
  const root = postcss.parse(fs.readFileSync(file, 'utf8'));
  addFaces(root.toString(), relative);
  root.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && /font-face/i.test(rule.parent.name)) return;
    const declarations = rule.nodes?.filter((node) => node.type === 'decl') ?? [];
    const familyDeclaration = declarations.find((decl) => decl.prop === 'font-family');
    const weightDeclaration = declarations.find((decl) => decl.prop === 'font-weight');
    const shorthandDeclaration = declarations.find((decl) => decl.prop === 'font');
    let family = familyDeclaration ? primaryFamily(familyDeclaration.value) : null;
    let weight = weightDeclaration ? numericWeight(weightDeclaration.value) : null;
    if (shorthandDeclaration) {
      const parsed = shorthand(shorthandDeclaration.value);
      if (parsed) {
        family = parsed.family ?? family;
        weight = parsed.weight ?? weight;
      }
    }
    if (family) request(family, weight ?? 400, `${relative}: ${rule.selector}`);
    else if (Number.isFinite(weight)) request('Google Sans Flex', weight, `${relative}: ${rule.selector} (inherited family)`);
  });
}

const bodyFamily = (() => {
  for (const file of cssFiles) {
    const root = postcss.parse(fs.readFileSync(file, 'utf8'));
    let found = null;
    root.walkRules((rule) => {
      if (found || !rule.nodes) return;
      if (rule.selector.split(',').map((part) => part.trim()).includes('body')) {
        const declaration = rule.nodes.find((node) => node.type === 'decl' && node.prop === 'font-family');
        if (declaration) found = primaryFamily(declaration.value);
      }
    });
    if (found) return found;
  }
  return null;
})();

for (const file of jsFiles) {
  const relative = path.relative(clientRoot, file);
  let ast;
  try {
    ast = parse(fs.readFileSync(file, 'utf8'), { sourceType: 'module', plugins: ['jsx'] });
  } catch {
    continue;
  }
  traverse(ast, {
    ObjectExpression(objectPath) {
      let family = null;
      let weights = [];
      for (const property of objectPath.node.properties) {
        if (property.type !== 'ObjectProperty' || property.computed) continue;
        const key = property.key.type === 'Identifier' ? property.key.name : property.key.value;
        if (key === 'fontFamily' && property.value.type === 'StringLiteral') family = property.value.value;
        if (key === 'fontWeight') weights.push(...weightValues(property.value));
      }
      if (family) {
        const primary = primaryFamily(family);
        if (primary) {
          for (const weight of weights.length ? weights : [400]) {
            request(primary, weight, `${relative}:${objectPath.node.loc?.start.line} inline style`);
          }
        }
      } else {
        for (const weight of weights) request(bodyFamily, weight, `${relative}:${objectPath.node.loc?.start.line} inline weight`);
      }
    },
    JSXAttribute(attributePath) {
      if (attributePath.node.name.name !== 'className') return;
      const value = attributePath.node.value;
      const className = value?.type === 'StringLiteral'
        ? value.value
        : value?.type === 'JSXExpressionContainer' && value.expression.type === 'TemplateLiteral'
          ? value.expression.quasis.map((quasi) => quasi.value.cooked ?? '').join(' ')
          : '';
      if (!className) return;
      const tokens = [...className.matchAll(/(?<![\w-])font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black|sans|mono|serif)\b/g)].map((match) => match[1]);
      if (!tokens.length) return;
      const family = tokens.includes('mono') ? primaryFamily('var(--font-mono)') : primaryFamily('var(--font-sans)');
      const weight = tokens.includes('black') ? 900
        : tokens.includes('extrabold') ? 800
          : tokens.includes('bold') ? 700
            : tokens.includes('semibold') ? 600
              : tokens.includes('medium') ? 500
                : tokens.includes('light') ? 300
                  : tokens.includes('extralight') ? 200
                    : tokens.includes('thin') ? 100 : 400;
      request(family, weight, `${relative}:${attributePath.node.loc?.start.line} Tailwind (${tokens.join(' ')})`);
    },
  });
}

// KaTeX ships its own faces for the metric font used by `.katex`; include them in coverage.
const katexCssPath = path.join(clientRoot, 'node_modules/katex/dist/katex.min.css');
const katexRelative = path.relative(clientRoot, katexCssPath);
addFaces(fs.readFileSync(katexCssPath, 'utf8'), katexRelative);

function resolvesLocally(face) {
  if (!face.source) return false;
  if (face.source.startsWith('/fonts/')) {
    return fs.existsSync(path.join(clientRoot, 'public', 'fonts', face.source.slice('/fonts/'.length)));
  }
  if (face.source.startsWith('fonts/')) {
    return fs.existsSync(path.join(path.dirname(katexCssPath), face.source));
  }
  return false;
}

function covers(face, pair) {
  return face.family === pair.family && face.minWeight <= pair.weight && pair.weight <= face.maxWeight;
}

describe('shipped font coverage', () => {
  it('has a shipped @font-face for every requested custom family/weight pair', () => {
    const pairs = [...requested.values()];
    const uncovered = pairs
      .filter((pair) => !declaredFaces.some((face) => covers(face, pair)))
      .map((pair) => `${pair.family} ${pair.weight} (${[...pair.sources].join('; ')})`);

    expect(pairs.length).toBeGreaterThan(0);
    expect(uncovered).toEqual([]);
  });

  it('ships every declared face from a local file with display and Unicode ownership', () => {
    const uiFaces = declaredFaces.filter((face) => face.sourceFile !== katexRelative);
    const rangedFaces = uiFaces.filter((face) => face.family === 'Google Sans Flex' || face.family === 'Geist Mono');
    expect(uiFaces.length).toBeGreaterThanOrEqual(6);
    expect(rangedFaces.length).toBeGreaterThanOrEqual(5);
    for (const face of uiFaces) {
      expect(face.display, `${face.family} ${face.source} font-display`).toBe('swap');
      expect(resolvesLocally(face), `${face.family} ${face.source} does not resolve`).toBe(true);
    }
    for (const face of rangedFaces) {
      expect(face.unicodeRange, `${face.family} ${face.source} unicode-range`).toBeTruthy();
    }
    for (const face of declaredFaces) {
      expect(face.display, `${face.family} ${face.sourceFile} font-display`).toBeTruthy();
      expect(resolvesLocally(face), `${face.family} ${face.source} does not resolve`).toBe(true);
    }
  });

  it('maps Tailwind font utilities to the shipped font variables', () => {
    expect(tailwindConfig.theme.extend.fontFamily.sans).toContain('var(--font-sans)');
    expect(tailwindConfig.theme.extend.fontFamily.mono).toContain('var(--font-mono)');
  });

  it('does not request Google Fonts from markup or allow its origins in the client CSP', () => {
    const markup = fs.readFileSync(path.join(clientRoot, 'index.html'), 'utf8');
    const csp = fs.readFileSync(path.join(clientRoot, 'vercel.json'), 'utf8');
    expect(markup).not.toMatch(/fonts\.googleapis/);
    expect(markup).not.toMatch(/fonts\.gstatic/);
    expect(csp).not.toMatch(/fonts\.googleapis/);
    expect(csp).not.toMatch(/fonts\.gstatic/);
  });
});
