import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  DECISION_REFS,
  ROUTE_INVENTORY,
  ROUTE_INVENTORY_VERSION,
  STATE_INVENTORY,
} from '../lib/routeInventory.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '../..');
const repoRoot = path.resolve(serverRoot, '..');
const clientV2Root = path.join(repoRoot, 'client/src/v2');
const decisionsPath = path.join(repoRoot, 'docs/v2/DECISIONS.md');
const inventoryDocPath = path.join(repoRoot, 'docs/v2/ROUTE-INVENTORY.md');

const readServer = (relativePath) => fs.readFileSync(path.join(serverRoot, relativePath), 'utf8');

/** Return the text inside the parentheses that open at `openIndex`. */
function callBody(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return '';
}

/** Every `app.use(...)` that mounts one of this file's router imports. */
function mountedRouters() {
  const source = readServer('src/index.js');
  const imports = new Map();
  for (const match of source.matchAll(
    /import\s+(\w+)(?:\s*,\s*\{[^}]*\})?\s+from\s+'\.\/routes\/([\w.]+)';/g
  )) {
    imports.set(match[1], match[2]);
  }

  const mounted = new Map();
  for (const match of source.matchAll(/app\.use\(/g)) {
    const body = callBody(source, match.index + 'app.use'.length);
    if (!body) continue;
    const identifier = [...imports.keys()].find((name) =>
      new RegExp(`(^|[^\\w.])${name}([^\\w]|$)`).test(body)
    );
    if (!identifier) continue;

    const moduleFile = imports.get(identifier);
    const literalMounts = [...body.matchAll(/'(\/api[^']*)'|"(\/api[^"]*)"/g)].map(
      (entry) => entry[1] || entry[2]
    );
    const entry = mounted.get(moduleFile) || { mounts: [], identifiers: [] };
    if (!entry.identifiers.includes(identifier)) entry.identifiers.push(identifier);
    for (const mount of literalMounts.length ? literalMounts : ['/']) {
      if (!entry.mounts.includes(mount)) entry.mounts.push(mount);
    }
    mounted.set(moduleFile, entry);
  }
  return { imports, mounted };
}

/** Every source file that can declare routes for one mounted router module. */
function routeSourcesFor(moduleFile) {
  const files = [`src/routes/${moduleFile}`];
  const splitDirectory = path.join(serverRoot, `src/routes/${moduleFile.replace(/\.js$/, '')}`);
  if (fs.existsSync(splitDirectory)) {
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(fullPath);
        else if (entry.name.endsWith('.js')) files.push(path.relative(serverRoot, fullPath));
      }
    };
    walk(splitDirectory);
  }
  return files;
}

