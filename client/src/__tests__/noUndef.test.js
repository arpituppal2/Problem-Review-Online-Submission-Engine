import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLIENT_ROOT = fileURLToPath(new URL('../..', import.meta.url));
// Spawn the installed ESLint directly. `npx` re-resolves the package on every
// call; under a full 69-file run that resolution occasionally exceeded the
// test timeout even though the lint itself takes ~2s alone.
const ESLINT = fileURLToPath(new URL('../../../node_modules/eslint/bin/eslint.js', import.meta.url));

describe('Static Invariant: Zero Undefined References in Frontend', () => {
  it('has zero no-undef errors across all source files', () => {
    const res = spawnSync(
      'node',
      [ESLINT, 'src/**/*.{js,jsx}', '--format', 'json'],
      {
        cwd: CLIENT_ROOT,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
      }
    );

    const results = JSON.parse(res.stdout || '[]');
    const noUndefs = [];
    for (const file of results) {
      for (const msg of file.messages) {
        if (msg.ruleId === 'no-undef') {
          noUndefs.push({
            file: file.filePath.split('/client/')[1] || file.filePath,
            line: msg.line,
            col: msg.column,
            message: msg.message,
          });
        }
      }
    }

    expect(
      noUndefs,
      `Detected unimported/undefined identifiers in frontend:\n${JSON.stringify(noUndefs, null, 2)}`
    ).toEqual([]);
  }, 60_000);
});
