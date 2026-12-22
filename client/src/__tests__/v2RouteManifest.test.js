// The route manifest drifted from the router: /problem/:id, /mine/:id,
// /review/:id, /write/:draftId, /archive/hall-of-fame and the
// discussion detail paths were routed but absent from V2_ROUTES. This compares
// the manifest with the <Route path> declarations inside the mounted Shell.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { V2_ROUTES } from '../v2/routes.js';

const app = readFileSync(new URL('../v2/App.jsx', import.meta.url), 'utf8');
const shellStart = app.indexOf('<Route element={<Shell');
const shellEnd = app.indexOf('</Routes>', shellStart);
const shellBlock = app.slice(shellStart, shellEnd);

const declared = [...shellBlock.matchAll(/<Route\s+path="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((path) => path !== '*');

describe('V2 route manifest', () => {
  it('declares every organizer route the mounted router renders', () => {
    const manifest = new Set(
      V2_ROUTES.map((route) => route.path.replace(/^\//, '')).filter(Boolean)
    );
    const missing = declared.filter((path) => !manifest.has(path));
    expect(missing).toEqual([]);
  });

  it('routes the problem URL that Home and activity rows link to', () => {
    expect(declared).toContain('problem/:id');
  });
});
