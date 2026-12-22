import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../index.js', import.meta.url));

describe('production bootstrap guard', () => {
  it('refuses to boot in production without RLS_DATABASE_URL', () => {
    const result = spawnSync('node', [serverPath], {
      env: { ...process.env, NODE_ENV: 'production', RLS_DATABASE_URL: '', PORT: '5999' },
      encoding: 'utf8',
      timeout: 15000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Refusing to boot');
    expect(result.stderr).toContain('RLS_DATABASE_URL');
  });

  it('does not block boot in non-production without RLS_DATABASE_URL', () => {
    // The guard must never fire outside production — dev/test degrade to the
    // privileged path by design. We only assert the guard itself is skipped:
    // the server would try to connect to a DB next, so check the refusal
    // message is absent rather than asserting a successful boot.
    const result = spawnSync('node', [serverPath], {
      env: { ...process.env, NODE_ENV: 'development', RLS_DATABASE_URL: '', PORT: '5999' },
      encoding: 'utf8',
      // The guard is the first synchronous statement of start(); this only has
      // to observe that it did not fire, without waiting out a boot that hangs
      // on a missing dev DB. It must stay below vitest's 5s test timeout — a
      // 5000ms child timeout and a 5000ms test timeout race, and the child
      // always loses.
      timeout: 3000,
    });

    expect(result.stderr).not.toContain('Refusing to boot');
  });
});
