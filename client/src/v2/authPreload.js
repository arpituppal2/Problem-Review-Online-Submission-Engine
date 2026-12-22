/*
  Sign-in warmth, split by the security boundary.

  Everything in `warmAuthenticatedChunks` is static JavaScript/CSS. It may run
  after the team code and email have been validated, before a password is
  entered, because downloading a route chunk reveals no workspace data. The
  imports match App.jsx, so Vite reuses the chunks the authenticated routes
  already need.

  `warmLandingData` is separate on purpose. Call it only after login() has
  stored a session token. It starts the destination's ordinary GETs a moment
  before navigation so the page can join those requests; it never touches the
  network before authentication.
*/
import api from '../utils/api.js';
import { prefetchRoute } from './routePrefetch.js';

const LIKELY_LANDINGS = ['/home', '/inbox', '/inventory', '/exams', '/leaderboard'];
const routeReads = {
  '/home': [['/stats/cockpit'], ['/user/scratchpad']],
  '/inbox': [
    [
      '/user/notifications',
      { params: { inbox: true, limit: 30, offset: 0, state: 'all' } },
    ],
  ],
  '/leaderboard': [['/stats/leaderboard?season=current']],
  '/inventory': [
    ['/problems', { params: { limit: 250 } }],
    ['/problems', { params: { limit: 250, stage: 'Archived' } }],
    ['/views', { params: { surface: 'problems' } }],
  ],
  '/exams': [['/exams']],
  '/drafts': [['/user/scratchpad']],
  '/review': [['/feedback/reviewable']],
  '/discussions': [
    ['/discussions/summary'],
    ['/discussions/posts'],
    ['/discussions/conversations'],
  ],
  '/profile': [['/user/profile'], ['/problems/my']],
  '/archive': [
    ['/problems/hall-of-fame'],
    ['/problems?stage=Archived'],
    ['/exams'],
  ],
  '/archive/hall-of-fame': [
    ['/problems/hall-of-fame'],
    ['/problems?stage=Archived'],
    ['/exams'],
  ],
};

/* A rail click is a promise about the destination, not the next frame. The
   destination's chunk and its primary reads start on hover; a click that beats
   that timer joins the same in-flight work here. Resolve when both have landed,
   or after a short cap so a slow network can never hold the old screen hostage. */
const ROUTE_HOLD_LIMIT_MS = 1200;
let routeIntent = 0;

export function beginRouteHold(path, { timeout = ROUTE_HOLD_LIMIT_MS } = {}) {
  const intent = ++routeIntent;
  const settled = Promise.allSettled([prefetchRoute(path), warmRouteData(path)]);
  return new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      if (timer) globalThis.clearTimeout(timer);
      resolve(intent === routeIntent);
    };
    timer = globalThis.setTimeout(finish, timeout);
    settled.then(finish, finish);
  });
}

/* Any route change that the rail did not initiate — search, a breadcrumb, the
   browser — invalidates the waiting click so it cannot pull the reader back. */
export function cancelRouteHold() {
  routeIntent += 1;
}

let shellWarmup = null;

export function warmAuthenticatedChunks() {
  if (shellWarmup) return shellWarmup;

  /* Keep these specifiers identical to App.jsx. A differing URL would let
     Vite emit a second copy instead of warming the real chunk. */
  const staticChunks = [
    import('./shell/Shell.jsx'),
    import('../utils/ConfigContext.jsx'),
    import('./components/ProblemPeek.jsx'),
  ];

  for (const path of LIKELY_LANDINGS) prefetchRoute(path);

  shellWarmup = Promise.allSettled(staticChunks);
  return shellWarmup;
}

export function warmRouteData(path) {
  const pathname = String(path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const reads = routeReads[pathname];
  if (!reads) return Promise.resolve();

  return Promise.allSettled(
    reads.map(([url, config]) => (config ? api.get(url, config) : api.get(url)))
  );
}

export const warmLandingData = warmRouteData;