/** Every `router.<verb>('<path>'` declaration in one route module and its split tree. */
function routesFor(moduleFile) {
  const routes = [];
  for (const file of routeSourcesFor(moduleFile)) {
    const source = readServer(file);
    for (const match of source.matchAll(
      /router\.(get|post|put|patch|delete|all)\(\s*(?:\n\s*)?['"`]([^'"`]+)['"`]/g
    )) {
      routes.push({ method: match[1].toLowerCase(), path: match[2] });
    }
  }
  return routes;
}

function decisionHeadings() {
  const source = fs.readFileSync(decisionsPath, 'utf8');
  return new Set(
    [...source.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim())
  );
}

function clientV2Source() {
  const chunks = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (/\.(jsx?|tsx?)$/.test(entry.name)) chunks.push(fs.readFileSync(fullPath, 'utf8'));
    }
  };
  walk(clientV2Root);
  return chunks.join('\n');
}

const { imports, mounted } = mountedRouters();
const inventoryModules = new Set(ROUTE_INVENTORY.map((family) => family.module));
const clientSource = clientV2Source();

describe('V2 route inventory', () => {
  it('is versioned for this V2 line', () => {
    expect(ROUTE_INVENTORY_VERSION).toMatch(/^v2-\d{4}-\d{2}-\d{2}$/);
  });

  it('covers every router mounted by src/index.js and nothing else', () => {
    const mountedModules = [...mounted.keys()].sort();
    const declaredModules = [...inventoryModules].sort();

    expect(declaredModules, 'inventory modules missing from index.js mounts').toEqual(
      expect.arrayContaining(mountedModules)
    );
    expect(mountedModules, 'mounted routers missing from the inventory').toEqual(
      expect.arrayContaining(declaredModules)
    );
    expect(declaredModules).toHaveLength(mountedModules.length);
    expect(imports.size).toBeGreaterThan(0);
  });

  it('records the real mount points for every family', () => {
    for (const family of ROUTE_INVENTORY) {
      expect(mounted.has(family.module), `${family.module} is not mounted`).toBe(true);
      expect(
        [...family.mounts].sort(),
        `${family.id} mount points drifted`
      ).toEqual([...mounted.get(family.module).mounts].sort());
    }
  });

  it('accounts for every route declaration with the exact count', () => {
    let declaredTotal = 0;
    for (const family of ROUTE_INVENTORY) {
      const routes = routesFor(family.module);
      declaredTotal += routes.length;
      expect(
        family.routes,
        `${family.id} declares ${family.routes} routes but ${family.module} has ${routes.length}`
      ).toBe(routes.length);
    }

    const actualTotal = [...mounted.keys()].reduce(
      (sum, moduleFile) => sum + routesFor(moduleFile).length,
      0
    );
    expect(declaredTotal, 'inventory total does not match mounted route total').toBe(
      actualTotal
    );
  });

  it('classifies every family and references a real decision', () => {
    const headings = decisionHeadings();
    const allowed = new Set(['retained', 'replaced', 'retired']);
    const knownRefs = new Set(Object.values(DECISION_REFS));

    expect(ROUTE_INVENTORY.length).toBeGreaterThan(0);
    for (const family of ROUTE_INVENTORY) {
      expect(allowed.has(family.decision), `${family.id} has an invalid decision`).toBe(
        true
      );
      expect(
        knownRefs.has(family.decisionRef),
        `${family.id} references an undeclared decision`
      ).toBe(true);
      expect(
        headings.has(family.decisionRef),
        `DECISIONS.md has no "## ${family.decisionRef}" heading`
      ).toBe(true);
      expect(String(family.capability || '').trim().length).toBeGreaterThan(10);
      expect(String(family.v2Surface || '').trim().length).toBeGreaterThan(3);
    }
  });

  it('cites current evidence that exists on disk', () => {
    for (const family of ROUTE_INVENTORY) {
      expect(
        Array.isArray(family.evidence) && family.evidence.length > 0,
        `${family.id} has no evidence`
      ).toBe(true);
      for (const evidence of family.evidence) {
        const absolute = path.join(serverRoot, evidence);
        expect(fs.existsSync(absolute), `${family.id}: missing ${evidence}`).toBe(true);
        expect(evidence.startsWith('src/__tests__/'), `${family.id}: ${evidence} is not a test`).toBe(
          true
        );
        expect(fs.statSync(absolute).size).toBeGreaterThan(0);
      }
    }
  });

  it('keeps action-level exceptions real and justified', () => {
    const allowed = new Set(['retained', 'replaced', 'retired']);
    for (const family of ROUTE_INVENTORY) {
      const routes = routesFor(family.module);
      for (const exception of family.exceptions || []) {
        const route = routes.find(
          (entry) => entry.method === exception.method && entry.path === exception.path
        );
        expect(
          route,
          `${family.id}: stale exception ${exception.method} ${exception.path}`
        ).toBeTruthy();
        expect(allowed.has(exception.decision)).toBe(true);
        expect(String(exception.note || '').length).toBeGreaterThan(20);
      }
    }
  });

  it('does not reintroduce retired or replaced V2 actions', () => {
    const forbidden = ROUTE_INVENTORY.flatMap((family) =>
      (family.exceptions || [])
        .filter((exception) => exception.decision !== 'retained')
        .flatMap((exception) =>
          (exception.forbiddenInV2 || []).map((needle) => ({
            family: family.id,
            action: `${exception.method} ${exception.path}`,
            needle,
          }))
        )
    );

    expect(forbidden.length).toBeGreaterThan(0);
    for (const entry of forbidden) {
      expect(
        clientSource.includes(entry.needle),
        `client/src/v2 still calls ${entry.needle} (${entry.family} ${entry.action})`
      ).toBe(false);
    }
  });

  it('ships the inventory document in sync with the manifest', () => {
    expect(fs.existsSync(inventoryDocPath), 'docs/v2/ROUTE-INVENTORY.md is missing').toBe(
      true
    );
    const doc = fs.readFileSync(inventoryDocPath, 'utf8');
    const actualTotal = [...mounted.keys()].reduce(
      (sum, moduleFile) => sum + routesFor(moduleFile).length,
      0
    );
    const manifestTotal = ROUTE_INVENTORY.reduce((sum, family) => sum + family.routes, 0);

    expect(doc).toContain(ROUTE_INVENTORY_VERSION);
    expect(doc).toContain(`${manifestTotal} route declarations`);
    expect(doc).toContain(`${STATE_INVENTORY.length} tracked state machines`);
    expect(actualTotal).toBe(manifestTotal);
    for (const family of ROUTE_INVENTORY) {
      expect(
        doc.includes(`| \`${family.id}\` | ${family.decision} |`),
        `docs/v2/ROUTE-INVENTORY.md is missing the ${family.id} row`
      ).toBe(true);
    }
  });
});

