import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/seed-demo.js', import.meta.url));

describe('demo seed production guard', () => {
  it('refuses to run in production without the override flag', () => {
    const result = spawnSync('node', [scriptPath], {
      env: { ...process.env, NODE_ENV: 'production', ALLOW_DEMO_SEED_IN_PRODUCTION: '' },
      encoding: 'utf8',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refuses to run in production');
    // The guard fires before any DB write, so the script must not mention seeding.
    expect(result.stderr).not.toContain('Demo seed ready');
  });
});
