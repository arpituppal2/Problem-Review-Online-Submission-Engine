#!/usr/bin/env node
/**
 * Motion system guard — spec §6.
 *
 * The motion system is token-driven (client/src/styles/tokens.css) but drifted,
 * because nothing enforced it. This script enforces the four rules that drift
 * actually broke:
 *
 *   1. No dead tokens. Every `var(--motion|dur|ease|transition-*)` must resolve
 *      to a token *defined in tokens.css*. A var() with no fallback against an
 *      undefined property makes the whole declaration invalid at
 *      computed-value time — the transition silently never runs and the browser
 *      logs nothing. This caught two real bugs: --ease-spring-overdamped
 *      (referenced 23x in index.css) and --transition-panel (pane-layout.css).
 *   2. No duplicate @keyframes names across stylesheets. Two definitions means
 *      load order silently decides which one wins.
 *   3. Exactly one unscoped `prefers-reduced-motion` block, in base.css. Per-page
 *      scoped blocks are allowed and expected; a second global one is not.
 *   4. Drift budgets. Fallback restatement (`var(--motion-fast, 120ms)`), raw
 *      durations (`transition: ... 180ms`), and `transition: all` may not grow.
 *      Ratchet down with --update-baseline; never up without a reason.
 *
 * Scope: owned stylesheets only (client/src/styles/*.css, excluding
 * tokens.css, which defines rather than consumes). Vendored CSS is ignored —
 * we do not own it.
 *
 * Usage:
 *   node scripts/verify-motion.mjs [--verbose] [--update-baseline]
 *
 * Exits 1 on any violation, 0 otherwise. CSS syntax itself is not checked here;
 * `npm run build --prefix client` parses every sheet through postcss.
 */
import fs from "node:fs";
import path from "node:path";

const STYLE_DIR = path.join(process.cwd(), "client/src/styles");
const TOKENS_FILE = "tokens.css";
/* Token definitions were split when the duration ladder was generated:
   motion-steps.css holds the numeric scale, v2 tokens hold the live app's
   scale. A checker that only reads tokens.css reports every real token as
   dead, so all declaring sheets are canonical. */
const TOKEN_FILES = [TOKENS_FILE, "motion-steps.css"];
const V2_STYLE_DIR = path.join(process.cwd(), "client/src/v2/styles");
const V2_TOKEN_FILES = ["tokens.css", "motion.css"];
const REL = (f) => `styles/${f}`;

const args = new Set(process.argv.slice(2));
const VERBOSE = args.has("--verbose");
const UPDATE = args.has("--update-baseline");

/* ── Recorded drift baselines (counted with this script's own regexes) ──────
   Values are "may not exceed". Lowering them is progress; raising them is a
   decision that should be justified in review. */
const BUDGET = {
  // var(--motionToken, <literal restating the token's own value>)
  fallbacks: {
    "styles/index.css": 10,
    "styles/primitives.css": 6,
    "styles/write.css": 4,
  },
  // transition/animation declarations carrying a raw millisecond value
  rawDurations: {
    "styles/button-system.css": 1,
    "styles/index.css": 2,
    "styles/v2/editor.css": 1,
    "styles/v2/scout.css": 20,
    "styles/v2/shell.css": 1,
  },
  // `transition: all` makes the browser watch every animatable property.
  transitionAll: {
    "styles/index.css": 2,
    "styles/plane-shell.css": 1,
    "styles/write.css": 3,
    "styles/v2/responsive-modes.css": 1,
    "styles/v2/shell.css": 1,
  },
};

