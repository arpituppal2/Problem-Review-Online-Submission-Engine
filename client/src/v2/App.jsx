import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { DemoProvider, useDemo } from '../utils/DemoContext.jsx';
import { AuthProvider, useAuth } from '../utils/AuthContext.jsx';
import { ToastProvider } from '../components/Toast.jsx';
import CookieBanner from '../components/CookieBanner.jsx';
import ErrorBoundary, { ErrorBoundaryRouteReset } from '../components/ErrorBoundary.jsx';
import MaintenanceGate from '../components/MaintenanceGate.jsx';
import { MODE, modeForPath } from '../utils/surfaceModes.js';
import { applyThemeForPath, getThemePreference } from './theme.js';
import RouteTitleSync from './RouteTitleSync.jsx';
import { signedInLandingPath } from './memberOnboarding.js';
import { safeAuthNext } from './authNext.js';
import { V2_ROUTES } from './routes.js';
import { scoutEnabledForUser } from '../utils/scoutPrefs.js';

/* The authenticated shell and its 75 KB stylesheet are route-only. Keep them
   out of the public/auth entry so a landing visit never downloads sidebar,
   search, menu or editor chrome it cannot use. Direct route tests import the
   component synchronously; the app loads it on the first authenticated route. */
const Shell = lazy(() => import('./shell/Shell.jsx'));

/* Every page is a route-level chunk. Providers and the error surface stay in
   the entry so a slow page never takes the navigation frame with it. */
