/*
  Warm the page chunk before the click lands. Every authenticated page is a
  route-level lazy import; without this, moving from Leaderboard to Inventory
  pays for both the API round trip and the JavaScript download. Hovering or
  focusing a sidebar link starts only that route's import, so a pointer that
  merely crosses the rail does not download the workspace.

  The import specifiers match App.jsx, so Vite reuses the same emitted chunks.
  Failures are intentionally silent: prefetching is an optimization, never a
  navigation prerequisite.
*/
const ROUTES = [
  { pattern: /^\/home$/, load: () => import('./pages/Home.jsx') },
  { pattern: /^\/inbox$/, load: () => import('./pages/Inbox.jsx') },
  { pattern: /^\/leaderboard$/, load: () => import('./pages/Leaderboard.jsx') },
  { pattern: /^\/inventory$/, load: () => import('./pages/Inventory.jsx') },
  { pattern: /^\/drafts(?:\/[^/]+)?$/, load: () => import('./pages/Drafts.jsx') },
  { pattern: /^\/write(?:\/[^/]+)?$/, load: () => import('./pages/Write.jsx') },
  { pattern: /^\/exams$/, load: () => import('./pages/Exams.jsx') },
  { pattern: /^\/exams\/new$/, load: () => import('./pages/NewExam.jsx') },
  { pattern: /^\/exams\/new\/review$/, load: () => import('./pages/ExamReview.jsx') },
  { pattern: /^\/exams\/[^/]+\/edit$/, load: () => import('./pages/ExamEditor.jsx') },
  { pattern: /^\/exams\/[^/]+\/review$/, load: () => import('./pages/ExamReview.jsx') },
  { pattern: /^\/exams\/[^/]+\/testsolve(?:\/results)?$/, load: () => import('./pages/Testsolve.jsx') },
  { pattern: /^\/exams\/[^/]+$/, load: () => import('./pages/ExamDetail.jsx') },
  { pattern: /^\/review(?:\/[^/]+)?$/, load: () => import('./pages/Review.jsx') },
  { pattern: /^\/problem\/[^/]+$/, load: () => import('./pages/ProblemDetail.jsx') },
  { pattern: /^\/problem\/[^/]+\/fix$/, load: () => import('./pages/Fix.jsx') },
  { pattern: /^\/archive(?:\/hall-of-fame)?$/, load: () => import('./pages/Archive.jsx') },
  { pattern: /^\/discussions(?:\/.*)?$/, load: () => import('./pages/Discussions.jsx') },
  { pattern: /^\/settings$/, load: () => import('./pages/Settings.jsx') },
  { pattern: /^\/(?:profile|users\/[^/]+)$/, load: () => import('./pages/Profile.jsx') },
  { pattern: /^\/import$/, load: () => import('./pages/ImportPage.jsx') },
  { pattern: /^\/my-problems$/, load: () => import('./pages/MyProblems.jsx') },
  { pattern: /^\/my-reviews$/, load: () => import('./pages/MyReviews.jsx') },
];

const warming = new Map();

export function prefetchRoute(path) {
  const pathname = String(path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const existing = warming.get(pathname);
  if (existing) return existing;
  const route = ROUTES.find(({ pattern }) => pattern.test(pathname));
  if (!route) return Promise.resolve();
  const request = Promise.resolve()
    .then(() => route.load())
    .catch(() => {
      /* A prefetch must never prevent the link from being used. */
    });
  warming.set(pathname, request);
  return request;
}
