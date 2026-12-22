/*
  Surface modes — the single source of truth for "which surface is this route?".

  PROSE serves two user populations from one URL space:

    organizer   writers, reviewers, directors, managers, admins — authenticated
    public      marketing and auth entry
    owner       platform ops, one person

  Mode is a property of the route, not of a runtime role lookup, so resolving it
  is synchronous and testable. Each table below is disjoint from the others; a
  path that resolves to two modes is a bug.

  This module is deliberately framework-free — no React, no react-router — so a
  plain Node script can import it without a bundler. Do not add an import here.
*/

export const MODE = {
  PUBLIC: 'public',
  ORGANIZER: 'organizer',
  OWNER: 'owner',
};

/* ── Marketing and auth entry ─────────────────────────────────────────── */
export const PUBLIC_PATHS = [
  '/',
  '/about',
  '/changelog',
  '/contact',
  '/create-organization',
  '/create-team',
  '/demo',
  '/discord/go',
  '/docs',
  '/forgot-password',
  '/help',
  '/join',
  '/login',
  '/onboarding/create',
  '/pricing',
  '/privacy',
  '/register',
  '/reset',
  '/reset-password',
  '/security',
  '/signup',
  '/terms',
];

/*
  Organizer routes. Each is mounted twice in App.jsx — once bare and once
  prefixed with the active workspace slug — but PrivateRoute canonicalises the
  bare form to the slugged one, so this is one declaration with an alias layer
  rather than two independent routes.

  Kept in sync with the PRIVATE_ROUTES array; the verifier asserts equality so
  the two cannot drift.
*/
export const ORGANIZER_PATHS = [
  '/home',
  '/dashboard',
  '/scratchpad',
  '/write',
  '/write/:id',
  '/write/:draftId',
  '/mine',
  '/mine/:id',
  '/inventory',
  '/scout',
  '/my-problems',
  '/my-reviews',
  '/inbox',
  '/import',
  '/problem/:id',
  '/problem/:id/fix',
  '/drafts',
  '/drafts/:draftId',
  '/exams',
  '/exams/new',
  '/exams/new/review',
  '/exams/:id',
  '/exams/:id/edit',
  '/exams/:id/review',
  '/exams/:id/testsolve',
  '/exams/:id/testsolve/results',
  '/leaderboard',
  '/feedback',
  '/feedback/:problemId',
  '/review',
  '/review/:id',
  '/review/:id/edit',
  '/users/:id',
  '/profile',
  '/settings',
  '/library',
  '/archive',
  '/archive/hall-of-fame',
  '/admin',
  '/manager',
  '/discussions',
  '/discussions/dm/:conversationId',
  '/discussions/:postId',
];

/* The slugged alias of every organizer route. */
export const ORGANIZER_SLUGGED_PATHS = ORGANIZER_PATHS.map((p) => `/:workspaceSlug${p}`);

/* Platform ops. One person, not a tenant. */
export const OWNER_PATHS = ['/prose-owner', '/owner'];

/* Routed status pages plus the catch-all. Not surfaces — they render for any. */
export const STATUS_ROUTES = ['/404', '/403', '/429', '/500', '*'];

export const PATTERNS_BY_MODE = {
  [MODE.PUBLIC]: PUBLIC_PATHS,
  [MODE.OWNER]: OWNER_PATHS,
  [MODE.ORGANIZER]: [...ORGANIZER_PATHS, ...ORGANIZER_SLUGGED_PATHS],
};

/*
  Resolution order only matters when a path matches more than one mode, which
  never happens for a real path. Specificity is handled by preferring the match
  with more literal segments, so a concrete route always beats a parameterised
  one.
*/
export const MODE_RESOLUTION_ORDER = [MODE.PUBLIC, MODE.OWNER, MODE.ORGANIZER];

const escapeLiteral = (segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const compile = (pattern) => {
  if (pattern === '*') return { regex: /^.*$/, literals: 0, pattern };
  if (pattern === '/') return { regex: /^\/$/, literals: 0, pattern };
  const segments = pattern.split('/').filter(Boolean);
  const literals = segments.filter((s) => !s.startsWith(':')).length;
  const body = segments
    .map((s) => (s.startsWith(':') ? '[^/]+' : escapeLiteral(s)))
    .join('/');
  return { regex: new RegExp(`^/${body}/?$`), literals, pattern };
};

const COMPILED = Object.entries(PATTERNS_BY_MODE).flatMap(([mode, patterns]) =>
  patterns.map((pattern) => ({ mode, ...compile(pattern) }))
);

const normalise = (pathname) => {
  if (!pathname) return '/';
  const withoutQuery = String(pathname).split('?')[0].split('#')[0];
  return withoutQuery === '' ? '/' : withoutQuery;
};

/**
 * Every mode whose table contains this path. Normally length 0 or 1; a length
 * above 1 means two surfaces claim the same URL and the tables need fixing.
 */
export const matchAllModes = (pathname) => {
  const clean = normalise(pathname);
  const hits = COMPILED.filter((entry) => entry.regex.test(clean));
  if (hits.length === 0) return [];
  const best = Math.max(...hits.map((h) => h.literals));
  return [...new Set(hits.filter((h) => h.literals === best).map((h) => h.mode))];
};

/**
 * The mode for a path, following MODE_RESOLUTION_ORDER when a path is claimed
 * by more than one table. Returns null for an unowned path.
 */
export const modeForPath = (pathname) => {
  const modes = matchAllModes(pathname);
  if (modes.length === 0) return null;
  return (
    MODE_RESOLUTION_ORDER.find((mode) => modes.includes(mode)) ?? modes[0]
  );
};

/**
 * A concrete URL for a route pattern — `/:workspaceSlug/dashboard` becomes
 * `/sample/dashboard`. Used by the verifier so every declared pattern is
 * exercised through the same resolver the app uses.
 */
export const samplePathFor = (pattern, sample = 'sample') =>
  pattern
    .split('/')
    .map((segment) => (segment.startsWith(':') ? sample : segment))
    .join('/');

/** True when the path is a routed status page or the catch-all. */
export const isStatusRoute = (pathname) => {
  const clean = normalise(pathname);
  return STATUS_ROUTES.some((route) => route === clean);
};

/**
 * Classifies every path in every table. Convenience for scripts and tests.
 */
export const classifyAll = () =>
  Object.entries(PATTERNS_BY_MODE).flatMap(([mode, patterns]) =>
    patterns.map((pattern) => ({
      mode,
      pattern,
      sample: samplePathFor(pattern),
      resolved: modeForPath(samplePathFor(pattern)),
    }))
  );