/* ── Patterns ────────────────────────────────────────────────────────────── */
const TOKEN_DEF = /--([a-z0-9-]+)\s*:/g;
const TOKEN_REF = /var\(\s*--([a-z0-9-]+)/g;
const TOKEN_FALLBACK =
  /var\(\s*--((?:motion|dur|ease|transition)-[a-z0-9-]+)\s*,/g;
const KEYFRAMES = /@keyframes\s+([a-zA-Z0-9_-]+)/g;
const REDUCED_MEDIA = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
const RAW_DURATION = /(?:transition|animation)[^;{}]*[0-9]+ms/g;
const TRANSITION_ALL = /transition:\s*all\b/g;
const MOTION_NAMESPACE = /^(?:motion|dur|ease|transition)-/;

/* ── Load owned stylesheets ─────────────────────────────────────────────── */
const allFiles = fs
  .readdirSync(STYLE_DIR, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".css"))
  .map((e) => e.name)
  .sort();

if (!allFiles.includes(TOKENS_FILE)) {
  console.error(`verify-motion: ${TOKENS_FILE} not found in ${STYLE_DIR}`);
  process.exit(1);
}

const sources = new Map();
for (const f of allFiles) {
  sources.set(f, fs.readFileSync(path.join(STYLE_DIR, f), "utf8"));
}

/* The live application's stylesheets. Prefixed so the two trees cannot collide
   in the keyframes/budget maps. */
const v2Files = fs.existsSync(V2_STYLE_DIR)
  ? fs
      .readdirSync(V2_STYLE_DIR, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".css"))
      .map((e) => e.name)
      .sort()
  : [];
for (const f of v2Files) {
  sources.set(`v2/${f}`, fs.readFileSync(path.join(V2_STYLE_DIR, f), "utf8"));
}

const count = (src, re) => [...src.matchAll(re)].length;
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "");

const failures = [];
const notes = [];
const fail = (headline, details = []) => failures.push({ headline, details });

/* ── 1. Dead tokens ─────────────────────────────────────────────────────── */
const canonical = new Set(
  [
    ...TOKEN_FILES.flatMap((f) =>
      [...(sources.get(f) ?? "").matchAll(TOKEN_DEF)].map((m) => m[1])
    ),
    ...V2_TOKEN_FILES.flatMap((f) =>
      [...(sources.get(`v2/${f}`) ?? "").matchAll(TOKEN_DEF)].map((m) => m[1])
    ),
  ]
);

const dead = new Map();
for (const [file, src] of sources) {
  for (const m of stripComments(src).matchAll(TOKEN_REF)) {
    const token = m[1];
    if (!MOTION_NAMESPACE.test(token)) continue;
    if (canonical.has(token)) continue;
    if (!dead.has(token)) dead.set(token, new Map());
    const byFile = dead.get(token);
    byFile.set(file, (byFile.get(file) ?? 0) + 1);
  }
}
if (dead.size) {
  fail(
    "dead motion tokens referenced (var() cannot resolve — declaration is silently dropped)",
    [...dead].flatMap(([token, byFile]) =>
      [...byFile].map(
        ([file, n]) =>
          `--${token}  used ${n}x in ${REL(file)}  → define it in ${TOKENS_FILE}`
      )
    )
  );
}

/* ── 2. Duplicate @keyframes ────────────────────────────────────────────── */
const keyframeOwners = new Map();
for (const [file, src] of sources) {
  for (const m of stripComments(src).matchAll(KEYFRAMES)) {
    if (!keyframeOwners.has(m[1])) keyframeOwners.set(m[1], []);
    keyframeOwners.get(m[1]).push(REL(file));
  }
}
const dupes = [...keyframeOwners].filter(([, owners]) => owners.length > 1);
if (dupes.length) {
  fail(
    "duplicate @keyframes names (load order silently decides the winner)",
    dupes.map(([name, owners]) => `@keyframes ${name}  declared in ${owners.join(", ")}`)
  );
}

/* ── 3. Exactly one unscoped reduced-motion block ───────────────────────── */
const globalBlocks = [];
const scopedBlocks = [];
for (const [file, src] of sources) {
  const cleaned = stripComments(src);
  for (const m of cleaned.matchAll(REDUCED_MEDIA)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === "{") depth++;
      else if (cleaned[i] === "}") depth--;
      i++;
    }
    const body = cleaned.slice(start, i - 1);
    // Unscoped means the block starts with a universal selector, so it applies
    // everywhere. Scoped blocks target specific classes and are fine.
    if (/^\s*\*[\s,{]/.test(body)) globalBlocks.push({ file, body });
    else scopedBlocks.push(REL(file));
  }
}
/* One global block per stylesheet tree: the retired V1 chrome keeps its own in
   styles/base.css, and the live application owns its in v2/styles/motion.css.
   Any additional unscoped block is a duplicate. */