const Home = lazy(() => import('./pages/Home.jsx'));
const Inbox = lazy(() => import('./pages/Inbox.jsx'));
const ProblemDetail = lazy(() => import('./pages/ProblemDetail.jsx'));
const Fix = lazy(() => import('./pages/Fix.jsx'));
const Write = lazy(() => import('./pages/Write.jsx'));
const Exams = lazy(() => import('./pages/Exams.jsx'));
const ExamDetail = lazy(() => import('./pages/ExamDetail.jsx'));
const NewExam = lazy(() => import('./pages/NewExam.jsx'));
const ExamEditor = lazy(() => import('./pages/ExamEditor.jsx'));
const ExamReview = lazy(() => import('./pages/ExamReview.jsx'));
const Testsolve = lazy(() => import('./pages/Testsolve.jsx'));
const Review = lazy(() => import('./pages/Review.jsx'));
const MyProblems = lazy(() => import('./pages/MyProblems.jsx'));
const MyReviews = lazy(() => import('./pages/MyReviews.jsx'));
const Inventory = lazy(() => import('./pages/Inventory.jsx'));
const Drafts = lazy(() => import('./pages/Drafts.jsx'));
const Archive = lazy(() => import('./pages/Archive.jsx'));
const Leaderboard = lazy(() => import('./pages/Leaderboard.jsx'));
const Discussions = lazy(() => import('./pages/Discussions.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Scout = lazy(() => import('./pages/Scout.jsx'));
const Profile = lazy(() => import('./pages/Profile.jsx'));
const ImportPage = lazy(() => import('./pages/ImportPage.jsx'));
const Login = lazy(() => import('./pages/Login.jsx'));
const Join = lazy(() => import('./pages/Join.jsx'));
const DiscordGo = lazy(() => import('./pages/DiscordGo.jsx'));
const ErrorPage = lazy(() => import('./pages/ErrorPage.jsx'));
const Placeholder = lazy(() => import('./pages/Placeholder.jsx'));
const ProblemPeekProvider = lazy(() =>
  import('./components/ProblemPeek.jsx').then(({ ProblemPeekProvider: Provider }) => ({
    default: Provider,
  }))
);
const ConfigProvider = lazy(() =>
  import('../utils/ConfigContext.jsx').then(({ ConfigProvider: Provider }) => ({
    default: Provider,
  }))
);
const MarketingLanding = lazy(() => import('./public/MarketingLanding.jsx'));
const PublicPricing = lazy(() => import('./public/PublicPricing.jsx'));
const PublicDocs = lazy(() => import('./public/PublicDocs.jsx'));
const DemoEntry = lazy(() => import('./public/DemoEntry.jsx'));
const Signup = lazy(() => import('./pages/Signup.jsx'));
const OnboardingInvite = lazy(() => import('./pages/OnboardingInvite.jsx'));
const Forgot = lazy(() => import('./pages/Forgot.jsx'));
const Reset = lazy(() => import('./pages/Reset.jsx'));
const Pending = lazy(() => import('./pages/Pending.jsx'));
const OwnerDesk = lazy(() => import('./pages/OwnerDesk.jsx'));

import '../styles/motion-steps.css';
import './styles/tokens.css';
import './styles/motion.css';
import './styles/base.css';
import './styles/primitives.css';

import './styles/scout-off.css';

const IMPLEMENTED = new Set([
  '/',
  '/home',
  '/dashboard',
  '/inbox',
  '/scout',
  '/mine',
  '/mine/:id',
  '/write',
  '/write/:draftId',
  '/exams',
  '/exams/new',
  '/exams/new/review',
  '/exams/:id',
  '/exams/:id/edit',
  '/exams/:id/review',
  '/exams/:id/testsolve',
  '/exams/:id/testsolve/results',
  '/review',
  '/review/:id',
  '/review/:id/edit',
  '/problem/:id',
  '/problem/:id/fix',
  '/feedback',
  '/feedback/:problemId',
  '/library',
  '/admin',
  '/manager',
  '/my-problems',
  '/my-reviews',
  '/inventory',
  '/scratchpad',
  '/drafts',
  '/drafts/:draftId',
  '/import',
  '/archive',
  '/archive/hall-of-fame',
  '/leaderboard',
  '/discussions',
  '/discussions/dm/:conversationId',
  '/discussions/:postId',
  '/settings',
  '/profile',
  '/users/:id',
]);

/* My problems is no longer its own surface: the profile lists authored work
   and a problem opens on its own page. Old /mine links still resolve. */
function FixAlias() {
  const { id } = useParams();
  return <Navigate to={`/problem/${encodeURIComponent(id)}/fix`} replace />;
}

/* Old problem-draft links opened the Write composer. Drafts now owns that
   surface, so keep the URLs useful without making the draft look like a new
   inventory problem. */
function DraftAlias() {
  const { draftId } = useParams();
  return <Navigate to={`/drafts/${encodeURIComponent(draftId)}`} replace />;
}

/* Scout is on by default for every member. The page is reachable by URL, so
   when a member turned it off for their own account it answers with the switch
   instead of the assistant: no thread is fetched, no composer renders, and the
   one action is the settings section that turns it back on. */
export function ScoutGate() {
  const { user } = useAuth() || {};
  if (scoutEnabledForUser(user)) return <Scout />;
  return (
    <div className="v2-page v2-page--scout-off">
      <div className="v2-scout-off">
        <h1>Scout is off</h1>
        <p>
          Scout is an assistant that drafts, counts and explains. You turned it off for your
          account. Turn it back on in Settings → Scout. Nothing else in the workspace changes.
        </p>
        <Link className="v2-scout-off__link btn secondary" to="/settings?section=Scout">
          Open Scout settings
        </Link>
      </div>
    </div>
  );
}

export function RequireAuth() {
  const { user, loading } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const { pathname } = useLocation();
  if (loading) return <RouteFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.ownerMode && modeForPath(pathname) !== MODE.OWNER) {
    return <Navigate to="/prose-owner" replace />;
  }
  if (!isDemo && !user.ownerMode) {
    if (user.emailVerified === false) return <Navigate to="/pending" replace />;
    if (!user.membership) return <Navigate to="/pending" replace />;
    if (user.membership.status !== 'approved') return <Navigate to="/pending" replace />;
    if (
      user.organization?.deletionStatus === 'pending_deletion' ||
      user.organization?.deletionStatus === 'archived'
    ) {
      return <Navigate to="/pending" replace />;
    }
    if (
      user.organization?.access?.status === 'paused' ||
      user.organization?.access?.status === 'banned'
    ) {
      return <Navigate to="/pending" replace />;
    }
  }
  return <Outlet />;
}

/*
  The owner desk is a platform-operator surface, not a workspace page. A
  signed-in member or the demo session has no ownerMode, so without this gate
  the desk painted first and every panel request came back 403. Demo sessions
  are never owner sessions.
*/
export function OwnerOnly() {
  const { user } = useAuth() || {};
  return user?.ownerMode ? <Outlet /> : <Navigate to="/403" replace />;
}

/* V1 booked these as /feedback/:problemId; V2 reviews under /review/:id. */
function FeedbackAlias() {
  const { problemId } = useParams();
  return (
    <Navigate
      to={problemId ? `/review/${encodeURIComponent(problemId)}` : '/review'}
      replace
    />
  );
}

/* Public auth routes must always be reachable. A demo session is not a real
   account: treating it as one made clicking Sign in bounce straight back into
   the demo workspace. Leave the demo first, then show the form. */
export function LoginRoute() {
  const { user } = useAuth() || {};
  const { isDemo, exitDemo } = useDemo() || {};
  const { search } = useLocation();
  const nextPath = safeAuthNext(new URLSearchParams(search).get('next'));

  useEffect(() => {
    if (isDemo) exitDemo?.();
  }, [isDemo, exitDemo]);

  if (isDemo) return null;
  return user ? <Navigate to={nextPath || signedInLandingPath(user)} replace /> : <Login />;
}

function PublicOnly({ children }) {
  const { user, loading } = useAuth() || {};
  const { isDemo, exitDemo } = useDemo() || {};
  const { pathname, search } = useLocation();
  const isOwnerRecovery =
    pathname === '/reset' && new URLSearchParams(search).get('recovery') === 'owner';

  useEffect(() => {
    if (isDemo) exitDemo?.();
  }, [isDemo, exitDemo]);

  if (loading || isDemo) return null;
  return user && !isOwnerRecovery ? <Navigate to={signedInLandingPath(user)} replace /> : children;
}

/* Every navigation starts at the top of the new page. Footer and navbar links
   would otherwise leave the reader halfway down the previous document. Public
   pages scroll the body (html and body are both 100%), so resetting only the
   window left a footer click at the bottom of the next page. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [pathname]);
  return null;
}

// Rendered by the V2 router only. The capture harness asserts this live DOM
// node before it is allowed to write a screenshot; localStorage is not proof.
function VersionMarker() {
  return <span data-prose-version="v2" hidden aria-hidden="true" />;
}

/* <html> carries the tokens every surface reads. Re-resolve them on each route
   change: public marketing and auth routes are light-only except the dark
   landing, while organizer and owner surfaces follow the saved (or system)
   preference. Without this, a
   member who prefers dark mode and signs out landed on a dark sign-in card,
   even though the auth pages have no theme switch of their own. */
function ThemeRouteSync() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    applyThemeForPath(getThemePreference(), pathname);
    document.documentElement.dataset.fontSurface =
      pathname === '/' || pathname === '/demo' ? 'marketing' : '';
  }, [pathname]);

  return null;
}

