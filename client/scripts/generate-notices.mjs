import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_MODULES = path.join(CLIENT_ROOT, 'node_modules');
const NOTICES_PATH = path.join(CLIENT_ROOT, 'public', 'THIRD-PARTY-NOTICES.md');
const LICENSE_LINE_CAP = 60;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findPackageDir(name) {
  const direct = path.join(NODE_MODULES, name);
  if (fs.existsSync(path.join(direct, 'package.json'))) return direct;

  const queue = [NODE_MODULES];
  const seen = new Set();
  while (queue.length > 0) {
    const dir = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      if (entry.name === 'node_modules') {
        queue.push(child);
        continue;
      }
      const candidate = path.join(child, 'node_modules', name);
      if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
      if (entry.name.startsWith('@')) queue.push(child);
    }
  }
  return null;
}

function normalizeLicense(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'object') return String(value.type ?? '') || null;
  return String(value);
}

function findLicenseFiles(pkgDir) {
  let entries;
  try {
    entries = fs.readdirSync(pkgDir);
  } catch {
    return [];
  }
  return entries
    .filter((f) => /^(licen[cs]e|copying|authors|notice)([-_.].*)?\.(txt|md)$/i.test(f) || /^(licen[cs]e|copying|notice)$/i.test(f))
    .sort()
    .map((f) => path.join(pkgDir, f));
}

function loadComponents() {
  const manifest = readJson(path.join(CLIENT_ROOT, 'package.json'));
  const deps = Object.keys(manifest.dependencies ?? {});
  const components = [];
  const skipped = [];
  const missingLicenseField = [];

  for (const name of deps) {
    const pkgDir = findPackageDir(name);
    if (!pkgDir) {
      skipped.push(name);
      continue;
    }
    let pkgJson;
    try {
      pkgJson = readJson(path.join(pkgDir, 'package.json'));
    } catch {
      skipped.push(name);
      continue;
    }
    const component = {
      name: pkgJson.name ?? name,
      version: pkgJson.version ?? 'unknown',
      license: normalizeLicense(pkgJson.license),
      homepage: typeof pkgJson.homepage === 'string' && pkgJson.homepage ? pkgJson.homepage : null,
    };
    if (!component.license) {
      missingLicenseField.push(component.name);
      component.license = 'UNKNOWN';
    }
    component._dir = pkgDir;
    components.push(component);
  }

  components.sort((a, b) => a.name.localeCompare(b.name));
  return { components, skipped, missingLicenseField };
}

function mdEscapeCell(text) {
  return String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function buildNotices({ components, generatedAt }) {
  const lines = [];
  lines.push('# THIRD-PARTY NOTICES', '');
  lines.push(
    `Generated${generatedAt ? ` on ${generatedAt}` : ''} from the direct production dependencies declared in \`client/package.json\`. Transitive packages are covered by their parent packages' license files.`,
    ''
  );
  lines.push('Regenerate with:', '', '```bash', 'cd client && npm run notices', '```', '');

  lines.push('## Components', '');
  lines.push('| Package | Version | License |');
  lines.push('| --- | --- | --- |');
  for (const c of components) {
    lines.push(`| ${mdEscapeCell(c.name)} | ${mdEscapeCell(c.version)} | ${mdEscapeCell(c.license)} |`);
  }
  lines.push('');

  lines.push('## License Texts', '');
  let sectionsEmitted = 0;
  for (const c of components) {
    const files = findLicenseFiles(c._dir);
    if (files.length === 0) continue;
    lines.push(`### ${c.name}@${c.version}`, '');
    for (const file of files.slice(0, 1)) {
      const raw = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, LICENSE_LINE_CAP).join('\n');
      lines.push('```', raw.trimEnd(), '```', '');
    }
    sectionsEmitted += 1;
  }
  if (sectionsEmitted === 0) {
    lines.push('_No package license files were found in node_modules._', '');
  }
  return lines.join('\n');
}

function main() {
  const { components, skipped, missingLicenseField } = loadComponents();
  const generatedAt = process.env.NOTICES_DATE || null;

  fs.writeFileSync(NOTICES_PATH, buildNotices({ components, generatedAt }));

  console.log(`components listed: ${components.length}`);
  console.log(`notices: ${path.relative(process.cwd(), NOTICES_PATH)}`);
  if (skipped.length > 0) console.log(`skipped (unreadable/not installed): ${skipped.join(', ')}`);
  if (missingLicenseField.length > 0) {
    console.log(`missing license field: ${missingLicenseField.join(', ')}`);
  } else {
    console.log('missing license field: none');
  }
}

main();
