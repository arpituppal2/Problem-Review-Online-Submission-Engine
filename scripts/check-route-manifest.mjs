#!/usr/bin/env node
// Route-manifest gate (WS0).
//
// The surface tables in client/src/utils/surfaceModes.js are the single source
// of truth for "which surface owns this URL". Two failure modes are silent in
// production and loud only to users:
//
//   1. a path lands in two tables, so `modeForPath` picks one by resolution
//      order and the other surface silently never renders;
//   2. a V2 desk route is added without an ORGANIZER_PATHS entry, so the slug
//      alias and the public/organizer split do not know it exists.
//
// This script is dependency-free on purpose: it imports the framework-free
// tables directly and parses routes.js, which has no runtime export contract
// yet.
import { readFileSync } from 'node:fs';
import {
  PUBLIC_PATHS,
  ORGANIZER_PATHS,
  ORGANIZER_SLUGGED_PATHS,
  OWNER_PATHS,
  STATUS_ROUTES,
} from '../client/src/utils/surfaceModes.js';
import { MARKETING_PATHS } from '../client/src/utils/teamPaths.js';

const problems = [];
const assert = (condition, message) => {
  if (!condition) problems.push(message);
};
const moduleText = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

/* ── 1. Table integrity ─────────────────────────────────────────────── */
for (const [name, paths] of Object.entries({
  PUBLIC_PATHS,
  ORGANIZER_PATHS,
  ORGANIZER_SLUGGED_PATHS,
  OWNER_PATHS,
  STATUS_ROUTES,
})) {
  assert(new Set(paths).size === paths.length, `${name} contains a duplicate path`);
  for (const path of paths) {
    assert(path === '*' || path.startsWith('/'), `${name}: "${path}" must start with /`);
    assert(!/\s/.test(path), `${name}: "${path}" must not contain whitespace`);
    assert(path === '/' || path === '*' || !path.endsWith('/'), `${name}: "${path}" has a trailing slash`);
  }
}

const publicSet = new Set(PUBLIC_PATHS);
for (const path of ORGANIZER_PATHS) {
  assert(!publicSet.has(path), `${path} is claimed by both PUBLIC_PATHS and ORGANIZER_PATHS`);
}
for (const path of OWNER_PATHS) {
  assert(!publicSet.has(path), `${path} is claimed by both PUBLIC_PATHS and OWNER_PATHS`);
  assert(!ORGANIZER_PATHS.includes(path), `${path} is claimed by both ORGANIZER_PATHS and OWNER_PATHS`);
}
assert(
  ORGANIZER_SLUGGED_PATHS.length === ORGANIZER_PATHS.length,
  'ORGANIZER_SLUGGED_PATHS must alias every ORGANIZER_PATHS entry'
);

/* ── 2. Public marketing pages live in both tables ── */
const teamPaths = moduleText('../client/src/utils/teamPaths.js');
assert(
  /export\s+const\s+MARKETING_PATHS\b/.test(teamPaths),
  'teamPaths.js must export MARKETING_PATHS'
);
const marketingPaths = [...MARKETING_PATHS];
assert(marketingPaths.length > 0, 'MARKETING_PATHS is empty');
// Status pages sit in STATUS_ROUTES and are listed in MARKETING_PATHS only so
// the cold-start block never replaces them; they are not public surfaces.
const statusSet = new Set(STATUS_ROUTES);
for (const path of marketingPaths) {
  assert(
    publicSet.has(path) || statusSet.has(path),
    `marketing path ${path} is in neither PUBLIC_PATHS nor STATUS_ROUTES`
  );
}

/* ── 3. V2 desk routes are known organizer paths ────────────────────── */
const v2Source = moduleText('../client/src/v2/routes.js');
const v2Paths = [...v2Source.matchAll(/path:\s*'([^']+)'/g)].map((match) => match[1]);
assert(v2Paths.length > 0, 'no V2 routes found in client/src/v2/routes.js');
assert(new Set(v2Paths).size === v2Paths.length, 'V2_ROUTES contains a duplicate path');

// V2 renamed two V1 surfaces. They are deliberate labels, not drift: /home is
// the V2 desk home (V1 /dashboard) and /mine is "My problems" (V1 /problems).
const V2_ONLY = new Set(['/home', '/mine']);
for (const path of v2Paths) {
  assert(path.startsWith('/'), `V2 route ${path} must start with /`);
  assert(path === '/' || !path.endsWith('/'), `V2 route ${path} has a trailing slash`);
  if (path === '/' || V2_ONLY.has(path)) continue;
  assert(
    ORGANIZER_PATHS.includes(path),
    `V2 route ${path} is missing from ORGANIZER_PATHS (add it, or document it in V2_ONLY)`
  );
}

/* ── Report ─────────────────────────────────────────────────────────── */
if (problems.length) {
  console.error(`route manifest: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `route manifest ok: ${PUBLIC_PATHS.length} public, ${ORGANIZER_PATHS.length} organizer ` +
    `(+${ORGANIZER_SLUGGED_PATHS.length} slugged), ${OWNER_PATHS.length} owner, ` +
    `${v2Paths.length} v2 desk, ${marketingPaths.length} marketing`
);