/* A cold route load can finish before the first frame or take long enough to
   need a cue. Keep the announcement for assistive tech immediate, but hold the
   visual spinner for 300ms so a fast chunk never flashes a loading state. The
   spinner sits in the viewport center instead of a stray corner. */
function RouteFallback() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 300);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <span className="v2-sr-only" role="status" aria-live="polite">
        Loading…
      </span>
      {visible ? (
        <div className="v2-route-loading" aria-hidden="true">
          <span className="v2-route-loading__spinner v2-spin" />
        </div>
      ) : null}
    </>
  );
}

/* Workspace configuration drives org branding, themes and routing. Public
   marketing/auth pages do not consume it, so their first paint must not pay
   for ConfigContext; organizer routes load it once before the desk mounts. */
export function ConfigGate({ children }) {
  const { pathname } = useLocation();
  if (modeForPath(pathname) === MODE.PUBLIC) return children;
  return (
    <Suspense fallback={<RouteFallback />}>
      <ConfigProvider>{children}</ConfigProvider>
    </Suspense>
  );
}

/* The peek provider installs a document-wide problem-link handler and owns
   the preview sheet. Neither can do anything on a public marketing/auth
   page, so keep that module out of the public entry; organizer routes load
   it once and retain the same provider instance across navigation. */
