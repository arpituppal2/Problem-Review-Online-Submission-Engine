/* Browser tab titles, keyed by the routes that do not already set one in their
   own page. Auth, marketing and owner surfaces keep their page-local titles;
   workspace routes use this table so a Sign in title cannot survive a
   navigation into the desk. */
const ROUTE_TITLES = [
  [/^\/home$|^\/dashboard$/, 'Home'],
  [/^\/inbox$/, 'Inbox'],
  [/^\/write$/, 'Write Problem'],
  [/^\/exams\/new\/review$/, 'Review new exam'],
  [/^\/exams\/new$/, 'New exam'],
  [/^\/exams\/[^/]+\/edit$/, 'Exam Builder'],
  [/^\/exams\/[^/]+\/review$/, 'Exam Review'],
  [/^\/exams\/[^/]+\/testsolve\/results$/, 'Test-solve Results'],
  [/^\/exams\/[^/]+\/testsolve$/, 'Test-solve'],
  [/^\/exams\/[^/]+$/, 'Exam'],
  [/^\/exams$/, 'Exams'],
  [/^\/review\/[^/]+$/, 'Review Problem'],
  [/^\/review$/, 'Review Problems'],
  [/^\/problem\/[^/]+\/fix$/, 'Fix Problem'],
  [/^\/problem\/[^/]+$/, 'Problem'],
  [/^\/inventory$/, 'Problem Inventory'],
  [/^\/drafts(?:\/[^/]+)?$/, 'Drafts'],
  [/^\/import$/, 'Import Problems'],
  [/^\/archive\/hall-of-fame$/, 'Hall of Fame'],
  [/^\/archive$/, 'Archive'],
  [/^\/leaderboard$/, 'Leaderboard'],
  [/^\/discussions(?:\/.*)?$/, 'Discussions'],
  [/^\/settings$/, 'Settings'],
  [/^\/profile$|^\/users\/[^/]+$/, 'Profile'],
  [/^\/my-problems$/, 'My Problems'],
  [/^\/my-reviews$/, 'My Reviews'],
  [/^\/onboarding\/invite$/, 'Join workspace'],
  [/^\/403$/, 'Access denied'],
  [/^\/404$/, 'Page not found'],
  [/^\/429$/, 'Too many requests'],
  [/^\/500$/, 'Something went wrong'],
];

export function titleForPath(pathname) {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';
  const match = ROUTE_TITLES.find(([pattern]) => pattern.test(path));
  return match ? `${match[1]} — P.R.O.S.E.` : null;
}