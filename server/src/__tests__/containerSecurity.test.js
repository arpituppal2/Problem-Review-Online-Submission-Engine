import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Resolve from the server package, not the process cwd: the suite runs from the
// repo root (`npx --prefix server vitest`), so a cwd-relative read misses the
// Dockerfile and fails this file at import time before any assertion runs.
const SERVER_ROOT = new URL('../..', import.meta.url).pathname;
const read = (path) => readFileSync(resolve(SERVER_ROOT, path), 'utf8');
const dockerfile = read('Dockerfile');
const manifest = JSON.parse(read('package.json'));

describe('container security contract', () => {
  it('uses the supported Node 22 runtime and a separate dependency stage', () => {
    expect(dockerfile).toContain('FROM node:22-alpine3.24 AS dependencies');
    expect(dockerfile).toContain('FROM node:22-alpine3.24 AS runtime');
    expect(dockerfile).toContain('COPY --from=dependencies /app/node_modules');
  });

  it('installs only locked production dependencies, including the setup CLI', () => {
    expect(dockerfile).toContain('npm ci --omit=dev');
    expect(manifest.dependencies.prisma).toBe(manifest.dependencies['@prisma/client']);
    expect(manifest.dependencies.vitest).toBeUndefined();
    expect(manifest.dependencies.nodemon).toBeUndefined();
  });

  it('does not need npm or npx to push the schema on startup', () => {
    expect(dockerfile).toContain('rm -rf /usr/local/lib/node_modules/npm');
    for (const file of ['src/scripts/db-setup.js', 'src/scripts/db-push-retry.js']) {
      const source = read(file);
      expect(source).toContain('spawnSync(process.execPath,');
      expect(source).not.toMatch(/spawnSync\(['"]npx['"]/);
      expect(source).toMatch(/prisma.*build.*index\.js/);
    }
  });

  it('preserves the separate unprivileged API and TeX identities', () => {
    expect(dockerfile).toContain('USER prose');
    expect(dockerfile).toContain('TECTONIC_USER=tex');
    expect(dockerfile).toContain('chmod -R o-rwx /app');
    expect(dockerfile).toContain('NOPASSWD:SETENV: /usr/bin/tectonic');
  });
});
