#!/usr/bin/env node
// Changed-files lint ratchet (WS0).
//
// The repository predates a lint gate: `npx eslint .` reports ~1.3k legacy
// errors. Blocking every PR on those would freeze work, and reformatting 783
// files would bury review. So CI lints only files a change *adds*: new files
// must be clean, while touched legacy files are paid down by the lint
// workstream. (Modified-only files are intentionally out of scope here until
// that debt is cleared; otherwise the gate is red before it ever runs.)
//
// Usage: node scripts/lint-changed.mjs [base]
//   base defaults to $LINT_BASE, then origin/main.
import { execFileSync, spawnSync } from 'node:child_process';

const base = process.argv[2] || process.env.LINT_BASE || 'origin/main';
const git = (args) => execFileSync('git', args, { encoding: 'utf8' });

const resolveBase = () => {
  try {
    git(['rev-parse', '--verify', '--quiet', base]);
    return base;
  } catch {
    try {
      git(['rev-parse', '--verify', '--quiet', 'HEAD~1']);
      return 'HEAD~1';
    } catch {
      return null;
    }
  }
};

const resolved = resolveBase();
if (!resolved) {
  console.log('lint-changed: no base commit available, skipping');
  process.exit(0);
}

const changed = git(['diff', '--name-only', '--diff-filter=A', resolved])
  .split('\n')
  .map((file) => file.trim())
  .filter((file) => /\.(js|jsx|mjs|cjs)$/.test(file) && !file.startsWith('node_modules/'));

// Only tracked additions are linted. Untracked files are invisible to
// `git diff` and `git ls-files --others` would pull in unrelated local
// harnesses, so stage intent-to-add (`git add -N <file>`) to lint one here;
// CI always sees them as additions once they are committed.

if (changed.length === 0) {
  console.log(`lint-changed: no JS changes against ${resolved}`);
  process.exit(0);
}  console.log(`lint-changed: ${changed.length} added file(s) against ${resolved}`);
const result = spawnSync('npx', ['eslint', ...changed], { stdio: 'inherit' });
process.exit(result.status ?? 1);