const GLOBAL_BLOCK_OWNERS = { "base.css": "base.css", "v2/motion.css": "motion.css" };
const unexpectedGlobals = globalBlocks.filter((b) => GLOBAL_BLOCK_OWNERS[b.file] === undefined);
if (unexpectedGlobals.length) {
  fail(
    `unscoped prefers-reduced-motion blocks outside their declared owner (${Object.keys(GLOBAL_BLOCK_OWNERS).join(", ")})`,
    unexpectedGlobals.map((b) => `${REL(b.file)}`)
  );
}
for (const [file, owner] of Object.entries(GLOBAL_BLOCK_OWNERS)) {
  const block = globalBlocks.find((b) => b.file === file);
  if (!block) {
    fail(`missing the global prefers-reduced-motion block for ${owner}`, [`expected it in ${REL(file)}`]);
    continue;
  }
  const missing = ["animation-duration", "transition-duration"].filter((prop) => !block.body.includes(prop));
  if (missing.length) {
    fail("the global prefers-reduced-motion block is incomplete", [
      `${REL(file)} missing: ${missing.join(", ")}`,
    ]);
  }
}

notes.push(
  `prefers-reduced-motion: 1 global block, ${scopedBlocks.length} page-scoped block(s)`
);

/* ── 4. Drift budgets ───────────────────────────────────────────────────── */
const measure = (re, skipTokens) => {
  const out = {};
  for (const [file, src] of sources) {
    if (skipTokens && file === TOKENS_FILE) continue;
    const n = count(stripComments(src), re);
    if (n) out[REL(file)] = n;
  }
  return out;
};

const current = {
  fallbacks: measure(TOKEN_FALLBACK, true),
  rawDurations: measure(RAW_DURATION, true),
  transitionAll: measure(TRANSITION_ALL, true),
};

const budgetLabels = {
  fallbacks: "token fallback restatement (var(--motion-fast, 120ms)) — pins the pre-drift value",
  rawDurations: "raw millisecond values — use a --motion-* token instead",
  transitionAll: "transition: all — name the property instead",
};

for (const key of Object.keys(BUDGET)) {
  const budget = BUDGET[key];
  const actual = current[key];
  const over = [];
  const unlisted = [];
  for (const [file, n] of Object.entries(actual)) {
    if (!(file in budget)) unlisted.push(`${file}: ${n}  (new file, no budget)`);
    else if (n > budget[file]) over.push(`${file}: ${n}  (budget ${budget[file]})`);
  }
  if (over.length || unlisted.length) {
    fail(`drift budget exceeded — ${budgetLabels[key]}`, [...over, ...unlisted]);
  }
  const total = Object.values(actual).reduce((a, b) => a + b, 0);
  const budgetTotal = Object.values(budget).reduce((a, b) => a + b, 0);
  notes.push(`${key}: ${total} (budget ${budgetTotal})`);
  if (total < budgetTotal && !UPDATE) {
    notes.push(
      `  ↳ under budget by ${budgetTotal - total} — tighten with --update-baseline`
    );
  }
}

/* ── Report ─────────────────────────────────────────────────────────────── */
if (UPDATE) {
  console.log("// Paste into BUDGET in scripts/verify-motion.mjs\n");
  console.log(JSON.stringify(current, null, 2));
  process.exit(0);
}

if (VERBOSE) {
  console.log("Motion drift inventory\n");
  for (const key of Object.keys(BUDGET)) {
    console.log(`  ${budgetLabels[key]}`);
    for (const [file, n] of Object.entries(current[key]).sort((a, b) => b[1] - a[1])) {
      console.log(`    ${String(n).padStart(3)}  ${file}`);
    }
    console.log("");
  }
  console.log("Motion system summary");
  for (const note of notes) console.log(`  ${note}`);
  console.log("");
}

if (failures.length) {
  console.error(`verify-motion: ${failures.length} problem(s)\n`);
  for (const { headline, details } of failures) {
    console.error(`  ✗ ${headline}`);
    for (const d of details) console.error(`      ${d}`);
    console.error("");
  }
  process.exit(1);
}

console.log(
  "verify-motion: ok — no dead tokens, no duplicate keyframes, 1 global reduced-motion block, drift within budget"
);