function PeekGate({ children }) {
  const { pathname } = useLocation();
  if (modeForPath(pathname) === MODE.PUBLIC) return children;
  return (
    <Suspense fallback={<RouteFallback />}>
      <ProblemPeekProvider>{children}</ProblemPeekProvider>
    </Suspense>
  );
}

function V2Routes() {
  const { user } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const firstName = (user?.name || user?.firstName || '').trim().split(/\s+/)[0] || '';

  const placeholders = useMemo(
    () => V2_ROUTES.filter((r) => !IMPLEMENTED.has(r.path)),
    []
  );

  return (
    <>
      <VersionMarker />
      <ScrollToTop />
      <Suspense fallback={<RouteFallback />}>
      <Routes>
      {/* Prod parity: marketing + docs are public. Desk home is /home. */}
      <Route index element={<MarketingLanding variant="landing" />} />
      <Route path="login" element={<LoginRoute />} />
      <Route path="join" element={<Join />} />
      <Route path="discord/go" element={<DiscordGo />} />
      {/* Demo is an action, not a second landing page: it starts a session and
          drops the visitor straight into the workspace. */}
      <Route path="demo" element={<DemoEntry />} />
      <Route path="signup" element={<PublicOnly><Signup /></PublicOnly>} />
      <Route path="register" element={<PublicOnly><Signup /></PublicOnly>} />
      <Route path="create-team" element={<PublicOnly><Signup /></PublicOnly>} />
      <Route path="create-organization" element={<PublicOnly><Signup /></PublicOnly>} />
      <Route path="onboarding/create" element={<PublicOnly><Signup variant="onboarding" /></PublicOnly>} />
      <Route path="forgot-password" element={<PublicOnly><Forgot /></PublicOnly>} />
      <Route path="reset" element={<PublicOnly><Reset /></PublicOnly>} />
      <Route path="reset-password" element={<PublicOnly><Reset /></PublicOnly>} />
      <Route path="pending" element={<Pending />} />
      <Route path="pricing" element={<PublicPricing />} />
      <Route path="changelog" element={<PublicDocs type="changelog" />} />
      <Route path="contact" element={<PublicDocs type="contact" />} />
      <Route path="help" element={<PublicDocs type="help" />} />
      <Route path="docs" element={<PublicDocs type="help" />} />
      <Route path="security" element={<PublicDocs type="security" />} />
      <Route path="about" element={<PublicDocs type="about" />} />
      <Route path="privacy" element={<PublicDocs type="privacy" />} />
      <Route path="terms" element={<PublicDocs type="terms" />} />
      <Route path="404" element={<ErrorPage type={404} />} />
      <Route path="403" element={<ErrorPage type={403} />} />
      <Route path="429" element={<ErrorPage type={429} />} />
      <Route path="500" element={<ErrorPage type={500} />} />

      <Route element={<RequireAuth />}>
        <Route path="onboarding/invite" element={<OnboardingInvite />} />
        <Route element={<OwnerOnly />}>
          <Route path="owner" element={<OwnerDesk />} />
          <Route path="prose-owner" element={<OwnerDesk />} />
        </Route>
        <Route element={<Shell user={user} isDemo={isDemo} />}>
          {/* Legacy URL aliases: these are still in bookmarks and in the
              surface table, but V2 moved the surfaces. Redirect rather than
              404 so an old link lands on the page it meant. */}
          <Route path="feedback" element={<Navigate to="/review" replace />} />
          <Route path="feedback/:problemId" element={<FeedbackAlias />} />
          <Route path="library" element={<Navigate to="/archive" replace />} />
          <Route path="admin" element={<Navigate to="/settings?section=Workspace" replace />} />
          <Route path="manager" element={<Navigate to="/settings?section=Workspace" replace />} />
          <Route path="home" element={<Home firstName={firstName} user={user} />} />
          <Route path="dashboard" element={<Navigate to="/home" replace />} />
          <Route path="inbox" element={<Inbox />} />
          <Route path="mine" element={<Navigate to="/profile" replace />} />
          <Route path="mine/:id" element={<FixAlias />} />
          <Route path="write" element={<Write />} />
          <Route path="write/:draftId" element={<DraftAlias />} />
          <Route path="exams" element={<Exams />} />
          <Route path="exams/new" element={<NewExam />} />
          <Route path="exams/new/review" element={<ExamReview />} />
          <Route path="exams/:id" element={<ExamDetail />} />
          <Route path="exams/:id/edit" element={<ExamEditor />} />
          <Route path="exams/:id/review" element={<ExamReview />} />
          <Route path="exams/:id/testsolve" element={<Testsolve />} />
          <Route path="exams/:id/testsolve/results" element={<Testsolve />} />
          <Route path="review" element={<Review />} />
          <Route path="review/:id/edit" element={<Review />} />
          <Route path="review/:id" element={<Review />} />
          <Route path="my-problems" element={<MyProblems />} />
          <Route path="my-reviews" element={<MyReviews />} />
          {/* The problem's own page, then its review-fix subpage. The detail
              page decides what the viewer may do from authorship and role. */}
          <Route path="problem/:id" element={<ProblemDetail />} />
          <Route path="problem/:id/fix" element={<Fix />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="drafts" element={<Drafts />} />
          <Route path="drafts/:draftId" element={<Drafts />} />
          <Route path="scratchpad" element={<Navigate to="/drafts" replace />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="archive" element={<Archive />} />
          <Route path="archive/hall-of-fame" element={<Archive />} />
          <Route path="leaderboard" element={<Leaderboard />} />
          <Route path="discussions" element={<Discussions />} />
          <Route path="discussions/dm/:conversationId" element={<Discussions />} />
          <Route path="discussions/:postId" element={<Discussions />} />
          <Route path="settings" element={<Settings />} />
          <Route path="scout" element={<ScoutGate />} />
          <Route path="profile" element={<Profile />} />
          <Route path="users/:id" element={<Profile />} />
          {placeholders.map((r) => (
            <Route key={r.path} path={r.path.slice(1)} element={<Placeholder title={r.title} />} />
          ))}
          <Route path="*" element={<ErrorPage type={404} />} />
        </Route>
      </Route>
      </Routes>
      </Suspense>
    </>
  );
}

/* The consent notice belongs to the public surface: marketing and sign-in are
   light-only apart from the landing's dark canvas, while the desks follow the
   saved theme and the notice's legacy surface tokens do not. It lived only in the pre-v2 tree, so the v2 public
   routes never showed it at all. */
function PublicConsentNotice() {
  const { pathname } = useLocation();
  return modeForPath(pathname) === MODE.PUBLIC ? <CookieBanner /> : null;
}

export default function V2App() {
  return (
    <DemoProvider>
      <AuthProvider>
        <BrowserRouter>
          <ConfigGate>
            {/* The shell renders GlobalChatDrawer, PasskeyPrompt and the
                survey, all of which call useToast(). Without this provider
                every workspace route threw and painted nothing. */}
            <ToastProvider>
              <MaintenanceGate>
                <ErrorBoundary>
                  <ErrorBoundaryRouteReset />
                  <ThemeRouteSync />
                  <RouteTitleSync />
                  <PeekGate>
                    <V2Routes />
                  </PeekGate>
                </ErrorBoundary>
              </MaintenanceGate>
              <PublicConsentNotice />
            </ToastProvider>
          </ConfigGate>
        </BrowserRouter>
      </AuthProvider>
    </DemoProvider>
  );
}