describe('V2 state inventory', () => {
  it('classifies every workflow state machine against a real store and decision', () => {
    const allowed = new Set(['retained', 'replaced', 'retired']);
    const headings = decisionHeadings();
    const knownRefs = new Set(Object.values(DECISION_REFS));

    expect(STATE_INVENTORY.length).toBeGreaterThanOrEqual(10);
    for (const entry of STATE_INVENTORY) {
      expect(allowed.has(entry.decision), `${entry.id} has an invalid decision`).toBe(
        true
      );
      expect(
        knownRefs.has(entry.decisionRef),
        `${entry.id} references an undeclared decision`
      ).toBe(true);
      expect(
        headings.has(entry.decisionRef),
        `DECISIONS.md has no "## ${entry.decisionRef}" heading`
      ).toBe(true);
      expect(entry.v1States.length, `${entry.id} has too few V1 states`).toBeGreaterThanOrEqual(2);
      expect(entry.v2States.length, `${entry.id} has no V2 states`).toBeGreaterThanOrEqual(1);
      expect(String(entry.v2Behavior || '').length).toBeGreaterThan(20);

      const sourcePath = path.join(serverRoot, entry.source);
      expect(fs.existsSync(sourcePath), `${entry.id}: missing ${entry.source}`).toBe(true);
      expect(
        fs.readFileSync(sourcePath, 'utf8').includes(entry.anchor),
        `${entry.id}: ${entry.source} no longer contains "${entry.anchor}"`
      ).toBe(true);

      expect(entry.evidence.length).toBeGreaterThan(0);
      for (const evidence of entry.evidence) {
        expect(fs.existsSync(path.join(serverRoot, evidence)), `${entry.id}: missing ${evidence}`).toBe(
          true
        );
        expect(evidence.startsWith('src/__tests__/')).toBe(true);
      }
    }
  });

  it('documents every state value and decision row', () => {
    const doc = fs.readFileSync(inventoryDocPath, 'utf8');
    for (const entry of STATE_INVENTORY) {
      expect(
        doc.includes(`| \`${entry.id}\` | ${entry.decision} |`),
        `docs/v2/ROUTE-INVENTORY.md is missing the ${entry.id} state row`
      ).toBe(true);
      for (const state of entry.v1States) {
        expect(doc.includes(state), `docs/v2/ROUTE-INVENTORY.md is missing ${state}`).toBe(
          true
        );
      }
    }
  });
});
