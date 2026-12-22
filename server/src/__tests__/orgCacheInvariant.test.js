// The assumption the request-scoped organization cache rests on.
//
// `loadActiveMembership` publishes the organization it resolved, and
// `getCurrentOrganization` returns that copy for the rest of the request
// instead of querying again (lib/orgContext.js). The saving is two queries per
// authenticated request; the price is that a handler which *mutates* the
// organization and then reads it back would see the pre-mutation copy.
//
// When the cache was introduced, no handler did that — checked by hand across
// every route file. This test keeps checking, statically, so the assumption
// cannot quietly become false and turn a correctness bug into a silent one.
//
// It needs no database, so it runs everywhere.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Server-package-relative: the suite is invoked from the repo root.
const SERVER_ROOT = new URL('../..', import.meta.url).pathname;
const ROUTES_DIR = join(SERVER_ROOT, 'src', 'routes');

// Splits a router file into handlers. Route registration starts at column 0;
// continuation lines are indented, which is what makes this a reliable boundary
// even though the bodies are plain JavaScript.
const handlers = (source) => {
  const lines = source.split('\n');
  const found = [];
  let current = null;
  lines.forEach((line, index) => {
    const registration = line.match(/^router\.(get|post|put|patch|delete)\(\s*(.*)/);
    if (!registration) return;
    if (current) found.push(current);
    current = { label: `${registration[1].toUpperCase()} ${registration[2].slice(0, 70)}`, start: index };
  });
  if (current) found.push({ ...current, end: lines.length });
  return found.map((h, i, all) => ({
    ...h,
    body: lines.slice(h.start, all[i + 1] ? all[i + 1].start : lines.length).join('\n'),
  }));
};

describe('organization cache invariant', () => {
  it('no route handler reads the organization after mutating it', () => {
    const offenders = [];
    for (const file of readdirSync(ROUTES_DIR).filter((f) => f.endsWith('.js'))) {
      const source = readFileSync(join(ROUTES_DIR, file), 'utf8');
      for (const handler of handlers(source)) {
        const mutation = handler.body.search(/prisma\.organization\.(update|delete)/);
        const read = handler.body.search(/getCurrentOrganization\(/);
        // A read *after* a write in the same handler would be served a stale
        // copy. A read before the write is fine; the mutation has not happened.
        if (mutation !== -1 && read !== -1 && mutation < read) {
          offenders.push(`${file}:${handler.start + 1} ${handler.label}`);
        }
      }
    }

    expect(
      offenders,
      offenders.length
        ? 'These handlers mutate the organization and then call getCurrentOrganization in the ' +
          'same request, so they would observe the pre-mutation copy published by ' +
          'loadActiveMembership. Either read the organization before mutating it, refresh it ' +
          'explicitly, or invalidate the request cache: ' +
          offenders.join('; ')
        : ''
    ).toEqual([]);
  });

  it('finds handlers at all, so the check cannot pass vacuously', () => {
    // Guards the guard: if route parsing breaks, the assertions above succeed
    // against an empty list.
    const total = readdirSync(ROUTES_DIR)
      .filter((f) => f.endsWith('.js'))
      .reduce((sum, f) => sum + handlers(readFileSync(join(ROUTES_DIR, f), 'utf8')).length, 0);
    expect(total).toBeGreaterThan(100);
  });
});
